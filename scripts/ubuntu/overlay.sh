#!/usr/bin/env bash
set -euo pipefail

export LC_ALL=C
umask 022

mkdir -p /out/rootfs/etc /out/rootfs/usr/lib /out/rootfs/usr/local/sbin
install -m 0755 /build/kw-init /out/rootfs/usr/local/sbin/kw-init
printf 'ubuntu\n' > /out/rootfs/usr/lib/kw-distro
printf '%s\n' "$1" > /out/rootfs/usr/lib/kw-image
printf '127.0.0.1 localhost\n::1 localhost ip6-localhost ip6-loopback\n' > /out/rootfs/etc/hosts
printf 'unt3os\n' > /out/rootfs/etc/hostname
: > /out/rootfs/etc/resolv.conf
: > /out/rootfs/etc/machine-id

while IFS=$'\t' read -r package version architecture size expected_sha256 url filename; do
  test -n "$package"
  deb="/debs/$filename"
  test -f "$deb" && test ! -L "$deb" || exit 1
  test "$(dpkg-deb -f "$deb" Package)" = "$package"
  test "$(dpkg-deb -f "$deb" Version)" = "$version"
  test "$(dpkg-deb -f "$deb" Architecture)" = "$architecture"
  test "$(stat -c %s "$deb")" = "$size"
  actual_sha256=$(sha256sum "$deb")
  actual_sha256=${actual_sha256%% *}
  test "$actual_sha256" = "$expected_sha256"
  dpkg-deb -x "$deb" /out/rootfs
  dpkg-deb -x "$deb" /
done < "/lock/$2"

# dpkg would compile the standard library in a postinst, which extraction skips.
# Unchecked hashes keep the files valid under the image's fixed timestamps.
PYTHONHASHSEED=0 python3 -m compileall -q -j 1 --invalidation-mode unchecked-hash \
  -s /out/rootfs /out/rootfs/usr/lib/python3*/ >&2
test -n "$(find /out/rootfs/usr/lib -path '*/python3*/__pycache__/argparse.*.pyc')"

git --version >&2
rg --version | head -n 1 >&2
jq --version >&2
python3 -c 'import json, pathlib, sqlite3, ssl, sys, urllib.request; print("python", sys.version.split()[0], "stdlib OK")' >&2

test_dir=$(mktemp -d)
trap 'rm -rf "$test_dir"' EXIT
printf 'needle\n' > "$test_dir/source.txt"
rg -q '^needle$' "$test_dir/source.txt"
test "$(jq -r '.name' <<<'{"name":"unt3os"}')" = unt3os
git -C "$test_dir" init -q
git -C "$test_dir" add source.txt
git -C "$test_dir" -c user.name=unt3os -c user.email=unt3os@invalid commit -qm tool-check
test "$(git -C "$test_dir" log -1 --format=%s)" = tool-check
test -z "$(git -C "$test_dir" status --porcelain)"

if [[ "$2" == agent.lock ]]; then
  # Ubuntu builds Node without its start-up snapshot and code cache, so every launch compiles Node's own library.
  test ! -L /debs/node-linux-arm64.tar.gz
  echo "$(jq -r .sha256 /lock/node.json)  /debs/node-linux-arm64.tar.gz" | sha256sum --check --status
  prefix=node-v$(jq -r .version /lock/node.json)-linux-arm64
  tar -xzf /debs/node-linux-arm64.tar.gz -C "$test_dir" "$prefix/bin/node" "$prefix/LICENSE"
  for root in /out/rootfs ''; do
    install -m 0755 "$test_dir/$prefix/bin/node" "$root/usr/bin/node"
    install -D -m 0644 "$test_dir/$prefix/LICENSE" "$root/usr/share/doc/nodejs/copyright"
    ln -s node "$root/usr/bin/nodejs"
  done
  for root in /out/rootfs ''; do
    ln -s fdfind "$root/usr/bin/fd"
    ln -s gcc "$root/usr/bin/cc"
  done
  (cd "$test_dir" && bash /build/check-agent.sh) >&2
fi

tar --sort=name --mtime='@0' --owner=0 --group=0 --numeric-owner -C /out/rootfs -cf - .
