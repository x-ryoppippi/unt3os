import assert from "node:assert/strict";
import test from "node:test";
import { currentTask, maxCommand, runCommand, sampleDraft, validCommand } from "../src/t3.ts";

test("the T3 Code draft includes only the app origin and fixed sample instructions", () => {
  const origin = "http://127.0.0.1:5213";
  const draft = sampleDraft(new URL(origin + "/private-path?model=other&prompt=bad#private-data"));
  const link = new URL(draft.href);
  assert.equal(link.protocol, "t3code:");
  assert.equal(link.host, "new");
  assert.deepEqual([...link.searchParams], [["prompt", draft.prompt]]);
  assert.equal(link.hash, "");
  assert.match(draft.prompt, /http:\/\/127\.0\.0\.1:5213\/agent /);
  assert.match(draft.prompt, /Choose Try sample/);
  assert.equal(draft.href, sampleDraft(new URL(origin)).href);
  assert.equal(sampleDraft(new URL("https://example.test/path")).prompt.includes("https://example.test/agent"), true);
  assert.throws(() => sampleDraft(new URL("file:///app")));
  assert.match(currentTask(true), /current unt3os tab/);
  assert.doesNotMatch(currentTask(false), /cart\.py|https?:/);
  assert.match(currentTask(false), /ask before editing/);
});

test("guest commands preserve case, lines and punctuation and expose only printable results", async () => {
  const script = "printf '%s' 'A[B] C'\npython3 -B test.py";
  const output = await runCommand({
    async exec(file, args, options) {
      assert.equal(file, "/usr/bin/prlimit");
      assert.equal(args?.includes(script), false);
      assert.equal(args?.at(-1), "cd /workspace/project && exec /bin/bash /proc/self/fd/3 3<&0 </dev/null");
      assert.equal(options?.input, script);
      assert.equal(options?.maxBuffer, 65536);
      assert.ok(options?.signal);
      return { exitCode: 1, signal: null, stdout: "hi\n", stderr: "bad\u001b\u202e<script>" };
    },
  }, script, new AbortController().signal);
  assert.deepEqual(output, {
    script, status: "Exit 1", success: false, stdout: "hi\n", stderr: "bad\\u001b\\u202e<script>",
  });
});

test("blank, oversized, hidden and cancelled input never runs", async () => {
  const controller = new AbortController();
  const guest = { async exec(): Promise<never> { assert.fail("unexpected dispatch"); } };
  for (const script of [" ", "x".repeat(maxCommand + 1), "echo x\r", "x\u0000", "a\u202eb", "x\ud800"]) {
    assert.equal(validCommand(script), false);
    await assert.rejects(runCommand(guest, script, controller.signal), /visible command/);
  }
  controller.abort();
  await assert.rejects(runCommand(guest, "true", controller.signal), { name: "AbortError" });
});

test("cancellation wins over a late guest result", async () => {
  const controller = new AbortController();
  await assert.rejects(runCommand({
    async exec() {
      controller.abort();
      return { exitCode: 0, signal: null, stdout: "late", stderr: "" };
    },
  }, "echo late", controller.signal), { name: "AbortError" });
});
