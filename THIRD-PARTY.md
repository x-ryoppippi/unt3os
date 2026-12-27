# Third-party software

unt3os is a private browser-workbench prototype inspired by t3os. It boots a pinned Ubuntu ARM64 root filesystem in Unkernel and can run a separately packaged Alpine guest image. The application also bundles the Unkernel WebAssembly runtime, bundled JavaScript and CSS dependencies, and two self-hosted fonts.

A production build generates dist/notices.txt. It incorporates the dependency licence report emitted by Vite, the licences distributed with the installed Unkernel package, its upstream third-party notices, both font licence files, and source pointers for the guest images and init adaptation. The notice build fails when any of its required source files is absent.

## Unkernel

- The web SDK is distributed under MIT. The package supplies LICENSE-MIT.
- The compiled Linux WebAssembly runtime includes GPL-licensed Linux and BusyBox. The package supplies the GPL text as LICENSE.
- The package's full upstream component inventory is preserved from its [THIRD-PARTY.md](https://github.com/pithings/unkernel/blob/v0.3.0-261211-8c60aa6/THIRD-PARTY.md).
- This project adapts the upstream Debian guest init, identified as Copyright (C) 2026 Pooya Parsa and GPL-2.0-or-later. The pinned source is [kw-init](https://github.com/pithings/unkernel/blob/v0.3.0-261211-8c60aa6/guest/distro/debian/rootfs/usr/local/sbin/kw-init).

## Guest images

- Ubuntu is built from the ARM64 Ubuntu Docker Official Image pinned by digest in scripts/ubuntu/build.sh. See the [Ubuntu image project](https://hub.docker.com/_/ubuntu). Packages in the root filesystem retain their respective distribution licences.
- The [development package lock](scripts/devkit/packages.lock) records the versions, architectures, sizes, checksums, snapshot URLs and archive names for the additional Ubuntu tools and libraries. Their package copyright files remain in the guest under `/usr/share/doc`.
- Alpine is the verified alpine.erofs asset from the [Unkernel v0.3.0-261211-8c60aa6 release](https://github.com/pithings/unkernel/releases/tag/v0.3.0-261211-8c60aa6). Alpine packages retain their respective distribution licences.
- The Ubuntu and Alpine image notes identify their sources. They do not list or reproduce the package-level licence files inside either image.

## Bundled UI

Vite's build.license output provides the licences for bundled dependencies. The build appends that report to the runtime notice. Geist Variable and JetBrains Mono Variable are distributed by Fontsource under SIL Open Font License 1.1. Their copyright lines and licence texts are included separately in dist/notices.txt.

## Before a public release

This prototype does not yet have a project-wide source licence declaration. Before publishing or redistributing its static output, confirm the intended source licence and review the complete transitive package inventory for both Linux guest images. Add or link any package notices those images require. The generated file is a starting inventory of the included UI, fonts, Unkernel runtime, image sources and init adaptation.
