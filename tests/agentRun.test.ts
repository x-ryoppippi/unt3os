import assert from "node:assert/strict";
import test from "node:test";
import type { HostCommand, HostCommandContext } from "unkernel/web";
import { agentEvent, runOpenCode, type AgentEvent, type AgentRun } from "../src/agentRun.ts";
import release from "../scripts/opencode/release.json" with { type: "json" };

const answer = { type: "text", part: { text: "Checked." } };
const end = { type: "step_finish", part: { reason: "stop" } };
const lines = (...data: unknown[]) => data.map(item => JSON.stringify(item) + "\n").join("");

function context(args: string[] = []): HostCommandContext {
  return {
    name: "unt3os-chat", args, env: {}, cwd: "/", pid: 2, uid: 0, gid: 0, cols: 0, rows: 0,
    isTTY: { stdin: false, stdout: false, stderr: false }, signal: new AbortController().signal,
    stdin: new Blob(['{"messages":[{"role":"user","content":"total?"}]}']).stream(),
    stdout: new WritableStream(), stderr: new WritableStream(),
  };
}

function fixture(output = lines(answer, end)) {
  const controller = new AbortController();
  const events: AgentEvent[] = [];
  const task = "Review file\n--help";
  const run: AgentRun = {
    task, model: "fixture:local", archive: new Blob(["archive"]), signal: controller.signal,
    update: event => events.push(event),
  };
  const actions: string[] = [];
  const handler = Promise.withResolvers<HostCommand>();
  const bytes: Uint8Array[] = [];
  const vm: Parameters<typeof runOpenCode>[0] = {
    async addCommand(name, command) {
      assert.equal(name, "unt3os-chat");
      actions.push("add");
      handler.resolve(command);
    },
    async removeCommand(name) {
      assert.equal(name, "unt3os-chat");
      assert.equal(await (await handler.promise)(context()), 1);
      actions.push("remove");
    },
    async spawn(file, args, options) {
      assert.equal(file, "/usr/bin/python3");
      assert.deepEqual(args, ["-I", "/usr/local/lib/unt3os/opencode.py", task, release.binarySha256]);
      assert.equal(options.pty, false);
      assert.equal(options.cwd, "/workspace/project");
      assert.equal(options.user, "root");
      actions.push("spawn");
      return {
        stdin: new WritableStream({ write(value) { assert.ok(typeof value !== "string"); bytes.push(value); } }),
        stdout: new Blob([output]).stream(), stderr: new Blob().stream(),
        ended: Promise.resolve({ type: "exit", code: 0 }),
        kill() { actions.push("kill"); }, async close() { actions.push("close"); },
      };
    },
  };
  return { vm, run, handler, controller, events, actions, bytes };
}

test("only exposes bounded tool output and actual edit details as text", () => {
  assert.equal(agentEvent({ type: "tool_use", part: { tool: "edit", state: {
    status: "completed", input: { path: "/workspace/project/cart.py", oldString: "def total():\n    a", newString: "def total():\n    b" },
  } } })?.text, "edit  cart.py\n-     a\n+     b");
  assert.equal(agentEvent({ type: "text", part: { text: "\u001b\u202etest\u0000" } })?.text, "test");
  assert.equal(agentEvent({ type: "text", part: { text: "a".repeat(5000) } })?.text.length, 2001);
  assert.equal(agentEvent({ type: "tool_use", part: { tool: "read", state: {
    status: "completed", input: { path: "/workspace/project/test.py" }, output: "contents",
  } } })?.text, "read  test.py");
});

test("installs a one-run command and pipes the approved archive without interpreting the prompt", async () => {
  const { vm, run, events, actions, bytes } = fixture();
  await runOpenCode(vm, run);
  assert.deepEqual(actions, ["add", "spawn", "close", "remove"]);
  assert.equal(Buffer.concat(bytes).toString(), "archive");
  assert.deepEqual(events.at(-1), { kind: "answer", text: "Checked." });
});

test("no command is registered for invalid tasks or a cancelled run", async () => {
  const { vm, run, controller, actions } = fixture();
  for (const task of ["", "  ", "x".repeat(4001), "abc\0def"]) {
    await assert.rejects(runOpenCode(vm, { ...run, task }), /4,000/);
  }
  controller.abort();
  await assert.rejects(runOpenCode(vm, run), { name: "AbortError" });
  assert.deepEqual(actions, []);
});

test("revokes callbacks even if registration or spawn fails part-way", async () => {
  for (const phase of ["addCommand", "spawn"] as const) {
    const { vm, run, actions, handler } = fixture();
    if (phase === "addCommand") {
      const register = vm.addCommand;
      vm.addCommand = async (name, command) => { await register(name, command); throw new Error("link failed"); };
    } else vm.spawn = async () => { throw new Error("spawn failed"); };
    await assert.rejects(runOpenCode(vm, run), /failed/);
    assert.deepEqual(actions, ["add", "remove"]);
    assert.equal(await (await handler.promise)(context()), 1);
  }
});

test("a cancellation while spawn is in flight closes the process and leaves the command inert", async () => {
  const { vm, run, controller, handler, actions } = fixture();
  const spawn = vm.spawn;
  vm.spawn = async (...args) => {
    const proc = await spawn(...args);
    controller.abort();
    return proc;
  };
  await assert.rejects(runOpenCode(vm, run), { name: "AbortError" });
  assert.equal(await (await handler.promise)(context()), 1);
  assert.ok(actions.includes("kill") && actions.includes("close"));
  assert.equal(actions.at(-1), "remove");
});

test("requires a normal final stop even when the guest exits successfully", async () => {
  for (const text of [
    "", lines(answer), lines(answer, { type: "step_finish", part: { reason: "tool-calls" } }),
    lines(answer, end, { type: "step_start" }), lines({ type: "error" }, end),
    lines(answer, end) + "{", "bad data\n", lines("x").repeat(1025), "x".repeat(2 * 1024 * 1024 + 1),
  ]) {
    const { vm, run, actions } = fixture(text);
    await assert.rejects(runOpenCode(vm, run), /OpenCode/);
    assert.equal(actions.at(-1), "remove");
  }
});

test("a failed command removal cannot hide the original error or a cancellation", async () => {
  for (const cause of ["spawn", "stop", "success"]) {
    const { vm, controller, run, actions, handler } = fixture();
    vm.removeCommand = async () => {
      actions.push("remove");
      throw new Error("unlink failed");
    };
    if (cause === "spawn") vm.spawn = async () => { throw new Error("spawn failed"); };
    if (cause === "stop") vm.spawn = async () => { controller.abort(); throw controller.signal.reason; };
    if (cause === "success") await assert.rejects(runOpenCode(vm, run), /unlink failed/);
    else if (cause === "spawn") await assert.rejects(runOpenCode(vm, run), /spawn failed/);
    else await assert.rejects(runOpenCode(vm, run), { name: "AbortError" });
    assert.equal(actions.at(-1), "remove");
    assert.equal(await (await handler.promise)(context()), 1);
  }
});

test("revokes the grant before waiting for the guest connection to close", async () => {
  const { vm, run } = fixture();
  const spawn = vm.spawn;
  let revoked = false;
  vm.spawn = async (name, args, options) => ({
    ...await spawn(name, args, options),
    async close() { revoked = options.signal?.aborted === true; },
  });
  await runOpenCode(vm, run);
  assert.equal(revoked, true);
});

test("a tool error can be recovered before the normal stop", async () => {
  const { vm, run, events } = fixture(lines({
    type: "tool_use", part: { tool: "read", state: { status: "error" } },
  }, answer, end));
  await runOpenCode(vm, run);
  assert.ok(events.some(e => e.kind === "error"));
});
