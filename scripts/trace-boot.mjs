// Records the disk blocks a boot reads, so that the page can request them in parallel.
import { open, readFile, writeFile } from "node:fs/promises";
import { createKernel } from "unkernel/node";
import { DISK_BLOCK_SIZE } from "./pack.mjs";

const root = new URL("../", import.meta.url);
const text = path => readFile(new URL(path, root), "utf8");
const env = { PATH: "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin" };
const profiles = {
  ubuntu: {
    memoryMiB: 512,
    setup: "",
    files: {
      "/usr/local/bin/unt3os": "unt3os",
      "/workspace/AGENTS.md": "AGENTS.md",
      "/workspace/README.md": "README.md",
      "/workspace/hello.sh": "hello.sh",
      "/workspace/check.sh": "check.sh",
      "/workspace/report.sh": "report.sh",
    },
    shell: ["/bin/bash", ["-i"]],
  },
  agent: {
    memoryMiB: 1024,
    setup: await text("guest/agent-setup.sh"),
    files: {
      "/usr/local/bin/unt3os": "unt3os",
      "/workspace/AGENTS.md": "agent.md",
      "/usr/local/lib/unt3os/project.py": "project.py",
      "/usr/local/lib/unt3os/opencode.py": "opencode.py",
    },
    shell: ["/usr/bin/prlimit", ["--nofile=65536:1048576", "--", "/bin/bash", "-i"]],
  },
};

// What a first task is likely to need, in order.
const tools = {
  ubuntu: ["git --version", "python3 -c 'import json, pathlib, sys'", "jq --version", "rg --version"],
  agent: [
    "git init -q t; cd t; echo a > a; git add a; git -c user.name=a -c user.email=a@b commit -qm a; git diff HEAD; git status",
    "mktemp -d; python3 -I -c 'import argparse, io, json, os, pathlib, re, subprocess, tempfile, unittest, zipfile'",
    "node -e 0",
    "echo 'int main(void){return 0;}' > a.c; gcc a.c -o a",
    "rg --version; jq --version",
  ],
};

const lists = [];
for (const [name, profile] of Object.entries(profiles)) {
  const manifest = JSON.parse(await text(".cache/" + name + "/manifest.json"));
  const image = await open(new URL(".cache/" + name + "/" + name + ".erofs", root));
  // The SDK always starts by reading the head of the image.
  let blocks = new Set([0]);
  const boot = blocks;
  const distro = {
    size: manifest.size,
    readOnly: true,
    async read(offset, views) {
      for (const view of views) {
        const end = offset + view.length;
        for (let block = Math.floor(offset / DISK_BLOCK_SIZE); block * DISK_BLOCK_SIZE < end; block++) blocks.add(block);
        await image.read(view, 0, view.length, offset);
        offset = end;
      }
    },
    async write() { throw new Error("Read-only disk"); },
  };
  const vm = await createKernel({ distro, memoryMiB: profile.memoryMiB, net: null });
  try {
    const files = [];
    for (const [path, file] of Object.entries(profile.files)) files.push(path, await text("guest/" + file));
    const ready = await vm.exec("/bin/sh", ["-ec", await text("guest/seed.sh"), "seed", profile.setup, ...files], { user: "root", cwd: "/", env });
    if (ready.exitCode !== 0) throw new Error(ready.stderr);
    const [file, args] = profile.shell;
    const pty = await vm.spawn(file, args, {
      user: "root", cwd: "/workspace", cols: 80, rows: 24,
      env: { ...env, force_color_prompt: "yes", TERM: "xterm-256color" },
    });
    let screen = "";
    const decoder = new TextDecoder();
    for await (const bytes of pty.output) {
      screen += decoder.decode(bytes, { stream: true });
      if (screen.includes("/workspace")) break;
    }
    blocks = new Set();
    for (const script of tools[name]) {
      const result = await vm.exec("/bin/bash", ["-c", script], { user: "root", cwd: "/tmp", env });
      if (result.exitCode !== 0) throw new Error(result.stderr);
    }
  } finally {
    await vm.stop();
    await image.close();
  }
  lists.push(`  "${name}": ${JSON.stringify({ sha256: manifest.sha256, blocks: [...boot], tools: [...blocks].filter(block => !boot.has(block)) })}`);
  process.stdout.write(name + ": " + boot.size + " boot blocks, " + blocks.size + " tool blocks\n");
}
await writeFile(new URL("src/bootBlocks.json", root), "{\n" + lists.join(",\n") + "\n}\n");
process.exit(0);
