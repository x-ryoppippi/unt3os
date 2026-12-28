export const cachePrefix = "unt3os-disk-";

export type Manifest = { sha256: string; size: number; chunkSize: number; digests: string };
export type Source = { profile: string; root: string; manifest: Manifest };

export function blockCount({ digests }: Manifest) {
  return digests.length / 64;
}

export function blockAt({ size, chunkSize, digests }: Manifest, index: number) {
  return { sha256: digests.slice(index * 64, index * 64 + 64), size: Math.min(chunkSize, size - index * chunkSize) };
}

export function blockList(manifest: Manifest) {
  return Array.from({ length: blockCount(manifest) }, (_, index) => blockAt(manifest, index));
}

// Tabs on different releases can run at once, so each image keeps its own blocks.
export async function openCache({ sha256 }: Manifest) {
  try {
    return await caches.open(cachePrefix + sha256);
  } catch {
    return undefined;
  }
}

function slotFor(digest: string) {
  return "/runtime/" + digest;
}

/** Whether a block was stored. Reads for the guest still check its bytes. */
export async function isKept(cache: Cache, manifest: Manifest, index: number) {
  return await cache.match(slotFor(blockAt(manifest, index).sha256)) !== undefined;
}

async function readBlock(cache: Cache | undefined, slot: string, block: { size: number; sha256: string }) {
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

export async function fetchBlock(cache: Cache | undefined, { root, manifest }: Source, index: number, signal?: AbortSignal) {
  const block = blockAt(manifest, index);
  const slot = slotFor(block.sha256);
  const cached = await readBlock(cache, slot, block);
  signal?.throwIfAborted();
  if (cached) return cached;

  const response = await fetch(root + block.sha256 + ".bin", {
    signal,
    // The Cache API already keeps the block. An HTTP cache copy would double the disk use.
    cache: cache ? "no-store" : "default",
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
