import { createEffect, createSignal, For, onSettled, Show, untrack } from "solid-js";
import type { Terminal as XTerm } from "@xterm/xterm";
import type { Pty } from "unkernel/web";
import {
  Activity, ArrowDownToLine, ChevronDown, CircleCheck, CircleX, Columns2, Cpu, Eraser, Eye, FilePlus2,
  FileText, FolderOpen, HardDrive, LoaderCircle, Maximize2, Minimize2, PanelLeft,
  Play, RefreshCw, RotateCcw, Save, SquareTerminal, WifiOff, X, Zap,
} from "@lucide/solid";
import { Preview, type Output } from "./Preview";
import { AgentTools } from "./AgentTools";
import { CodeEditor } from "./CodeEditor";
import { Snapshots, type SnapshotIntent } from "./Snapshots";
import { Terminal, restoreScreen, saveScreen, showWelcome } from "./Terminal";
import { type Guest, type RestoredWorkspace, imageName, createGuest } from "./guest";
import { listFiles, readText, saveText, type WorkspaceFile } from "./files";
import { forEditor, fromEditor, lineEnding, type LineEnding } from "./lineEndings";
import { downloadFile } from "./download";

const commands = [
  { label: "System info", command: "unt3os info", icon: Cpu },
  { label: "Health check", command: "unt3os doctor", icon: Activity },
  { label: "Print greeting", command: "sh hello.sh", icon: Play },
  { label: "Run tests", command: "sh check.sh", icon: CircleCheck },
];

type Status = "Starting" | "Running" | "Exited" | "Failed";
type Document = { name: string; saved: string; text: string; ending: LineEnding };
function guestDocument(name: string, text: string): Document {
  return { name, text, saved: text, ending: lineEnding(text) };
}

type Result = { command: string; output: string; passed?: boolean };
const message = (error: unknown) => error instanceof Error ? error.message : String(error);

export function Workspace(props: {
  name: string;
  active: boolean;
  restored?: RestoredWorkspace;
  snapshot?: SnapshotIntent;
  saveMachine: () => void;
  closeSnapshot: () => void;
  resume: (restored: RestoredWorkspace) => void;
  restart: () => void;
  compare: (script: string) => void;
}) {
  const restored = untrack(() => props.restored);
  const lifetime = restored?.lifetime ?? new AbortController();
  let terminal: XTerm;
  let guest: Guest | undefined;
  let pty: Pty | undefined;
  let fileDialog!: HTMLDialogElement;
  let filename!: HTMLInputElement;
  let editor!: HTMLTextAreaElement;
  const [preview, setPreview] = createSignal<Output>();
  const [reporting, setReporting] = createSignal(false);
  const [progress, setProgress] = createSignal(0);
  const [status, setStatus] = createSignal<Status>("Starting");
  const [files, setFiles] = createSignal<WorkspaceFile[]>([]);
  const [doc, setDoc] = createSignal<Document>();
  const [editing, setEditing] = createSignal(false);
  const [result, setResult] = createSignal<Result>();
  const [error, setError] = createSignal("");
  const [fileError, setFileError] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  const [fullscreen, setFullscreen] = createSignal(false);
  const narrow = matchMedia("(max-width: 760px)");
  const [sidebar, setSidebar] = createSignal(!narrow.matches);
  const [showCommands, setShowCommands] = createSignal(!narrow.matches);
  const [exported, setExported] = createSignal("");
  const [dimensions, setDimensions] = createSignal("");
  const changed = () => doc()?.text !== doc()?.saved;
  const working = () => result() !== undefined && result()?.passed === undefined;
  const available = () => status() === "Running" || status() === "Exited";
  const fail = (reason: unknown) => { if (!lifetime.signal.aborted) setError(message(reason)); };

  async function refresh() {
    if (!guest) return;
    try {
      setFiles(await listFiles(guest));
    } catch (error) { fail(error); }
  }

  async function shell() {
    if (!guest) return;
    try {
      setStatus("Starting");
      pty = await guest.shell(terminal.cols, terminal.rows);
      lifetime.signal.throwIfAborted();
      setStatus("Running");
      const stream = pty.output.pipeTo(new WritableStream({
        write(chunk) {
          return new Promise<void>(resolve => terminal.write(chunk, resolve));
        },
      }), { signal: lifetime.signal });
      await Promise.all([stream, pty.ended]);
      if (!lifetime.signal.aborted) setStatus("Exited");
    } catch (reason) {
      if (!lifetime.signal.aborted) { fail(reason); setStatus("Failed"); }
    } finally { pty = undefined; }
  }

  async function showReport() {
    if (!guest || reporting() || (changed() && doc()?.name === "report.sh")) return;
    hideDrawer();
    setReporting(true);
    try {
      const response = await guest.exec("/bin/sh", ["report.sh"], {
        signal: AbortSignal.timeout(15000),
        maxBuffer: 32 * 1024,
      });
      if (response.exitCode !== 0) throw new Error(response.stderr || "The report failed.");
      setPreview({ name: "report.sh", html: response.stdout, report: true });
    } catch (reason) { fail(reason); }
    finally { setReporting(false); }
  }

  function syncPreview(name: string, saved: string) {
    setPreview(output => output && !output.report && output.name === name && output.html !== saved
      ? { ...output, html: saved }
      : output);
  }

  function displayed() {
    const output = preview();
    const current = doc();
    if (output && !output.report && current && output.name === current.name) {
      return { ...output, html: current.text };
    }
    return output;
  }

  async function boot(term: XTerm) {
    terminal = term;
    try {
      guest = restored?.guest ?? await createGuest(lifetime.signal, setProgress);
      lifetime.signal.throwIfAborted();
      if (restored) {
        await restoreScreen(terminal, restored);
        lifetime.signal.throwIfAborted();
      } else {
        showWelcome(terminal, guest.system);
      }
      void refresh();
      void shell();
    } catch (reason) {
      if (lifetime.signal.aborted) return;
      fail(reason);
      setStatus("Failed");
      lifetime.abort();
    }
  }

  let pendingRefresh: number | undefined;
  function input(data: string) {
    if (!pty) return;
    void pty.write(data).catch(fail);
    if (data.includes("\r") || data.includes("\n")) {
      clearTimeout(pendingRefresh);
      pendingRefresh = window.setTimeout(refresh, 350);
    }
  }

  function hideDrawer() {
    if (narrow.matches) setSidebar(false);
  }

  function discard() {
    return !changed() || confirm("Discard unsaved changes to " + doc()?.name + "?");
  }

  function editFile(name: string, text: string) {
    setDoc(guestDocument(name, text));
    syncPreview(name, text);
    setEditing(true);
    hideDrawer();
  }

  async function open(name: string) {
    if (!guest || busy()) return;
    if (doc()?.name === name && changed()) { setEditing(true); hideDrawer(); return; }
    if (!discard()) return;
    setBusy(true);
    setError("");
    try {
      editFile(name, await readText(guest, name));
    } catch (error) { fail(error); }
    finally { setBusy(false); }
  }

  async function createFile() {
    if (!guest || busy() || !discard()) return;
    const name = filename.value;
    setBusy(true);
    try {
      await saveText(guest, name, "", null);
      editFile(name, "");
      fileDialog.close();
      await refresh();
    } catch (error) { setFileError(message(error)); }
    finally { setBusy(false); }
  }

  async function save() {
    const current = doc();
    if (!current || !guest || !changed() || busy()) return;
    setBusy(true);
    setError("");
    try {
      await saveText(guest, current.name, current.text, current.saved);
      setDoc(item => item && { ...item, saved: current.text });
      syncPreview(current.name, current.text);
      await refresh();
    } catch (error) { fail(error); }
    finally { setBusy(false); }
  }

  function download() {
    const current = doc();
    if (!current) return;
    downloadFile(new Blob([current.text], { type: "text/plain;charset=utf-8" }), current.name);
  }

  async function run(command: string) {
    if (!guest || working()) return;
    hideDrawer();
    setResult({ command, output: "" });
    try {
      const response = await guest.exec("/bin/sh", ["-c", command], {
        signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(15000)]),
        maxBuffer: 32768,
      });
      setResult({ command, output: response.stdout + response.stderr, passed: response.exitCode === 0 });
      await refresh();
    } catch (error) {
      if (!lifetime.signal.aborted) setResult({ command, output: message(error), passed: false });
    }
  }

  createEffect(() => [props.active, editing(), status(), sidebar()] as const, ([active, edit, state, side]) => {
    if (!active || document.querySelector("dialog[open], :popover-open") || (side && narrow.matches)) return;
    if (edit) editor?.focus();
    else if (state === "Running") terminal?.focus();
  });

  onSettled(() => {
    const layout = () => {
      setSidebar(!narrow.matches);
      setShowCommands(!narrow.matches);
    };
    narrow.addEventListener("change", layout);
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (changed()) { event.preventDefault(); event.returnValue = true; }
    };
    const key = (event: KeyboardEvent) => {
      if (!props.active || document.querySelector("dialog[open], :popover-open")) return;
      if (event.key === "Escape") { setFullscreen(false); hideDrawer(); }
      if (editing() && event.key.toLowerCase() === "s" && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        void save();
      }
    };
    window.addEventListener("beforeunload", beforeUnload);
    window.addEventListener("keydown", key);
    return () => {
      clearTimeout(pendingRefresh);
      narrow.removeEventListener("change", layout);
      lifetime.abort();
      window.removeEventListener("beforeunload", beforeUnload);
      window.removeEventListener("keydown", key);
    };
  });

  return (
    <section hidden={!props.active} class={["workspace", { expanded: fullscreen(), "with-sidebar": sidebar(), "with-preview": !!preview() }]} aria-label={props.name}>
      <Show when={sidebar() && !fullscreen()}>
        <button tabindex="-1" aria-label="Hide explorer" class="shade" onClick={() => setSidebar(false)} />
        <aside>
          <div class="rail-header">
            <h2>Files</h2>
            <button class="icon" title="New file" aria-label="New file" disabled={!available() || busy()}
              onClick={() => { setFileError(""); filename.value = ""; fileDialog.showModal(); }}><FilePlus2 /></button>
            <button class="icon" title="Refresh files" aria-label="Refresh files" disabled={!available() || busy()} onClick={() => void refresh()}><RefreshCw /></button>
            <button class="icon mobile" aria-label="Close explorer" onClick={() => setSidebar(false)}><X /></button>
          </div>
          <div class="file-list">
            <div class="folder"><FolderOpen />/workspace</div>
            <For each={files()} keyed={file => file.name}>{file =>
              <button disabled={busy()} class={["file", { selected: doc()?.name === file().name && editing() }]} onClick={() => void open(file().name)}>
                {file().name.endsWith(".sh") ? <SquareTerminal class="script-icon" /> : <FileText />}
                <span>{file().name}</span><small>{file().size < 1024 ? file().size + " B" : Math.ceil(file().size / 1024) + " KB"}</small>
              </button>
            }</For>
          </div>
          <div class="commands">
            <h2><button class="commands-toggle" aria-expanded={showCommands() ? "true" : "false"} onClick={() => setShowCommands(!showCommands())}>
              <Zap />Quick commands<ChevronDown />
            </button></h2>
            <div hidden={!showCommands()}>
              <button class="command" disabled={!available() || reporting() || busy() || (changed() && doc()?.name === "report.sh")}
                onClick={() => void showReport()}><Eye /><span>View report<code>sh report.sh</code></span><Play class="run" /></button>
              <For each={commands}>{item =>
                <button class="command" disabled={!available() || working() || busy() || (changed() && item.command.startsWith("sh "))}
                  onClick={() => void run(item.command)}>
                  <item.icon /><span>{item.label}<code>{item.command}</code></span><Play class="run" />
                </button>
              }</For>
            </div>
          </div>
        </aside>
      </Show>
      <main>
        <div class={["tabs", { editing: editing() }]}>
          <Show when={!fullscreen()}>
            <button class="icon" aria-label="Toggle explorer" title="Toggle explorer" aria-expanded={sidebar() ? "true" : "false"} onClick={() => setSidebar(!sidebar())}><PanelLeft /></button>
          </Show>
          <button aria-pressed={!editing() ? "true" : "false"} class={["tab", { current: !editing() }]} disabled={busy()} onClick={() => { setEditing(false); terminal?.focus(); }}><SquareTerminal />Terminal</button>
          <Show when={doc()}>{current =>
            <div class={["tab", { current: editing() }]}>
              <button class="file-tab" title={current().name} aria-pressed={editing() ? "true" : "false"} onClick={() => setEditing(true)}>{changed() ? "● " : ""}{current().name}</button>
              <button class="icon" aria-label="Close file" disabled={busy()} onClick={() => { if (discard()) { setDoc(undefined); setEditing(false); } }}><X /></button>
            </div>
          }</Show>
          <div class="spacer" />
          <div class="tab-actions">
            <Show when={!editing()} fallback={
              <>
                <Show when={/\.html?$/i.test(doc()?.name ?? "")}><button class="icon" aria-label="Preview HTML" title="Preview HTML" onClick={() => { setFullscreen(false); setPreview({ name: doc()!.name, html: doc()!.saved }); }}><Eye /></button></Show>
                <Show when={doc()?.name.endsWith(".sh")}><button class="icon" aria-label="Compare this script" title="Compare this script in two fresh guests" onClick={() => props.compare(doc()!.text)}><Columns2 /></button></Show>
                <button class="icon" aria-label="Download file" title="Download file" onClick={download}><ArrowDownToLine /></button>
                <button class="save" disabled={!changed() || busy()} onClick={() => void save()}><Save />Save file</button>
              </>
            }>
              <button class="icon" title="Clear terminal" aria-label="Clear terminal" onClick={() => { terminal.clear(); terminal.focus(); }}><Eraser /></button>
            </Show>
            <button class="icon" aria-label={fullscreen() ? "Exit focus mode" : "Focus mode"} title="Toggle focus mode" onClick={() => setFullscreen(!fullscreen())}>
              {fullscreen() ? <Minimize2 /> : <Maximize2 />}
            </button>
          </div>
        </div>
        <Show when={error()}>
          <div role="alert" class="alert"><CircleX />{error()}<div class="spacer" />
            {status() === "Failed" ? <button onClick={props.restart}>Restart</button> : <button class="icon" aria-label="Dismiss" onClick={() => setError("")}><X /></button>}
          </div>
        </Show>
        <div class="screen" hidden={editing()}>
          <Terminal onReady={term => void boot(term)} onInput={input} onResize={(cols, rows) => {
            setDimensions(cols + " × " + rows);
            pty?.resize(cols, rows);
          }} />
          <Show when={status() === "Starting"}><div class="loading"><LoaderCircle />{progress() < 100 ? "Loading " + imageName + " · " + progress() + "%" : "Starting " + imageName + "…"}</div></Show>
          <Show when={status() === "Exited"}><button class="reopen" onClick={() => void shell()}>Open another shell</button></Show>
        </div>
        <Show when={editing() && doc()}>{current =>
          <CodeEditor inputRef={node => { editor = node; }} label="File contents" class="editor" readonly={busy()}
            language={current().name.split(".").at(-1)?.toLowerCase() ?? ""} value={forEditor(current().text)}
            onInput={text => setDoc(file => file && { ...file, text: fromEditor(text, file.ending) })} />
        }</Show>
        <Show when={result()}>{task =>
          <div class="output" aria-live="polite">
            <div class="output-heading">
              {working() ? <LoaderCircle /> : task().passed ? <CircleCheck class="ok" /> : <CircleX class="error" />}
              <code>{task().command}</code>
              <span>{working() ? "Running" : task().passed ? "Passed" : "Failed"}</span>
              <div class="spacer" />
              <button class="icon" aria-label="Close output" disabled={working()} onClick={() => setResult(undefined)}><X /></button>
            </div>
            <pre>{task().output}</pre>
          </div>
        }</Show>
      </main>
      <Show when={!fullscreen() && displayed()}>{output =>
        <Preview output={output()} refresh={() => void showReport()} close={() => setPreview(undefined)}
          busy={reporting() || busy() || (changed() && doc()?.name === "report.sh")} />
      }</Show>
      <Show when={props.snapshot}>{intent =>
        <Snapshots actions={{ intent: intent(), close: props.closeSnapshot, resume: props.resume,
          downloaded: () => setExported(new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })),
        }} name={props.name} saveScreen={() => saveScreen(terminal)} guest={status() === "Running" ? guest : undefined}
          changed={changed()} busy={busy() || working() || reporting()} />
      }</Show>
      <footer>
        <span class={["state", status().toLowerCase()]}><i />{status()}</span>
        <span class="platform"><Cpu />{imageName}</span>
        <span class="wide">{dimensions()}</span>
        <div class="spacer" />
        <Show when={props.active && available() && guest}>{instance =>
          <AgentTools name={props.name} guest={instance()} busy={() => working() || busy() || reporting() || changed()}
            updated={request => {
              void refresh();
              if (request.kind === "write") {
                syncPreview(request.name, request.text);
                if (doc()?.name === request.name && !changed()) setDoc(guestDocument(request.name, request.text));
              }
            }} />
        }</Show>
        <span class="wide"><WifiOff />Network off</span>
        <span class="storage">
          <HardDrive />
          <span>
            <Show when={!exported()}><button onClick={props.saveMachine}>Save before reloading</button></Show>
            <span role="status">
              <Show when={exported()}>{time => <>Download started <span>at {time()}</span></>}</Show>
            </span>
          </span>
        </span>
        <button aria-label="Restart workspace" title="Restart workspace" onClick={props.restart}><RotateCcw /><span>Restart</span></button>
      </footer>
      <dialog ref={fileDialog} aria-labelledby="create-file">
        <form onSubmit={event => { event.preventDefault(); void createFile(); }}>
          <div class="dialog-heading"><h2 id="create-file">New file</h2>
            <button type="button" class="icon" aria-label="Cancel" onClick={() => fileDialog.close()}><X /></button>
          </div>
          <label for={"file-" + props.name}>File name in /workspace</label>
          <input id={"file-" + props.name} ref={filename} required autocomplete="off" placeholder="example.sh" />
          <Show when={fileError()}><p class="error">{fileError()}</p></Show>
          <button type="submit" class="primary" disabled={busy()}>Create file</button>
        </form>
      </dialog>
    </section>
  );
}
