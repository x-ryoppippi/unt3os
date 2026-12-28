import pins from "./images.json" with { type: "json" };
import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, mkdir, realpath, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const CHUNK_SIZE = 4 * 1024 * 1024;
export const DISK_BLOCK_SIZE = 256 * 1024;

const DEFAULT_OUTPUT_DIR = ".cache/images";

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

async function writeChunk(outputDir, bytes, label) {
  const digest = sha256(bytes);
  const path = join(outputDir, `${digest}.bin`);

  try {
    if (!(await lstat(path)).isFile()) throw new Error("Expected a regular " + label + " image chunk: " + path);
    const existing = await readFile(path);
    if (existing.byteLength !== bytes.byteLength || sha256(existing) !== digest) {
      throw new Error(`Invalid cached ${label} image chunk at ${path}. Remove that generated file and run the packer again.`);
    }
    return digest;
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }

  const temporary = join(outputDir, `.${digest}.${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, bytes, { flag: "wx", mode: 0o644 });
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }

  return digest;
}

async function checkDirectory(path) {
  if (!(await lstat(path)).isDirectory()) throw new Error("Expected a regular directory: " + path);
}

async function writeManifest(path, manifest, label) {
  await mkdir(dirname(path), { recursive: true });
  await checkDirectory(dirname(path));
  const contents = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`);
  try {
    const current = await lstat(path);
    if (!current.isFile()) throw new Error("Expected a regular " + label + " manifest file: " + path);
    // Vite watches this import. Replacing it would restart running workspaces even for an identical image.
    if (current.size === contents.length && contents.equals(await readFile(path))) return;
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }

  const temporary = join(dirname(path), `.manifest.${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, contents, { flag: "wx", mode: 0o644 });
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

export async function packImage(inputPath, { label = "Ubuntu", expected, outputDir = DEFAULT_OUTPUT_DIR, manifestPath = join(outputDir, "ubuntu.json"), chunkSize = CHUNK_SIZE } = {}) {
  const input = resolve(inputPath);
  const output = resolve(outputDir);
  const manifestFile = resolve(manifestPath);
  const source = await lstat(input);
  if (!source.isFile() || source.size === 0) throw new Error(`${label} image must be a non-empty regular file: ${input}`);

  await mkdir(output, { recursive: true });
  await checkDirectory(output);

  const imageHash = createHash("sha256");
  const digests = [];
  let imageSize = 0;
  let buffer = Buffer.alloc(chunkSize);
  let filled = 0;

  for await (const sourceBytes of createReadStream(input)) {
    imageHash.update(sourceBytes);
    imageSize += sourceBytes.byteLength;
    let cursor = 0;

    while (cursor < sourceBytes.byteLength) {
      const copied = Math.min(chunkSize - filled, sourceBytes.byteLength - cursor);
      sourceBytes.copy(buffer, filled, cursor, cursor + copied);
      cursor += copied;
      filled += copied;

      if (filled === chunkSize) {
        digests.push(await writeChunk(output, buffer, label));
        buffer = Buffer.alloc(chunkSize);
        filled = 0;
      }
    }
  }

  if (filled > 0) digests.push(await writeChunk(output, buffer.subarray(0, filled), label));

  const digest = imageHash.digest("hex");
  const manifest = {
    sha256: digest,
    size: imageSize,
    chunkSize,
    digests: digests.join(""),
  };

  if (expected !== undefined && digest !== expected) {
    throw new Error("Unexpected " + label + " digest " + digest + ". Rebuild with pnpm image and verify build inputs.");
  }
  await writeManifest(manifestFile, manifest, label);
  return manifest;
}

if (process.argv[1] && await realpath(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await checkDirectory(".cache");
  for (const name of ["ubuntu", "agent"]) {
    const label = name === "ubuntu" ? "Ubuntu" : "Agent";
    const expected = pins[name]?.sha256;
    if (typeof expected !== "string" || !/^[a-f0-9]{64}$/.test(expected)) throw new Error("Invalid " + label + " pin");
    const directory = join(".cache", name);
    await checkDirectory(directory);
    const manifest = await packImage(join(directory, name + ".erofs"), {
      label,
      expected,
      chunkSize: DISK_BLOCK_SIZE,
      manifestPath: join(directory, "manifest.json"),
    });
    process.stdout.write(`Packed ${label}: ${manifest.size} bytes into ${manifest.digests.length / 64} chunks\n`);
    process.stdout.write(manifest.sha256 + "\n");
  }
}
