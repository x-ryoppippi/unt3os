import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";

const script = resolve("scripts/ubuntu/order-tar.mjs");

test("moves listed files to the front without losing links, long names or contents", t => {
  mkdirSync(resolve(".cache"), { recursive: true });
  const root = mkdtempSync(resolve(".cache/order-"));
  t.after(() => rmSync(root, { recursive: true }));
  const tree = join(root, "tree");
  const long = "d".repeat(90) + "/" + "f".repeat(90);
  mkdirSync(join(tree, "d".repeat(90)), { recursive: true });
  writeFileSync(join(tree, "a-target"), "shared\n");
  linkSync(join(tree, "a-target"), join(tree, "b-link"));
  symlinkSync("a-target", join(tree, "c-symlink"));
  writeFileSync(join(tree, "e-large"), Buffer.alloc(2_000_001, 7));
  writeFileSync(join(tree, long), "long\n");
  writeFileSync(join(tree, "z-first"), "first\n");
  const input = join(root, "in.tar");
  const output = join(root, "out.tar");
  const list = join(root, "list");
  const tar = (...args) => execFileSync("tar", args, { encoding: "utf8", env: { ...process.env, COPYFILE_DISABLE: "1" } });
  tar("-cf", input, "-C", tree, ".");
  writeFileSync(list, `/z-first\n/b-link\n/${long}\n/missing\n`);
  execFileSync(process.execPath, [script, input, list, output], { stdio: "pipe" });

  const names = tar("-tf", output).trim().split("\n").map(name => name.replace(/^\.\/|\/$/gu, ""));
  assert.deepEqual(names.toSorted(), tar("-tf", input).trim().split("\n").map(name => name.replace(/^\.\/|\/$/gu, "")).toSorted());
  assert.deepEqual(names.filter(name => ["z-first", "a-target", "b-link", long, "e-large"].includes(name)).slice(0, 3)
    .toSorted(), ["z-first", long, names.find(name => ["a-target", "b-link"].includes(name))].toSorted());
  const result = join(root, "result");
  mkdirSync(result);
  tar("-xf", output, "-C", result);
  assert.equal(readFileSync(join(result, "b-link"), "utf8"), "shared\n");
  assert.equal(readFileSync(join(result, "c-symlink"), "utf8"), "shared\n");
  assert.equal(readFileSync(join(result, long), "utf8"), "long\n");
  assert.equal(readFileSync(join(result, "e-large")).length, 2_000_001);
});
