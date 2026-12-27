import { createSignal, onSettled, Show, untrack } from "solid-js";
import { ArrowDownToLine, CopyPlus, FileBox, LoaderCircle, ShieldAlert, X } from "@lucide/solid";
import { downloadFile } from "./download";
import { createGuest, type Guest, type RestoredWorkspace } from "./guest";
import { openSnapshot, snapshotFile } from "./snapshot";
import "./snapshots.css";

export type SnapshotIntent = "save" | "duplicate" | File;

export interface SnapshotActions {
  intent: SnapshotIntent;
  close: () => void;
  resume: (restored: RestoredWorkspace) => void;
  downloaded: () => void;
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
  let job: AbortController | undefined;
  const intent = untrack(() => props.actions.intent);
  const file = typeof intent === "string" ? undefined : intent;
  const filename = file?.name ?? props.name.replace(/[^\p{L}\p{N}_-]+/gu, "-") + ".unt3os";
  const [activity, setActivity] = createSignal("");
  const [error, setError] = createSignal("");
  const blocked = () => {
    if (file) return;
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
    if (intent === "duplicate") void run();
    return () => job?.abort();
  });

  async function run() {
    if (job || blocked()) return;
    const lifetime = new AbortController();
    const { signal } = lifetime;
    job = lifetime;
    setError("");
    try {
      setActivity(file ? "Checking snapshot…" : "Capturing workspace…");
      const { state, screen } = file
        ? await openSnapshot(file, signal)
        : { state: await props.guest?.snapshot(signal), screen: props.saveScreen() };
      const tty = state?.ttys?.[0];
      if (!state || !tty) throw new Error("Terminal is unavailable");
      signal.throwIfAborted();
      if (intent === "save") {
        setActivity("Compressing snapshot…");
        const blob = await snapshotFile({ state, screen }, signal);
        signal.throwIfAborted();
        downloadFile(blob, filename);
        props.actions.downloaded();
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
      setError(file
        ? "Could not open this snapshot. Check that the file is complete and uses the same Ubuntu image and kernel build."
        : "Could not capture the running terminal. Your original workspace is still open.");
    }
  }

  return (
    <dialog ref={dialog} class="snapshots" aria-labelledby="snapshots-title"
      onCancel={event => { event.preventDefault(); close(); }}>
      <div class="dialog-heading">
        <h2 id="snapshots-title">{file ? "Open machine" : intent === "save" ? "Save machine" : "Duplicate workspace"}</h2>
        <button class="icon" aria-label="Close" onClick={close}><X /></button>
      </div>
      <Show when={intent !== "duplicate"} fallback={<p>The copy will run independently. Your original workspace stays open.</p>}>
        <p>{file ? "Resume this snapshot in a new workspace. Your current machine stays open."
          : "Save files, memory and running processes in one file. Open it later to continue from here. unt3os never uploads it."}</p>
        <div class="snapshot-file">
          <FileBox /><bdi>{filename}</bdi>
          {file && <small>{(file.size / 1048576).toFixed(1)} MiB</small>}
        </div>
        <div class="snapshot-warning">
          <ShieldAlert />
          <p>{file ? <><strong>Only open files you trust.</strong> Saved programs resume as root inside the guest.</>
            : <><strong>Keep this file private.</strong> Snapshots are unencrypted and can contain secrets.</>}</p>
        </div>
      </Show>
      <Show when={blocked()}><p class="snapshot-note">{blocked()}</p></Show>
      <Show when={activity()}><p class="snapshot-progress" role="status"><LoaderCircle />{activity()}</p></Show>
      <Show when={error()}><p class="error" role="alert">{error()}</p></Show>
      <div class="snapshot-actions">
        <button onClick={close}>Cancel</button>
        <Show when={!activity() && !(intent === "duplicate" && blocked())}>
          <button class="primary" disabled={!!blocked()} onClick={() => void run()}>
            {file ? "Open workspace" : intent === "save" ? <><ArrowDownToLine />Download snapshot</> : <><CopyPlus />Duplicate workspace</>}
          </button>
        </Show>
      </div>
    </dialog>
  );
}
