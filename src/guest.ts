import { loadDisk } from "./images";
import kernelUrl from "unkernel/unkernel.wasm?url";
import type { ExecOptions, ExecResult, Pty } from "unkernel/web";
import instructions from "../guest/AGENTS.md?raw";
import readme from "../guest/README.md?raw";
import hello from "../guest/hello.sh?raw";
import check from "../guest/check.sh?raw";
import report from "../guest/report.sh?raw";
import tools from "../guest/unt3os?raw";

export const images = {
  ubuntu: "Ubuntu 26.04",
  alpine: "Alpine Linux",
} as const;
export type Image = keyof typeof images;

export interface GuestCommands {
  execBytes(file: string, args?: readonly string[], options?: Pick<ExecOptions, "input" | "maxBuffer" | "signal">): Promise<ExecResult<Uint8Array>>;
  exec(file: string, args?: readonly string[], options?: Pick<ExecOptions, "input" | "maxBuffer" | "signal">): Promise<ExecResult>;
}

export interface Guest extends GuestCommands {
  system: string;
  shell(cols: number, rows: number): Promise<Pty>;
}

const seed = {
  "/usr/local/bin/unt3os": tools,
  "/workspace/AGENTS.md": instructions,
  "/workspace/README.md": readme,
  "/workspace/hello.sh": hello,
  "/workspace/check.sh": check,
  "/workspace/report.sh": report,
};

export async function createGuest(image: Image, signal: AbortSignal, progress: (percent: number) => void, contents: "demo" | "empty" = "demo"): Promise<Guest> {
  if (!crossOriginIsolated || !("Suspending" in WebAssembly)) {
    throw new Error("Use a browser with WebAssembly JSPI and cross-origin isolation, such as current Chrome on HTTPS or localhost.");
  }
  const [distro, { createKernel }] = await Promise.all([loadDisk(image, signal, progress), import("unkernel/web")]);
  signal.throwIfAborted();
  const vm = await createKernel({
    worker: true,
    kernel: new URL(kernelUrl, location.href),
    kernelFetch: { cache: "default" },
    distro,
    memoryMiB: 512,
    signal,
  });
  const stop = () => void vm.stop({ reason: "Workspace closed" });
  signal.addEventListener("abort", stop, { once: true });
  try {
    signal.throwIfAborted();
    const root = { user: "root", cwd: "/" };
    const setup = await vm.exec("/bin/sh", ["-ec", "mkdir -p /workspace /usr/local/bin; . /etc/os-release; printf '%s %s' \"$ID\" \"$(uname -m)\""], { ...root, signal });
    if (setup.exitCode || setup.stdout !== image + " aarch64") {
      throw new Error(setup.stderr || "Unexpected Linux image: " + setup.stdout);
    }

    const files = contents === "demo" ? seed : { "/usr/local/bin/unt3os": tools };
    for (const [path, input] of Object.entries(files)) {
      const saved = await vm.exec("/bin/sh", ["-c", 'cat > "$1"', "seed", path], { ...root, input, signal });
      if (saved.exitCode !== 0) throw new Error(saved.stderr || "Could not prepare " + path);
    }
    // Unkernel appends download-on-first-use shims, which cannot work offline.
    const env = { PATH: "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin" };
    const workspace = { user: "root", cwd: "/workspace", env };
    const ready = await vm.exec("/bin/sh", ["-ec", 'chmod +x /usr/local/bin/unt3os; . /etc/os-release; printf "%s · %s · %s" "$PRETTY_NAME" "$(uname -m)" "$(uname -r)"'], { ...workspace, signal });
    if (ready.exitCode !== 0) throw new Error(ready.stderr || "Could not initialise workspace");
    const combined = (request?: AbortSignal) => request ? AbortSignal.any([signal, request]) : signal;
    return {
      system: ready.stdout,
      execBytes: (file, args = [], options) => vm.exec(file, args, {
        ...workspace, maxBuffer: 128 * 1024, ...options, signal: combined(options?.signal), encoding: "buffer",
      }),
      exec: (file, args = [], options) => vm.exec(file, args, {
        ...workspace, maxBuffer: 128 * 1024, ...options, signal: combined(options?.signal), encoding: "utf8",
      }),
      shell: (cols, rows) => vm.spawn(image === "ubuntu" ? "/bin/bash" : "/bin/sh", ["-i"], {
        ...workspace, cols, rows, signal,
        env: { ...env, PS1: "\\[\\e[1;32m\\]\\w\\[\\e[0m\\] # ", TERM: "xterm-256color" },
      }),
    };
  } catch (error) {
    signal.removeEventListener("abort", stop);
    stop();
    throw error;
  }
}
