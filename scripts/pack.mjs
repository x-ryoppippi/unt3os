import pins from "./images.json" with { type: "json" };
import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const CHUNK_SIZE = 4 * 1024 * 1024;

const DEFAULT_INPUT = ".cache/ubuntu/ubuntu.erofs";
const DEFAULT_OUTPUT_DIR = ".cache/images";

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

async function writeChunk(outputDir, bytes) {
  const digest = sha256(bytes);
  const path = join(outputDir, `${digest}.bin`);

  try {
    const existing = await readFile(path);
    if (existing.byteLength !== bytes.byteLength || sha256(existing) !== digest) {
      throw new Error(`Invalid cached Ubuntu image chunk at ${path}. Remove that generated file and run the packer again.`);
    }
    return { sha256: digest, size: bytes.byteLength };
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

  return { sha256: digest, size: bytes.byteLength };
}

async function writeManifest(path, manifest) {
  await mkdir(dirname(path), { recursive: true });
  const contents = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`);
  try {
    const current = await lstat(path);
    if (!current.isFile()) throw new Error("Expected a regular Ubuntu manifest file: " + path);
    // Vite watches this import. Replacing it would restart running workspaces even for an identical image.
    if (current.size === contents.length && contents.equals(await readFile(path))) return;
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }

  const temporary = join(dirname(path), `.ubuntu.${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, contents, { flag: "wx", mode: 0o644 });
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

export async function packImage(inputPath, { expected, outputDir = DEFAULT_OUTPUT_DIR, manifestPath = join(outputDir, "ubuntu.json") } = {}) {
  const input = resolve(inputPath);
  const output = resolve(outputDir);
  const manifestFile = resolve(manifestPath);
  const source = await stat(input);
  if (!source.isFile() || source.size === 0) throw new Error(`Ubuntu image must be a non-empty regular file: ${input}`);

  await mkdir(output, { recursive: true });

  const imageHash = createHash("sha256");
  const chunks = [];
  let imageSize = 0;
  let buffer = Buffer.alloc(CHUNK_SIZE);
  let filled = 0;

  for await (const sourceBytes of createReadStream(input)) {
    imageHash.update(sourceBytes);
    imageSize += sourceBytes.byteLength;
    let cursor = 0;

    while (cursor < sourceBytes.byteLength) {
      const copied = Math.min(CHUNK_SIZE - filled, sourceBytes.byteLength - cursor);
      sourceBytes.copy(buffer, filled, cursor, cursor + copied);
      cursor += copied;
      filled += copied;

      if (filled === CHUNK_SIZE) {
        chunks.push(await writeChunk(output, buffer));
        buffer = Buffer.alloc(CHUNK_SIZE);
        filled = 0;
      }
    }
  }

  if (filled > 0) chunks.push(await writeChunk(output, buffer.subarray(0, filled)));

  const digest = imageHash.digest("hex");
  const manifest = {
    sha256: digest,
    size: imageSize,
    chunkSize: CHUNK_SIZE,
    chunks,
  };

  if (expected && digest !== expected) {
    throw new Error("Unexpected Ubuntu digest " + digest + ". Rebuild with pnpm image and verify build inputs.");
  }
  await writeManifest(manifestFile, manifest);
  return manifest;
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : "";
const thisPath = fileURLToPath(import.meta.url);
if (invokedPath === thisPath) {
  const manifest = await packImage(DEFAULT_INPUT, { expected: pins.ubuntu.sha256, manifestPath: ".cache/ubuntu/manifest.json" });
  process.stdout.write(`Packed ${manifest.size} bytes into ${manifest.chunks.length} chunks\n`);
  process.stdout.write(`${manifest.sha256}\n`);
}
