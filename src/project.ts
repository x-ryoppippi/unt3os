import type { GuestCommands } from "./guest";

const limit = 8 * 1024 * 1024;

async function run(guest: GuestCommands, action: "import" | "patch" | "sample", signal: AbortSignal, input?: Uint8Array) {
  signal.throwIfAborted();
  try {
    const result = await guest.execBytes("/usr/bin/python3", ["-I", "/usr/local/lib/unt3os/project.py", action], {
      input, maxBuffer: limit, signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]),
    });
    if (result.exitCode === 0 && result.stdout.length <= limit) return result.stdout;
  } catch {
    signal.throwIfAborted();
  }
  if (action === "sample") throw new Error("The sample needs a fresh PC with no existing project.");
  throw new Error(action === "import"
    ? "Import failed. Use a fresh workspace and a safe Git ZIP with up to 1,000 files and 24 MiB expanded."
    : "Export failed. Check the project baseline, file paths and 8 MiB patch limit.");
}

export async function sampleProject(guest: GuestCommands, signal: AbortSignal): Promise<void> {
  await run(guest, "sample", signal);
}

export async function importProject(guest: GuestCommands, file: File, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  if (!file.size || file.size > limit) throw new Error("Choose a non-empty Git ZIP up to 8 MiB.");
  await run(guest, "import", signal, new Uint8Array(await file.arrayBuffer()));
}

export function projectPatch(guest: GuestCommands, signal: AbortSignal): Promise<Uint8Array> {
  return run(guest, "patch", signal);
}
