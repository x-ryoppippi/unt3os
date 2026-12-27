import { guestOperations } from "./guestOperations";
import { memoryMiB, memoryFallbackMiB } from "./snapshot";
import { loadDisk } from "./images";
import kernelUrl from "unkernel/unkernel.wasm?url";
import type { ExecOptions, ExecResult, KernelSnapshot, Pty, WorkerKernel } from "unkernel/web";
import instructions from "../guest/AGENTS.md?raw";
import readme from "../guest/README.md?raw";
import hello from "../guest/hello.sh?raw";
import check from "../guest/check.sh?raw";
import report from "../guest/report.sh?raw";
import tools from "../guest/unt3os?raw";

export const imageName = "Ubuntu 26.04";

export interface GuestCommands {
  execBytes(file: string, args?: readonly string[], options?: Pick<ExecOptions, "input" | "maxBuffer" | "signal">): Promise<ExecResult<Uint8Array>>;
  exec(file: string, args?: readonly string[], options?: Pick<ExecOptions, "input" | "maxBuffer" | "signal">): Promise<ExecResult>;
}

export interface Guest extends GuestCommands {
  system: string;
  snapshot(request: AbortSignal): Promise<KernelSnapshot>;
  shell(cols: number, rows: number): Promise<Pty>;
}

export type RestoredWorkspace = { guest: Guest; lifetime: AbortController; screen: string; cols: number; rows: number };

const seed = {
  "/usr/local/bin/unt3os": tools,
  "/workspace/AGENTS.md": instructions,
  "/workspace/README.md": readme,
  "/workspace/hello.sh": hello,
  "/workspace/check.sh": check,
  "/workspace/report.sh": report,
};

// Unkernel appends download-on-first-use shims, which cannot work offline.
const env = { PATH: "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin" };
const workspace = { user: "root", cwd: "/workspace", env };

async function initialise(vm: WorkerKernel, contents: "demo" | "empty", signal: AbortSignal) {
  const root = { user: "root", cwd: "/" };
  const setup = await vm.exec("/bin/sh", ["-ec", "mkdir -p /workspace /usr/local/bin; . /etc/os-release; printf '%s %s' \"$ID\" \"$(uname -m)\""], { ...root, signal });
  if (setup.exitCode || setup.stdout !== "ubuntu aarch64") {
    throw new Error(setup.stderr || "Unexpected Linux image: " + setup.stdout);
  }

  const files = contents === "demo" ? seed : { "/usr/local/bin/unt3os": tools };
  for (const [path, input] of Object.entries(files)) {
    const saved = await vm.exec("/bin/sh", ["-c", 'cat > "$1"', "seed", path], { ...root, input, signal });
    if (saved.exitCode !== 0) throw new Error(saved.stderr || "Could not prepare " + path);
  }
  const ready = await vm.exec("/bin/sh", ["-ec", 'chmod +x /usr/local/bin/unt3os; . /etc/os-release; printf "%s · %s · %s" "$PRETTY_NAME" "$(uname -m)" "$(uname -r)"'], { ...workspace, signal });
  if (ready.exitCode !== 0) throw new Error(ready.stderr || "Could not initialise workspace");
  return ready.stdout;
}

export async function createGuest(
  signal: AbortSignal,
  progress: (percent: number) => void,
  contents: "demo" | "empty" | KernelSnapshot = "demo",
): Promise<Guest> {
  if (!crossOriginIsolated || !("Suspending" in WebAssembly)) {
    throw new Error("Use a browser with WebAssembly JSPI and cross-origin isolation, such as current Chrome on HTTPS or localhost.");
  }
  const [distro, { createKernel }] = await Promise.all([loadDisk(signal, progress), import("unkernel/web")]);
  signal.throwIfAborted();
  const vm = await createKernel({
    worker: true,
    kernel: new URL(kernelUrl, location.href),
    kernelFetch: { cache: "default" },
    distro,
    memoryMiB,
    memoryFallbackMiB,
    ...(typeof contents === "object" ? { restore: contents, transferRestore: true } : {}),
    signal,
  });
  const stop = () => void vm.stop({ reason: "Workspace closed" });
  signal.addEventListener("abort", stop, { once: true });
  try {
    signal.throwIfAborted();
    let attached: Pty | undefined;
    let system: string;
    if (typeof contents === "string") {
      system = await initialise(vm, contents, signal);
    } else {
      const session = contents.ttys?.[0];
      if (!session) throw new Error("Missing terminal session");
      // Replaying old terminal queries would send their replies to the next waiting process.
      attached = await vm.attach(session, { signal, replay: false });
      void attached.ended.catch(() => {});
      signal.throwIfAborted();
      system = imageName + " · aarch64";
    }

    const { command, capture } = guestOperations();
    const combined = (request?: AbortSignal) => request ? AbortSignal.any([signal, request]) : signal;
    return {
      system,
      async snapshot(request) {
        const active = combined(request);
        active.throwIfAborted();
        return capture(async () => {
          active.throwIfAborted();
          const state = await vm.snapshot({ dropCaches: true });
          active.throwIfAborted();
          if (state.ttys?.length !== 1) throw new Error("Expected a running terminal");
          return state;
        });
      },
      execBytes: (file, args = [], options) => command(() => vm.exec(file, args, {
        ...workspace, maxBuffer: 128 * 1024, ...options, signal: combined(options?.signal), encoding: "buffer",
      })),
      exec: (file, args = [], options) => command(() => vm.exec(file, args, {
        ...workspace, maxBuffer: 128 * 1024, ...options, signal: combined(options?.signal), encoding: "utf8",
      })),
      shell: (cols, rows) => command(async () => {
        if (attached) {
          const terminal = attached;
          attached = undefined;
          terminal.resize(cols, rows);
          return terminal;
        }
        return vm.spawn("/bin/bash", ["-i"], {
          ...workspace, cols, rows, signal, detachable: true,
          env: { ...env, PS1: "\\[\\e[1;32m\\]\\w\\[\\e[0m\\] # ", TERM: "xterm-256color" },
        });
      }),
    };
  } catch (error) {
    signal.removeEventListener("abort", stop);
    stop();
    throw error;
  }
}
