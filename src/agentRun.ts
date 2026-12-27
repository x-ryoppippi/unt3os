import type { PipeOptions, Subprocess, WorkerKernel } from "unkernel/web";
import { modelBridge } from "./localModel.ts";
import release from "../scripts/opencode/release.json" with { type: "json" };

type AgentProcess = Pick<Subprocess, "stdin" | "stdout" | "stderr" | "ended" | "kill" | "close">;
type AgentKernel = Pick<WorkerKernel, "addCommand" | "removeCommand"> & {
  spawn(file: string, args: string[], options: PipeOptions): Promise<AgentProcess>;
};

export type AgentEvent = {
  kind: "step" | "tool" | "answer" | "error";
  text: string;
};

export type AgentRun = {
  model: string;
  task: string;
  archive: Blob;
  signal: AbortSignal;
  update: (item: AgentEvent) => void;
};

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function brief(value: unknown, max: number) {
  if (typeof value !== "string") return "";
  const plain = value.replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu, "").trim();
  return plain.length > max ? plain.slice(0, max) + "…" : plain;
}

export function agentEvent(value: unknown): AgentEvent | undefined {
  if (!record(value)) return;
  if (value.type === "ready") return { kind: "step", text: "Starting OpenCode " + release.version + " as guest root…" };
  if (value.type === "error") return { kind: "error", text: "OpenCode reported an error in the guest." };
  const part = value.part;
  if (!record(part)) return;
  if (value.type === "text" && typeof part.text === "string") return { kind: "answer", text: brief(part.text, 2000) };
  if (value.type !== "tool_use" || !record(part.state)) return;
  const state = part.state;
  const input = record(state.input) ? state.input : {};
  const tool = brief(part.tool, 50);
  const subject = brief(input.path ?? input.command ?? input.pattern, 240).replace(/^\/workspace\/project\//, "");
  let output = "";
  if (tool === "shell") output = brief(state.output, 600);
  if (tool === "edit" && state.status === "completed" &&
      typeof input.oldString === "string" && typeof input.newString === "string") {
    const before = brief(input.oldString, 200).split("\n");
    const after = brief(input.newString, 200).split("\n");
    while (before.length && before[0] === after[0]) { before.shift(); after.shift(); }
    while (before.length && before.at(-1) === after.at(-1)) { before.pop(); after.pop(); }
    output = [...before.map(line => "- " + line), ...after.map(line => "+ " + line)].join("\n");
  }
  return {
    kind: state.status === "error" ? "error" : "tool",
    text: [tool, subject].filter(Boolean).join("  ") + (output ? "\n" + output : ""),
  };
}

async function events(stream: ReadableStream<Uint8Array>, update: AgentRun["update"]) {
  let text = "";
  let bytes = 0;
  let lines = 0;
  let done = false;
  let failed = false;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  for await (const chunk of stream) {
    bytes += chunk.length;
    if (bytes > 2 * 1024 * 1024) throw new Error("OpenCode produced too much output.");
    text += decoder.decode(chunk, { stream: true });
    let end;
    while ((end = text.indexOf("\n")) >= 0) {
      const raw = text.slice(0, end);
      text = text.slice(end + 1);
      if (!raw.trim()) continue;
      if (++lines > 1024) throw new Error("OpenCode produced too many events.");
      let data: unknown;
      try { data = JSON.parse(raw); }
      catch { throw new Error("Could not read OpenCode activity."); }
      if (!record(data)) continue;
      if (data.type === "error") failed = true;
      if (data.type === "step_start") done = false;
      if (data.type === "step_finish") done = record(data.part) && data.part.reason === "stop";
      const event = agentEvent(data);
      if (event) update(event);
    }
  }
  return !failed && done && !(text + decoder.decode()).trim();
}

export async function runOpenCode(vm: AgentKernel, run: AgentRun) {
  const { archive, task, update, signal } = run;
  if (!task.trim() || task.length > 4000 || task.includes("\0")) throw new Error("Use a task of 1 to 4,000 characters.");
  const grant = new AbortController();
  const active = AbortSignal.any([signal, grant.signal]);
  const chat = modelBridge(run.model, active, count => update({ kind: "step", text: "Asking Ollama · " + count }));
  const name = "unt3os-chat";
  active.throwIfAborted();
  let process: AgentProcess | undefined;
  let closing: Promise<void> | undefined;
  let finished = false;
  const stop = () => {
    process?.kill("SIGTERM");
    closing ??= process?.close().catch(() => {});
  };
  try {
    await vm.addCommand(name, async c => {
      if (active.aborted || c.args.length) return 1;
      try {
        return await chat(c.stdin, c.signal);
      } catch (error) {
        if (!c.signal.aborted && !active.aborted) grant.abort(error);
        return 1;
      }
    }, { timeout: 10_000 });
    active.throwIfAborted();
    process = await vm.spawn("/usr/bin/python3", [
      "-I", "/usr/local/lib/unt3os/opencode.py", task, release.binarySha256,
    ], {
      cwd: "/workspace/project", user: "root", pty: false, signal: active,
      env: { PATH: "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin" },
    });
    active.addEventListener("abort", stop, { once: true });
    if (active.aborted) stop();
    active.throwIfAborted();
    update({ kind: "step", text: "Unpacking OpenCode inside the guest…" });
    const [exit, complete] = await Promise.all([
      process.ended, events(process.stdout, update), process.stderr.cancel(),
      archive.stream().pipeTo(process.stdin, { signal: active }),
    ]);
    active.throwIfAborted();
    if (exit.type !== "exit" || exit.code !== 0 || !complete) {
      throw new Error("OpenCode did not finish the task. Review the files or rewind to try again.");
    }
    finished = true;
  } catch (error) {
    if (!active.aborted) grant.abort(error);
    throw active.reason;
  } finally {
    active.removeEventListener("abort", stop);
    // Revoke before waiting for guest cleanup. A restored PC never inherits this grant.
    grant.abort();
    await (closing ?? process?.close().catch(() => {}));
    try {
      await vm.removeCommand(name, { timeout: 5000 });
    } catch (error) {
      if (finished && !signal.aborted) throw error;
    }
  }
}
