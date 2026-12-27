import { Check, Copy, ExternalLink, Play } from "@lucide/solid";
import { createSignal, createUniqueId, Show } from "solid-js";
import { currentTask, maxCommand, sampleDraft, validCommand, type CommandResult } from "./t3";

export function T3Brief(props: { ready: boolean; sample: boolean }) {
  const draft = sampleDraft(new URL(location.href));
  const [copied, setCopied] = createSignal("");
  const [manual, setManual] = createSignal("");
  const prompt = () => props.ready ? currentTask(props.sample) : draft.prompt;
  let details!: HTMLDetailsElement;
  let text!: HTMLTextAreaElement;

  async function copy() {
    const value = prompt();
    try {
      await navigator.clipboard.writeText(value);
      setManual("");
      setCopied(value);
    } catch {
      if (prompt() !== value || !text.isConnected) return;
      setManual(value);
      details.open = true;
      text.focus();
      text.select();
    }
  }

  return (
    <div class="desk-step desk-t3">
      <Show when={props.ready} fallback={
        <>
          <h3>Start from T3 Code</h3>
          <p>Open a draft for a fresh sample. Check it before sending. This tab stays here.</p>
          <a class="primary" href={draft.href}><ExternalLink />Open in T3 Code</a>
        </>
      }>
        <h3>Use this PC in T3 Code</h3>
        <p>Already in the T3 Code browser? Paste the task into that chat. A different browser can’t share this tab.</p>
      </Show>
      <button class="desk-secondary" onClick={() => void copy()}>
        {copied() === prompt() ? <><Check />Copied</> : <><Copy />Copy prompt</>}
      </button>
      <details ref={details}>
        <summary>Read the prompt</summary>
        <textarea ref={text} readonly aria-label="T3 Code prompt" rows="8" value={prompt()} />
        <Show when={manual() === prompt()}><p>Copy the selected text with your keyboard.</p></Show>
      </details>
      <p class="desk-hint">The guest mounts no host folders. Your agent may use other tools and send what it sees to its model. Use a trusted project.</p>
    </div>
  );
}

export function GuestCommand(props: {
  enabled: boolean;
  sample: boolean;
  canRewind: boolean;
  command: (script: string) => void;
  result?: CommandResult;
}) {
  const id = createUniqueId();
  const [draft, setDraft] = createSignal<string>();
  const script = () => draft() ?? (props.sample ? "python3 test.py" : "");
  const ready = () => props.enabled && validCommand(script());
  return (
    <div class="desk-commands">
      <div class="desk-command-label">
        <label for={id}>Guest command</label>
        <span>Fresh Bash in <code>/workspace/project</code></span>
      </div>
      <textarea id={id} value={script()} onInput={event => setDraft(event.currentTarget.value)}
        spellcheck={false} autocapitalize="off" autocomplete="off" rows="2" placeholder="Enter a command for this PC" />
      <div class="desk-command-run">
        <button class="primary" disabled={!ready()} onClick={() => { if (ready()) props.command(script()); }}><Play />Run in guest</button>
        <span class="desk-hint">{script().length > maxCommand ? "Use at most 8,192 characters."
          : script().trim() && !validCommand(script()) ? "Remove invisible characters."
          : props.canRewind ? "Rewind returns to the saved checkpoint." : "Saves a checkpoint before the first command."}</span>
      </div>
      <div role="log" aria-label="Command output" aria-live="polite">
        <Show when={props.result}>{result =>
          <div class={["desk-output", { success: result().success }]}>
            <strong>{result().status}</strong>
            <Show when={script() !== result().script}><pre class="desk-previous">$ {result().script}</pre></Show>
            <Show when={result().stdout}><pre>{result().stdout}</pre></Show>
            <Show when={result().stderr}><pre>{result().stderr}</pre></Show>
          </div>
        }</Show>
      </div>
    </div>
  );
}
