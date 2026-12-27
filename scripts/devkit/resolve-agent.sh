#!/bin/bash
set -euo pipefail
export LC_ALL=C
snapshot=https://snapshot.ubuntu.com/ubuntu/20261227T000000Z
cat >/etc/apt/sources.list.d/ubuntu.sources <<EOF
Types: deb
URIs: $snapshot/
Suites: resolute resolute-updates resolute-security
Components: main universe
Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg
Check-Valid-Until: no
EOF
# The minimal base lacks CA certificates. APT verifies the signed indices with Ubuntu's keyring.
apt-get -o Acquire::https::Verify-Peer=false -o Acquire::Languages=none update --error-on=any >&2
apt-get --print-uris --yes --no-install-recommends -o Acquire::ForceHash=sha256 install \
  git jq ripgrep python3 curl wget fd-find tmux unzip sqlite3 python-is-python3 \
  gcc libc6-dev make patch diffutils nodejs file bc time hyperfine |
awk -F ' ' '/^\047https:/ {
  split($2, fields, "_")
  gsub(/%3a/, ":", fields[2])
  sub(/\.deb$/, "", fields[3])
  sub(/^SHA256:/, "", $4)
  gsub(/\047/, "", $1)
  if (length($4) != 64) exit 1
  print fields[1], fields[2], fields[3], $3, $4, $1, $2
}' OFS='\t' | sort
