import type { GuestCommands } from "./guest";

const root = "/workspace";
const maxBytes = 128 * 1024;
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const encoder = new TextEncoder();
type GuestFileAccess = Pick<GuestCommands, "execBytes">;

export type WorkspaceFile = { name: string; size: number };
type FileErrorCode = "invalid-name" | "not-found" | "not-file" | "too-large" | "binary" | "invalid-text" | "conflict" | "too-many-files" | "command";

export class WorkspaceFileError extends Error {
  readonly code: FileErrorCode;
  constructor(message: string, code: FileErrorCode) {
    super(message);
    this.name = "WorkspaceFileError";
    this.code = code;
  }
}

function validName(name: string): boolean {
  const bytes = encoder.encode(name);
  if (!name || name === "." || name === ".." || name.startsWith(".unt3os-tmp.") || name.includes("/") || name.includes("\\") ||
      /[\u0000-\u001f\u007f]/u.test(name) || bytes.length > 255) return false;
  try { return decoder.decode(bytes) === name; } catch { return false; }
}

function assertName(name: string): void {
  if (!validName(name)) throw new WorkspaceFileError("Use a simple file name inside /workspace.", "invalid-name");
}

function asText(bytes: Uint8Array, name: string): string {
  if (bytes.length > maxBytes) throw new WorkspaceFileError("Files must be 128 KiB or smaller.", "too-large");
  if (bytes.includes(0)) throw new WorkspaceFileError("Binary files cannot be edited here.", "binary");
  try { return decoder.decode(bytes); } catch { throw new WorkspaceFileError(`${name} is not valid UTF-8 text.`, "binary"); }
}

async function run(guest: GuestFileAccess, file: string, args: string[], maxBuffer = maxBytes, input?: Uint8Array, signal?: AbortSignal) {
  try {
    signal?.throwIfAborted();
    const timeout = AbortSignal.timeout(15000);
    return await guest.execBytes(file, args, {
      maxBuffer,
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      ...(input === undefined ? {} : { input }),
    });
  } catch {
    throw new WorkspaceFileError("The guest file operation failed or timed out.", "command");
  }
}

const listScript = `set -eu
for path in /workspace/* /workspace/.[!.]* /workspace/..?*; do
  [ -f "$path" ] || continue
  [ ! -L "$path" ] || continue
  name=\${path##*/}
  case "$name" in .unt3os-tmp.*) continue ;; esac
  size=$(stat -c %s "$path")
  printf '%s\\000%s\\000' "$name" "$size"
done`;

export async function listFiles(guest: GuestFileAccess): Promise<WorkspaceFile[]> {
  const result = await run(guest, "/bin/sh", ["-c", listScript, "unt3os-list"]);
  if (result.exitCode !== 0) throw new WorkspaceFileError("Could not list /workspace.", "command");
  const fields: Uint8Array[] = [];
  let start = 0;
  for (let i = 0; i < result.stdout.length; i += 1) {
    if (result.stdout[i] === 0) { fields.push(result.stdout.subarray(start, i)); start = i + 1; }
  }
  if (start !== result.stdout.length || fields.length % 2) throw new WorkspaceFileError("Invalid workspace listing.", "command");
  if (fields.length > 400) throw new WorkspaceFileError("The editor supports up to 200 workspace files.", "too-many-files");
  const files: WorkspaceFile[] = [];
  for (let i = 0; i < fields.length; i += 2) {
    let name: string;
    try { name = decoder.decode(fields[i]!); } catch { continue; }
    const sizeText = decoder.decode(fields[i + 1]!);
    const size = Number(sizeText);
    if (!validName(name)) continue;
    if (!/^\d+$/u.test(sizeText) || !Number.isSafeInteger(size)) throw new WorkspaceFileError("Invalid file size.", "command");
    files.push({ name, size });
  }
  return files.sort((a, b) => a.name.localeCompare(b.name));
}

const readScript = `set -eu
path=$1
[ ! -L "$path" ] || exit 3
[ -f "$path" ] || exit 2
[ "$(stat -c %s "$path")" -le 131072 ] || exit 4
cat "$path"`;

async function readBytes(guest: GuestFileAccess, name: string): Promise<Uint8Array> {
  assertName(name);
  const result = await run(guest, "/bin/sh", ["-c", readScript, "unt3os-read", `${root}/${name}`]);
  if (result.exitCode === 2) throw new WorkspaceFileError(`${name} does not exist.`, "not-found");
  if (result.exitCode === 3) throw new WorkspaceFileError(`${name} is a symbolic link.`, "not-file");
  if (result.exitCode === 4 || result.stdout.length > maxBytes) throw new WorkspaceFileError("Files must be 128 KiB or smaller.", "too-large");
  if (result.exitCode !== 0) throw new WorkspaceFileError(`Could not read ${name}.`, "command");
  return result.stdout;
}

export async function readText(guest: GuestFileAccess, name: string): Promise<string> {
  return asText(await readBytes(guest, name), name);
}

const saveScript = `set -eu
target=$1
expected=$2
tmp=$(mktemp /workspace/.unt3os-tmp.XXXXXX)
trap 'rm -f "$tmp"' EXIT HUP INT TERM
cat > "$tmp"
if [ "$expected" = new ]; then
  [ ! -e "$target" ] && [ ! -L "$target" ] || exit 3
  chmod 644 "$tmp"
  ln -T "$tmp" "$target" || exit 3
else
  [ ! -L "$target" ] && [ -f "$target" ] || exit 3
  [ "$(stat -c %s "$target")" = "$3" ] || exit 3
  mode=$(stat -c %a "$target")
  mode=$(printf "%o" "$((0$mode & 0777))")
  chmod "$mode" "$tmp"
  digest=$(sha256sum < "$target")
  [ "\${digest%% *}" = "$expected" ] || exit 3
  mv -T "$tmp" "$target"
fi`;

export async function saveText(guest: GuestFileAccess, name: string, value: string, expected: string | null, signal?: AbortSignal): Promise<void> {
  assertName(name);
  const bytes = encoder.encode(value);
  if (decoder.decode(bytes) !== value) throw new WorkspaceFileError("This file contains invalid Unicode text.", "invalid-text");
  asText(bytes, name);
  signal?.throwIfAborted();
  const current = await readBytes(guest, name).catch((error: unknown) => {
    if (error instanceof WorkspaceFileError && error.code === "not-found") return null;
    throw error;
  });
  if (expected === null ? current !== null : current === null || asText(current, name) !== expected) {
    throw new WorkspaceFileError(`${name} changed since it was opened. Reload it before saving.`, "conflict");
  }
  const digest = current === null ? "new" : Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", current.slice())),
    byte => byte.toString(16).padStart(2, "0"),
  ).join("");
  const result = await run(guest, "/bin/sh", [
    "-c", saveScript, "unt3os-save", `${root}/${name}`, digest, String(current?.length ?? 0),
  ], 1024, bytes, signal);
  if (result.exitCode === 3) throw new WorkspaceFileError(`${name} changed since it was opened. Reload it before saving.`, "conflict");
  if (result.exitCode !== 0) throw new WorkspaceFileError(`Could not save ${name}.`, "command");
}
