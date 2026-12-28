import assert from "node:assert/strict";
import test from "node:test";
import { gzipSync, gunzipSync } from "node:zlib";
import pins from "../scripts/images.json" with { type: "json" };
import { agentMemoryMiB, checkpointFile, diskProfile, openSnapshot, snapshotFile, snapshotStem } from "../src/snapshot.ts";

test("snapshot stems keep safe punctuation without hidden paths or direction controls", () => {
  assert.equal(snapshotStem("  実験 2.1  "), "実験 2.1");
  assert.equal(snapshotStem(".hidden/name"), "-hidden-name");
  assert.equal(snapshotStem("release\u202Eold"), "release-old");
  assert.equal(snapshotStem(" "), "workspace");
});

const header = {
  version: 1, cpus: 1, memory64: false, memoryBytes: 512 * 1024 * 1024, fingerprint: "fixture",
  freeBytes: 0, monotonicMs: 32, consoleSize: 0, inputBytes: 0, chunks: 1,
  disks: [{ name: "ubuntu", identity: "distro fixture", stamp: "sha256=" + pins.ubuntu.sha256, gen: 0 }],
  devices: { vsock: { guestCid: 3, rxMax: 32448 } },
  ttys: [{ id: "1234abcd".repeat(4), pid: 45, pts: 0, cols: 80, rows: 24 }],
};

function packed(fields: Record<string, unknown> = {}, pages = [1]) {
  const json = Buffer.from(JSON.stringify({ ...header, ...fields }));
  const prefix = Buffer.alloc(12);
  prefix.write("KWSNAP1\n");
  prefix.writeUInt32LE(json.length, 8);
  return new Blob([gzipSync(Buffer.concat([prefix, json, ...pages.map(index => {
    const page = Buffer.alloc(4 + 65536);
    page.writeUInt32LE(index);
    page[4] = 42;
    return page;
  })]))]);
}

test("a compressed snapshot carries the sparse memory and terminal without a browser URL", async () => {
  const { state } = await openSnapshot(packed());
  assert.equal(state.memory[65536], 42);
  assert.deepEqual(state.ttys, header.ttys);
  state.disks[0]!.name = "blob:https://example.com/temporary";
  const screen = "Saved prompt > ";
  const file = await snapshotFile({ state, screen });
  const restored = await openSnapshot(file);
  assert.equal(restored.screen, screen);
  assert.deepEqual(restored.state.ttys, header.ttys);
  assert.ok(file.size < 1024);
  const raw = gunzipSync(new Uint8Array(await file.arrayBuffer()));
  assert.equal(raw.includes("blob:"), false);
  assert.equal(raw.readUInt32LE(12 + raw.readUInt32LE(8)), 1);
});

test("a checkpoint skips compression and restores the same machine", async () => {
  const { state } = await openSnapshot(packed());
  const file = await checkpointFile({ state, screen: "prompt" });
  assert.equal(await file.slice(0, 8).text(), "KWSNAP1\n");
  const restored = await openSnapshot(file);
  assert.equal(restored.screen, "prompt");
  assert.equal(restored.state.memory[65536], 42);
  await assert.rejects(openSnapshot(file.slice(0, file.size - 1)), /incomplete/iu);
});

test("agent snapshots must pair the agent disk with the larger memory profile", async () => {
  const memoryBytes = agentMemoryMiB * 1024 * 1024;
  const disks = [{ ...header.disks[0], name: "agent", stamp: "sha256=" + pins.agent.sha256 }];
  const { state } = await openSnapshot(packed({ memoryBytes, disks }));
  assert.equal(diskProfile(state.disks[0]), "agent");
  assert.equal(state.memory.length, memoryBytes);
  state.disks[0]!.name = "blob:https://example.test/local";
  const file = await snapshotFile({ state, screen: "" });
  const reopened = await openSnapshot(file);
  assert.deepEqual(reopened.state.disks, disks);
  await assert.rejects(openSnapshot(packed({ disks })), /incompatible/iu);
  await assert.rejects(openSnapshot(packed({ memoryBytes })), /incompatible/iu);
  await assert.rejects(openSnapshot(packed({ memoryBytes, disks: [{ ...disks[0], name: "ubuntu" }] })), /incompatible/iu);
});

test("rejects incompatible guests and unexpected devices before boot", async () => {
  const cases = [
    { version: 2 }, { cpus: 2 }, { memoryBytes: 65536 }, { memory64: true },
    { monotonicMs: -1 }, { inputBytes: 1 }, { fingerprint: null },
    { disks: [{ ...header.disks[0], stamp: "sha256=other" }] }, { disks: [] },
    { devices: { ...header.devices, network: { mac: [] } } },
    { ttys: [{ ...header.ttys[0], screen: 42 }] }, { ttys: [] }, { ttys: [{ ...header.ttys[0], id: "invalid" }] },
  ];
  for (const fields of cases) await assert.rejects(openSnapshot(packed(fields)), /incompatible/iu);
});

test("rejects incomplete, repeated, out-of-bounds and extra memory pages", async () => {
  for (const file of [
    packed({}, []), packed({ chunks: 0 }), packed({ chunks: 8193 }),
    packed({}, [8192]), packed({ chunks: 2 }, [1, 1]), packed({}, [1, 2]),
  ]) await assert.rejects(openSnapshot(file), /invalid/iu);
});

test("rejects damaged compression, large files and aborted reads", async () => {
  const file = packed();
  await assert.rejects(openSnapshot(file.slice(0, -1)));
  await assert.rejects(openSnapshot(new Blob([gzipSync("not a checkpoint")])), /invalid/iu);
  class Oversized extends Blob {
    override get size() { return 515 * 1024 * 1024; }
    override stream(): never { throw new Error("Should never read"); }
  }
  await assert.rejects(openSnapshot(new Oversized()), /too large/iu);
  await assert.rejects(openSnapshot(file, AbortSignal.abort()), { name: "AbortError" });
});

test("supports only the configured guest sizes and checks each page against the actual size", async () => {
  const memoryBytes = 384 * 1024 * 1024;
  const { state } = await openSnapshot(packed({ memoryBytes }, [6143]));
  assert.equal(state.memory.length, memoryBytes);
  assert.equal(state.memory[memoryBytes - 65536], 42);
  const file = await snapshotFile({ state, screen: "" });
  assert.ok(file.size < 1024);
  await assert.rejects(openSnapshot(packed({ memoryBytes }, [6144])), /invalid/iu);
  await assert.rejects(openSnapshot(packed({ memoryBytes: 320 * 1024 * 1024 })), /incompatible/iu);
});

test("checks the binary signature and admits only the expected terminal device", async () => {
  await assert.rejects(openSnapshot(new Blob([gzipSync(Buffer.alloc(16, 255))])), /invalid/iu);
  const vsock = { ...header.devices.vsock, mounts: {} };
  await assert.rejects(openSnapshot(packed({ devices: { vsock } })), /incompatible/iu);
});

test("stops at a repeated page even when the rest of the stream has not arrived", async () => {
  const raw = gunzipSync(new Uint8Array(await packed({ chunks: 8192 }, [1, 1]).arrayBuffer()));
  const prefix = raw.subarray(0, 12 + raw.readUInt32LE(8) + 65540 + 4);
  const partial = gzipSync(prefix);
  const stream = new ReadableStream<Uint8Array<ArrayBuffer>>({
    start(controller) { controller.enqueue(new Uint8Array(partial)); },
  });
  class PendingFile extends Blob {
    override stream() { return stream; }
  }
  await assert.rejects(openSnapshot(new PendingFile(), AbortSignal.timeout(2000)), /invalid/iu);
});
