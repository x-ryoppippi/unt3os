import type { HttpDiskSpec } from "unkernel/web";
import ubuntu from "../.cache/ubuntu/manifest.json";
import agent from "../.cache/agent/manifest.json";
import opencode from "../.cache/opencode/manifest.json";
import boot from "./bootBlocks.json";
import { blockCount, blockList, cachePrefix, fetchBlock, isKept, openCache, type Manifest, type Source } from "./blocks";

declare const __IMAGE_ORIGIN__: string;
const disks = { ubuntu, agent };
export type DiskProfile = keyof typeof disks;

const filled = new Set<DiskProfile>();
const fills = new Map<DiskProfile, Promise<void>>();

function imageRoot(digest: string) {
  return __IMAGE_ORIGIN__
    ? __IMAGE_ORIGIN__ + "/" + digest + "/runtime/"
    : import.meta.env.DEV ? "/.cache/images/" : "/runtime/";
}

navigator.serviceWorker?.addEventListener("message", ({ data, ports }) => {
  const profile = (Object.keys(disks) as DiskProfile[]).find(name => disks[name].sha256 === data?.disk);
  ports[0]?.postMessage(profile
    ? { profile, root: imageRoot(data.disk), manifest: disks[profile] } satisfies Source
    : null);
});
navigator.serviceWorker?.startMessages();

// A tab holds a shared lock on every image it uses. Images from other releases go once no tab holds theirs.
async function retireOldCaches() {
  try {
    const current = new Set([ubuntu, agent, opencode].map(({ sha256 }) => cachePrefix + sha256));
    for (const name of await caches.keys()) {
      if (name === "unt3os-images-v1") await caches.delete(name);
      if (!name.startsWith(cachePrefix) || current.has(name)) continue;
      await navigator.locks.request(name, { ifAvailable: true }, lock => lock && caches.delete(name));
    }
  } catch {}
}

const held = new Map<string, Promise<void>>();

function holdImage(sha256: string) {
  let hold = held.get(sha256);
  if (!hold) {
    hold = new Promise(resolve => {
      navigator.locks.request(cachePrefix + sha256, { mode: "shared" }, () => {
        resolve();
        return new Promise<never>(() => {});
      }).catch(() => resolve());
    });
    held.set(sha256, hold);
  }
  return hold;
}

async function diskWorkerReady(manifest: Manifest, signal: AbortSignal) {
  const container = navigator.serviceWorker;
  if (!container) return false;
  const limit = AbortSignal.any([signal, AbortSignal.timeout(10_000)]);
  const abandoned = new Promise<false>(resolve => limit.addEventListener("abort", () => resolve(false), { once: true }));
  async function control() {
    // Without Cache Storage there is nowhere to keep blocks for when the server goes away.
    if (!await openCache(manifest)) return false;
    const registering = container.register("/disk-sw.js", { type: "module" });
    // An update check needs the network. A worker already in control does not.
    if (container.controller) {
      registering.catch(() => {});
      return true;
    }
    if (!await registering) return false;
    const changed = new Promise(resolve => container.addEventListener("controllerchange", resolve, { once: true, signal: limit }));
    (await container.ready).active?.postMessage("claim");
    if (!container.controller) await changed;
    return true;
  }
  return Promise.race([control().catch(() => false), abandoned]);
}

async function pool<T>(items: readonly T[], limit: number, run: (item: T) => Promise<void>) {
  let next = 0;
  let failed = false;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (!failed && next < items.length) {
      try {
        await run(items[next++]!);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  }));
}

// Asking for one byte makes the disk worker fetch, verify and keep the whole block.
async function hold(url: string, manifest: Manifest, index: number, signal: AbortSignal) {
  const offset = index * manifest.chunkSize;
  const response = await fetch(url, { signal, headers: { range: `bytes=${offset}-${offset}` } });
  if (!response.ok) throw new Error("Image download failed: " + response.status);
  await response.arrayBuffer();
}

async function prefetch(url: string, profile: DiskProfile, signal: AbortSignal, progress: (percent: number) => void) {
  const manifest = disks[profile];
  const hint = boot[profile];
  const blocks = hint.sha256 === manifest.sha256 ? hint.blocks.filter(index => index < blockCount(manifest)) : [];
  let done = 0;
  await pool(blocks, 32, async index => {
    await hold(url, manifest, index, signal);
    signal.throwIfAborted();
    progress(Math.floor(++done * 100 / blocks.length));
  }).catch(() => {});
  if (!signal.aborted) progress(100);
}

/** Fetches the rest of a lazily read disk, so that it outlives the server or the network. */
export function fillDisk(disk: HttpDiskSpec, profile: DiskProfile, signal: AbortSignal) {
  if (disk.url.startsWith("blob:") || filled.has(profile)) return;
  const manifest = disks[profile];
  const hint = boot[profile];
  const soon = hint.sha256 === manifest.sha256 ? hint.tools : [];
  const rest = Array.from({ length: blockCount(manifest) }, (_, index) => index).filter(index => !soon.includes(index));
  // Another workspace may be filling the same disk. Take over only if it closes early.
  const fill = (fills.get(profile) ?? Promise.resolve()).then(async () => {
    if (signal.aborted || filled.has(profile)) return;
    const cache = await openCache(manifest);
    const keep = (url: string) => async (index: number) => {
      if (cache && await isKept(cache, manifest, index)) return;
      await hold(url, manifest, index, signal);
    };
    // The guest would otherwise wait for these one at a time as soon as a task starts.
    await pool(soon, 6, keep(disk.url));
    await pool(rest, 2, keep(disk.url + "?fill"));
    filled.add(profile);
  }).catch(() => {});
  // Cache API operations cannot take a signal, so a closed workspace gives up its turn itself.
  const closed = Promise.withResolvers<void>();
  const stop = () => closed.resolve();
  signal.addEventListener("abort", stop, { once: true });
  void fill.then(() => signal.removeEventListener("abort", stop));
  fills.set(profile, Promise.race([fill, closed.promise]));
}

async function loadAsset(profile: string, manifest: Manifest, signal: AbortSignal, progress: (percent: number) => void) {
  signal.throwIfAborted();
  const group = new AbortController();
  const active = AbortSignal.any([signal, group.signal]);
  const cancelled = Promise.withResolvers<never>();
  const stop = () => cancelled.reject(signal.reason);

  async function read() {
    let loaded = 0;
    const cache = await openCache(manifest);
    active.throwIfAborted();
    const source = { profile, root: imageRoot(manifest.sha256), manifest };
    const blocks = blockList(manifest);
    const parts = new Array<Blob>(blocks.length);
    await pool(blocks.map((_, index) => index), 16, async index => {
      const part = await fetchBlock(cache, source, index, active);
      active.throwIfAborted();
      parts[index] = part;
      loaded += part.size;
      progress(Math.floor(loaded * 100 / manifest.size));
    });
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
  await holdImage(opencode.sha256);
  return loadAsset("opencode", opencode, signal, progress);
}

export async function loadDisk(
  signal: AbortSignal,
  progress: (percent: number) => void,
  profile: DiskProfile = "ubuntu",
): Promise<HttpDiskSpec> {
  const manifest = disks[profile];
  signal.throwIfAborted();
  await holdImage(manifest.sha256);
  signal.throwIfAborted();
  void retireOldCaches();
  const spec = { kind: "http", readOnly: true, sha256: manifest.sha256, prefetch: false } as const;
  const lazy = await diskWorkerReady(manifest, signal);
  signal.throwIfAborted();
  if (lazy) {
    const url = new URL(`/_disk/${profile}/${manifest.sha256}`, location.href).href;
    void prefetch(url, profile, signal, progress);
    return { ...spec, url, cacheTurns: false };
  }
  // Without a disk worker, a Blob of the whole image gives the SDK its byte ranges.
  const bytes = await loadAsset(profile, manifest, signal, progress);
  signal.throwIfAborted();
  const url = URL.createObjectURL(bytes);
  signal.addEventListener("abort", () => URL.revokeObjectURL(url), { once: true });
  return { ...spec, url };
}
