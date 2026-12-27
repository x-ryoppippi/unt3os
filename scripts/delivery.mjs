import pins from "./images.json" with { type: "json" };
import { createHash } from "node:crypto";
import { lstat, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const IMAGE_ORIGIN_ENV = "UNT3OS_IMAGE_ORIGIN";
const MANIFEST_PATH = [".cache", "ubuntu", "manifest.json"];
const IMAGE_DIRECTORY = [".cache", "images"];
export const PINNED_ALPINE = Object.freeze(pins.alpine);

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

export function imageOrigin(raw = process.env[IMAGE_ORIGIN_ENV]) {
  if (raw === undefined || raw === "") return "";
  if (typeof raw === "string" && /^https:\/\/[a-z0-9.-]+(?::[0-9]+)?\/?$/i.test(raw) && URL.canParse(raw)) {
    const url = new URL(raw);
    const valid = url.hostname.split(".").every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label));
    if (valid && url.hostname.length <= 253) return url.origin;
  }
  throw new Error(IMAGE_ORIGIN_ENV + " must be a bare HTTPS origin");
}

function validDigest(value) {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
}

function validateAlpine(alpine) {
  if (
    !alpine ||
    alpine.name !== PINNED_ALPINE.name ||
    !validDigest(alpine.sha256) ||
    !Number.isSafeInteger(alpine.size) ||
    alpine.size <= 0
  ) {
    throw new Error("Invalid pinned Alpine image metadata");
  }
  return alpine;
}

function validateManifest(manifest) {
  if (
    !manifest ||
    typeof manifest !== "object" ||
    !validDigest(manifest.sha256) ||
    !Number.isSafeInteger(manifest.size) ||
    manifest.size <= 0 ||
    !Number.isSafeInteger(manifest.chunkSize) ||
    manifest.chunkSize <= 0 ||
    !Array.isArray(manifest.chunks) ||
    manifest.chunks.length === 0
  ) {
    throw new Error("Invalid Ubuntu image manifest");
  }

  let totalSize = 0;
  for (const [index, chunk] of manifest.chunks.entries()) {
    if (
      !chunk ||
      !validDigest(chunk.sha256) ||
      !Number.isSafeInteger(chunk.size) ||
      chunk.size <= 0 ||
      chunk.size > manifest.chunkSize ||
      (index < manifest.chunks.length - 1 && chunk.size !== manifest.chunkSize)
    ) {
      throw new Error("Invalid Ubuntu image chunk at index " + index);
    }
    totalSize += chunk.size;
  }

  if (totalSize !== manifest.size) throw new Error("Ubuntu image manifest size does not match its chunks");
  return manifest;
}

async function directoryAt(root, segments, { create = false } = {}) {
  let current = resolve(root);
  const rootInfo = await lstat(current);
  if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) {
    throw new Error("Expected a regular directory: " + current);
  }

  for (const segment of segments) {
    current = join(current, segment);
    let info;
    try {
      info = await lstat(current);
    } catch (error) {
      if (error?.code !== "ENOENT" || !create) throw error;
      try {
        await mkdir(current, { mode: 0o755 });
      } catch (mkdirError) {
        if (mkdirError?.code !== "EEXIST") throw mkdirError;
      }
      info = await lstat(current);
    }

    if (info.isSymbolicLink() || !info.isDirectory()) {
      throw new Error("Expected a regular directory: " + current);
    }
  }

  return current;
}

async function readRegularFile(path, label) {
  const info = await lstat(path);
  if (info.isSymbolicLink() || !info.isFile()) throw new Error("Expected a regular " + label + ": " + path);
  return readFile(path);
}

async function loadAssets(root, alpine, ubuntuSha256) {
  const manifestDirectory = await directoryAt(root, MANIFEST_PATH.slice(0, -1));
  const manifestBytes = await readRegularFile(
    join(manifestDirectory, MANIFEST_PATH.at(-1)),
    "Ubuntu image manifest",
  );

  let manifest;
  try {
    manifest = validateManifest(JSON.parse(manifestBytes.toString("utf8")));
  } catch (error) {
    throw new Error("Could not read Ubuntu image manifest: " + error.message, { cause: error });
  }

  if (manifest.sha256 !== ubuntuSha256) throw new Error("Ubuntu image manifest does not match the pinned image");

  const imageDirectory = await directoryAt(root, IMAGE_DIRECTORY);
  const assets = new Map();
  const imageHash = createHash("sha256");

  for (const chunk of manifest.chunks) {
    const name = chunk.sha256 + ".bin";
    let bytes = assets.get(name)?.bytes;
    if (!bytes) {
      bytes = await readRegularFile(join(imageDirectory, name), "Ubuntu image chunk");
      if (bytes.byteLength !== chunk.size || sha256(bytes) !== chunk.sha256) {
        throw new Error("Ubuntu image chunk failed size or SHA-256 verification: " + name);
      }
      assets.set(name, { bytes, sha256: chunk.sha256, size: chunk.size });
    } else if (bytes.byteLength !== chunk.size) {
      throw new Error("Ubuntu image manifest repeats a chunk with a different size: " + name);
    }
    imageHash.update(bytes);
  }

  if (imageHash.digest("hex") !== manifest.sha256) {
    throw new Error("Ubuntu image manifest digest does not match its chunks");
  }

  const alpineBytes = await readRegularFile(join(imageDirectory, alpine.name), "Alpine image");
  if (alpineBytes.byteLength !== alpine.size || sha256(alpineBytes) !== alpine.sha256) {
    throw new Error("Pinned Alpine image failed size or SHA-256 verification");
  }
  assets.set(alpine.name, { bytes: alpineBytes, sha256: alpine.sha256, size: alpine.size });

  return { manifest, assets };
}

function rewriteConnectSrc(headers, origin) {
  if (!origin) return headers;

  const directive = "connect-src 'self' blob:;";
  if (headers.split(directive).length !== 2) throw new Error("Expected exactly one local connect-src policy");
  return headers.replace(directive, "connect-src 'self' blob: " + origin + ";");
}

async function verifyExistingAsset(path, asset) {
  const bytes = await readRegularFile(path, "runtime asset");
  if (bytes.byteLength !== asset.size || sha256(bytes) !== asset.sha256) {
    throw new Error("Existing runtime asset failed size or SHA-256 verification: " + path);
  }
}

async function copyAssets(root, segments, assets) {
  const destination = await directoryAt(root, segments, { create: true });
  for (const name of await readdir(destination)) {
    if (!assets.has(name)) {
      throw new Error("Unrecognised file in runtime directory: " + join(destination, name));
    }
  }

  for (const [name, asset] of assets) {
    const path = join(destination, name);
    try {
      await writeFile(path, asset.bytes, { flag: "wx", mode: 0o644 });
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      await verifyExistingAsset(path, asset);
    }
  }
  return destination;
}

async function deliveryHeaders(root, origin, assets) {
  const source = join(await directoryAt(root, ["public"]), "_headers");
  const template = (await readRegularFile(source, "Cloudflare headers template")).toString("utf8");
  const headers = rewriteConnectSrc(template, origin);
  const directory = await directoryAt(root, ["dist", "assets"]);
  const filenames = (await readdir(directory, { withFileTypes: true })).map(entry => {
    if (!entry.isFile()) throw new Error("Expected a regular static asset: " + entry.name);
    return "assets/" + entry.name;
  });
  if (!origin) {
    for (const name of assets.keys()) filenames.push("runtime/" + name);
  }

  // A missing asset can resolve to the HTML shell, so wildcard cache rules would persist stale HTML.
  const rules = filenames.sort().map(name => {
    if (!/^(assets|runtime)\/[\w.-]+$/.test(name)) throw new Error("Unexpected asset path: " + name);
    return "/" + name + "\n  Cache-Control: public, max-age=31536000, immutable\n";
  });
  const output = headers + "\n" + rules.join("\n");
  const path = join(root, "dist", "_headers");
  const current = (await readRegularFile(path, "Cloudflare headers file")).toString("utf8");
  if (current === output) return;
  if (current !== template) throw new Error("Unexpected dist/_headers. Rebuild the site before staging.");
  return { path, output };
}

export async function deliverAssets({
  root = process.cwd(),
  origin = imageOrigin(),
  alpine = PINNED_ALPINE,
  ubuntuSha256 = pins.ubuntu.sha256,
} = {}) {
  const normalizedOrigin = imageOrigin(origin);
  const projectRoot = resolve(root);
  const { manifest, assets } = await loadAssets(projectRoot, validateAlpine(alpine), ubuntuSha256);
  const remote = normalizedOrigin !== "";
  const destinationSegments = remote
    ? [".cache", "r2", manifest.sha256, "runtime"]
    : ["dist", "runtime"];

  const headers = await deliveryHeaders(projectRoot, normalizedOrigin, assets);
  const runtimeDirectory = await copyAssets(projectRoot, destinationSegments, assets);
  if (headers) await writeFile(headers.path, headers.output);

  return {
    mode: remote ? "remote" : "local",
    origin: normalizedOrigin,
    imageSha256: manifest.sha256,
    runtimeDirectory,
    files: [...assets.keys()],
  };
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : "";
if (invokedPath === fileURLToPath(import.meta.url)) {
  const result = await deliverAssets();
  process.stdout.write("Prepared " + result.files.length + " verified runtime assets for " + result.mode + " delivery\n");
  if (result.mode === "remote") {
    process.stdout.write(
      "Copy " + result.runtimeDirectory + " to the R2 bucket prefix " + result.imageSha256 + "/runtime/\n",
    );
  }
}
