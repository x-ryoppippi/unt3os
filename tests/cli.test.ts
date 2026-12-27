import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { decodeRepro, parseRepro } from "../src/repro.ts";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function command(...args: string[]) {
  return execFileSync(process.execPath, ["scripts/repro.mjs", ...args], {
    stdio: ["ignore", "pipe", "pipe"], encoding: "utf8",
  });
}

test("the CLI and browser exchange the same self-contained example", async () => {
  const url = new URL(command("--origin", "https://demo.example.org", "guest/hello.sh", "guest/check.sh"));
  assert.equal(url.origin, "https://demo.example.org");
  assert.equal(url.pathname, "/repro");
  assert.equal(url.search, "");
  const example = await decodeRepro(url.hash);
  assert.equal(example.script, readFileSync("guest/hello.sh", "utf8"));
  assert.equal(example.input, readFileSync("guest/check.sh", "utf8"));
  assert.deepEqual(parseRepro(command("--json", "guest/hello.sh", "guest/check.sh")), example);
  const local = new URL(command("guest/hello.sh"));
  assert.equal(local.origin, "http://127.0.0.1:5213");
  assert.equal((await decodeRepro(local.hash)).input, "");
});

test("the CLI refuses non-loopback HTTP, paths, credentials, directories and missing inputs", () => {
  for (const origin of ["http://example.org", "https://demo.example.org/repro", "https://user@example.org"]) {
    assert.throws(() => command("--origin", origin, "guest/hello.sh"), /HTTPS origin/);
  }
  assert.throws(() => command("guest"), /regular file/);
  assert.throws(() => command(), /Usage/);
});

test("the CLI preserves byte order marks and emits valid size-bound JSON without a trailing byte", async t => {
  const fixture = mkdtempSync(join(tmpdir(), "unt3os-fixture-"));
  t.after(() => rmSync(fixture, { recursive: true, force: true }));
  const script = join(fixture, "run.sh");
  const input = join(fixture, "input.txt");
  writeFileSync(script, "\uFEFFecho hello\n");
  writeFileSync(input, "\uFEFFsample\n");
  const link = new URL(command(script, input));
  const data = await decodeRepro(link.hash);
  assert.equal(data.script, "\uFEFFecho hello\n");
  assert.equal(data.input, "\uFEFFsample\n");
  assert.deepEqual(parseRepro(command("--json", script, input)), data);

  const overhead = Buffer.byteLength(JSON.stringify({ version: 1, script: "", input: "", image: data.image }));
  writeFileSync(script, "a".repeat(24 * 1024));
  writeFileSync(input, "b".repeat(24 * 1024 - overhead));
  const raw = command("--json", script, input);
  assert.equal(Buffer.byteLength(raw), 48 * 1024);
  assert.equal(parseRepro(raw).input, readFileSync(input, "utf8"));
});
