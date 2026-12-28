import { open, stat } from "node:fs/promises";
import { basename, dirname } from "node:path";
import { createKernel } from "unkernel/node";

const env = { PATH: "/usr/local/bin:/usr/bin:/bin", PYTHONDONTWRITEBYTECODE: "1" };
const tasks = {
  "git status": "test -d g || git init -q g; cd g; git status",
  "python3 -c 1": "python3 -c 1",
  "python3 imports": "python3 -c 'import argparse, json, pathlib, subprocess, unittest'",
  "node -e 0": "node -e 0",
  "gcc hello": "printf 'int main(void){return 0;}' > a.c; gcc a.c -o a; ./a",
};
const rounds = 7;
const ms = value => Math.round(value) + " ms";
const median = values => values.toSorted((a, b) => a - b)[values.length >> 1];

async function measure(path) {
  const { size } = await stat(path);
  const image = await open(path);
  let bytes = 0;
  const distro = {
    size,
    readOnly: true,
    async read(offset, views) {
      for (const view of views) {
        await image.read(view, 0, view.length, offset);
        offset += view.length;
        bytes += view.length;
      }
    },
    async write() { throw new Error("Read-only image"); },
  };
  const boots = [];
  let vm;
  for (let i = 0; i < 5; i++) {
    await vm?.stop();
    bytes = 0;
    const start = performance.now();
    vm = await createKernel({ distro, memoryMiB: 1024, log() {} });
    await vm.exec("/bin/bash", ["-ic", "true"], { user: "root", cwd: "/", env });
    boots.push(performance.now() - start);
  }
  const rows = [["Image", (size / 2 ** 20).toFixed(0) + " MiB", ""], ["Boot to Bash", ms(median(boots)), (bytes / 2 ** 20).toFixed(1) + " MiB"]];
  for (const [name, script] of Object.entries(tasks)) {
    const times = [];
    let first = 0;
    for (let i = 0; i < rounds; i++) {
      bytes = 0;
      const start = performance.now();
      const result = await vm.exec("/bin/bash", ["-c", script], { user: "root", cwd: "/tmp", env });
      if (result.exitCode) throw new Error(name + ": " + result.stderr);
      times.push(performance.now() - start);
      if (!i) first = bytes;
    }
    rows.push([name, ms(times[0]) + " first, " + ms(median(times.slice(1))) + " after", (first / 2 ** 20).toFixed(1) + " MiB"]);
  }
  await vm.stop();
  await image.close();
  return rows;
}

const paths = process.argv.slice(2);
if (!paths.length) throw new Error("Usage: node scripts/bench-guest.mjs IMAGE...");
for (const path of paths) {
  console.log("\n### " + basename(dirname(path)) + "\n\n| Task | Time | Read from disk |\n| --- | --- | --- |");
  for (const row of await measure(path)) console.log("| " + row.join(" | ") + " |");
}
process.exit(0);
