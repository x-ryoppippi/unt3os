import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const dist = resolve(root, "dist");
async function required(path, description) {
  try {
    return await readFile(resolve(root, path), "utf8");
  } catch (cause) {
    throw new Error("Cannot read " + description + " at " + path + ". Run the production build first.", { cause });
  }
}
async function metadata(name) {
  return JSON.parse(await required("node_modules/" + name + "/package.json", name + " package metadata"));
}
function section(title, content) {
  return "\n" + "=".repeat(72) + "\n" + title + "\n" + "=".repeat(72) + "\n\n" + content.trim() + "\n";
}

const app = JSON.parse(await required("package.json", "project metadata"));
const vite = await metadata("vite");
const unkernel = await metadata("unkernel");
const geist = await metadata("@fontsource-variable/geist");
const mono = await metadata("@fontsource-variable/jetbrains-mono");
const bundleLicences = await required("dist/.vite/license.md", "Vite bundled dependency licences");
const upstreamNotices = await required("node_modules/unkernel/THIRD-PARTY.md", "Unkernel third-party notices");
const unkernelGpl = await required("node_modules/unkernel/LICENSE", "Unkernel GPL licence text");
const unkernelMit = await required("node_modules/unkernel/LICENSE-MIT", "Unkernel MIT licence text");
const geistLicense = await required("node_modules/@fontsource-variable/geist/LICENSE", "Geist font licence text");
const monoLicense = await required("node_modules/@fontsource-variable/jetbrains-mono/LICENSE", "JetBrains Mono font licence text");
const buildScript = await required("scripts/ubuntu/build.sh", "Ubuntu guest build inputs");
const devkit = await required("scripts/devkit/packages.lock", "Ubuntu development package lock");
const agentPackages = await required("scripts/devkit/agent.lock", "Agent PC package lock");
const t3Licence = await required("scripts/devkit/t3os.LICENSE", "t3os licence");
const opencode = JSON.parse(await required("scripts/opencode/release.json", "OpenCode release"));
const opencodeLicence = await required("scripts/opencode/LICENSE", "OpenCode licence");
const ubuntuImage = buildScript.match(/readonly image='([^']+)'/)?.[1];
if (!ubuntuImage || !/^ubuntu@sha256:[a-f0-9]{64}$/u.test(ubuntuImage)) {
  throw new Error("Ubuntu guest build must use a digest-pinned Docker image.");
}

const sections = [
  "Third-party notices for " + app.name + "\n\n" +
    "Generated from installed package licence files, the Vite bundle report and Unkernel's published notices. Do not edit dist/notices.txt directly. See THIRD-PARTY.md in the source repository for context.",
  section("Bundled JavaScript and CSS dependencies · Vite " + vite.version, bundleLicences),
  section("Unkernel " + unkernel.version + " · licences declared by package",
    "Source: " + unkernel.repository.url.replace(/^git\+/u, "").replace(/\.git$/u, "") + "\n\n" +
    "The compiled Unkernel browser runtime includes Linux and BusyBox. The SDK and page are MIT-licensed. The complete upstream component inventory follows.\n\n" +
    upstreamNotices + "\n\nGPL-2.0 licence text\n\n" + unkernelGpl + "\n\nMIT licence text\n\n" + unkernelMit),
  section(geist.name + " " + geist.version + " · " + geist.license,
    "Copyright 2024 The Geist Project Authors (https://github.com/vercel/geist-font)\n\n" + geistLicense),
  section(mono.name + " " + mono.version + " · " + mono.license,
    "Copyright 2020 The JetBrains Mono Project Authors (https://github.com/JetBrains/JetBrainsMono)\n\n" + monoLicense),
  section("Ubuntu guest image",
    "The guest root filesystem is derived from the ARM64 Ubuntu Docker Official Image pinned in scripts/ubuntu/build.sh:\n\n" +
    ubuntuImage + "\n\nImage project: https://hub.docker.com/_/ubuntu\n\n" +
    "The Ubuntu base and its installed packages retain their respective upstream licences. This notice does not enumerate package-level licence texts from that root filesystem."),
  section("Additional Ubuntu development packages",
    "Package, version, architecture, bytes, SHA-256, Ubuntu snapshot URL and archive name.\n\n" + devkit),
  section("Agent PC development packages", agentPackages),
  section(opencode.name + " " + opencode.version, "Source: https://github.com/anomalyco/opencode/tree/v" +
    opencode.version + "\n\n" + opencodeLicence),
  section("t3os package selection", "Source: https://github.com/pingdotgg/t3os/tree/d40d76f0d684dceb67251a382da00bfffab57d78\n\n" + t3Licence),
  section("Project guest init adaptation",
    "scripts/ubuntu/kw-init adapts the Unkernel Debian guest init at https://github.com/pithings/unkernel/blob/v0.3.0-261211-8c60aa6/guest/distro/debian/rootfs/usr/local/sbin/kw-init. The upstream file identifies Copyright (C) 2026 Pooya Parsa and SPDX-License-Identifier: GPL-2.0-or-later. See the GPL-2.0 text above and the pinned source for its licence header."),
  section("Prototype distribution status",
    "This repository is currently a private prototype. Before a public release, verify and include any required package-level notices for the Ubuntu root filesystem, confirm all application source licences, and review the complete set of files served from the static output."),
];
const body = sections.join("\n");
await mkdir(dirname(resolve(dist, "notices.txt")), { recursive: true });
await writeFile(resolve(dist, "notices.txt"), body, { encoding: "utf8", mode: 0o644 });
process.stdout.write("Wrote " + resolve(dist, "notices.txt") + "\n");
