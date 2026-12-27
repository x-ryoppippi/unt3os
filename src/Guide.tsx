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
      <h3>Keep your work</h3>
      <p>Download files you want to keep. A restart, closing a workspace or reloading the page discards that workspace’s memory and files. Switching workspaces keeps them running.</p>
      <h3>What runs here?</h3>
      <p>unt3os borrows the idea of dedicated environments for agents from t3os. It uses Unkernel’s ARM64 Linux runtime. The upstream x86 installer, T3 Code and hosted AI services are not included.</p>
    </dialog>
  );
}
