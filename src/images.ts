import type { HttpDiskSpec } from "unkernel/web";
import pins from "../scripts/images.json";
import ubuntu from "../.cache/ubuntu/manifest.json";
import type { Image } from "./guest";

declare const __IMAGE_ORIGIN__: string;
const imageRoot = __IMAGE_ORIGIN__
  ? __IMAGE_ORIGIN__ + "/" + ubuntu.sha256 + "/runtime/"
  : import.meta.env.DEV ? "/.cache/images/" : "/runtime/";

const { alpine } = pins;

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

async function fetchBlock(cache: Cache | undefined, image: Image, index: number, block: Block, signal: AbortSignal) {
  // Reuse a fixed set of slots across releases so old images do not accumulate.
  const slot = "/runtime/" + image + "/" + index;
  const cached = await readBlock(cache, slot, block);
  signal.throwIfAborted();
  if (cached) return cached;

  const name = image === "ubuntu" ? block.sha256 + ".bin" : alpine.name;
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

export async function loadDisk(image: Image, signal: AbortSignal, progress: (percent: number) => void): Promise<HttpDiskSpec> {
  const blocks = image === "ubuntu" ? ubuntu.chunks : [alpine];
  const size = image === "ubuntu" ? ubuntu.size : alpine.size;
  let loaded = 0;
  const cache = await imageCache();
  const parts = await Promise.all(blocks.map(async (block, index) => {
    const part = await fetchBlock(cache, image, index, block, signal);
    loaded += part.size;
    progress(Math.floor(loaded * 100 / size));
    return part;
  }));

  signal.throwIfAborted();
  // A Blob gives the SDK byte ranges without a Cloudflare Worker or a network-facing guest.
  const url = URL.createObjectURL(new Blob(parts));
  signal.addEventListener("abort", () => URL.revokeObjectURL(url), { once: true });
  return { kind: "http", url, readOnly: true };
}
