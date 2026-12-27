#!/bin/sh
set -eu

[ "$(cat /usr/lib/kw-distro)" = ubuntu ]
mkdir -p /usr/local/lib/unt3os
/run/kw-lower/bin/busybox ip link set lo up

# t3os uses these limits for repositories with many files and language servers.
echo 524288 > /proc/sys/fs/inotify/max_user_watches
echo 1024 > /proc/sys/fs/inotify/max_user_instances
echo 1048576 > /proc/sys/vm/max_map_count
