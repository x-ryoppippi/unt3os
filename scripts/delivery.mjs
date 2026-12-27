import pins from "./images.json" with { type: "json" };
import { createHash } from "node:crypto";
import { lstat, mkdir, realpath, readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const IMAGE_ORIGIN_ENV = "UNT3OS_IMAGE_ORIGIN";
const IMAGE_DIRECTORY = [".cache", "images"];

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

function validateManifest(manifest, label) {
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
    throw new Error("Invalid " + label + " image manifest");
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
      throw new Error("Invalid " + label + " image chunk at index " + index);
    }
    totalSize += chunk.size;
  }

  if (totalSize !== manifest.size) throw new Error(label + " image manifest size does not match its chunks");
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

async function loadAssets(root, name, expected, pool) {
  const label = { ubuntu: "Ubuntu", agent: "Agent", opencode: "OpenCode" }[name];
  const manifestDirectory = await directoryAt(root, [".cache", name]);
  const manifestBytes = await readRegularFile(join(manifestDirectory, "manifest.json"), label + " image manifest");

  let manifest;
  try {
    manifest = validateManifest(JSON.parse(manifestBytes.toString("utf8")), label);
  } catch (error) {
    throw new Error("Could not read " + label + " image manifest: " + error.message, { cause: error });
  }

  if (manifest.sha256 !== expected) throw new Error(label + " image manifest does not match the pinned image");

  const imageDirectory = await directoryAt(root, IMAGE_DIRECTORY);
  const assets = new Map();
  const imageHash = createHash("sha256");

  for (const chunk of manifest.chunks) {
    const filename = chunk.sha256 + ".bin";
    let bytes = pool.get(filename)?.bytes;
    if (!bytes) {
      bytes = await readRegularFile(join(imageDirectory, filename), label + " image chunk");
      if (bytes.byteLength !== chunk.size || sha256(bytes) !== chunk.sha256) {
        throw new Error(label + " image chunk failed size or SHA-256 verification: " + filename);
      }
      pool.set(filename, { bytes, sha256: chunk.sha256, size: chunk.size });
    } else if (bytes.byteLength !== chunk.size) {
      throw new Error(label + " image manifest repeats a chunk with a different size: " + filename);
    }
    assets.set(filename, pool.get(filename));
    imageHash.update(bytes);
  }

  if (imageHash.digest("hex") !== manifest.sha256) {
    throw new Error(label + " image manifest digest does not match its chunks");
  }

  return { name, manifest, assets };
}

function rewriteConnectSrc(headers, origin) {
  if (!origin) return headers;

  const directives = headers.match(/\bconnect-src\b[^;\n]*;?/gi);
  const allowed = [
    "connect-src 'self' blob:;",
    "connect-src 'self' blob: http://127.0.0.1:11434/api/show http://127.0.0.1:11434/v1/chat/completions;",
  ];
  if (directives?.length !== 1 || !allowed.includes(directives[0])) {
    throw new Error("Expected exactly one local connect-src policy");
  }
  const [directive] = directives;
  return headers.replace(directive, directive.slice(0, -1) + " " + origin + ";");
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
  ubuntuSha256 = pins.ubuntu.sha256,
  agentSha256,
  opencodeSha256,
} = {}) {
  const normalizedOrigin = imageOrigin(origin);
  const projectRoot = resolve(root);
  const assets = new Map();
  const ubuntu = await loadAssets(projectRoot, "ubuntu", ubuntuSha256, assets);
  const images = [ubuntu];
  if (agentSha256 !== undefined) images.push(await loadAssets(projectRoot, "agent", agentSha256, assets));
  if (opencodeSha256 !== undefined) images.push(await loadAssets(projectRoot, "opencode", opencodeSha256, assets));

  const remote = normalizedOrigin !== "";
  const headers = await deliveryHeaders(projectRoot, normalizedOrigin, assets);
  const directories = [];
  if (remote) {
    for (const image of images) {
      const segments = [".cache", "r2", image.name, image.manifest.sha256, "runtime"];
      directories.push(await copyAssets(projectRoot, segments, image.assets));
    }
  } else {
    directories.push(await copyAssets(projectRoot, ["dist", "runtime"], assets));
  }
  if (headers) await writeFile(headers.path, headers.output);

  return {
    mode: remote ? "remote" : "local",
    origin: normalizedOrigin,
    imageSha256: ubuntu.manifest.sha256,
    runtimeDirectory: directories[0],
    files: [...assets.keys()],
    ...(remote && images.length > 1 ? { prefixes: images.map((image, i) => ({
      directory: directories[i], digest: image.manifest.sha256,
    })) } : {}),
  };
}

if (process.argv[1] && await realpath(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!validDigest(pins.ubuntu?.sha256) || !validDigest(pins.agent?.sha256)) throw new Error("Invalid image pins");
  const release = JSON.parse(await readRegularFile(new URL("./opencode/release.json", import.meta.url), "OpenCode release"));
  if (!validDigest(release.sha256)) throw new Error("Invalid OpenCode pin");
  const result = await deliverAssets({ agentSha256: pins.agent.sha256, opencodeSha256: release.sha256 });
  process.stdout.write("Prepared " + result.files.length + " unique verified runtime assets for " + result.mode + " delivery\n");
  if (result.mode === "remote") {
    for (const { directory, digest } of result.prefixes) {
      process.stdout.write("Copy " + directory + " to the R2 bucket prefix " + digest + "/runtime/\n");
    }
  }
}
