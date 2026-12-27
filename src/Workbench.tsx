import { createSignal, For, Show, onSettled } from "solid-js";
import { Link, Outlet } from "@tanstack/solid-router";
import { BookOpen, Box, Camera, Check, ChevronDown, Columns2, FlaskConical, Plus, X } from "@lucide/solid";
import { imageName, type RestoredWorkspace } from "./guest";
import { Compare } from "./Compare";
import { Workspace } from "./Workspace";

interface Session {
  name: string;
  restored?: RestoredWorkspace;
}

const first: Session = { name: "playground" };
const limit = 3;

export function WorkbenchLayout() {
  return <><Workbench /><Outlet /></>;
}

function Workbench() {
  const [sessions, setSessions] = createSignal([first]);
  const [active, setActive] = createSignal(first);
  const [name, setName] = createSignal("");
  const [menu, setMenu] = createSignal(false);
  const [snapshots, setSnapshots] = createSignal(false);
  const [comparison, setComparison] = createSignal<{ script?: string }>();
  let dialog!: HTMLDialogElement;
  let selector!: HTMLDivElement;
  let input!: HTMLInputElement;

  onSettled(() => {
    const outside = (event: Event) => {
      if (event.target instanceof Node && !selector.contains(event.target)) setMenu(false);
    };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") setMenu(false); };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
    };
  });

  function select(session: Session) {
    setActive(session);
    setMenu(false);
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
    const next = { name: session.name };
    setSessions(items => items.map(item => item === session ? next : item));
    select(next);
  }

  function nextName() {
    let id = 1;
    while (sessions().some(s => s.name === "workspace-" + id)) id++;
    return "workspace-" + id;
  }

  function open(session: Session) {
    setSessions(items => [...items, session]);
    select(session);
  }

  function resume(restored: RestoredWorkspace) {
    setSnapshots(false);
    open({ name: nextName(), restored });
  }

  function add() {
    setName(nextName());
    setMenu(false);
    dialog.showModal();
    queueMicrotask(() => input.select());
  }

  const duplicate = () => sessions().some(s => s.name === name().trim());

  function create() {
    if (!name().trim() || duplicate() || sessions().length >= limit) return;
    open({ name: name().trim() });
    dialog.close();
  }

  return (
    <div class="workbench">
      <header class="app-header">
        <div class="brand"><img src="/mark.svg" alt="" />unt3os</div>
        <div ref={selector} class="selector">
          <button class="switcher" aria-expanded={menu() ? "true" : "false"} aria-label={"Switch workspace: " + active().name} onClick={() => setMenu(!menu())}>
            <Box /><span>{active().name}</span><ChevronDown />
          </button>
          <Show when={menu()}>
            <div class="menu">
              <div class="eyebrow">Workspaces · {sessions().length}/{limit}</div>
              <For each={sessions()}>{session =>
                <div class="menu-row">
                  <button onClick={() => select(session)}>
                    <Box /><span>{session.name}<small>{imageName}</small></span>
                    <Show when={active() === session}><Check /></Show>
                  </button>
                  <Show when={sessions().length > 1}>
                    <button class="icon" title={"Close " + session.name} aria-label={"Close " + session.name} onClick={() => close(session)}><X /></button>
                  </Show>
                </div>
              }</For>
            </div>
          </Show>
        </div>
        <div class="spacer" />
        <button class="guide-link" aria-label="Snapshots" title="Snapshots" onClick={() => setSnapshots(true)}><Camera /><span>Snapshots</span></button>
        <a href="/repro" target="_blank" rel="noopener noreferrer" aria-label="Open repro lab" title="Reproduce a bug in a new tab" class="guide-link repro-link"><FlaskConical /><span>Repro lab</span></a>
        <button class="guide-link" aria-label="Compare shells" title="Compare shells" onClick={() => setComparison({})}><Columns2 /><span>Compare</span></button>
        <Link class="guide-link" to="/guide" aria-label="Guide"><BookOpen /><span>Guide</span></Link>
        <button class="primary" aria-label="New workspace" onClick={add} disabled={sessions().length >= limit}
          title={sessions().length >= limit ? "Close a workspace to make room" : "New workspace"}>
          <Plus /><span>New workspace</span>
        </button>
      </header>
      <For each={sessions()}>{session =>
        <Workspace name={session.name} active={session === active()} restored={session.restored}
          restart={() => restart(session)} compare={script => setComparison({ script })}
          snapshots={snapshots() && session === active() ? {
            full: sessions().length >= limit, close: () => setSnapshots(false), resume,
          } : undefined} />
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
          <Show when={duplicate()}><p class="error">This name is already in use.</p></Show>
          <p>Starts a fresh {imageName} guest. Download a snapshot to keep your work after closing this tab.</p>
          <button type="submit" class="primary" disabled={!name().trim() || duplicate()}>Create workspace</button>
        </form>
      </dialog>
    </div>
  );
}
