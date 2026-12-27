import { useNavigate } from "@tanstack/solid-router";
import { onSettled } from "solid-js";
import { ArrowDownToLine, CopyPlus, FlaskConical, SquareTerminal, X } from "@lucide/solid";

export function Guide() {
  let dialog!: HTMLDialogElement;
  const navigate = useNavigate();
  const close = () => void navigate({ to: "/", replace: true });
  onSettled(() => {
    dialog.showModal();
    return () => dialog.close();
  });

  return (
    <dialog class="workspace-guide" ref={dialog} onCancel={close} aria-labelledby="guide-title">
      <div class="dialog-heading">
        <h2 id="guide-title">Workspace guide</h2>
        <button class="icon" aria-label="Close guide" onClick={close}><X /></button>
      </div>
      <p>Each workspace runs Ubuntu in its own browser worker. You have root access inside the guest, with no host mounts or guest internet access.</p>
      <h3><CopyPlus />Try a live snapshot</h3>
      <ol>
        <li>Run <code>unt3os demo</code> in a fresh terminal. It picks the wrong release and waits for your answer.</li>
        <li>Choose <strong>Duplicate</strong> before answering. Both terminals are now waiting at the same prompt.</li>
        <li>Type <code>fix</code> in the copy. Switch back using the workspace name and type <code>keep</code>. The same process now finishes two ways.</li>
      </ol>
      <h3><ArrowDownToLine />Keep this machine</h3>
      <p>Save any editor changes, then choose <strong>Save machine</strong> to download your files, memory and running processes. Use <strong>Open</strong> to resume the <code>.unt3os</code> file in a new workspace.</p>
      <p><strong>Snapshots are unencrypted.</strong> Keep them private and only open files you trust. Closing or reloading the tab discards all work since the last download.</p>
      <h3><FlaskConical />Share a bug</h3>
      <p><a href="/repro" target="_blank" rel="noopener noreferrer">Repro lab</a> packs a script and its input into a compressed link. Leave out secrets. Each run starts in a fresh guest. Generate <code>index.html</code> to show a report alongside the exit status.</p>
      <h3><SquareTerminal />Explore the workspace</h3>
      <p>Edit <code>hello.sh</code>, save with <kbd>⌘ S</kbd> or <kbd>Ctrl S</kbd> and choose <strong>Run tests</strong>. Use <strong>Compare shells</strong> to try a script in Dash and Bash.</p>
      <p>Use <strong>Agent tools</strong> to connect a compatible WebMCP client with your permission. You supply the agent.</p>
      <h3>What is t3os?</h3>
      <p>t3os turns a spare PC into a dedicated Ubuntu machine for coding agents. Each session can have its own screen, and agents can install tools without waiting for a sudo password.</p>
      <p>unt3os is an independent project inspired by t3os. It runs its own Ubuntu build on Unkernel so you can check an agent’s work in a tab without access to its PC.</p>
    </dialog>
  );
}
