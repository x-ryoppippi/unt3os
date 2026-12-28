import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const profile = process.argv[2] ?? "ubuntu";
if (!["ubuntu", "agent"].includes(profile)) throw new Error("Unknown devkit profile");
const filename = profile === "agent" ? "agent.lock" : "packages.lock";
const lock = await readFile(new URL(`./devkit/${filename}`, import.meta.url), "utf8");
const cache = fileURLToPath(new URL("../.cache/devkit/debs/", import.meta.url));

const packages = lock.trim().split("\n").map(line => {
  const fields = line.split("\t");
  const [name, , arch, bytes, sha256, url, file] = fields;
  if (fields.length !== 7 || !["arm64", "all"].includes(arch) ||
    !/^[\w%+~.-]+\.deb$/.test(file) || !/^[a-f0-9]{64}$/.test(sha256) ||
    !/^\d{1,8}$/.test(bytes) || !/^https:\/\/snapshot\.ubuntu\.com\/ubuntu\/\d{8}T\d{6}Z\/pool\/[\w%+~./-]+\.deb$/.test(url)) {
    throw new Error("Invalid package lock entry for " + name);
  }
  return { name, size: Number(bytes), sha256, url, path: join(cache, file) };
});
if (profile === "agent") {
  const node = JSON.parse(await readFile(new URL("./devkit/node.json", import.meta.url), "utf8"));
  if (!/^\d+\.\d+\.\d+$/.test(node.version) || !Number.isSafeInteger(node.size) || !/^[a-f0-9]{64}$/.test(node.sha256) ||
    node.url !== `https://nodejs.org/dist/v${node.version}/node-v${node.version}-linux-arm64.tar.gz`) {
    throw new Error("Invalid Node.js pin");
  }
  packages.push({ name: "node", size: node.size, sha256: node.sha256, url: node.url, path: join(cache, "node-linux-arm64.tar.gz") });
}

function verify(pkg, bytes) {
  if (bytes.length !== pkg.size || createHash("sha256").update(bytes).digest("hex") !== pkg.sha256) {
    throw new Error("Size or digest mismatch for " + pkg.name);
  }
}

async function prepare(pkg) {
  try {
    const info = await lstat(pkg.path);
    if (!info.isFile() || info.size !== pkg.size) throw new Error("Invalid cached file for " + pkg.name);
    verify(pkg, await readFile(pkg.path));
    return;
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  const response = await fetch(pkg.url, { redirect: "error", signal: AbortSignal.timeout(90000) });
  if (!response.ok || !response.body) throw new Error("Download failed for " + pkg.name + " (HTTP " + response.status + ")");
  const bytes = Buffer.alloc(pkg.size);
  let offset = 0;
  for await (const chunk of response.body) {
    if (offset + chunk.length > bytes.length) throw new Error("Oversized download for " + pkg.name);
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  if (offset !== pkg.size) throw new Error("Truncated download for " + pkg.name);
  verify(pkg, bytes);
  const tmp = join(cache, "." + randomUUID() + ".tmp");
  try {
    await writeFile(tmp, bytes, { flag: "wx" });
    await rename(tmp, pkg.path);
  } finally {
    await rm(tmp, { force: true });
  }
}

await mkdir(cache, { recursive: true });
if (!(await lstat(cache)).isDirectory()) throw new Error("Invalid package cache directory.");
for (let i = 0; i < packages.length; i += 5) {
  await Promise.all(packages.slice(i, i + 5).map(prepare));
}
console.log("Verified " + packages.length + " development packages.");
