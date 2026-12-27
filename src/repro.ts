import { forEditor, lineEnding } from "./lineEndings.ts";

export type Repro = {
  script: string;
  input: string;
  image: string;
};

const prefix = "#repro=1.";
const maxHashBytes = 12 * 1024;
const maxPayloadBytes = 48 * 1024;
const maxTextBytes = 24 * 1024;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const controls = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u;

function assertText(value: unknown, label: string, maxBytes: number): asserts value is string {
  if (typeof value !== "string" || !value.isWellFormed()) {
    throw new Error(label + " must be valid Unicode text.");
  }
  lineEnding(value);
  if (controls.test(forEditor(value))) throw new Error(label + " contains a control character.");
  if (encoder.encode(value).byteLength > maxBytes) {
    throw new Error(label + " must be at most " + (maxBytes / 1024) + " KiB in UTF-8.");
  }
}

function validate(value: unknown): Repro {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Reproduction data must be an object.");
  }
  const keys = Reflect.ownKeys(value);
  if (keys.length !== 4 || keys.some(key => typeof key !== "string" || !["version", "script", "input", "image"].includes(key))) {
    throw new Error("Reproduction data has an unsupported shape.");
  }
  const data = value as Record<string, unknown>;
  if (data.version !== 1) throw new Error("This reproduction link uses an unsupported version.");
  assertText(data.script, "Script", maxTextBytes);
  assertText(data.input, "Input", maxTextBytes);
  if (typeof data.image !== "string" || !/^[a-f0-9]{64}$/u.test(data.image)) {
    throw new Error("Reproduction data has an invalid Ubuntu image digest.");
  }
  return { script: data.script, input: data.input, image: data.image };
}

function parseJson(json: string): unknown {
  if (typeof json !== "string" || !json.isWellFormed()) {
    throw new Error("Reproduction data must be valid Unicode JSON.");
  }
  if (encoder.encode(json).byteLength > maxPayloadBytes) {
    throw new Error("Reproduction data exceeds the 48 KiB uncompressed limit.");
  }
  try {
    return JSON.parse(json) as unknown;
  } catch {
    throw new Error("Reproduction data is not valid JSON.");
  }
}

export function serialiseRepro(value: Repro): string {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Reproduction data must be an object.");
  }
  const keys = Reflect.ownKeys(value);
  if (keys.length !== 3 || keys.some(key => typeof key !== "string" || !["script", "input", "image"].includes(key))) {
    throw new Error("Reproduction data has an unsupported shape.");
  }
  const data = validate({ version: 1, script: value.script, input: value.input, image: value.image });
  const json = JSON.stringify({ version: 1, ...data });
  if (encoder.encode(json).byteLength > maxPayloadBytes) {
    throw new Error("Reproduction data exceeds the 48 KiB uncompressed limit.");
  }
  return json;
}

export function parseRepro(json: string): Repro {
  return validate(parseJson(json));
}

function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (let start = 0; start < bytes.length; start += 16 * 1024) {
    binary += String.fromCharCode(...bytes.subarray(start, start + 16 * 1024));
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
}

function fromBase64url(value: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]+$/u.test(value) || value.length % 4 === 1) {
    throw new Error("Reproduction link has invalid base64url data.");
  }
  const normal = value.replaceAll("-", "+").replaceAll("_", "/");
  let binary: string;
  try {
    binary = atob(normal + "=".repeat((4 - normal.length % 4) % 4));
  } catch {
    throw new Error("Reproduction link has invalid base64url data.");
  }
  const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
  if (base64url(bytes) !== value) throw new Error("Reproduction link has non-canonical base64url data.");
  return bytes;
}

async function transform(bytes: Uint8Array, format: "gzip" | "gunzip", limit: number): Promise<Uint8Array> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const source = new ReadableStream<BufferSource>({
    start(controller) {
      controller.enqueue(copy.buffer);
      controller.close();
    },
  });
  const stream = source.pipeThrough(format === "gzip" ? new CompressionStream("gzip") : new DecompressionStream("gzip"));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new Error(format === "gzip"
          ? "Reproduction data exceeds the 48 KiB uncompressed limit."
          : "Reproduction data expands beyond the 48 KiB limit.");
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof Error && error.message.includes("limit")) throw error;
    throw new Error(format === "gzip" ? "Could not compress reproduction data." : "Reproduction link contains invalid gzip data.");
  } finally {
    reader.releaseLock();
  }

  const result = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

export async function encodeRepro(value: Repro): Promise<string> {
  const bytes = encoder.encode(serialiseRepro(value));
  const compressed = await transform(bytes, "gzip", maxPayloadBytes + 1024);
  const encoded = base64url(compressed);
  const hash = prefix + encoded;
  if (hash.length > maxHashBytes) {
    throw new Error("This link needs " + hash.length.toLocaleString("en-GB") +
      " characters. The limit is " + maxHashBytes.toLocaleString("en-GB") +
      ". Download the reproduction as a file instead.");
  }
  return hash;
}

export async function decodeRepro(hash: string): Promise<Repro> {
  if (typeof hash !== "string") throw new Error("Reproduction hash must be a string.");
  if (hash.length > maxHashBytes) {
    throw new Error("This link has " + hash.length.toLocaleString("en-GB") +
      " characters. The limit is " + maxHashBytes.toLocaleString("en-GB") +
      ". Download the reproduction as a file instead.");
  }
  if (!hash.startsWith(prefix)) throw new Error("This URL does not contain an unt3os reproduction.");
  const compressed = fromBase64url(hash.slice(prefix.length));
  const bytes = await transform(compressed, "gunzip", maxPayloadBytes);
  let parsed: unknown;
  try {
    parsed = JSON.parse(decoder.decode(bytes)) as unknown;
  } catch {
    throw new Error("Reproduction link does not contain valid UTF-8 JSON.");
  }
  return validate(parsed);
}
