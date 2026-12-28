import { fetchBlock, openCache, type Source } from "./blocks";

// The DOM and WebWorker type libraries cannot be loaded together.
type ExtendableEvent = Event & { waitUntil(work: Promise<unknown>): void };
type FetchEvent = ExtendableEvent & { request: Request; respondWith(response: Promise<Response>): void };
declare const clients: {
  claim(): Promise<void>;
  matchAll(options: { type: "window" }): Promise<{ postMessage(message: unknown, transfer: Transferable[]): void }[]>;
};
declare function skipWaiting(): Promise<void>;

const sources = new Map<string, Source>();
const reading = new Map<string, Promise<Blob>>();
let guestReads = 0;
let lastGuestRead = 0;
const isolation = { "Cross-Origin-Resource-Policy": "same-origin" };

// The pages hold the manifests, so a restarted worker asks them again and any release can be served.
async function sourceFor(profile: string, sha256: string) {
  const known = sources.get(sha256);
  if (known?.profile === profile) return known;
  const pages = await clients.matchAll({ type: "window" });
  const source = await Promise.any(pages.map(page => new Promise<Source>((resolve, reject) => {
    const { port1, port2 } = new MessageChannel();
    const timeout = setTimeout(reject, 10_000);
    port1.onmessage = ({ data }: MessageEvent<Source | null>) => {
      clearTimeout(timeout);
      if (data?.profile === profile && data.manifest.sha256 === sha256) resolve(data);
      else reject();
    };
    page.postMessage({ disk: sha256 }, [port2]);
  })));
  sources.set(sha256, source);
  return source;
}

// Lets the guest's own reads have the network and the CPU first.
async function quiet() {
  const giveUp = Date.now() + 5_000;
  while ((guestReads || Date.now() - lastGuestRead < 250) && Date.now() < giveUp) {
    await new Promise(resolve => setTimeout(resolve, 50));
  }
}

function load(source: Source, index: number) {
  const key = source.profile + "/" + source.manifest.sha256 + "/" + index;
  let block = reading.get(key);
  if (!block) {
    block = openCache(source.manifest).then(cache => fetchBlock(cache, source, index)).finally(() => reading.delete(key));
    reading.set(key, block);
  }
  return block;
}

function unsatisfiable(size?: number) {
  return new Response(null, {
    status: 416,
    headers: { ...isolation, ...(size === undefined ? {} : { "Content-Range": "bytes */" + size }) },
  });
}

async function read(profile: string, sha256: string, range: string | null, background: boolean) {
  const match = /^bytes=(\d{1,15})-(\d{0,15})$/.exec(range ?? "");
  if (!match) return unsatisfiable();
  const source = await sourceFor(profile, sha256);
  const { size, chunkSize } = source.manifest;
  const start = Number(match[1]);
  const last = match[2] ? Number(match[2]) : size - 1;
  if (start >= size || last < start) return unsatisfiable(size);
  const end = Math.min(last, size - 1) + 1;
  const first = Math.floor(start / chunkSize);
  if (background) await quiet();
  else guestReads++;
  const settled = () => {
    if (background) return;
    guestReads--;
    lastGuestRead = Date.now();
  };
  const blocks = Array.from({ length: Math.ceil(end / chunkSize) - first }, (_, offset) => {
    const block = load(source, first + offset);
    block.catch(() => {});
    return block;
  });
  void Promise.allSettled(blocks).then(settled);
  // Fail with a status while there is still one to send.
  await blocks[0];
  let next = 0;
  // The SDK reads ahead of the guest. Streaming lets a read have its bytes without waiting for the rest of the range.
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const offset = (first + next) * chunkSize;
      const block = (await blocks[next]!).slice(Math.max(0, start - offset), end - offset);
      controller.enqueue(new Uint8Array(await block.arrayBuffer()));
      if (++next === blocks.length) controller.close();
    },
  });
  return new Response(body, {
    status: 206,
    headers: {
      ...isolation,
      "Content-Type": "application/octet-stream",
      "Content-Range": `bytes ${start}-${end - 1}/${size}`,
      "Content-Length": String(end - start),
      ETag: `"${sha256}"`,
    },
  });
}

addEventListener("install", () => void skipWaiting());
addEventListener("activate", event => (event as ExtendableEvent).waitUntil(clients.claim()));
// A hard reload leaves the page uncontrolled until the active worker claims it again.
addEventListener("message", event => {
  if ((event as MessageEvent).data === "claim") (event as unknown as ExtendableEvent).waitUntil(clients.claim());
});
addEventListener("fetch", event => {
  const { request, respondWith } = event as FetchEvent;
  const url = new URL(request.url);
  const disk = /^\/_disk\/(ubuntu|agent)\/([a-f0-9]{64})$/.exec(url.pathname);
  if (!disk || url.origin !== location.origin || request.method !== "GET") return;
  respondWith.call(event, read(disk[1]!, disk[2]!, request.headers.get("range"), url.search === "?fill")
    .catch(() => new Response(null, { status: 502, headers: isolation })));
});
