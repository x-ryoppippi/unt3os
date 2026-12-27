import { createSignal, For, Show } from "solid-js";
import { Link, Outlet } from "@tanstack/solid-router";
import { ArrowDownToLine, ArrowUpRight, BookOpen, Bot, Box, Check, ChevronDown, Columns2, CopyPlus, Ellipsis, FlaskConical, FolderOpen, Plus, X } from "@lucide/solid";
import { imageName, type RestoredWorkspace } from "./guest";
import { snapshotStem } from "./snapshot";
import type { SnapshotIntent } from "./Snapshots";
import { Compare } from "./Compare";
import { Workspace } from "./Workspace";
import type { AgentDeskProps } from "./AgentDesk";
import { AgentWorkspace } from "./AgentWorkspace";

interface Session {
  name: string;
  restored?: RestoredWorkspace;
  agent?: boolean;
  rewound?: AgentDeskProps["mode"];
}

const first: Session = /^\/agent\/?$/.test(location.pathname)
  ? { name: "agent-pc", agent: true } : { name: "playground" };
const limit = 3;

export function WorkbenchLayout() {
  return <><Workbench /><Outlet /></>;
}

function Workbench() {
  const [sessions, setSessions] = createSignal([first]);
  const [active, setActive] = createSignal(first);
  const [name, setName] = createSignal("");
  const [intent, setIntent] = createSignal<SnapshotIntent>();
  const [comparison, setComparison] = createSignal<{ script?: string }>();
  let dialog!: HTMLDialogElement;
  let workspaces!: HTMLDivElement;
  let actions!: HTMLDivElement;
  let picker!: HTMLInputElement;
  let input!: HTMLInputElement;
  const full = () => sessions().length >= limit;
  const limitHint = () => full() ? "Close a workspace to make room" : undefined;

  function select(session: Session) {
    workspaces.hidePopover();
    setActive(session);
  }

  function close(session: Session) {
    if (!confirm("Close “" + session.name + "”? All its files and changes will be lost.")) return;
    const others = sessions().filter(item => item !== session);
    if (!others[0]) return;
    setSessions(others);
    if (session === active()) select(others[0]);
  }

  function restart(session: Session) {
    if (!confirm("Restart “" + session.name + "”? This discards all files and starts a fresh Linux workspace.")) return;
    replace(session);
  }

  function replace(session: Session, restored?: RestoredWorkspace, rewound?: AgentDeskProps["mode"]) {
    const next = { name: session.name, agent: session.agent, restored, rewound };
    setSessions(items => items.map(item => item === session ? next : item));
    if (session === active()) select(next);
  }

  const inUse = (candidate: string) => sessions().some(s => s.name === candidate);

  function nextName(base: string, copy: boolean) {
    for (let n = 1; ; n++) {
      const suffix = (copy ? " copy" : "") + (n === 1 ? "" : " " + n);
      const candidate = Array.from(base).slice(0, 32 - suffix.length).join("").trimEnd() + suffix;
      if (!inUse(candidate)) return candidate;
    }
  }

  function open(session: Session) {
    if (full()) {
      session.restored?.lifetime.abort();
      return;
    }
    setSessions(items => [...items, session]);
    select(session);
  }

  function resume(restored: RestoredWorkspace) {
    const source = intent();
    const base = source instanceof File
      ? snapshotStem(source.name.replace(/\.unt3os$/i, ""))
      : active().name;
    setIntent(undefined);
    open({ name: nextName(base, source === "duplicate"), restored, agent: restored.guest.profile === "agent" });
  }

  function addAgent() {
    actions.hidePopover();
    open({ name: nextName("agent-pc", false), agent: true });
  }

  function add() {
    let id = 1;
    while (inUse("workspace-" + id)) id++;
    setName("workspace-" + id);
    workspaces.hidePopover();
    dialog.showModal();
    queueMicrotask(() => input.select());
  }

  function create() {
    if (!name().trim() || inUse(name().trim())) return;
    open({ name: name().trim() });
    dialog.close();
  }

  const saveMachine = () => setIntent("save");

  return (
    <div class="workbench">
      <header class="app-header">
        <div class="brand"><img src="/mark.svg" alt="" />unt3os</div>
        <button class="switcher" popovertarget="workspace-list" aria-label={"Switch workspace: " + active().name}>
          <Box /><span title={active().name}>{active().name}</span><ChevronDown />
        </button>
        <div ref={workspaces} id="workspace-list" class="menu workspace-list" popover="auto">
          <div class="eyebrow">Workspaces · {sessions().length}/{limit}</div>
          <For each={sessions()}>{session =>
            <div class="menu-row">
              <button onClick={() => select(session)} aria-current={active() === session ? "true" : undefined}>
                <Box /><span title={session.name}><bdi>{session.name}</bdi><small>{session.agent ? "Agent PC" : imageName}</small></span>
                <Show when={active() === session}><Check /></Show>
              </button>
              <Show when={sessions().length > 1}>
                <button class="icon" title={"Close " + session.name} aria-label={"Close " + session.name} onClick={() => close(session)}><X /></button>
              </Show>
            </div>
          }</For>
          <button class="add-workspace" onClick={add} disabled={full()} title={limitHint()}><Plus />New workspace</button>
          <Show when={full()}><p class="menu-hint">{limitHint()}</p></Show>
        </div>
        <div class="spacer" />
        <button class="guide-link new-agent" aria-label="New Agent PC" title={limitHint() ?? "Start a Linux PC for T3 Code or OpenCode"}
          disabled={full()} onClick={addAgent}><Bot />Agent PC</button>
        <a href="/repro" target="_blank" rel="noopener noreferrer" aria-label="Open repro lab" class="guide-link repro-link"><FlaskConical />Repro lab<ArrowUpRight /></a>
        <div class="header-rule" />
        <input ref={picker} type="file" hidden accept=".unt3os" disabled={full()} onChange={event => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file && !full()) setIntent(file);
        }} />
        <button class="guide-link open-machine" aria-label="Open machine" title={limitHint() ?? "Open a .unt3os snapshot"}
          disabled={full()} onClick={() => picker.click()}><FolderOpen />Open</button>
        <button class="guide-link duplicate-machine" aria-label="Duplicate workspace" disabled={full()}
          title={limitHint() ?? "Make an independent copy of this running machine"} onClick={() => setIntent("duplicate")}><CopyPlus />Duplicate</button>
        <button class="primary save-machine" aria-label="Save machine" onClick={saveMachine}>
          <ArrowDownToLine /><span>Save<span class="long-label"> machine</span></span>
        </button>
        <button class="icon more" popovertarget="more-actions" aria-label="More actions" title="More actions"><Ellipsis /></button>
        <div ref={actions} id="more-actions" class="menu tools-menu" popover="auto">
          <button class="compact-agent" disabled={full()} onClick={addAgent}><Bot />New Agent PC</button>
          <a class="compact-repro" href="/repro" target="_blank" rel="noopener noreferrer" aria-label="Open repro lab"
            onClick={() => actions.hidePopover()}><FlaskConical />Repro lab<ArrowUpRight /></a>
          <button onClick={() => { actions.hidePopover(); setComparison({}); }}><Columns2 />Compare shells</button>
          <Link to="/guide" aria-label="Guide" onClick={() => actions.hidePopover()}><BookOpen />Workspace guide</Link>
        </div>
      </header>
      <For each={sessions()}>{session => session.agent ?
        <AgentWorkspace name={session.name} active={session === active()} restored={session.restored} rewound={session.rewound}
          restart={() => restart(session)} replace={(state, mode) => replace(session, state, mode)}
          snapshot={session === active() ? intent() : undefined} closeSnapshot={() => setIntent(undefined)} resume={resume} /> :
        <Workspace name={session.name} active={session === active()} restored={session.restored}
          restart={() => restart(session)} compare={script => setComparison({ script })}
          snapshot={session === active() ? intent() : undefined}
          saveMachine={saveMachine} closeSnapshot={() => setIntent(undefined)} resume={resume} />
      }</For>
      <Show when={comparison()}>{initial =>
        <Compare initial={initial().script} close={() => setComparison(undefined)} />
      }</Show>
      <dialog ref={dialog} aria-labelledby="new-workspace">
        <form onSubmit={e => { e.preventDefault(); create(); }}>
          <div class="dialog-heading">
            <h2 id="new-workspace">New workspace</h2>
            <button type="button" class="icon" aria-label="Cancel" onClick={() => dialog.close()}><X /></button>
          </div>
          <label for="workspace-name">Name</label>
          <input id="workspace-name" ref={input} required maxlength={32} autocomplete="off" value={name()} onInput={e => setName(e.currentTarget.value)} />
          <Show when={inUse(name().trim())}><p class="error">This name is already in use.</p></Show>
          <p>Starts a fresh {imageName} guest. Save your machine to keep your work after closing this tab.</p>
          <button type="submit" class="primary" disabled={!name().trim() || inUse(name().trim())}>Create workspace</button>
        </form>
      </dialog>
    </div>
  );
}
