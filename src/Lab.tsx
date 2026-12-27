import { createSignal, onSettled, Show } from "solid-js";
import { ArrowLeft, Check, Copy, Download, FileCode, FileInput, FileText, Info, Link2, LoaderCircle, Monitor, Play, Square, Terminal, X } from "@lucide/solid";
import { decodeRepro, encodeRepro, parseRepro, serialiseRepro, type Repro } from "./repro";
import { runRepro, type Run } from "./runRepro";
import { forEditor, fromEditor, lineEnding } from "./lineEndings";
import { downloadFile } from "./download";
import { GuestFrame } from "./Preview";
import ubuntu from "../.cache/ubuntu/manifest.json";
import demoScript from "../guest/repro/run.sh?raw";
import demoInput from "../guest/repro/input.txt?raw";
import "./lab.css";

const example = { script: demoScript, input: demoInput, image: ubuntu.sha256 };
const message = (e: unknown) => e instanceof Error ? e.message : String(e);

export default function Lab() {
  const [source, setSource] = createSignal<Repro>();
  const [original, setOriginal] = createSignal<Repro>(example);
  const ending = (field: "script" | "input") => lineEnding(original()[field]);
  function openSource(value: Repro) {
    setOriginal(value);
    setSource(value);
  }
  const [shared, setShared] = createSignal(false);
  const [fingerprint, setFingerprint] = createSignal("");
  const [replay, setReplay] = createSignal(false);
  const [dirty, setDirty] = createSignal(false);
  const [status, setStatus] = createSignal("");
  const [error, setError] = createSignal("");
  const [result, setResult] = createSignal<Run>();
  const [last, setLast] = createSignal<Repro>();
  const [url, setUrl] = createSignal("");
  const [copied, setCopied] = createSignal(false);
  const [linkError, setLinkError] = createSignal("");
  let job: AbortController | undefined;
  let share!: HTMLDialogElement;
  let link!: HTMLInputElement;
  let upload!: HTMLInputElement;
  let revision = 0;

  const busy = () => !!status();
  const current = () => parseRepro(JSON.stringify({ version: 1, ...source() }));

  async function execute(value: Repro) {
    if (job) return;
    const task = new AbortController();
    job = task;
    setError("");
    setResult(undefined);
    setLast(value);
    setStatus("Starting…");
    try {
      const run = await runRepro(value, task.signal, progress => {
        if (job === task) setStatus(progress);
      });
      if (job === task) setResult(run);
    } catch (reason) {
      if (job === task) setError(task.signal.aborted ? "Run stopped." : message(reason));
    } finally {
      if (job === task) {
        job = undefined;
        setStatus("");
      }
    }
  }

  function run() {
    try { void execute(current()); } catch (e) { setError(message(e)); }
  }

  async function load(file?: File) {
    const version = ++revision;
    job?.abort();
    job = undefined;
    share.close();
    setStatus("");
    setSource(undefined);
    setError("");
    setResult(undefined);
    setDirty(false);
    setFingerprint("");
    setReplay(false);
    const fragment = location.hash;
    try {
      if (file) {
        if (file.size > 48 * 1024) throw new Error("Choose a repro JSON file up to 48 KiB.");
        const contents = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
        if (version !== revision) return;
        openSource(parseRepro(contents));
        setShared(true);
      } else if (fragment) {
        const value = await decodeRepro(fragment);
        const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(fragment));
        if (version !== revision || fragment !== location.hash) return;
        const bundled = value.image === example.image && value.script === example.script && value.input === example.input;
        const key = new Uint8Array(digest).toHex();
        const approved = value.image === ubuntu.sha256 && history.state?.unt3osReplay === key;
        openSource(value);
        setShared(!bundled);
        if (!bundled && value.image === ubuntu.sha256) setFingerprint(key);
        setReplay(approved);
        if (bundled) await execute(example);
        else if (approved) await execute(value);
      } else {
        openSource(example);
        setShared(false);
        await execute(example);
      }
    } catch (e) {
      if (version === revision) setError(message(e));
    }
  }

  function remember(allowed: boolean) {
    if (!fingerprint() || dirty()) return;
    try {
      history.replaceState({ ...history.state, unt3osReplay: allowed ? fingerprint() : null }, "");
      setReplay(allowed);
    } catch {
      setError("Could not change the reload setting for this history entry.");
    }
  }

  function updateImage() {
    setDirty(true);
    setSource(value => value && { ...value, image: ubuntu.sha256 });
  }

  function edit(field: "script" | "input", text: string) {
    setDirty(true);
    setSource(value => value && { ...value, [field]: fromEditor(text, ending(field)) });
  }

  async function prepareLink() {
    const version = ++revision;
    setLinkError("");
    setUrl("");
    setCopied(false);
    share.showModal();
    try {
      const fragment = await encodeRepro(current());
      if (version === revision) setUrl(location.origin + "/repro" + fragment);
    } catch (e) { if (version === revision) setLinkError(message(e)); }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(url());
      setCopied(true);
    } catch {
      link.select();
      setLinkError("Copy the selected link with your keyboard.");
    }
  }

  function download() {
    try {
      const file = new Blob([serialiseRepro(current())], { type: "application/json" });
      downloadFile(file, "unt3os-repro.json");
    } catch (e) { setLinkError(message(e)); }
  }

  onSettled(() => {
    const change = () => {
      if (!dirty() || confirm("Discard the edits and load the new example?")) void load();
    };
    const leave = (event: BeforeUnloadEvent) => {
      if (dirty()) {
        event.preventDefault();
        event.returnValue = true;
      }
    };
    window.addEventListener("hashchange", change);
    window.addEventListener("beforeunload", leave);
    void load();
    return () => {
      revision++;
      job?.abort();
      window.removeEventListener("hashchange", change);
      window.removeEventListener("beforeunload", leave);
    };
  });

  const stale = () => last()?.script !== source()?.script || last()?.input !== source()?.input;
  return (
    <div class="lab">
      <header class="app-header">
        <div class="brand"><img src="/mark.svg" alt="" />unt3os</div>
        <a class="guide-link" href="/" aria-label="Workbench"><ArrowLeft /><span>Workbench</span></a>
        <div class="spacer" />
        <input type="file" accept=".json,application/json" hidden ref={upload} onChange={e => {
          const file = e.currentTarget.files?.[0];
          if (file && (!dirty() || confirm("Load this example and discard the current edits?"))) void load(file);
          upload.value = "";
        }} />
        <button class="guide-link" aria-label="Open file" title="Open a repro JSON file" onClick={() => upload.click()}>
          <FileInput /><span>Open file</span>
        </button>
        <button class="guide-link lab-share" aria-label="Share repro" disabled={!source()} onClick={() => void prepareLink()}>
          <Link2 /><span>Share repro</span>
        </button>
      </header>
      <main class="lab-body">
        <div class="lab-intro">
          <div>
            <h1>Reproduce a bug</h1>
            <p>Run a script in a fresh Ubuntu guest. Share the script and its input in one link.</p>
          </div>
          <div class="lab-meta"><Monitor aria-hidden="true" />Ubuntu 26.04 · ARM64 · No host mounts</div>
        </div>
        <Show when={error()}><div role="alert" class="alert">{error()} <Show when={!source()}><a href="/repro">Open example</a></Show></div></Show>

        <Show when={source()}>{value =>
          <>
            <div class="lab-notice">
              <Info aria-hidden="true" />
              <div>
                {dirty()
                  ? "Edits stay in this tab. Share a new link or download the JSON to keep your changes."
                  : shared()
                    ? replay()
                      ? "You enabled automatic runs for this exact link in this tab."
                      : "Shared code. Review the script and input before running it in a fresh guest."
                    : <><b>Example</b> Kai and kai count as two people. Change <code>key = $0</code> to <code>key = tolower($0)</code> and run the check again.</>}
                <Show when={fingerprint() && !dirty() && (result() || replay())}>
                  <label class="lab-replay">
                    <input type="checkbox" checked={replay()} onChange={e => remember(e.currentTarget.checked)} />
                    Run this exact link on reload in this tab
                  </label>
                </Show>
                <Show when={value().image !== ubuntu.sha256}>
                  <strong> This example used a different Ubuntu image. Runs here use the current version. Sharing preserves the original image reference.</strong>
                  <button class="lab-migrate" onClick={updateImage}>Use the current image for sharing</button>
                </Show>
              </div>
            </div>
            <div class="lab-grid">
              <section class="lab-source" aria-label="Reproduction files">
                <div class="lab-heading">
                  <FileCode aria-hidden="true" /><label for="script">run.sh</label><Show when={ending("script") === "\r\n"}><span>CRLF</span></Show>
                  <div class="spacer" />
                  <Show when={busy()} fallback={
                    <button class="primary" disabled={!value().script.trim()} onClick={run}><Play />Run in Ubuntu</button>
                  }>
                    <button class="lab-stop" onClick={() => job?.abort()}><Square />Stop</button>
                  </Show>
                </div>
                <textarea id="script" spellcheck={false} autocomplete="off" autocapitalize="off" autocorrect="off" wrap="off"
                  value={forEditor(value().script)} onInput={e => edit("script", e.currentTarget.value)} />
                <label class="lab-heading" for="input"><FileText aria-hidden="true" />input.txt<Show when={ending("input") === "\r\n"}> · CRLF</Show></label>
                <textarea id="input" spellcheck={false} autocomplete="off" autocapitalize="off" autocorrect="off"
                  value={forEditor(value().input)} onInput={e => edit("input", e.currentTarget.value)} />
              </section>
              <section class="lab-result" aria-label="Run result">
                <div class="lab-heading" aria-live="polite">
                  <Terminal aria-hidden="true" />Output
                  <div class="spacer" />
                  <Show when={busy()}><LoaderCircle aria-hidden="true" /><span>{status()}</span></Show>
                  <Show when={result()}>{run =>
                    <>
                      <Show when={stale()}><span>Source changed</span></Show>
                      <span class={run().exitCode === 0 ? "lab-exit ok" : "lab-exit error"}>Exit {run().exitCode ?? "unknown"}</span>
                    </>
                  }</Show>
                </div>

                <Show when={result()} fallback={
                  <p class="lab-empty">
                    {busy() ? "Starting a separate Linux guest in this tab." :
                      "Run the script to see stdout, stderr and the exit code. Write index.html to preview a static report here."}
                  </p>
                }>{run =>
                  <>
                    <pre>{run().stdout || (!run().stderr ? "(no output)" : "")}<span class="error">{run().stderr}</span></pre>
                    <Show when={run().files.length > 0}>
                      <div class="lab-heading generated"><FileText aria-hidden="true" />Created <span>{run().files.join(", ")}</span></div>
                    </Show>
                    <Show when={run().warning}><p class="lab-warning">{run().warning}</p></Show>
                    <Show when={run().preview}>{html => <GuestFrame html={html()} />}</Show>
                  </>
                }</Show>
              </section>
            </div>
            <p class="lab-note">The guest stops after each run. Keep scripts self-contained. No guest internet, 15 seconds per script, up to 32 KiB of output.</p>
          </>
        }</Show>
      </main>
      <dialog ref={share} aria-label="Share repro">
        <div class="dialog-heading">
          <h2>Share repro</h2>
          <button class="icon" aria-label="Close sharing" onClick={() => share.close()}><X /></button>
        </div>
        <p>Anyone with the link can read <code>run.sh</code> and <code>input.txt</code>. Keep secrets out. The code is compressed into the link and may appear in browser history.</p>
        <Show when={url()}>
          <input aria-label="Reproduction link" ref={link} readonly value={url()} onFocus={e => e.currentTarget.select()} />
          <p>{url().length.toLocaleString("en-GB")} characters · gzip · no upload</p>
          <button class="primary" onClick={() => void copy()}>{copied() ? <Check /> : <Copy />}{copied() ? "Copied" : "Copy link"}</button>
        </Show>
        <Show when={linkError()}><p role="alert" class="error">{linkError()}</p></Show>
        <button class="download-link" onClick={download}><Download />Download JSON</button>
      </dialog>
    </div>
  );
}
