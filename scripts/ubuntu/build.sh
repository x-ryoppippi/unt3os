#!/usr/bin/env bash
set -euo pipefail

repo_root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
readonly image='ubuntu@sha256:342e1ed93443c2aa3cc044a6aea80973526c163f0944115564890a18de7d2ace'
readonly distro_version=26.04
readonly output_dir="$repo_root/.cache/ubuntu"
readonly output="$output_dir/ubuntu.erofs"
readonly image_digest=${image#*@sha256:}
readonly container_name="unt3os-ubuntu-${RANDOM}-${RANDOM}"
container_id=

mkdir -p "$output_dir"
tmp=$(mktemp -d "$output_dir/build.XXXXXX")
cleanup() {
  if [[ -n "$container_id" ]]; then
    docker rm -f "$container_id" >/dev/null 2>&1 || true
  fi
  rm -rf "$tmp"
}
trap cleanup EXIT

architecture=$(docker image inspect "$image" --format '{{.Os}}/{{.Architecture}}' 2>/dev/null || true)
if [[ "$architecture" != linux/arm64 ]]; then
  docker pull --platform linux/arm64 "$image"
  architecture=$(docker image inspect "$image" --format '{{.Os}}/{{.Architecture}}')
fi
[[ "$architecture" == linux/arm64 ]] || { printf 'Expected linux/arm64, found %s\n' "$architecture" >&2; exit 1; }

init="$repo_root/scripts/ubuntu/kw-init"
[[ -x "$init" ]] || { printf 'Missing executable init: %s\n' "$init" >&2; exit 1; }

node "$repo_root/scripts/fetch-devkit.mjs"
guest_digest=$(cat "$init" "$repo_root/scripts/devkit/packages.lock" | shasum -a 256 | awk '{print $1}')
image_id="ubuntu-${distro_version}-${image_digest:0:16}${guest_digest:0:16}"
uuid=$(printf '%s' "$image_id" | shasum -a 256 | awk '{print substr($1, 1, 8) "-" substr($1, 9, 4) "-" substr($1, 13, 4) "-" substr($1, 17, 4) "-" substr($1, 21, 12)}')
printf 'ubuntu\n' > "$tmp/kw-distro"
printf '%s\n' "$image_id" > "$tmp/kw-image"

container_id=$(docker create --platform linux/arm64 --name "$container_name" "$image")
docker run --rm --network none --platform linux/arm64 \
  --volume "$repo_root/scripts/devkit:/lock:ro" \
  --volume "$repo_root/.cache/devkit/debs:/debs:ro" \
  "$image" /bin/bash /lock/extract.sh | docker cp - "$container_id:/"
mkdir -p "$tmp/guest/etc"
printf '127.0.0.1 localhost\n::1 localhost ip6-localhost ip6-loopback\n' > "$tmp/guest/etc/hosts"
printf 'unt3os\n' > "$tmp/guest/etc/hostname"
: > "$tmp/guest/etc/resolv.conf"
: > "$tmp/guest/etc/machine-id"
docker cp "$init" "$container_id:/usr/local/sbin/kw-init"
docker cp "$tmp/kw-distro" "$container_id:/usr/lib/kw-distro"
docker cp "$tmp/kw-image" "$container_id:/usr/lib/kw-image"
docker cp "$tmp/guest/etc/hosts" "$container_id:/etc/hosts"
docker cp "$tmp/guest/etc/hostname" "$container_id:/etc/hostname"
docker cp "$tmp/guest/etc/resolv.conf" "$container_id:/etc/resolv.conf"
docker cp "$tmp/guest/etc/machine-id" "$container_id:/etc/machine-id"
docker export --output "$tmp/rootfs.tar" "$container_id"

nix_store_path=$(nix build --no-link --print-out-paths github:NixOS/nixpkgs/23bf3288d87fd6d46b0f2ef6e7050b770839f5d6#erofs-utils^out)
mkfs="$nix_store_path/bin/mkfs.erofs"
fsck="$nix_store_path/bin/fsck.erofs"
version=$("$mkfs" -V)
[[ "$version" == *"1.9.4"* ]] || { printf 'Expected erofs-utils 1.9.4, found %s\n' "$version" >&2; exit 1; }

"$mkfs" --quiet -C65536 -zzstd,level=15 -T 1798761600 -L kwroot -U "$uuid" --tar=f \
  "$tmp/ubuntu.erofs" "$tmp/rootfs.tar"
"$fsck" "$tmp/ubuntu.erofs"
mkdir "$tmp/extracted"
"$fsck" --extract="$tmp/extracted" --no-preserve "$tmp/ubuntu.erofs"
cmp "$init" "$tmp/extracted/usr/local/sbin/kw-init"
[[ "$(<"$tmp/extracted/usr/lib/kw-distro")" == ubuntu ]]
[[ "$(<"$tmp/extracted/usr/lib/kw-image")" == "$image_id" ]]
[[ -x "$tmp/extracted/bin/bash" ]] || { printf 'Ubuntu guest is missing bash\n' >&2; exit 1; }
for bin in git rg jq python3; do
  [[ -x "$tmp/extracted/usr/bin/$bin" ]] || { printf 'Missing development tool %s\n' "$bin" >&2; exit 1; }
done
cmp "$tmp/guest/etc/hosts" "$tmp/extracted/etc/hosts"
cmp "$tmp/guest/etc/hostname" "$tmp/extracted/etc/hostname"
[[ ! -s "$tmp/extracted/etc/resolv.conf" && ! -s "$tmp/extracted/etc/machine-id" ]] || {
  printf 'Ubuntu guest contains non-empty host or network configuration\n' >&2
  exit 1
}

mv -f "$tmp/ubuntu.erofs" "$output"
printf 'Built %s\nimage %s\nsha256 ' "$output" "$image_id"
shasum -a 256 "$output" | awk '{print $1}'
