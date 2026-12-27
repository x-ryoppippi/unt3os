import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import type { ExecOptions, ExecResult } from "unkernel/web";
import type { GuestCommands } from "../src/guest";
import { listFiles, readText, saveText, WorkspaceFileError } from "../src/files.ts";

type Call = { file: string; args: string[]; options?: Pick<ExecOptions, "input" | "maxBuffer" | "signal"> };
type Handler = (call: Call) => Promise<ExecResult<Uint8Array>>;

class GuestStub implements Pick<GuestCommands, "execBytes"> {
  readonly calls: Call[] = [];
  private readonly handle: Handler;
  constructor(handle: Handler) { this.handle = handle; }

  execBytes(file: string, args: readonly string[] = [], options?: Call["options"]): Promise<ExecResult<Uint8Array>> {
    const call = { file, args: [...args], options };
    this.calls.push(call);
    return this.handle(call);
  }
}

const bytes = (value: string) => new TextEncoder().encode(value);
const text = (value?: string | Uint8Array) => typeof value === "string" ? value : new TextDecoder().decode(value);
const result = (stdout = new Uint8Array(), exitCode = 0): ExecResult<Uint8Array> => ({
  stdout,
  stderr: new Uint8Array(),
  exitCode,
  signal: null,
});
const listing = (...files: [string | Uint8Array, number][]) => {
  const zero = new Uint8Array([0]);
  const parts = files.flatMap(([name, size]) => [typeof name === "string" ? bytes(name) : name, zero, bytes(String(size)), zero]);
  const total = parts.reduce((size, part) => size + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
};

test("lists direct regular files including dotfiles and preserves hostile-looking names as arguments", async () => {
  const oddName = "$(touch unt3os-test) ' notes.md";
  const guest = new GuestStub(async () => result(listing(["README.md", 17], [".hidden", 3], [oddName, 22], [new Uint8Array([0xff]), 1])));
  assert.deepEqual(await listFiles(guest), [
    { name: ".hidden", size: 3 },
    { name: oddName, size: 22 },
    { name: "README.md", size: 17 },
  ]);
  assert.equal(guest.calls[0]!.args[1]!.includes(oddName), false);
  assert.match(guest.calls[0]!.args[1]!, /\[ ! -L/);
  assert.match(guest.calls[0]!.args[1]!, /\.unt3os-tmp/);
});

test("reads bounded UTF-8 text without embedding a file name in shell source", async () => {
  const name = "hello; touch unt3os-test";
  const guest = new GuestStub(async () => result(bytes("hello 🌱\n")));
  assert.equal(await readText(guest, name), "hello 🌱\n");
  const call = guest.calls[0]!;
  assert.equal(call.args[3], `/workspace/${name}`);
  assert.equal(call.args[1]!.includes(name), false);
  assert.equal(call.options?.maxBuffer, 128 * 1024);
});

test("rejects path traversal before reaching the guest", async () => {
  const guest = new GuestStub(async () => result());
  await assert.rejects(readText(guest, "../README.md"), (error: unknown) =>
    error instanceof WorkspaceFileError && error.code === "invalid-name");
  assert.equal(guest.calls.length, 0);
});

test("rejects symlinks, oversized files, binary data and invalid UTF-8", async (t) => {
  await t.test("symlink", async () => {
    const guest = new GuestStub(async () => result(undefined, 3));
    await assert.rejects(readText(guest, "link"), (error: unknown) =>
      error instanceof WorkspaceFileError && error.code === "not-file");
  });
  await t.test("oversized", async () => {
    const guest = new GuestStub(async () => result(undefined, 4));
    await assert.rejects(readText(guest, "large"), (error: unknown) =>
      error instanceof WorkspaceFileError && error.code === "too-large");
  });
  await t.test("NUL byte", async () => {
    const guest = new GuestStub(async () => result(new Uint8Array([0, 1, 2])));
    await assert.rejects(readText(guest, "binary"), (error: unknown) =>
      error instanceof WorkspaceFileError && error.code === "binary");
  });
  await t.test("invalid UTF-8", async () => {
    const guest = new GuestStub(async () => result(new Uint8Array([0xc3, 0x28])));
    await assert.rejects(readText(guest, "binary"), (error: unknown) =>
      error instanceof WorkspaceFileError && error.code === "binary");
  });
});

test("saves new text in one guest write and rejects an existing destination", async (t) => {
  await t.test("new file", async () => {
    const guest = new GuestStub(async (call) => call.args[1]!.includes("mktemp")
      ? result()
      : call.args[1]!.includes("[ -f")
        ? result(undefined, 2)
        : result());
    await saveText(guest, "new.sh", "#!/bin/sh\necho ok\n", null);
    const write = guest.calls.at(-1)!;
    assert.equal(text(write.options?.input), "#!/bin/sh\necho ok\n");
    assert.equal(write.args[3], "/workspace/new.sh");
    assert.match(write.args[1]!, /mktemp/);
    assert.match(write.args[1]!, /chmod/);
    assert.match(write.args[1]!, /ln -T "\$tmp" "\$target"/);
    assert.match(write.args[1]!, /mv/);
  });
  await t.test("collision", async () => {
    const guest = new GuestStub(async () => result(bytes("existing")));
    await assert.rejects(saveText(guest, "new.sh", "new", null), (error: unknown) =>
      error instanceof WorkspaceFileError && error.code === "conflict");
    assert.equal(guest.calls.length, 1);
  });
});

test("compares the opened content before saving", async (t) => {
  await t.test("stale editor", async () => {
    const guest = new GuestStub(async () => result(bytes("changed on disk")));
    await assert.rejects(saveText(guest, "notes.txt", "new value", "old value"), (error: unknown) =>
      error instanceof WorkspaceFileError && error.code === "conflict");
    assert.equal(guest.calls.length, 1);
  });
  await t.test("a change after the first read is a conflict at replacement", async () => {
    const original = "line 1\r\n日本語\r\n";
    const guest = new GuestStub(async call => call.args[2] === "unt3os-read" ? result(bytes(original)) : result(undefined, 3));
    await assert.rejects(saveText(guest, "notes.txt", "mine", original), (error: unknown) =>
      error instanceof WorkspaceFileError && error.code === "conflict");
    const write = guest.calls.at(-1)!;
    assert.equal(write.args[4], createHash("sha256").update(original).digest("hex"));
    assert.equal(write.args[5], String(bytes(original).length));
    const script = write.args[1]!;
    assert.ok(script.indexOf("sha256sum") > script.indexOf('cat > "$tmp"'));
    assert.ok(script.indexOf("sha256sum") < script.indexOf("mv -T "));
  });
  await t.test("preserves expected content as exact bytes", async () => {
    const guest = new GuestStub(async (call) => {
      if (call.args[1]!.includes("mktemp")) return result();
      if (call.args[1]!.includes("cat \"$path\"")) return result(bytes("old\n"));
      return result();
    });
    await saveText(guest, "notes.txt", "new\n", "old\n");
    assert.equal(guest.calls.length, 2);
    assert.equal(text(guest.calls.at(-1)!.options?.input), "new\n");
    assert.equal(guest.calls.at(-1)!.args[3], "/workspace/notes.txt");
    assert.match(guest.calls.at(-1)!.args[1]!, /chmod "\$mode"/);
    assert.match(guest.calls.at(-1)!.args[1]!, /mv -T "\$tmp" "\$target"/);
  });
});
