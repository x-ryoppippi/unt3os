import { createSignal, onSettled, Show, untrack } from "solid-js";
import { CircleCheck, CircleX, LoaderCircle, Play, Square, X } from "@lucide/solid";
import { createGuest, images, type Image } from "./guest";
import { forEditor, fromEditor, lineEnding } from "./lineEndings";
import "./compare.css";

const limit = 32 * 1024;
const encoder = new TextEncoder();
const sample = `#!/bin/sh
set -eu
. /etc/os-release
printf 'Distribution: %s\\n' "$PRETTY_NAME"
printf 'Kernel: %s\\n' "$(uname -r)"
printf 'Architecture: %s\\n' "$(uname -m)"
printf 'Package manager: '
command -v apt-get || command -v apk
`;

type State = "ready" | "preparing" | "running" | "finished" | "failed" | "stopped";
type Result = { state: State; progress: number; output: string; error?: string; exitCode?: number | null };
type Results = Record<Image, Result>;
const freshResults = (): Results => ({
  ubuntu: { state: "ready", progress: 0, output: "" },
  alpine: { state: "ready", progress: 0, output: "" },
});

export function Compare(props: { initial: string | undefined; close: () => void }) {
  let dialog!: HTMLDialogElement;
  let runController: AbortController | undefined;
  let disposed = false;
  const initial = untrack(() => props.initial ?? sample);
  const [script, setScript] = createSignal(initial);
  const ending = lineEnding(initial);
  const [compared, setCompared] = createSignal<string>();
  const [results, setResults] = createSignal<Results>(freshResults());
  const [busy, setBusy] = createSignal(false);
  const [stopping, setStopping] = createSignal(false);
  const [error, setError] = createSignal("");
  const size = () => encoder.encode(script()).byteLength;
  const statusLabel = (result: Result) => {
    if (result.state === "preparing") return `Loading ${result.progress}%`;
    if (result.state === "running") return "Running script";
    if (result.state === "finished") return `Exit ${result.exitCode ?? "signal"}`;
    if (result.state === "failed") return "Failed";
    if (result.state === "stopped") return "Stopped";
    return "Ready";
  };
  const statusIcon = (result: Result) => {
    if (result.state === "preparing" || result.state === "running") return <LoaderCircle />;
    if (result.state === "finished" && result.exitCode === 0) return <CircleCheck />;
    if (result.state === "failed" || result.state === "finished") return <CircleX />;
    return null;
  };

  function update(image: Image, patch: Partial<Result>) {
    if (disposed) return;
    setResults(current => ({ ...current, [image]: { ...current[image], ...patch } }));
  }

  function cancel() {
    if (!runController || stopping()) return;
    setStopping(true);
    runController.abort();
  }

  async function compare() {
    if (busy() || !script().trim() || size() > limit) return;
    const controller = new AbortController();
    const runSignal = AbortSignal.any([controller.signal, AbortSignal.timeout(120_000)]);
    const source = script();
    setCompared(source);
    const input = encoder.encode(source);
    runController = controller;
    setBusy(true);
    setStopping(false);
    setError("");
    setResults({
      ubuntu: { state: "preparing", progress: 0, output: "" },
      alpine: { state: "preparing", progress: 0, output: "" },
    });

    await Promise.all((Object.keys(images) as Image[]).map(async image => {
      const guestController = new AbortController();
      const guestSignal = AbortSignal.any([runSignal, guestController.signal]);
      let commandTimeout: AbortSignal | undefined;
      try {
        const guest = await createGuest(image, guestSignal, progress => update(image, { progress }));
        guestSignal.throwIfAborted();
        update(image, { state: "running", progress: 100 });
        commandTimeout = AbortSignal.timeout(30_000);
        const response = await guest.exec("/bin/sh", ["-s"], {
          input,
          maxBuffer: limit,
          signal: AbortSignal.any([guestSignal, commandTimeout]),
        });
        const output = [
          response.stdout,
          response.stderr ? `\n[stderr]\n${response.stderr}` : "",
        ].join("").slice(0, limit);
        update(image, { state: "finished", output, exitCode: response.exitCode });
      } catch (reason) {
        if (controller.signal.aborted) {
          update(image, { state: "stopped" });
          return;
        }
        const scriptTimedOut = commandTimeout?.aborted;
        const timedOut = runSignal.aborted;
        if (scriptTimedOut) guestController.abort();
        update(image, {
          state: "failed",
          error: scriptTimedOut
            ? "The script exceeded its 30-second limit."
            : timedOut
            ? "The guest did not finish within two minutes."
            : reason instanceof Error ? reason.message : "Could not run this script.",
        });
      } finally {
        guestController.abort();
      }
    }));

    controller.abort();
    if (runController === controller) runController = undefined;
    if (!disposed) {
      setBusy(false);
      setStopping(false);
    }
  }

  onSettled(() => {
    if (!dialog.open) dialog.showModal();
    const close = () => props.close();
    dialog.addEventListener("close", close);
    return () => {
      disposed = true;
      dialog.removeEventListener("close", close);
      runController?.abort();
    };
  });

  return (
    <dialog ref={dialog} class="compare-dialog" aria-labelledby="compare-title">
      <div class="compare-heading">
        <div>
          <p class="compare-eyebrow">Disposable environments</p>
          <h2 id="compare-title">Compare shells</h2>
          <p class="compare-intro">Run the same script in fresh Ubuntu and Alpine guests. Each guest is temporary and has no host files mounted.</p>
        </div>
        <button class="icon" aria-label="Close comparison" onClick={() => dialog.close()}><X /></button>
      </div>

      <label class="compare-label" for="compare-script">Script</label>
      <textarea
        id="compare-script"
        class="compare-editor"
        aria-label="Script to run in both guests"
        spellcheck={false}
        autocapitalize="off"
        autocomplete="off"
        autocorrect="off"
        value={forEditor(script())}
        onInput={event => setScript(fromEditor(event.currentTarget.value, ending))}
      />

      <div class="compare-actions">
        <span class="compare-hint">stdin · /bin/sh · {size().toLocaleString()} / {limit.toLocaleString()} bytes · 30 s per script</span>
        <Show when={busy()} fallback={
          <button class="primary compare-run" disabled={!script().trim() || size() > limit} onClick={() => void compare()}>
            <Play />Run on both
          </button>
        }>
          <button class="compare-stop" disabled={stopping()} onClick={cancel}><Square />{stopping() ? "Stopping…" : "Stop"}</button>
        </Show>
      </div>
      <Show when={error()}><p role="alert" class="compare-error">{error()}</p></Show>

      <Show when={compared() !== undefined && compared() !== script()}>
        <p role="status" class="compare-error">Script changed. The results below belong to the previous script.</p>
      </Show>
      <div class="compare-results" aria-live="polite">
        {(["ubuntu", "alpine"] as const).map(image => {
          const result = () => results()[image];
          return (
            <section class="compare-card" data-state={result().state} aria-label={images[image]}>
              <div class="compare-card-heading">
                <div>
                  <h3>{image === "ubuntu" ? "Ubuntu" : "Alpine"}</h3>
                  <span class="compare-version">{image === "ubuntu" ? "26.04 · glibc · apt" : "musl · apk"}</span>
                </div>
                <span class={[
                  "compare-status",
                  { "compare-success": result().state === "finished" && result().exitCode === 0 },
                  { "compare-failure": result().state === "failed" || result().state === "finished" && result().exitCode !== 0 },
                ]}>
                  {statusIcon(result())}{statusLabel(result())}
                </span>
              </div>
              <Show when={result().state === "preparing"}>
                <div class="compare-progress"><i style={{ width: `${result().progress}%` }} /></div>
              </Show>
              <Show when={result().error}><p class="compare-error">{result().error}</p></Show>
              <pre class="compare-output">{result().output || (result().state === "ready" ? "Output appears here after the script runs." : result().state === "finished" ? "(no output)" : "")}</pre>
            </section>
          );
        })}
      </div>
      <p class="compare-footnote">Opening the dialog does not execute the script. Each run starts two new guests, then stops them when it finishes.</p>
    </dialog>
  );
}
