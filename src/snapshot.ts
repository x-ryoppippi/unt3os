import type { KernelSnapshot } from "unkernel/web";
import type { DiskProfile } from "./images";
import pins from "../scripts/images.json" with { type: "json" };

const MiB = 1024 * 1024;
export const memoryMiB = 512;
export const agentMemoryMiB = 1024;
export function diskProfile(disk: { stamp?: unknown } | undefined): DiskProfile {
  if (disk?.stamp === "sha256=" + pins.ubuntu.sha256) return "ubuntu";
  if (disk?.stamp === "sha256=" + pins.agent.sha256) return "agent";
  throw new Error("Incompatible disk in snapshot");
}
export const memoryFallbackMiB = [384, 256, 192, 128, 96, 64];
const memorySizes = new Set([memoryMiB, ...memoryFallbackMiB].map(size => size * MiB));
const pageBytes = 65536;
export const maxScreen = 128 * 1024;
const maxHeader = 16 * 1024 + 6 * maxScreen;
const maxFile = (memoryMiB + 2) * MiB;
const magic = new TextEncoder().encode("KWSNAP1\n");
const decoder = new TextDecoder("utf-8", { fatal: true });

function invalid(): never {
  throw new Error("Invalid or incomplete snapshot");
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function single(items: unknown): Record<string, unknown> | undefined {
  if (Array.isArray(items) && items.length === 1 && record(items[0])) return items[0];
}

function integer(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
}

function headerLength(prefix: Uint8Array) {
  if (prefix.length < 12 || !magic.every((byte, i) => prefix[i] === byte)) invalid();
  const size = new DataView(prefix.buffer, prefix.byteOffset).getUint32(8, true);
  if (size > maxHeader) invalid();
  return size;
}

function parseHeader(bytes: Uint8Array) {
  let header: unknown;
  try { header = JSON.parse(decoder.decode(bytes)); }
  catch { invalid(); }
  if (!record(header)) invalid();
  const disk = single(header.disks);
  const profile = diskProfile({ stamp: disk?.stamp });
  const tty = single(header.ttys);
  const devices = header.devices;
  const screen = tty?.screen ?? "";
  const { chunks, memoryBytes, freeBytes, monotonicMs, fingerprint } = header;
  if (
    header.version !== 1 || header.memory64 !== false || header.cpus !== 1 ||
    header.consoleSize !== 0 || header.inputBytes !== 0 ||
    typeof memoryBytes !== "number" || (profile === "agent" ? memoryBytes !== agentMemoryMiB * MiB : !memorySizes.has(memoryBytes)) ||
    !integer(freeBytes, 0, memoryBytes) ||
    typeof monotonicMs !== "number" || !Number.isFinite(monotonicMs) || monotonicMs < 0 ||
    typeof fingerprint !== "string" || !fingerprint ||
    !disk || disk.name !== profile || typeof disk.stamp !== "string" ||
    disk.gen !== 0 || typeof disk.identity !== "string" ||
    !record(devices) || Object.keys(devices).length !== 1 || !record(devices.vsock) ||
    Object.keys(devices.vsock).length !== 2 || devices.vsock.guestCid !== 3 || devices.vsock.rxMax !== 32448 ||
    typeof screen !== "string" || screen.length > maxScreen ||
    !tty || typeof tty.id !== "string" || !/^[a-f0-9]{32}$/.test(tty.id) ||
    !integer(tty.pid, 1, 0x7fffffff) || !integer(tty.pts, 0, 65535) ||
    !integer(tty.cols, 1, 65535) || !integer(tty.rows, 1, 65535)
  ) throw new Error("Incompatible Ubuntu snapshot");
  if (!integer(chunks, 1, memoryBytes / pageBytes)) invalid();
  const metadata: Omit<KernelSnapshot, "memory"> = {
    version: 1, cpus: 1, memory64: false, consoleSize: 0, input: new Uint8Array(),
    freeBytes, monotonicMs, fingerprint,
    disks: [{ name: profile, stamp: disk.stamp, gen: disk.gen, identity: disk.identity }],
    devices: { vsock: { guestCid: devices.vsock.guestCid, rxMax: devices.vsock.rxMax } },
    ttys: [{ id: tty.id, pid: tty.pid, pts: tty.pts, cols: tty.cols, rows: tty.rows }],
  };
  return { metadata, memoryBytes, chunks, screen };
}

export function snapshotStem(name: string) {
  return name.trim().replace(/[^\p{L}\p{N}._ -]+/gu, "-").replace(/^\.+/, "-") || "workspace";
}

export type Snapshot = { state: KernelSnapshot; screen: string };

/** A snapshot to keep in memory. Compressing one takes seconds, so only a very large one is worth the wait. */
export function checkpointFile(snapshot: Snapshot, signal?: AbortSignal) {
  return snapshotFile(snapshot, signal, 256 * MiB);
}

export async function snapshotFile({ state, screen }: Snapshot, signal?: AbortSignal, rawLimit = 0) {
  const { encodeSnapshot } = await import("unkernel/web");
  signal?.throwIfAborted();
  const disks = state.disks.map(disk => ({ ...disk, name: diskProfile(disk) }));
  const ttys = state.ttys?.map(tty => ({ ...tty, screen }));
  const bytes = encodeSnapshot({ ...state, disks, ttys });
  const offset = 12 + headerLength(bytes);
  const { chunks, screen: saved } = parseHeader(bytes.subarray(12, offset));
  if (saved !== screen) invalid();
  if (!(bytes.buffer instanceof ArrayBuffer) || bytes.length !== offset + chunks * (4 + pageBytes)) invalid();
  const raw = new Blob([bytes.buffer]);
  if (raw.size <= rawLimit) return raw;
  const compressed = raw.stream().pipeThrough(new CompressionStream("gzip"), { signal });
  const file = await new Response(compressed).blob();
  if (file.size > maxFile) throw new Error("Snapshot is too large");
  return file;
}

export async function openSnapshot(file: Blob, signal?: AbortSignal): Promise<Snapshot> {
  signal?.throwIfAborted();
  if (file.size > maxFile) throw new Error("Snapshot is too large");
  const start = new Uint8Array(await file.slice(0, magic.length).arrayBuffer());
  const raw = magic.every((byte, i) => start[i] === byte);
  const reader = (raw ? file.stream() : file.stream().pipeThrough(new DecompressionStream("gzip"), { signal })).getReader();
  let remaining: Uint8Array = new Uint8Array();
  async function fill(target: Uint8Array) {
    let offset = 0;
    while (offset < target.length) {
      if (!remaining.length) {
        const { value, done } = await reader.read();
        if (done) invalid();
        remaining = value;
      }
      const count = Math.min(remaining.length, target.length - offset);
      target.set(remaining.subarray(0, count), offset);
      remaining = remaining.subarray(count);
      offset += count;
    }
    return target;
  }

  // The SDK decoder trusts page indices and needs a second copy of the inflated
  // file. Check one sparse page at a time and write it straight into guest RAM.
  try {
    const size = headerLength(await fill(new Uint8Array(12)));
    const { metadata, memoryBytes, chunks, screen } = parseHeader(await fill(new Uint8Array(size)));
    const memory = new Uint8Array(memoryBytes);
    const index = new Uint8Array(4);
    const view = new DataView(index.buffer);
    let last = -1;
    for (let i = 0; i < chunks; i++) {
      await fill(index);
      const page = view.getUint32(0, true);
      if (page <= last || page >= memoryBytes / pageBytes) invalid();
      last = page;
      await fill(memory.subarray(page * pageBytes, (page + 1) * pageBytes));
    }
    if (remaining.length || !(await reader.read()).done) invalid();
    signal?.throwIfAborted();
    return { state: { ...metadata, memory }, screen };
  } finally {
    await reader.cancel().catch(() => {});
  }
}
