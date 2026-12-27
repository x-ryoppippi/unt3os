import { useNavigate } from "@tanstack/solid-router";
import { onSettled } from "solid-js";
import { X } from "@lucide/solid";

export function Guide() {
  let dialog!: HTMLDialogElement;
  const navigate = useNavigate();
  const close = () => void navigate({ to: "/", replace: true });
  onSettled(() => {
    dialog.showModal();
    return () => dialog.close();
  });

  return (
    <dialog ref={dialog} onCancel={close} aria-labelledby="guide-title">
      <div class="dialog-heading">
        <h2 id="guide-title">Workspace guide</h2>
        <button class="icon" aria-label="Close guide" onClick={close}><X /></button>
      </div>
      <p>Each workspace runs Linux in a separate WebAssembly worker in this tab. The shell has root access inside that guest. There are no host mounts or guest internet connections.</p>
      <h3>Try an edit</h3>
      <ol>
        <li>Open <code>hello.sh</code> and change the greeting.</li>
        <li>Save with <kbd>⌘ S</kbd> or <kbd>Ctrl S</kbd>, then run <code>sh check.sh</code>.</li>
        <li>Read the output, fix the greeting and run the check again.</li>
      </ol>
      <h3>Hand a bug to another person</h3>
      <p><a href="/repro" target="_blank" rel="noopener noreferrer">Repro lab</a> packages a shell script and its input into a compressed link. Each run starts in a fresh Ubuntu guest. Add <code>index.html</code> to show a report alongside the exit code.</p>
      <h3>Keep your work</h3>
      <p>Save any editor changes. Choose <strong>Snapshots → Download snapshot</strong> to keep your files and running shell in a <code>.unt3os</code> file. Use <strong>Open snapshot</strong> to resume in another workspace or <strong>Duplicate workspace</strong> to try a change immediately.</p>
      <p>Snapshots include unencrypted memory. Only open trusted files. Restarting, closing or reloading discards work since your last download.</p>
      <h3>What runs here?</h3>
      <p>t3os gives coding agents a machine of their own. unt3os adapts that idea for short experiments with Unkernel. Ubuntu includes Git, Python, jq and ripgrep. Compare runs the same script in Bash and Dash in separate Ubuntu guests. A persistent VM suits unattended work and large checkouts.</p>
      <p>Agent tools can connect a compatible WebMCP client. The upstream x86 installer, T3 Code and hosted AI services are not included.</p>
    </dialog>
  );
}
