import { createEffect, createSignal, onSettled, Show, untrack } from "solid-js";
import type { Terminal as XTerm } from "@xterm/xterm";
import type { Pty } from "unkernel/web";
import { AgentDesk, type AgentDeskProps } from "./AgentDesk";
import type { AgentEvent } from "./agentRun";
import { downloadFile } from "./download";
import { createGuest, type Guest, type RestoredWorkspace } from "./guest";
import { loadOpenCode } from "./images";
import { checkModel } from "./localModel";
import { importProject, projectPatch } from "./project";
import { sampleProject } from "./sampleProject";
import { checkpointFile, openSnapshot, snapshotStem } from "./snapshot";
import { Snapshots, type SnapshotIntent } from "./Snapshots";
import { runCommand, visibleText, type CommandResult } from "./t3";
import { restoreScreen, saveScreen } from "./Terminal";

export function AgentWorkspace(props: {
  name: string;
  active: boolean;
  restored?: RestoredWorkspace;
  rewound?: AgentDeskProps["mode"];
  snapshot?: SnapshotIntent;
  closeSnapshot: () => void;
  resume: (restored: RestoredWorkspace) => void;
  replace: (restored: RestoredWorkspace, mode: AgentDeskProps["mode"]) => void;
  restart: () => void;
}) {
  const restored = untrack(() => props.restored);
  const lifetime = restored?.lifetime ?? new AbortController();
  const { signal } = lifetime;
  const [status, setStatus] = createSignal<AgentDeskProps["status"]>("Starting");
  const [progress, setProgress] = createSignal(0);
  const [dimensions, setDimensions] = createSignal("");
  const [system, setSystem] = createSignal("");
  const [busy, setBusy] = createSignal("");
  const [error, setError] = createSignal("");
  const [project, setProject] = createSignal<AgentDeskProps["project"]>();
  const [patch, setPatch] = createSignal<{ bytes: Blob; preview: string }>();
  const [events, setEvents] = createSignal<AgentEvent[]>([]);
  const [running, setRunning] = createSignal(false);
  const [checkpoint, setCheckpoint] = createSignal<Blob>();
  const [mode, setMode] = createSignal<AgentDeskProps["mode"]>(untrack(() => props.rewound) ?? "T3 Code");
  const [result, setResult] = createSignal<CommandResult>();
  let guest: Guest | undefined;
  let terminal: XTerm;
  let shell: Pty | undefined;
  let task: AbortController | undefined;
  let restore: AbortController | undefined;

  function stop() {
    task?.abort();
    restore?.abort();
  }

  function update(event: AgentEvent) {
    if (!signal.aborted) setEvents(log => [...log.slice(-99), event]);
  }
  const step = (text: string) => update({ kind: "step", text });
  const idle = () => props.active && !busy() && !running() && !signal.aborted;
  const available = () => idle() && (status() === "Running" || status() === "Exited");
  const fail = (cause: unknown) => {
    if (!signal.aborted) setError(cause instanceof Error ? cause.message : "Guest operation failed.");
  };

  async function openShell() {
    if (!guest || shell) return;
    setStatus("Starting");
    try {
      shell = await guest.shell(terminal.cols, terminal.rows);
      signal.throwIfAborted();
      setStatus("Running");
      const stream = shell.output.pipeTo(new WritableStream<Uint8Array>({
        write(chunk) {
          return new Promise<void>(resolve => terminal.write(chunk, resolve));
        },
      }), { signal });
      await Promise.all([stream, shell.ended]);
      if (!signal.aborted) setStatus("Exited");
    } catch (e) {
      fail(e);
      if (!signal.aborted) setStatus("Failed");
    } finally {
      shell = undefined;
    }
  }

  async function boot(term: XTerm) {
    terminal = term;
    try {
      guest = restored?.guest ?? await createGuest(signal, setProgress, "agent");
      signal.throwIfAborted();
      setSystem(guest.system);
      if (restored) {
        await restoreScreen(terminal, restored);
        const hasProject = await guest.exec("/usr/bin/test", ["-d", "/workspace/project/.git"], {
          signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
        });
        if (hasProject.exitCode === 0) setProject("restored");
        step(props.rewound ? "Rewound to the saved checkpoint." : "Resumed this PC. Model access is off.");
      } else {
        terminal.writeln("\x1b[1;35munt3os\x1b[0m · Agent PC · Ubuntu ARM64");
        terminal.writeln("Guest root · No host mounts · Guest loopback only\r\n");
      }
      signal.throwIfAborted();
      void openShell();
    } catch (e) {
      fail(e);
      setStatus("Failed");
      lifetime.abort();
    }
  }

  async function action(label: string, operation: () => Promise<void>) {
    if (!idle()) return;
    setBusy(label);
    setError("");
    try {
      await operation();
    } catch (e) { fail(e); }
    finally { setBusy(""); }
  }

  function bring(file?: File) {
    const pc = guest;
    if (!pc || project() || !available()) return;
    void action("Preparing project…", async () => {
      if (file) await importProject(pc, file, signal);
      else await sampleProject(pc, signal);
      setProject(file ? "archive" : "sample");
      step("Project ready in /workspace/project. Git baseline recorded.");
    });
  }

  async function saveCheckpoint(pc: Guest, active: AbortSignal) {
    setBusy("Saving checkpoint…");
    const state = await pc.snapshot(active);
    const saved = await checkpointFile({ state, screen: saveScreen(terminal) }, active);
    active.throwIfAborted();
    setCheckpoint(saved);
    step("Checkpoint saved. You can rewind this PC after the run.");
  }

  const canRun = () => project() && !task && idle() && status() === "Running";

  async function command(script: string) {
    if (!guest || mode() !== "T3 Code" || !canRun() || patch() !== undefined) return;
    let started = false;
    task = new AbortController();
    const active = AbortSignal.any([signal, task.signal]);
    setRunning(true);
    setError("");
    setResult(undefined);
    try {
      if (!checkpoint()) await saveCheckpoint(guest, active);
      active.throwIfAborted();
      started = true;
      setBusy("Running guest command…");
      const output = await runCommand(guest, script, active);
      active.throwIfAborted();
      setResult(output);
    } catch (e) {
      if (active.aborted) setError(started ? "Command interrupted. Check running jobs and partial changes or rewind."
        : "Stopped before running the command.");
      else fail(e);
    } finally {
      task.abort();
      task = undefined;
      setRunning(false);
      setBusy("");
    }
  }

  async function run(model: string, prompt: string) {
    if (!guest?.runAgent || mode() !== "OpenCode" || !canRun()) return;
    task = new AbortController();
    const limit = AbortSignal.timeout(15 * 60_000);
    const active = AbortSignal.any([signal, task.signal, limit]);
    setRunning(true);
    setError("");
    setEvents([]);
    setPatch(undefined);
    setResult(undefined);
    try {
      setBusy("Checking local model…");
      await checkModel(model, active);
      await saveCheckpoint(guest, active);
      setBusy("Loading OpenCode…");
      const archive = await loadOpenCode(active, n => setBusy("Loading OpenCode · " + n + "%"));
      active.throwIfAborted();
      setBusy("");
      await guest.runAgent({ model, task: prompt, archive, signal: active, update });
      active.throwIfAborted();
      step("Run complete. Review the patch and check the tests.");
    } catch (e) {
      if (limit.aborted) setError("The 15-minute run limit was reached. Model access is off.");
      else if (active.aborted) step("Stopped. Model access is off. Review any partial changes or rewind.");
      else fail(e);
    } finally {
      task.abort();
      task = undefined;
      setRunning(false);
      setBusy("");
    }
  }

  function rewind() {
    const file = checkpoint();
    if (!file) return;
    void action("Restoring checkpoint…", async () => {
      const next = new AbortController();
      restore = next;
      try {
        const { state, screen } = await openSnapshot(file, next.signal);
        const tty = state.ttys?.[0];
        if (!tty) throw new Error("Missing checkpoint terminal.");
        const pc = await createGuest(next.signal, () => {}, state);
        if (!props.active || signal.aborted) next.abort();
        next.signal.throwIfAborted();
        restore = undefined;
        props.replace({ guest: pc, lifetime: next, screen, cols: tty.cols, rows: tty.rows }, mode());
      } catch (e) {
        if (next.signal.aborted) return;
        next.abort();
        throw e;
      } finally { restore = undefined; }
    });
  }

  function inspect() {
    const pc = guest;
    if (!pc || !available()) return;
    void action("Reading changes…", async () => {
      const bytes = await projectPatch(pc, signal);
      const preview = visibleText(new TextDecoder().decode(bytes));
      setPatch({ bytes: new Blob([new Uint8Array(bytes)], { type: "application/octet-stream" }), preview });
    });
  }

  createEffect(() => props.active, active => {
    if (!active) stop();
  });
  onSettled(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (running()) { e.preventDefault(); e.returnValue = true; }
    };
    window.addEventListener("pagehide", stop);
    window.addEventListener("beforeunload", warn);
    return () => {
      stop();
      lifetime.abort();
      window.removeEventListener("pagehide", stop);
      window.removeEventListener("beforeunload", warn);
    };
  });

  return (
    <section class="workspace agent-room" hidden={!props.active} aria-label={props.name}>
      <AgentDesk name={props.name} active={props.active} status={status()} progress={progress()} system={system()}
        dimensions={dimensions()} boot={term => void boot(term)}
        input={data => { if (props.active && shell) void shell.write(data).catch(fail); }}
        resize={(cols, rows) => { setDimensions(cols + " × " + rows); shell?.resize(cols, rows); }}
        reopen={() => void openShell()} restart={props.restart} project={project()}
        sample={() => bring()} importZip={file => bring(file)}
        busy={busy()} running={running()} error={error()} events={events()}
        mode={mode()} changeMode={next => { if (idle() && patch() === undefined) setMode(next); }}
        command={script => void command(script)} result={result()}
        run={(model, prompt) => void run(model, prompt)} cancel={() => task?.abort()}
        canRewind={!!checkpoint()} rewind={rewind} inspect={inspect} patch={patch()?.preview}
        download={() => {
          const change = patch();
          if (props.active && change?.bytes.size) downloadFile(change.bytes, snapshotStem(props.name) + ".patch");
        }}
        hidePatch={() => setPatch(undefined)} />
      <Show when={props.snapshot}>{intent =>
        <Snapshots actions={{ intent: intent(), close: props.closeSnapshot, resume: props.resume,
          downloaded: () => step("Machine download started."),
        }} name={props.name} guest={status() === "Running" ? guest : undefined}
          saveScreen={() => saveScreen(terminal)} busy={!!busy() || running()} changed={false} />
      }</Show>
    </section>
  );
}
