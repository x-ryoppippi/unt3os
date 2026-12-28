# Third-party software

unt3os is released under the [MIT licence](LICENSE). The components below keep their own licences. The production build generates `dist/notices.txt` from the Vite report, installed licences, upstream notices and pinned guest inputs. It covers both guest profiles and the separately served OpenCode archive.

## Unkernel

- The web SDK is distributed under MIT. The package supplies LICENSE-MIT.
- The compiled Linux WebAssembly runtime includes GPL-licensed Linux and BusyBox. The package supplies the GPL text as LICENSE.
- The package's full upstream component inventory is preserved from its [THIRD-PARTY.md](https://github.com/pithings/unkernel/blob/v0.3.0-261211-8c60aa6/THIRD-PARTY.md).
- This project adapts the upstream Debian guest init, identified as Copyright (C) 2026 Pooya Parsa and GPL-2.0-or-later. The pinned source is [kw-init](https://github.com/pithings/unkernel/blob/v0.3.0-261211-8c60aa6/guest/distro/debian/rootfs/usr/local/sbin/kw-init).

## Ubuntu guests

Both profiles use the Ubuntu 26.04 ARM64 [Docker Official Image](https://hub.docker.com/_/ubuntu) pinned by digest in [build.sh](scripts/ubuntu/build.sh). [images.json](scripts/images.json) pins each finished EROFS image by SHA-256.

- [Ubuntu](scripts/devkit/packages.lock) adds Git, ripgrep, jq and Python 3.
- [Agent](scripts/devkit/agent.lock) uses its own complete set of additions, including GCC, libc headers, Make and SQLite, plus the official [Node.js](scripts/devkit/node.json) binary under its own licence. The tool selection follows [t3os packages.sh](https://github.com/pingdotgg/t3os/blob/d40d76f0d684dceb67251a382da00bfffab57d78/stick/root/usr/local/lib/t3os/packages.sh) ([MIT](scripts/devkit/t3os.LICENSE)). Each Ubuntu package retains its own licence.

The locks identify binary archives from the [Ubuntu snapshot](https://snapshot.ubuntu.com/ubuntu/20261227T000000Z/). The [builder](scripts/ubuntu/overlay.sh) extracts them without registering them with dpkg. Check both the base package database and the relevant lock, then inspect `/usr/share/doc/<package>/copyright`. For additions, enable matching `deb-src` entries for the [snapshot suites and components](scripts/devkit/resolve-agent.sh), update the indices and run `apt source <source-package>=<source-version>` using the binary metadata. Match base packages separately against the Ubuntu archive.

## Optional OpenCode CLI

The build serves [@opencode/cli-linux-arm64 2.6.7](https://registry.npmjs.org/@opencode/cli-linux-arm64/-/cli-linux-arm64-2.6.7.tgz) separately from both images. [release.json](scripts/opencode/release.json) pins the npm archive size, SHA-512 integrity, archive SHA-256 and executable SHA-256. The [guest runner](guest/opencode.py) extracts and checks `package/bin/opencode` on demand.

[Upstream v2.6.7](https://github.com/anomalyco/opencode/tree/e78283a2217c8c7501c5b45a4687ab1781f8e8c2) supplies the [MIT licence](scripts/opencode/LICENSE). The npm archive contains only the executable and package metadata. The tag identifies release source, without establishing a reproducible binary or covering every embedded dependency.

## Bundled UI

The code editors use [Pierre Highlights](https://diffs.com/highlights) under Apache-2.0. Each WebAssembly lexer ships as a separate static asset. The Vite report includes the licence.

Vite's build.license output provides the licences for bundled dependencies. The build appends that report to the runtime notice. Geist Variable and JetBrains Mono Variable are distributed by Fontsource under SIL Open Font License 1.1. Their copyright lines and licence texts are included separately in dist/notices.txt.

## Before redistribution

Inventory all served assets, including both Ubuntu images, Unkernel and the optional CLI. Check embedded dependencies and package notices, and collect any required corresponding source, patches and build instructions. The generated inventory does not complete those checks.
