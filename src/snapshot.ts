import type { KernelSnapshot } from "unkernel/web";
import pins from "../scripts/images.json" with { type: "json" };

export const memoryMiB = 512;
const memoryBytes = memoryMiB * 1024 * 1024;
const pageBytes = 65536;
const maxHeader = 16 * 1024;
const maxFile = memoryBytes + 1024 * 1024;
const decoder = new TextDecoder("utf-8", { fatal: true });

function invalid(): never {
  throw new Error("Invalid or incomplete snapshot");
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function single(items: unknown) {
  if (Array.isArray(items) && items.length === 1 && record(items[0])) return items[0];
}

function integer(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
}

function pageCount(bytes: Uint8Array) {
  let header: unknown;
  try { header = JSON.parse(decoder.decode(bytes)); }
  catch { invalid(); }
  if (!record(header) || !integer(header.chunks, 1, memoryBytes / pageBytes)) invalid();
  const disk = single(header.disks);
  const tty = single(header.ttys);
  const devices = header.devices;
  if (
    header.version !== 1 || header.memoryBytes !== memoryBytes || header.memory64 !== false ||
    header.cpus !== 1 || header.consoleSize !== 0 || header.inputBytes !== 0 ||
    !integer(header.freeBytes, 0, memoryBytes) ||
    typeof header.monotonicMs !== "number" || !Number.isFinite(header.monotonicMs) || header.monotonicMs < 0 ||
    typeof header.fingerprint !== "string" || !header.fingerprint ||
    !disk || disk.name !== "ubuntu" || disk.stamp !== "sha256=" + pins.ubuntu.sha256 ||
    disk.gen !== 0 || typeof disk.identity !== "string" ||
    !record(devices) || Object.keys(devices).length !== 1 || !record(devices.vsock) ||
    devices.vsock.guestCid !== 3 || devices.vsock.rxMax !== 32448 ||
    !tty || typeof tty.id !== "string" || !/^[a-f0-9]{32}$/.test(tty.id) ||
    !integer(tty.pid, 1, 0x7fffffff) || !integer(tty.pts, 0, 65535) ||
    !integer(tty.cols, 1, 65535) || !integer(tty.rows, 1, 65535)
  ) throw new Error("Incompatible Ubuntu snapshot");
  return header.chunks;
}

// The SDK trusts the KWSNAP1 header to allocate guest RAM and locate each page.
// Check lengths before accepting the body and every index before decoding.
function layout(prefix: Uint8Array) {
  if (prefix.length < 12) return;
  if (decoder.decode(prefix.subarray(0, 8)) !== "KWSNAP1\n") invalid();
  const offset = 12 + new DataView(prefix.buffer, prefix.byteOffset).getUint32(8, true);
  if (offset > 12 + maxHeader) invalid();
  if (prefix.length < offset) return;
  const pages = pageCount(prefix.subarray(12, offset));
  return { offset, length: offset + pages * (4 + pageBytes) };
}

export async function snapshotFile(state: KernelSnapshot, signal?: AbortSignal) {
  const { encodeSnapshot } = await import("unkernel/web");
  signal?.throwIfAborted();
  const disks = state.disks.map(disk => ({ ...disk, name: "ubuntu" }));
  const bytes = encodeSnapshot({ ...state, disks });
  if (!(bytes.buffer instanceof ArrayBuffer) || layout(bytes)?.length !== bytes.length) invalid();
  const compressed = new Blob([bytes.buffer]).stream().pipeThrough(new CompressionStream("gzip"), { signal });
  return new Response(compressed).blob();
}

export async function openSnapshot(file: Blob, signal?: AbortSignal) {
  signal?.throwIfAborted();
  if (file.size > maxFile) throw new Error("Snapshot is too large");
  const reader = file.stream().pipeThrough(new DecompressionStream("gzip"), { signal }).getReader();
  const prefix = new Uint8Array(12 + maxHeader);
  let bytes: Uint8Array | undefined;
  let received = 0;
  let offset = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!bytes) {
        prefix.set(value.subarray(0, prefix.length - received), received);
        const header = layout(prefix.subarray(0, received + value.length));
        if (header) {
          offset = header.offset;
          bytes = new Uint8Array(header.length);
          bytes.set(prefix.subarray(0, received));
        }
      }
      if (bytes && received + value.length > bytes.length) invalid();
      bytes?.set(value, received);
      received += value.length;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  if (!bytes || received !== bytes.length) invalid();
  const view = new DataView(bytes.buffer);
  let last = -1;
  for (let i = offset; i < bytes.length; i += 4 + pageBytes) {
    const page = view.getUint32(i, true);
    if (page <= last || page >= memoryBytes / pageBytes) invalid();
    last = page;
  }
  const { decodeSnapshot } = await import("unkernel/web");
  signal?.throwIfAborted();
  return decodeSnapshot(bytes);
}
