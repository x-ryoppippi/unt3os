import type { Repro } from "./repro";
import { createGuest } from "./guest";
import { readText, saveText, WorkspaceFileError, listFiles } from "./files";

export type Run = {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  preview?: string;
  files: string[];
  warning?: string;
};

export async function runRepro(
  repro: Repro,
  signal: AbortSignal,
  progress: (label: string) => void,
): Promise<Run> {
  const lifetime = new AbortController();
  const job = AbortSignal.any([signal, lifetime.signal, AbortSignal.timeout(90_000)]);
  try {
    const guest = await createGuest("ubuntu", job, percent => {
      progress(percent === 100 ? "Starting Ubuntu…" : "Loading Ubuntu · " + percent + "%");
    }, "empty");

    progress("Preparing input…");
    await saveText(guest, "input.txt", repro.input, null, job);
    await saveText(guest, "run.sh", repro.script, null, job);
    progress("Running sh run.sh…");
    const { stdout, stderr, exitCode } = await guest.exec("/bin/sh", ["run.sh"], {
      maxBuffer: 32768,
      signal: AbortSignal.any([job, AbortSignal.timeout(15_000)]),
    });
    job.throwIfAborted();
    const run: Run = { stdout, stderr, exitCode, files: [] };
    try {
      run.files = (await listFiles(guest)).map(file => file.name)
        .filter(name => name !== "input.txt" && name !== "run.sh");
      if (run.files.includes("index.html")) run.preview = await readText(guest, "index.html");
    } catch (error) {
      if (!(error instanceof WorkspaceFileError)) throw error;
      run.warning = "Some generated files could not be shown. " + error.message;
    }
    job.throwIfAborted();
    return run;
  } finally {
    lifetime.abort();
  }
}
