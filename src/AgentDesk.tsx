import { createEffect, createSignal, createUniqueId, For, Show } from "solid-js";
import type { Terminal as XTerm } from "@xterm/xterm";
import {
  ArrowDownToLine, ArrowLeft, Bot, ChevronRight, CircleX, Cpu, FileDiff, FileUp, FolderGit2, HardDrive, History,
  LoaderCircle, Maximize2, Minimize2, Play, RotateCcw, ShieldAlert, Square, SquareTerminal, Unplug, Zap,
} from "@lucide/solid";
import { CodeEditor } from "./CodeEditor";
import { Terminal } from "./Terminal";
import { GuestCommand, T3Brief } from "./T3Desk";
import type { CommandResult } from "./t3";
import { validModel } from "./localModel";
import "./agentDesk.css";

export type AgentDeskProps = {
  name: string;
  active: boolean;
  status: "Starting" | "Running" | "Exited" | "Failed";
  progress: number;
  system: string;
  dimensions: string;
  boot: (terminal: XTerm) => void;
  input: (data: string) => void;
  resize: (cols: number, rows: number) => void;
  reopen: () => void;
  restart: () => void;
  project: "sample" | "archive" | "restored" | undefined;
  sample: () => void;
  importZip: (file: File) => void;
  busy: string;
  running: boolean;
  error: string;
  mode: "T3 Code" | "OpenCode";
  changeMode: (mode: AgentDeskProps["mode"]) => void;
  command: (script: string) => void;
  result?: CommandResult;
  events: readonly { kind: "step" | "tool" | "answer" | "error"; text: string }[];
  run: (model: string, task: string) => void;
  cancel: () => void;
  canRewind: boolean;
  rewind: () => void;
  inspect: () => void;
  patch: string | undefined;
  download: () => void;
  hidePatch: () => void;
};

type View = "brief" | "activity" | "terminal";

const endpoint = "127.0.0.1:11434";
const sampleTask = "Fix the cart total. Run python3 test.py before and after your change.";
const origins = { sample: "Sample basket", archive: "Imported ZIP", restored: "Restored snapshot" };
const views: { id: View; label: string }[] = [
  { id: "brief", label: "Brief" },
  { id: "activity", label: "Activity" },
  { id: "terminal", label: "Terminal" },
];

const pixels = [
  "  hhhhhhhhhhhhhhhhhhhhhh  ",
  " hppppppppppppppppppppppm ",
  " hpbbbbbbbbbbbbbbbbbbbbpm ",
  " hpbbbttttttbbttttttbbbpm ",
  " hpbbbttttttbbttttttbbbpm ",
  " hpbbbbbttbbbbbbbttbbbbpm ",
  " hpbbbbbttbbbbbbttttbbbpm ",
  " hpbbbbbttbbbbbbbbttbbbpm ",
  " hpbbbbbttbbbbttbbttbbbpm ",
  " hpbbbbbttbbbbbttttbbbbpm ",
  " hpbbbbbbbbbbbbbbbbbbbbpm ",
  " hpppppppppppppppppppappm ",
  "  mmmmmmmmmmmmmmmmmmmmmm  ",
  "         dccccccd         ",
  "       cccccccccccc       ",
  "                          ",
  "  hphphphphphphphphphphph ",
  " hpmpmpmpmpmpmpmpmpmpmpmpm",
  " hppmpppmmmmmmmmmmpppmpppm",
  " ddddddddddddddddddddddddd",
];
const ink = [
  ["h", "#ffd3e8"], ["p", "#f592c1"], ["m", "#c95c94"], ["c", "#9e3e70"],
  ["d", "#652f57"], ["b", "#26192c"], ["t", "#ffbedd"], ["a", "#7cdbad"],
] as const;
const layers = ink.map(([key, fill]) => ({
  key, fill,
  d: pixels.flatMap((row, y) => Array.from(row.matchAll(new RegExp(key + "+", "g")),
    run => "M" + run.index + " " + y + "h" + run[0].length + "v1h-" + run[0].length + "z")).join(""),
}));

function PixelPc() {
  return (
    <svg class="desk-pixels" viewBox="0 0 26 20" shape-rendering="crispEdges" aria-hidden="true">
      {layers.map(layer => <path class={"ink-" + layer.key} fill={layer.fill} d={layer.d} />)}
    </svg>
  );
}

const clock = (seconds: number) => Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");

export function AgentDesk(props: AgentDeskProps) {
  const id = createUniqueId();
  let picker!: HTMLInputElement;
  let consent!: HTMLDialogElement;
  let rewinding!: HTMLDialogElement;
  let reviewButton!: HTMLButtonElement;
  let patchText!: HTMLTextAreaElement;
  const [view, setView] = createSignal<View>("brief");
  const [expanded, setExpanded] = createSignal(false);
  const [model, setModel] = createSignal("");
  const [draft, setDraft] = createSignal<string>();
  const [script, setScript] = createSignal<string>();
  const [elapsed, setElapsed] = createSignal(0);

  const t3 = () => props.mode === "T3 Code";
  const usingModel = () => !t3() && props.running;
  const task = () => draft() ?? (props.project === "sample" ? sampleTask : "");
  const idle = () => !props.busy && !props.running;
  const available = () => idle() && (props.status === "Running" || props.status === "Exited");
  const needsRecovery = () => props.status === "Failed" && idle();
  const reviewing = () => props.patch !== undefined;
  const activity = () => {
    if (props.busy) return props.busy;
    if (props.running) return t3() ? "Running guest command…" : "OpenCode is working…";
    return props.status === "Starting" ? "Starting Ubuntu…" : "";
  };
  const blocked = () => {
    if (needsRecovery()) return props.canRewind ? "Rewind or restart this PC to continue." : "Restart this PC to continue.";
    if (props.status === "Starting") return "You can fill this in while Ubuntu starts.";
    if (props.running) return "OpenCode is working. Stop it to change the task.";
    if (props.busy) return "Wait for the current step to finish.";
    if (!props.project) return "Add a project first.";
    if (props.status === "Exited") return "Open another shell in the terminal first.";
    if (!model().trim()) return "Enter the name of an installed Ollama model.";
    if (!validModel(model().trim())) return "Use a local Ollama model. Cloud models are unavailable.";
    if (!task().trim()) return "Describe the task.";
    if (task().trim().length > 4000) return "Keep your task under 4,001 characters.";
    return "";
  };

  createEffect(() => props.running, running => {
    if (!running) return;
    const start = Date.now();
    setElapsed(0);
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(timer);
  });

  createEffect(reviewing, (open, before) => {
    if (open) patchText.focus({ preventScroll: true });
    else if (before) reviewButton.focus({ preventScroll: true });
  });

  function allow() {
    consent.close();
    if (t3() || blocked()) return;
    setExpanded(false);
    setView("activity");
    props.run(model().trim(), task().trim());
  }

  function rewind() {
    rewinding.close();
    if (!idle() || !props.canRewind) return;
    if (reviewing()) props.hidePatch();
    props.rewind();
  }

  return (
    <div class={["desk", "show-" + view(), { working: props.running, expanded: expanded() }]}>
      <div class="desk-bar">
        <PixelPc />
        <div class="desk-identity">
          <h2>Agent PC</h2>
          <p>Ubuntu ARM64 <span>· Git, Python, Node and GCC</span></p>
        </div>
        <div class="spacer" />
        <div class="desk-now">
          <Show when={activity()}><LoaderCircle /></Show>
          <span role="status" title={activity()}>{activity()}</span>
          <Show when={props.running}><time aria-label="Elapsed time">{clock(elapsed())}</time></Show>
        </div>
        <Show when={props.running}>
          <button class="desk-stop" onClick={() => props.cancel()}><Square />Stop</button>
        </Show>
        <Show when={props.status === "Starting"}>
          <progress max="100" value={props.progress} aria-label="Ubuntu start-up" />
        </Show>
      </div>

      <div class="desk-tabs" role="group" aria-label="Agent PC views">
        <For each={views}>{item =>
          <button class={["tab", { current: view() === item.id }]} aria-pressed={view() === item.id ? "true" : "false"}
            onClick={() => setView(item.id)}>
            {item.id === "activity" && t3() ? "Commands" : item.label}<Show when={item.id === "activity" && props.running}><i class="desk-live" /></Show>
          </button>
        }</For>
      </div>

      <Show when={props.error || needsRecovery()}>
        <div class="alert desk-alert" role="alert">
          <CircleX /><bdi>{props.error || "This PC could not start."}</bdi>
          <Show when={needsRecovery()}><button onClick={() => props.restart()}>Restart</button></Show>
        </div>
      </Show>

      <div class="desk-body">
        <section class="desk-brief" aria-label="Brief">
          <div class="desk-modes" role="group" aria-label="Agent workflow">
            <For each={["T3 Code", "OpenCode"] as const}>{mode =>
              <button aria-pressed={props.mode === mode ? "true" : "false"} disabled={!idle() || reviewing()}
                onClick={() => props.changeMode(mode)}>{mode}</button>
            }</For>
          </div>
          <Show when={t3()} fallback={
            <Show when={!props.project}>
              <div class="desk-pitch">
                <h2>Give OpenCode its own Linux PC</h2>
                <p>It gets root inside the guest. Your computer’s folders stay outside.</p>
              </div>
            </Show>
          }>
            <T3Brief ready={!!props.project} sample={props.project === "sample"} />
          </Show>

          <div class="desk-step">
            <h3>Project</h3>
            <Show when={props.project} fallback={
              <div class="desk-sources">
                <div>
                  <p>A tiny Python basket with a wrong total and a test that catches it.</p>
                  <button class="primary" disabled={!available()} onClick={() => props.sample()}><Zap />Try sample</button>
                </div>
                <div>
                  <p>Bring a Git ZIP up to 8 MiB. Check it for secrets first.</p>
                  <code>git archive --format=zip -o project.zip HEAD</code>
                  <button class="desk-secondary" disabled={!available()} onClick={() => picker.click()}><FileUp />Import ZIP</button>
                </div>
              </div>
            }>{origin =>
              <div class="desk-project">
                <FolderGit2 />
                <span><code>/workspace/project</code><small>{origins[origin()]}</small></span>
              </div>
            }</Show>
            <input ref={picker} type="file" hidden accept=".zip,application/zip" onChange={event => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file && available()) props.importZip(file);
            }} />
          </div>

          <form class="desk-step" hidden={t3()} onSubmit={event => {
            event.preventDefault();
            if (!t3() && !blocked()) consent.showModal();
          }}>
            <h3>Agent</h3>
            <label for={id + "-model"}>Local model</label>
            <input id={id + "-model"} maxlength={225} value={model()} onInput={event => setModel(event.currentTarget.value)}
              disabled={props.running} aria-describedby={id + "-model-hint"} placeholder="e.g. qwen3-coder:30b"
              autocomplete="off" autocapitalize="off" spellcheck={false} />
            <p class="desk-hint" id={id + "-model-hint"}>Use a name from <code>ollama list</code> on this computer.</p>
            <label for={id + "-task"}>Task</label>
            <textarea id={id + "-task"} maxlength={4000} rows="5" value={task()} onInput={event => setDraft(event.currentTarget.value)}
              disabled={props.running} placeholder="What should change, and which command proves it works?" />
            <button type="submit" class="primary desk-run" disabled={!!blocked()} aria-describedby={id + "-run-hint"}><Play />Run OpenCode</button>
            <p class="desk-hint" id={id + "-run-hint"}>{blocked() || "You’ll see what it can access before it starts."}</p>
          </form>
        </section>

        <main class="desk-stage">
          <div class="desk-activity">
            <section class="desk-pane" aria-label={t3() ? "Commands" : "Activity"} hidden={reviewing()}>
              <div class="desk-pane-head">
                <h2>{t3() ? "Commands" : "Activity"}</h2>
                <div class="spacer" />
                <button class="desk-secondary" disabled={!idle() || !props.canRewind}
                  title={props.canRewind ? "Return to the saved checkpoint" : "A checkpoint is saved before you start"}
                  onClick={() => rewinding.showModal()}><History />Rewind</button>
                <button ref={reviewButton} class={["desk-secondary", { ready: props.events.length > 0 }]}
                  disabled={!available() || !props.project} title="Compare the project with the version you brought"
                  onClick={() => props.inspect()}><FileDiff />Review patch</button>
              </div>
              <Show when={t3()} fallback={
                <Show when={props.events.length > 0} fallback={
                  <div class="desk-empty">
                    <PixelPc />
                    <p>{props.running ? "Waiting for the first step. A local model can take a few minutes to load."
                      : "OpenCode’s steps, commands and answer appear here."}</p>
                    <ol>
                      <li>Save a checkpoint</li>
                      <li>Let OpenCode work</li>
                      <li>Review the patch</li>
                    </ol>
                  </div>
                }>
                  <div class="desk-scroll" tabindex="0" role="log" aria-label="OpenCode activity">
                    <ul>
                      <For each={props.events} keyed={false}>{event =>
                        <li class={"desk-" + event().kind}>
                          {event().kind === "error" ? <CircleX /> : event().kind === "answer" ? <Bot />
                            : event().kind === "tool" ? <SquareTerminal /> : <ChevronRight />}
                          <span class="desk-kind">{event().kind}: </span>
                          <bdi>{event().text}</bdi>
                        </li>
                      }</For>
                    </ul>
                  </div>
                </Show>
              }>
                <Show when={props.project} fallback={
                  <div class="desk-empty">
                    <PixelPc />
                    <h2>Give your agent a Linux PC in a tab</h2>
                    <p>Try the basket or import a ZIP. Duplicate the running PC, let your agent fix the copy and keep the patch.</p>
                  </div>
                }>
                  <GuestCommand enabled={idle() && props.status === "Running"}
                    script={script() ?? (props.project === "sample" ? "python3 test.py" : "")} edit={setScript}
                    canRewind={props.canRewind} command={props.command} result={props.result} />
                </Show>
              </Show>
            </section>

            <section class="desk-pane" aria-label="Patch preview" hidden={!reviewing()}>
              <div class="desk-pane-head">
                <button class="icon" aria-label="Back to activity" title="Back to activity" onClick={() => props.hidePatch()}><ArrowLeft /></button>
                <h2>Patch</h2>
                <div class="spacer" />
                <button class="desk-secondary ready" disabled={!props.patch} onClick={() => props.download()}><ArrowDownToLine />Download patch</button>
              </div>
              <p class="desk-review">{props.patch === "" ? "The project matches the version you brought."
                : "Read every change before you apply it outside this PC. Tests and build scripts can run code too."}</p>
              <CodeEditor inputRef={node => { patchText = node; }} class="desk-patch" label="Patch text" filename="changes.patch"
                value={props.patch === "" ? "No changes." : props.patch ?? ""} readonly wrap="off" onInput={() => {}} />
            </section>
          </div>

          <section class="desk-pane desk-terminal" aria-label="Terminal">
            <div class="desk-pane-head">
              <h2>Terminal</h2>
              <span class="desk-hint">Same PC, your own root shell</span>
              <div class="spacer" />
              <button class="icon desk-expand" aria-label={expanded() ? "Show activity" : "Expand terminal"}
                title={expanded() ? "Show activity" : "Expand terminal"} onClick={() => setExpanded(!expanded())}>
                {expanded() ? <Minimize2 /> : <Maximize2 />}
              </button>
            </div>
            <div class="screen">
              <Terminal onReady={terminal => props.boot(terminal)} onInput={data => props.input(data)}
                onResize={(cols, rows) => props.resize(cols, rows)} />
              <Show when={props.status === "Starting"}><div class="loading"><LoaderCircle />{props.progress < 100 ? "Loading Ubuntu · " + Math.round(props.progress) + "%" : "Starting Ubuntu…"}</div></Show>
              <Show when={props.status === "Exited"}><button class="reopen" onClick={() => props.reopen()}>Open another shell</button></Show>
            </div>
          </section>
        </main>
      </div>

      <footer>
        <span class={["state", props.status.toLowerCase()]}><i />{props.status}</span>
        <span class="platform desk-system" title={props.system}><Cpu /><bdi>{props.system || "Ubuntu ARM64"}</bdi></span>
        <span class="wide">{props.dimensions}</span>
        <div class="spacer" />
        <span class={{ "desk-open": usingModel() }}>
          {usingModel() ? <Zap /> : <Unplug />}{t3() ? "No host mounts" : usingModel() ? "Ollama access on" : "Ollama access off"}
        </span>
        <span class="wide"><HardDrive />Save machine before reloading</span>
        <button aria-label="Restart workspace" title="Restart workspace" onClick={() => props.restart()}><RotateCcw /><span>Restart</span></button>
      </footer>

      <dialog ref={consent} class="desk-dialog" aria-labelledby={id + "-consent"}>
        <div class="dialog-heading"><h2 id={id + "-consent"}>Let OpenCode work in this PC?</h2></div>
        <p>This run uses <bdi class="desk-model">{model().trim()}</bdi> for up to 15 minutes. The browser downloads OpenCode on first use (127 MB).</p>
        <dl>
          <dt>Can do</dt>
          <dd>Edit files and run any command as root in this guest, without asking you each time.</dd>
          <dt>Can send</dt>
          <dd>Every program in this guest can send project contents and tool output to Ollama at <code>{endpoint}</code> during this run.</dd>
          <dt>Stays outside</dt>
          <dd>Your computer’s folders. None are mounted here.</dd>
        </dl>
        <p class="desk-caution"><ShieldAlert /><span>Continue only if you trust this project and any snapshot you opened.</span></p>
        <p class="desk-hint">A new checkpoint replaces the previous one in memory. Switching workspaces stops the run and revokes model access.</p>
        <div class="desk-dialog-actions">
          <button type="button" onClick={() => consent.close()}>Cancel</button>
          <button type="button" class="primary" disabled={!!blocked()} onClick={allow}>Allow this run</button>
        </div>
      </dialog>

      <dialog ref={rewinding} class="desk-dialog" aria-labelledby={id + "-rewind"}>
        <div class="dialog-heading"><h2 id={id + "-rewind"}>Go back to the saved checkpoint?</h2></div>
        <p>Files, memory and running programs return to the checkpoint. Everything done since then is lost, including your own edits.</p>
        <div class="desk-dialog-actions">
          <button type="button" onClick={() => rewinding.close()}>Cancel</button>
          <button type="button" class="primary" disabled={!idle() || !props.canRewind} onClick={rewind}>Restore checkpoint</button>
        </div>
      </dialog>
    </div>
  );
}
