# Ubuntu development images

The default `bash scripts/ubuntu/build.sh` uses `packages.lock` and the original
`kw-init`. Run `bash scripts/ubuntu/build.sh agent` from the repository root for
`.cache/agent/agent.erofs`. Both use the pinned Ubuntu 26.04 ARM64 container
and erofs-utils 1.9.4 from Nix. Set `EROFS_UTILS` to an existing store output
containing the same tools under `bin/` for an offline build with a warm cache.

The agent selection follows the [t3os base packages](https://github.com/pingdotgg/t3os/blob/d40d76f0d684dceb67251a382da00bfffab57d78/stick/root/usr/local/lib/t3os/packages.sh)
by T3 Tools Inc. See [the upstream MIT licence](t3os.LICENSE). Ubuntu packages
retain their own licences under `/usr/share/doc`. The offline profile omits
desktop, hardware and remote services. It uses GCC, libc headers, Make, diff
and patch for C, plus the official Node.js build pinned in `node.json` for
local JavaScript. Ubuntu's own build starts far more slowly because it omits
Node's start-up snapshot and code cache. It omits G++, npm and pip.
Use `node --jitless app.js` where executable memory is limited. This disables
WebAssembly. The aliases `cc` and `fd` point to GCC and fdfind respectively.

## Reproduce the complete agent lock

Run this in the repository root. Mount your system CA bundle read-only. Set
`ca_file` to its path if it differs from the macOS or Debian default. The
resolver replaces APT sources **inside the disposable container only**.

```sh
mkdir -p .cache/agent
ca_file=/etc/ssl/cert.pem
if [ ! -s "$ca_file" ]; then ca_file=/etc/ssl/certs/ca-certificates.crt; fi
docker run --rm --platform linux/arm64 -i \
  --mount "type=bind,src=$ca_file,dst=/tmp/ubuntu-root.pem,readonly" \
  ubuntu@sha256:342e1ed93443c2aa3cc044a6aea80973526c163f0944115564890a18de7d2ace \
  bash < scripts/devkit/resolve-agent.sh > .cache/agent/regenerated.lock
cmp scripts/devkit/agent.lock .cache/agent/regenerated.lock
node scripts/fetch-devkit.mjs agent
```

APT resolves the explicit roots in the script against the 20261227T000000Z
snapshot, excluding recommendations. It checks TLS certificates, Ubuntu
archive signatures and index hashes. The resolver permits expired indices
for the pinned historical snapshot. The downloader checks byte counts and
SHA-256 before caching. Each tab-separated row records package, version,
architecture, bytes, SHA-256, URL and cache filename. Packages already
satisfied by the pinned base are absent from the lock.

The offline build checks the package metadata and extracts payloads without
executing maintainer scripts or registering packages with dpkg. It exercises
the tools in a disposable ARM64 container and verifies the packed filesystem
with fsck and dump.erofs. These tests do not exercise the browser kernel.
