#!/usr/bin/env bash
set -euo pipefail

repo_root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
readonly image='ubuntu@sha256:342e1ed93443c2aa3cc044a6aea80973526c163f0944115564890a18de7d2ace'
readonly distro_version=26.04
profile=${1-ubuntu}
case "$profile" in
  ubuntu) lock=packages.lock ;;
  agent) lock=agent.lock ;;
  *) echo 'Usage: bash scripts/ubuntu/build.sh [ubuntu|agent]' >&2; exit 2 ;;
esac
readonly output_dir="$repo_root/.cache/$profile"
readonly output="$output_dir/$profile.erofs"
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

node "$repo_root/scripts/fetch-devkit.mjs" "$profile"
inputs=("$init" "$repo_root/scripts/ubuntu/overlay.sh" "$repo_root/scripts/ubuntu/order-tar.mjs"
  "$repo_root/scripts/ubuntu/first-files.txt" "$repo_root/scripts/devkit/$lock")
if [[ "$profile" == agent ]]; then
  inputs+=("$repo_root/scripts/ubuntu/check-agent.sh" "$repo_root/scripts/devkit/node.json")
fi
guest_digest=$(cat "${inputs[@]}" | shasum -a 256 | awk '{print $1}')
image_id="ubuntu-${distro_version}-${image_digest:0:16}${guest_digest:0:16}"
uuid=$(printf '%s' "$image_id" | shasum -a 256 | awk '{print substr($1, 1, 8) "-" substr($1, 9, 4) "-" substr($1, 13, 4) "-" substr($1, 17, 4) "-" substr($1, 21, 12)}')

container_id=$(docker create --platform linux/arm64 --name "$container_name" "$image")
docker run --rm --network none --platform linux/arm64 \
  --volume "$repo_root/scripts/ubuntu:/build:ro" \
  --volume "$repo_root/scripts/devkit:/lock:ro" \
  --volume "$repo_root/.cache/devkit/debs:/debs:ro" \
  "$image" /bin/bash /build/overlay.sh "$image_id" "$lock" | docker cp - "$container_id:/"
docker export --output "$tmp/exported.tar" "$container_id"
node "$repo_root/scripts/ubuntu/order-tar.mjs" "$tmp/exported.tar" "$repo_root/scripts/ubuntu/first-files.txt" "$tmp/rootfs.tar"
rm "$tmp/exported.tar"

nix_store_path=${EROFS_UTILS:-$(nix build --no-link --print-out-paths github:NixOS/nixpkgs/23bf3288d87fd6d46b0f2ef6e7050b770839f5d6#erofs-utils^out)}
mkfs="$nix_store_path/bin/mkfs.erofs"
fsck="$nix_store_path/bin/fsck.erofs"
version=$("$mkfs" -V)
[[ "$version" == *"1.9.4"* ]] || { printf 'Expected erofs-utils 1.9.4, found %s\n' "$version" >&2; exit 1; }

"$mkfs" --quiet -C65536 -zzstd,level=15 -T 1798761600 -L kwroot -U "$uuid" --tar=f \
  "$tmp/ubuntu.erofs" "$tmp/rootfs.tar"
"$fsck" "$tmp/ubuntu.erofs"
# Linux headers include distinct names that collide on case-insensitive hosts.
mkdir -p "$tmp/extracted/usr/local" "$tmp/extracted/usr/lib"
for dir in etc usr/bin usr/lib/cargo usr/local/sbin; do
  "$fsck" --extract="$tmp/extracted/$dir" --path="/$dir" --no-preserve "$tmp/ubuntu.erofs"
done
for file in kw-distro kw-image; do
  "$nix_store_path/bin/dump.erofs" --cat --path="/usr/lib/$file" "$tmp/ubuntu.erofs" > "$tmp/extracted/usr/lib/$file"
done
cmp "$init" "$tmp/extracted/usr/local/sbin/kw-init"
[[ "$(<"$tmp/extracted/usr/lib/kw-distro")" == ubuntu ]]
[[ "$(<"$tmp/extracted/usr/lib/kw-image")" == "$image_id" ]]
[[ -x "$tmp/extracted/usr/bin/bash" ]] || { printf 'Ubuntu guest is missing bash\n' >&2; exit 1; }
tools=(git rg jq python3)
if [[ "$profile" == agent ]]; then
  tools+=(python fd fdfind sqlite3 curl wget unzip tmux patch diff make gcc cc node file bc time hyperfine)
  "$nix_store_path/bin/dump.erofs" --path=/usr/include/stdio.h "$tmp/ubuntu.erofs" >/dev/null
fi
for bin in "${tools[@]}"; do
  [[ -x "$tmp/extracted/usr/bin/$bin" ]] || { printf 'Missing development tool %s\n' "$bin" >&2; exit 1; }
done
printf '127.0.0.1 localhost\n::1 localhost ip6-localhost ip6-loopback\n' | cmp - "$tmp/extracted/etc/hosts"
printf 'unt3os\n' | cmp - "$tmp/extracted/etc/hostname"
[[ ! -s "$tmp/extracted/etc/resolv.conf" && ! -s "$tmp/extracted/etc/machine-id" ]] || {
  printf 'Ubuntu guest contains non-empty host or network configuration\n' >&2
  exit 1
}

for file in usr/local/sbin/kw-init usr/lib/kw-distro usr/lib/kw-image etc/hosts etc/hostname etc/resolv.conf etc/machine-id; do
  mode=0644
  if [[ "$file" == usr/local/sbin/kw-init ]]; then mode=0755; fi
  "$nix_store_path/bin/dump.erofs" --path="/$file" "$tmp/ubuntu.erofs" |
    awk -v mode="$mode" '/^Uid:/ && $2 == 0 && $4 == 0 && substr($6, 1, 4) == mode { valid=1 } END { exit !valid }' || {
    printf 'Unexpected owner or mode for %s\n' "$file" >&2
    exit 1
  }
done

mv -f "$tmp/ubuntu.erofs" "$output"
printf 'Built %s\nimage %s\nsha256 ' "$output" "$image_id"
shasum -a 256 "$output" | awk '{print $1}'
