import type { HttpDiskSpec } from "unkernel/web";
import ubuntu from "../.cache/ubuntu/manifest.json";
import agent from "../.cache/agent/manifest.json";
import opencode from "../.cache/opencode/manifest.json";

declare const __IMAGE_ORIGIN__: string;
const disks = { ubuntu, agent };
export type DiskProfile = keyof typeof disks;

type Block = { size: number; sha256: string };

async function imageCache() {
  try {
    return await caches.open("unt3os-images-v1");
  } catch {
    return undefined;
  }
}

async function readBlock(cache: Cache | undefined, slot: string, block: Block) {
  try {
    const response = await cache?.match(slot);
    if (!response) return;
    const bytes = await response.blob();
    if (bytes.size !== block.size) return;
    const digest = await crypto.subtle.digest("SHA-256", await bytes.arrayBuffer());
    if (new Uint8Array(digest).toHex() === block.sha256) return bytes;
  } catch {
    return undefined;
  }
}

async function fetchBlock(cache: Cache | undefined, profile: string, digest: string, index: number, block: Block, signal: AbortSignal) {
  const imageRoot = __IMAGE_ORIGIN__
    ? __IMAGE_ORIGIN__ + "/" + digest + "/runtime/"
    : import.meta.env.DEV ? "/.cache/images/" : "/runtime/";
  // Reuse a fixed set of slots across releases so old images do not accumulate.
  const slot = "/runtime/" + profile + "/" + index;
  const cached = await readBlock(cache, slot, block);
  signal.throwIfAborted();
  if (cached) return cached;

  const name = block.sha256 + ".bin";
  const response = await fetch(imageRoot + name, {
    signal,
    credentials: "omit",
    redirect: "error",
    integrity: "sha256-" + Uint8Array.fromHex(block.sha256).toBase64(),
  });
  if (!response.ok) throw new Error("Image download failed: " + response.status);
  const bytes = await response.blob();
  if (bytes.size !== block.size) throw new Error("Incomplete Linux image");
  await cache?.put(slot, new Response(bytes)).catch(() => undefined);
  return bytes;
}

async function loadAsset(profile: string, manifest: typeof ubuntu, signal: AbortSignal, progress: (percent: number) => void) {
  signal.throwIfAborted();
  const group = new AbortController();
  const active = AbortSignal.any([signal, group.signal]);
  const cancelled = Promise.withResolvers<never>();
  const stop = () => cancelled.reject(signal.reason);

  async function read() {
    let loaded = 0;
    const cache = await imageCache();
    active.throwIfAborted();
    const parts = await Promise.all(manifest.chunks.map(async (block, index) => {
      const part = await fetchBlock(cache, profile, manifest.sha256, index, block, active);
      active.throwIfAborted();
      loaded += part.size;
      progress(Math.floor(loaded * 100 / manifest.size));
      return part;
    }));
    active.throwIfAborted();
    return new Blob(parts);
  }

  // Cache API operations cannot take a signal. Release the caller and silence late progress.
  signal.addEventListener("abort", stop, { once: true });
  try {
    return await Promise.race([read(), cancelled.promise]);
  } finally {
    signal.removeEventListener("abort", stop);
    group.abort();
  }
}

export async function loadOpenCode(signal: AbortSignal, progress: (percent: number) => void) {
  return loadAsset("opencode", opencode, signal, progress);
}

export async function loadDisk(
  signal: AbortSignal,
  progress: (percent: number) => void,
  profile: DiskProfile = "ubuntu",
): Promise<HttpDiskSpec> {
  // A Blob gives the SDK byte ranges without a Cloudflare Worker or a network-facing guest.
  const manifest = disks[profile];
  const bytes = await loadAsset(profile, manifest, signal, progress);
  signal.throwIfAborted();
  const url = URL.createObjectURL(bytes);
  signal.addEventListener("abort", () => URL.revokeObjectURL(url), { once: true });
  return { kind: "http", url, readOnly: true, sha256: manifest.sha256 };
}
