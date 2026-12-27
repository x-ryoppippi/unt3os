import assert from "node:assert/strict";
import test from "node:test";
import { guestOperations } from "../src/guestOperations.ts";

test("a cancelled capture keeps its slot until the kernel settles", async () => {
  const { command, capture } = guestOperations();
  const kernel = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  const controller = new AbortController();
  const events: string[] = [];
  const first = capture(async () => {
    events.push("capture");
    started.resolve();
    await kernel.promise;
    controller.signal.throwIfAborted();
  });
  await started.promise;
  controller.abort();
  const refresh = command(async () => { events.push("refresh"); });
  const next = capture(async () => { events.push("retry"); });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events, ["capture"]);
  kernel.resolve();
  await assert.rejects(first, { name: "AbortError" });
  await Promise.all([refresh, next]);
  assert.deepEqual(events, ["capture", "refresh", "retry"]);
});

test("a snapshot waits for earlier commands, including a failed request", async () => {
  const { command, capture } = guestOperations();
  const response = Promise.withResolvers<void>();
  const events: string[] = [];
  const slow = command(async () => {
    await response.promise;
    events.push("finished");
  });
  const failed = command(async () => { throw new Error("guest busy"); });
  const save = capture(async () => { events.push("snapshot"); });
  await assert.rejects(failed, /guest busy/);
  response.resolve();
  await Promise.all([slow, save]);
  assert.deepEqual(events, ["finished", "snapshot"]);
});
