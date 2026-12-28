# Arguments: a profile setup script (may be empty), then pairs of path and contents.
# Contents travel as arguments: uutils may return partial reads from a pipe.
mkdir -p /workspace /usr/local/bin
. /etc/os-release
[ "$ID $(uname -m)" = "ubuntu aarch64" ] || { echo "Unexpected Linux image: $ID $(uname -m)" >&2; exit 1; }
eval "$1"
shift
while [ "$#" -gt 0 ]; do
  printf %s "$2" > "$1"
  shift 2
done
chmod +x /usr/local/bin/unt3os
printf "%s · %s · %s" "$PRETTY_NAME" "$(uname -m)" "$(uname -r)"
