export const cacheName = "unt3os-disk-v2";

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

export async function openCache() {
  try {
    return await caches.open(cacheName);
  } catch {
    return undefined;
  }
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

export async function fetchBlock(cache: Cache | undefined, { profile, root, manifest }: Source, index: number, signal?: AbortSignal) {
  const block = blockAt(manifest, index);
  // Reuse a fixed set of slots across releases so old images do not accumulate.
  const slot = "/runtime/" + profile + "/" + index;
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
