import { createSignal, onSettled, Show } from "solid-js";
import { ArrowDownToLine, ChevronRight, CopyPlus, FileBox, FolderOpen, LoaderCircle, X } from "@lucide/solid";
import { downloadFile } from "./download";
import { createGuest, type Guest, type RestoredWorkspace } from "./guest";
import { openSnapshot, snapshotFile } from "./snapshot";
import "./snapshots.css";

export interface SnapshotActions {
  full: boolean;
  close: () => void;
  resume: (restored: RestoredWorkspace) => void;
}

export function Snapshots(props: {
  actions: SnapshotActions;
  name: string;
  guest?: Guest;
  saveScreen: () => string;
  busy: boolean;
  changed: boolean;
}) {
  let dialog!: HTMLDialogElement;
  let picker!: HTMLInputElement;
  let job: AbortController | undefined;
  const [selected, setSelected] = createSignal<File>();
  const [activity, setActivity] = createSignal("");
  const [error, setError] = createSignal("");
  const blocked = () => {
    if (props.changed) return "Save your editor changes before taking a snapshot.";
    if (!props.guest) return "Start a terminal before taking a snapshot.";
    if (props.busy) return "Wait for the current operation to finish.";
  };

  function close() {
    job?.abort();
    dialog.close();
    props.actions.close();
  }

  onSettled(() => {
    dialog.showModal();
    return () => job?.abort();
  });

  function choose(file?: File) {
    setError("");
    setSelected(file);
    picker.value = "";
  }

  async function run(action: "download" | "duplicate" | File) {
    if (job || (action !== "download" && props.actions.full)) return;
    if (typeof action === "string" && blocked()) return;
    const lifetime = new AbortController();
    const { signal } = lifetime;
    job = lifetime;
    setError("");
    try {
      setActivity(typeof action === "string" ? "Capturing workspace…" : "Checking snapshot…");
      const snapshot = typeof action === "string"
        ? { state: await props.guest?.snapshot(signal), screen: props.saveScreen() }
        : await openSnapshot(action, signal);
      const { state, screen } = snapshot;
      const tty = state?.ttys?.[0];
      if (!state || !tty) throw new Error("Terminal is unavailable");
      signal.throwIfAborted();
      if (action === "download") {
        setActivity("Compressing snapshot…");
        const blob = await snapshotFile({ state, screen }, signal);
        signal.throwIfAborted();
        const name = props.name.replace(/[^\p{L}\p{N}_-]+/gu, "-");
        downloadFile(blob, "unt3os-" + name + ".unt3os");
        close();
        return;
      }
      setActivity("Resuming workspace…");
      const guest = await createGuest(signal, percent => {
        setActivity(percent === 100 ? "Reconnecting terminal…" : "Verifying Ubuntu · " + percent + "%");
      }, state);
      signal.throwIfAborted();
      const { resume } = props.actions;
      job = undefined;
      dialog.close();
      resume({ guest, lifetime, screen, rows: tty.rows, cols: tty.cols });
    } catch {
      if (signal.aborted) return;
      lifetime.abort();
      job = undefined;
      setActivity("");
      setError(typeof action !== "string"
        ? "Could not open this snapshot. Check that the file is complete and uses the same Ubuntu image and kernel build."
        : "Could not capture the running terminal. Your original workspace is still open.");
    }
  }

  return (
    <dialog ref={dialog} class="snapshots" aria-labelledby="snapshots-title"
      onCancel={event => { event.preventDefault(); close(); }}>
      <div class="dialog-heading">
        <h2 id="snapshots-title">Snapshots</h2>
        <button class="icon" aria-label="Close snapshots" onClick={close}><X /></button>
      </div>
      <input ref={picker} type="file" hidden accept=".unt3os" disabled={!!activity() || props.actions.full}
        onChange={event => choose(event.currentTarget.files?.[0])} />
      <Show when={selected()} fallback={
        <>
          <p class="snapshot-source">Current workspace <bdi>{props.name}</bdi></p>
          <div class="snapshot-options">
            <button aria-label="Download snapshot" disabled={!!activity() || !!blocked()} onClick={() => void run("download")}>
              <ArrowDownToLine /><span>Download snapshot<small>Save files, processes and the shell in a .unt3os file.</small></span>
            </button>
            <button aria-label="Duplicate workspace" disabled={!!activity() || !!blocked() || props.actions.full} onClick={() => void run("duplicate")}>
              <CopyPlus /><span>Duplicate workspace<small>Try a change in an independent copy.</small></span>
            </button>
            <button aria-label="Open snapshot" disabled={!!activity() || props.actions.full} onClick={() => picker.click()}>
              <FolderOpen /><span>Open snapshot<small>Resume a local file in a new workspace.</small></span><ChevronRight />
            </button>
          </div>
          <Show when={blocked()}><p class="snapshot-note">{blocked()}</p></Show>
          <Show when={props.actions.full}><p class="snapshot-note">Close a workspace to make room for another.</p></Show>
          <p>Snapshots stay on your device. Files and memory may contain secrets and are saved without encryption.</p>
        </>
      }>{file =>
        <>
          <div class="snapshot-file"><FileBox /><bdi>{file().name}</bdi><small>{(file().size / 1048576).toFixed(1)} MiB</small></div>
          <p><strong>Only open snapshots you trust.</strong> Saved programs resume with root access inside a new Linux guest. Your current workspace stays open.</p>
          <div class="snapshot-actions">
            <button disabled={!!activity()} onClick={() => choose()}>Back</button>
            <button class="primary" disabled={!!activity() || props.actions.full} onClick={() => void run(file())}>Open workspace</button>
          </div>
        </>
      }</Show>
      <Show when={activity()}><p class="snapshot-progress" role="status"><LoaderCircle />{activity()}</p></Show>
      <Show when={error()}><p class="error" role="alert">{error()}</p></Show>
    </dialog>
  );
}
