import { strict as assert } from "node:assert";
import { stripVTControlCharacters } from "node:util";
import { test } from "node:test";
import { banner } from "../src/banner.ts";

const system = "Ubuntu 26.04.1 LTS · aarch64 · 7.3.8+";

test("leaves room for a live prompt, including on a small screen", () => {
  for (const [cols, rows] of [[28, 17], [29, 17], [32, 12], [36, 16], [44, 32], [64, 20], [78, 19], [80, 24], [112, 8], [120, 36]] as const) {
    const text = stripVTControlCharacters(banner(system, cols, rows));
    const lines = text.split("\r\n");
    assert.ok(lines.length < rows);
    assert.ok(lines.every(line => line.length <= cols));
    assert.match(text, /Ubuntu 26\.04\.1 LTS/);
    assert.match(text, /[Nn]etwork off/);
    assert.match(text, /[Nn]o host mounts/);
    assert.ok(text.endsWith("\r\n"));
  }
});

test("keeps the demo invitation when widening a short terminal", () => {
  for (const cols of [77, 78]) {
    for (const rows of [17, 18, 19]) {
      const text = stripVTControlCharacters(banner(system, cols, rows));
      assert.match(text, /unt3os demo/);
      assert.ok(text.split("\r\n").length < rows);
    }
  }
});

test("shows the actual system and explains machine downloads in a roomy terminal", () => {
  const text = stripVTControlCharacters(banner(system, 92, 32));
  assert.match(text, /aarch64/);
  assert.match(text, /7\.3\.8\+/);
  assert.match(text, /browser tab/);
  assert.match(text, /Save machine/);
  assert.match(text, /unt3os demo/);
  assert.match(text, /\.unt3os/);
});
