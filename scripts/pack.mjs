import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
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
  const temporary = join(dirname(path), `.ubuntu.${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, `${JSON.stringify(manifest, null, 2)}\n`, { flag: "wx", mode: 0o644 });
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

export async function packImage(inputPath, { outputDir = DEFAULT_OUTPUT_DIR, manifestPath = join(outputDir, "ubuntu.json") } = {}) {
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

  await writeManifest(manifestFile, manifest);
  return manifest;
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : "";
const thisPath = fileURLToPath(import.meta.url);
if (invokedPath === thisPath) {
  const input = process.argv[2] ?? DEFAULT_INPUT;
  const manifest = await packImage(input, { manifestPath: ".cache/ubuntu/manifest.json" });
  if (input === DEFAULT_INPUT && manifest.sha256 !== "45c4036e2b18e37ea767b178f712cfeb1a81d2ed8ed45ee8f0e9daaa3480fc9e") {
    throw new Error("Unexpected Ubuntu digest " + manifest.sha256 + ". Rebuild with pnpm image and verify build inputs.");
  }
  process.stdout.write(`Packed ${manifest.size} bytes into ${manifest.chunks.length} chunks\n`);
  process.stdout.write(`${manifest.sha256}\n`);
}
