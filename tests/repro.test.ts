import assert from "node:assert/strict";
import test from "node:test";
import { decodeRepro, encodeRepro, parseRepro, type Repro } from "../src/repro.ts";

const image = "45c4036e2b18e37ea767b178f712cfeb1a81d2ed8ed45ee8f0e9daaa3480fc9e";
const sample: Repro = {
  script: `#!/bin/sh\nset -eu\nprintf '%s\\n' "$GREETING"\nprintf '%s\\n' "file: $1"\n`,
  input: "こんにちは\n— safe · UTF-8\tvalue",
  image,
};
const encoder = new TextEncoder();

function encodeBytes(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
}

async function gzip(bytes: Uint8Array): Promise<Uint8Array> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const stream = new ReadableStream<BufferSource>({
    start(controller) {
      controller.enqueue(copy.buffer);
      controller.close();
    },
  }).pipeThrough(new CompressionStream("gzip"));
  const chunks: Uint8Array[] = [];
  const reader = stream.getReader();
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.byteLength;
  }
  const result = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

async function hashJson(value: unknown): Promise<string> {
  return "#repro=1." + encodeBytes(await gzip(encoder.encode(JSON.stringify(value))));
}

async function decodeJson(value: unknown) {
  return decodeRepro(await hashJson(value));
}

test("encodes a versioned canonical fragment and roundtrips shell text and Japanese input", async () => {
  const hash = await encodeRepro(sample);
  assert.match(hash, /^#repro=1\.[A-Za-z0-9_-]+$/u);
  assert.ok(hash.length <= 12 * 1024);
  assert.deepEqual(await decodeRepro(hash), sample);
});

test("parses the versioned JSON used for a downloaded reproduction", () => {
  assert.deepEqual(parseRepro(JSON.stringify({ version: 1, ...sample })), sample);
});

test("rejects non-enumerable and symbol keys at the encoder boundary", async () => {
  const extra = Object.defineProperty({ ...sample }, "hidden", { value: true });
  await assert.rejects(encodeRepro(extra), /unsupported shape/u);
  await assert.rejects(encodeRepro({ ...sample, [Symbol("extra")]: true } as Repro), /unsupported shape/u);
});

test("rejects unknown JSON fields and wrong key, version, types, or digest", async () => {
  const cases: unknown[] = [
    null,
    [],
    sample,
    { version: 2, ...sample },
    { version: "1", ...sample },
    { version: 1, ...sample, extra: true },
    { version: 1, script: 3, input: "", image },
    { version: 1, script: "", input: null, image },
    { version: 1, script: "", input: "", image: "A".repeat(64) },
    { version: 1, script: "", input: "", image: image.slice(1) },
  ];
  for (const value of cases) {
    await assert.rejects(decodeJson(value), /must be an object|unsupported shape|unsupported version|valid Unicode text|invalid Ubuntu image digest/u);
  }
});

test("rejects control and misleading bidi characters in script or input", async () => {
  for (const field of ["script", "input"] as const) {
    const value = { version: 1, ...sample, [field]: field === "script" ? "echo\0x" : "text\u202Ehidden" };
    await assert.rejects(decodeJson(value), /control character/u);
  }
  await assert.rejects(encodeRepro({ ...sample, input: "line\rreturn" }), /control character/u);
  await assert.rejects(encodeRepro({ ...sample, script: "\ud800" }), /valid Unicode text/u);
});

test("rejects a script or input larger than 24 KiB in UTF-8", async () => {
  await assert.rejects(encodeRepro({ ...sample, script: "x".repeat(24 * 1024 + 1) }), /Script must be at most 24 KiB/u);
  await assert.rejects(encodeRepro({ ...sample, input: "界".repeat(24 * 1024) }), /Input must be at most 24 KiB/u);
});

test("rejects JSON over 48 KiB before compression", async () => {
  const value = { ...sample, script: "x".repeat(24 * 1024), input: "y".repeat(24 * 1024) };
  await assert.rejects(encodeRepro(value), /48 KiB uncompressed limit/u);
  assert.throws(() => parseRepro(" ".repeat(48 * 1024 + 1)), /48 KiB uncompressed limit/u);
});

test("rejects low-compression code that would make a URL over 12 KiB", async () => {
  let state = 0x12345678;
  const alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
  let script = "";
  for (let index = 0; index < 18 * 1024; index++) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    script += alphabet[(state >>> 0) % alphabet.length];
  }
  await assert.rejects(encodeRepro({ ...sample, script }), /This link needs .*characters\. The limit is 12,288/u);
});

test("checks the hash length before base64 decoding or JSON parsing", async () => {
  await assert.rejects(decodeRepro("#repro=1." + "A".repeat(12 * 1024)), /This link has .*characters\. The limit is 12,288/u);
});

test("rejects non-canonical or malformed URL-safe base64", async () => {
  for (const value of ["", "a", "ab=", "ab+", "a b", "%%%"]) {
    await assert.rejects(decodeRepro("#repro=1." + value), /invalid base64url data/u);
  }
  await assert.rejects(decodeRepro("#repro=1.__"), /non-canonical base64url data/u);
  await assert.rejects(decodeRepro("repro=1.AA"), /does not contain an unt3os reproduction/u);
});

test("rejects corrupt gzip, invalid UTF-8, and oversized decompressed data", async () => {
  await assert.rejects(decodeRepro("#repro=1.dGVzdA"), /invalid gzip data/u);
  await assert.rejects(hashJson({ version: 1, script: "x".repeat(48 * 1024 + 128), input: "", image }).then(decodeRepro), /expands beyond the 48 KiB limit/u);
  await assert.rejects(decodeJson("not an object"), /must be an object/u);
  const invalidUtf8 = await gzip(new Uint8Array([0xff, 0xfe, 0xfd]));
  await assert.rejects(decodeRepro("#repro=1." + encodeBytes(invalidUtf8)), /valid UTF-8 JSON/u);
});

test("requires valid JSON when importing a file", () => {
  for (const input of ["{", "null", "[]", "{}", "{\"version\":1}"]) {
    assert.throws(() => parseRepro(input), /valid JSON|unsupported shape|must be an object/u);
  }
});

test("reproductions preserve CRLF, LF and leading byte order marks independently", async () => {
  const value = { ...sample, script: "\uFEFFecho hi\n", input: "\uFEFFa\r\nb\r\n" };
  assert.deepEqual(await decodeRepro(await encodeRepro(value)), value);
  await assert.rejects(encodeRepro({ ...sample, input: "a\r\nb\n" }), /Mixed line endings/u);
});
