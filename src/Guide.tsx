import { useNavigate } from "@tanstack/solid-router";
import { onSettled } from "solid-js";
import { ArrowDownToLine, Bot, CopyPlus, FlaskConical, SquareTerminal, X } from "@lucide/solid";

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
      <p>t3os gives a coding agent its own Ubuntu PC. With unt3os, you can try that idea in a tab. The agent gets root inside a separate Linux guest. Your computer’s folders stay outside.</p>
      <h3><Bot />Give T3 Code a copy</h3>
      <ol>
        <li>Open <a href="/agent" target="_blank" rel="noopener noreferrer">Agent PC</a> in T3 Code’s browser and choose <strong>Try sample</strong>. In another browser, choose <strong>Open in T3 Code</strong> to draft a task for a fresh PC.</li>
        <li>For the current sample, choose <strong>Copy prompt</strong> and paste it into that tab’s T3 Code chat. Check the task and permissions before sending.</li>
        <li>The agent tests a shopping basket, duplicates the running PC and fixes the copy. Use <strong>Review patch</strong> to inspect the change. The original still fails the same test.</li>
      </ol>
      <p>T3 Code runs outside the guest. Its agent may use other tools or send page content to its model. Use a trusted project and keep secrets out of the tab.</p>
      <h3>Run OpenCode inside the guest</h3>
      <ol>
        <li>In a fresh Agent PC, choose <strong>OpenCode</strong> and <strong>Try sample</strong>. In the terminal, run <code>cd project</code>, then <code>python3 test.py</code>. The basket total is wrong.</li>
        <li>Enter a local model from <code>ollama list</code> that supports tools. Read the task and choose <strong>Run OpenCode</strong>. Check what the guest can send to Ollama before you approve.</li>
        <li>Run the test again. <strong>Review patch</strong> shows what changed. <strong>Duplicate</strong> keeps a working copy so you can switch back and <strong>Rewind</strong> the original, including its shell and running programs.</li>
      </ol>
      <p>OpenCode runs inside the guest. Ollama runs on your computer. Only use projects and snapshots you trust. During a run, any program in this guest can send data to the selected model.</p>
      <h3><CopyPlus />Try a live snapshot</h3>
      <ol>
        <li>In the <a href="/" target="_blank" rel="noopener noreferrer">workbench</a>, run <code>unt3os demo</code> in a fresh terminal. It picks the wrong release and waits for your answer.</li>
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
      <p>unt3os is an independent project built on Unkernel. Agent PC brings selected tools and system limits from t3os to an ARM64 Ubuntu terminal. It runs while the tab is active. Save your work before leaving.</p>
      <p><a href="/notices.txt" target="_blank" rel="noopener noreferrer">Third-party licences and source code</a></p>
    </dialog>
  );
}
