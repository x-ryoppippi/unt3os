import script from "../guest/sample.sh?raw";
import type { GuestCommands } from "./guest";

export async function sampleProject(guest: GuestCommands, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  const result = await guest.exec("/bin/sh", ["-ec", script], { signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]) })
    .catch(() => signal.throwIfAborted());
  if (result?.exitCode !== 0) throw new Error("The sample needs a fresh PC with no existing project.");
}
