import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, mkdir, open, rename, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { packImage } from "../pack.mjs";
import spec from "./release.json" with { type: "json" };

const dir = fileURLToPath(new URL("../../.cache/opencode/", import.meta.url));
const archive = dir + "v" + spec.version + ".tgz";

async function verify(path) {
  const info = await lstat(path);
  if (!info.isFile() || info.size !== spec.bytes) throw new Error("Invalid OpenCode package");
  const hash = createHash("sha512");
  for await (const block of createReadStream(path)) hash.update(block);
  if ("sha512-" + hash.digest("base64") !== spec.integrity) throw new Error("OpenCode integrity check failed");
}

await mkdir(dir, { recursive: true });
if (!(await lstat(dir.slice(0, -1))).isDirectory()) throw new Error("Invalid OpenCode cache");
try {
  await verify(archive);
} catch (error) {
  if (error.code !== "ENOENT") throw error;
  const url = "https://registry.npmjs.org/@opencode/cli-linux-arm64/-/cli-linux-arm64-" + spec.version + ".tgz";
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(180000) });
  if (!response.ok || !response.body) throw new Error("OpenCode download failed: " + response.status);
  const temporary = dir + randomUUID();
  const out = await open(temporary, "wx", 0o600);
  try {
    let size = 0;
    for await (const bytes of response.body) {
      size += bytes.length;
      if (size > spec.bytes) throw new Error("Oversized OpenCode archive");
      await out.writeFile(bytes);
    }
    await verify(temporary);
    await rename(temporary, archive);
  } finally {
    await out.close();
    await rm(temporary, { force: true });
  }
}

// Keep the compressed package separate. Only an authorised run extracts it, inside the guest.
const manifest = await packImage(archive, {
  label: "OpenCode",
  expected: spec.sha256,
  manifestPath: dir + "manifest.json",
});
console.log("Verified OpenCode " + spec.version + " · " + manifest.digests.length / 64 + " static chunks.");
