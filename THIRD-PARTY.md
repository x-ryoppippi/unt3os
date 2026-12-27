# Third-party software

unt3os is a private browser-workbench prototype inspired by t3os. It boots a pinned Ubuntu ARM64 root filesystem in Unkernel. The application also bundles the Unkernel WebAssembly runtime, bundled JavaScript and CSS dependencies, and two self-hosted fonts.

A production build generates dist/notices.txt. It incorporates the dependency licence report emitted by Vite, the licences distributed with the installed Unkernel package, its upstream third-party notices, both font licence files, and source pointers for the guest image and init adaptation. The notice build fails when any of its required source files is absent.

## Unkernel

- The web SDK is distributed under MIT. The package supplies LICENSE-MIT.
- The compiled Linux WebAssembly runtime includes GPL-licensed Linux and BusyBox. The package supplies the GPL text as LICENSE.
- The package's full upstream component inventory is preserved from its [THIRD-PARTY.md](https://github.com/pithings/unkernel/blob/v0.3.0-261211-8c60aa6/THIRD-PARTY.md).
- This project adapts the upstream Debian guest init, identified as Copyright (C) 2026 Pooya Parsa and GPL-2.0-or-later. The pinned source is [kw-init](https://github.com/pithings/unkernel/blob/v0.3.0-261211-8c60aa6/guest/distro/debian/rootfs/usr/local/sbin/kw-init).

## Guest image

- Ubuntu is built from the ARM64 Ubuntu Docker Official Image pinned by digest in scripts/ubuntu/build.sh. See the [Ubuntu image project](https://hub.docker.com/_/ubuntu). Packages in the root filesystem retain their respective distribution licences.
- The [development package lock](scripts/devkit/packages.lock) records the versions, architectures, sizes, checksums, snapshot URLs and archive names for the additional Ubuntu tools and libraries. Their package copyright files remain in the guest under `/usr/share/doc`.
- The Ubuntu image note identifies its source. It does not list or reproduce the package-level licence files inside the image.

## Bundled UI

The code editors use [Pierre Highlights](https://diffs.com/highlights) under Apache-2.0. The app bundles the selected WebAssembly lexers with the highlighting module. Its licence is included in the Vite report.

Vite's build.license output provides the licences for bundled dependencies. The build appends that report to the runtime notice. Geist Variable and JetBrains Mono Variable are distributed by Fontsource under SIL Open Font License 1.1. Their copyright lines and licence texts are included separately in dist/notices.txt.

## Before a public release

This prototype does not yet have a project-wide source licence declaration. Before publishing or redistributing its static output, confirm the intended source licence and review the complete transitive package inventory for the Ubuntu guest image. Add or link any package notices that image requires. The generated file is a starting inventory of the included UI, fonts, Unkernel runtime, image source and init adaptation.
