import { createSignal, onSettled, Show } from "solid-js";
import { Bot, Unplug, X } from "@lucide/solid";
import type { Guest } from "./guest";
import { modelContext, registerTools, type Request } from "./agent";
import "./agent.css";

type Props = {
  name: string;
  guest: Guest;
  busy: () => boolean;
  updated: (request: Request) => void;
};

export function AgentTools(props: Props) {
  const context = modelContext();
  let setup!: HTMLDialogElement;
  let review!: HTMLDialogElement;
  const [request, setRequest] = createSignal<Request>();
  const [connected, setConnected] = createSignal(false);
  const [error, setError] = createSignal("");
  let controller: AbortController | undefined;
  let decide: ((allow: boolean) => void) | undefined;

  function disconnect() {
    controller?.abort();
    controller = undefined;
    decide?.(false);
    setConnected(false);
  }

  function approve(request: Request) {
    return new Promise<boolean>(resolve => {
      setRequest(request);
      const timer = setTimeout(() => decide?.(false), 60_000);
      decide = allow => {
        clearTimeout(timer);
        decide = undefined;
        review.close();
        setRequest(undefined);
        resolve(allow);
      };
      review.showModal();
    });
  }

  async function connect() {
    if (!context || controller) return;
    const session = new AbortController();
    controller = session;
    setError("");
    try {
      await registerTools(context, {
        signal: session.signal,
        guest: props.guest,
        ready: () => !props.busy() && !document.querySelector("dialog[open]"),
        approve,
        updated: props.updated,
      });
      if (!session.signal.aborted) {
        setConnected(true);
        setup.close();
      }
    } catch {
      if (!session.signal.aborted) {
        disconnect();
        setError("Could not register WebMCP tools in this browser.");
      }
    }
  }

  onSettled(() => {
    window.addEventListener("pagehide", disconnect);
    return () => {
      window.removeEventListener("pagehide", disconnect);
      disconnect();
    };
  });

  return (
    <>
      <Show when={connected()} fallback={
        <button aria-label="Agent tools" title="Agent tools" onClick={() => setup.showModal()}>
          <Bot /><span>Agent tools</span>
        </button>
      }>
        <button class="ok" aria-label="Disconnect agent" title="Disconnect agent" onClick={disconnect}>
          <Unplug /><span>Disconnect agent</span>
        </button>
      </Show>
      <dialog ref={setup} aria-label="Agent tools" onCancel={disconnect}>
        <div class="dialog-heading">
          <h2>Agent tools</h2>
          <button class="icon" aria-label="Close agent tools" onClick={() => { disconnect(); setup.close(); }}><X /></button>
        </div>
        <p>WebMCP lets a compatible browser agent list and read saved text files in <code>{props.name}</code>. The agent may send data to its provider. Keep secrets out of this workspace.</p>
        <p>You review each write and shell script before it runs. Guest root can replace or delete any file in this temporary Linux environment. Switching or restarting the workspace disconnects the tools.</p>
        <Show when={!!context} fallback={
          <p class="agent-notice">WebMCP is unavailable in this browser. You can still paste a script into Compare shells and inspect both results.</p>
        }>
          <button class="primary" onClick={() => void connect()}>Enable tools</button>
        </Show>
        <Show when={error()}><p role="alert" class="error">{error()}</p></Show>
      </dialog>
      <dialog ref={review} class="agent-review" aria-label="Review agent request" onCancel={() => decide?.(false)}>
        <h2>Review agent request</h2>
        <p>{request()?.kind === "write" ? "Save this file" : "Run this script as guest root"} in <code>{props.name}</code>? The agent receives the result. Review the entire request before allowing it.</p>
        <pre dir="ltr">{JSON.stringify(request(), null, 2)}</pre>
        <div class="agent-actions">
          <button onClick={() => decide?.(false)}>Deny</button>
          <button class="primary" onClick={() => decide?.(true)}>Approve once</button>
        </div>
      </dialog>
    </>
  );
}
