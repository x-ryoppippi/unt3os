#!/usr/bin/env bash
set -euo pipefail

export LC_ALL=C

mkdir -p /out/rootfs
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
done < /lock/packages.lock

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

tar --sort=name --mtime='@0' --owner=0 --group=0 --numeric-owner -C /out/rootfs -cf - .
