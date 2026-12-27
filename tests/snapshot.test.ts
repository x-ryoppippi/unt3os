import assert from "node:assert/strict";
import test from "node:test";
import { gzipSync, gunzipSync } from "node:zlib";
import pins from "../scripts/images.json" with { type: "json" };
import { openSnapshot, snapshotFile } from "../src/snapshot.ts";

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
  const state = await openSnapshot(packed());
  assert.equal(state.memory[65536], 42);
  assert.deepEqual(state.ttys, header.ttys);
  state.disks[0]!.name = "blob:https://example.com/temporary";
  const file = await snapshotFile(state);
  assert.ok(file.size < 1024);
  const raw = gunzipSync(new Uint8Array(await file.arrayBuffer()));
  assert.equal(raw.includes("blob:"), false);
  assert.equal(raw.readUInt32LE(12 + raw.readUInt32LE(8)), 1);
});

test("rejects incompatible guests and unexpected devices before boot", async () => {
  const cases = [
    { version: 2 }, { cpus: 2 }, { memoryBytes: 65536 }, { memory64: true },
    { monotonicMs: -1 }, { inputBytes: 1 }, { fingerprint: null },
    { disks: [{ ...header.disks[0], stamp: "sha256=other" }] }, { disks: [] },
    { devices: { ...header.devices, network: { mac: [] } } },
    { ttys: [] }, { ttys: [{ ...header.ttys[0], id: "invalid" }] },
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
    override get size() { return 514 * 1024 * 1024; }
    override stream(): never { throw new Error("Should never read"); }
  }
  await assert.rejects(openSnapshot(new Oversized()), /too large/iu);
  await assert.rejects(openSnapshot(file, AbortSignal.abort()), { name: "AbortError" });
});
