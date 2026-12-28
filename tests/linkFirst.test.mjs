import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";

const script = resolve("scripts/ubuntu/link-first.mjs");

test("adds ordered hard links to an archive and changes nothing else", t => {
  mkdirSync(resolve(".cache"), { recursive: true });
  const root = mkdtempSync(resolve(".cache/links-"));
  t.after(() => rmSync(root, { recursive: true }));
  const tree = join(root, "tree");
  const long = "d".repeat(90) + "/" + "f".repeat(90);
  mkdirSync(join(tree, "d".repeat(90)), { recursive: true });
  writeFileSync(join(tree, "a"), "first in the tree\n");
  symlinkSync("a", join(tree, "link"));
  writeFileSync(join(tree, long), "long\n");
  writeFileSync(join(tree, "z"), "first to be read\n");
  const archive = join(root, "root.tar");
  const list = join(root, "list");
  const tar = (...args) => execFileSync("tar", args, { encoding: "utf8", env: { ...process.env, COPYFILE_DISABLE: "1" } });
  const names = () => tar("-tf", archive).trim().split("\n");
  tar("-cf", archive, "-C", tree, ".");
  const before = names();
  writeFileSync(list, "/z\n/missing\n/link\n/z\n/a\n");
  execFileSync(process.execPath, [script, archive, list], { stdio: "pipe" });
  assert.deepEqual(names(), [...before, "./", ".first/", ".first/0000", ".first/0001"]);

  const result = join(root, "result");
  mkdirSync(result);
  tar("-xf", archive, "-C", result);
  assert.equal(statSync(join(result, ".first/0000")).ino, statSync(join(result, "z")).ino);
  assert.equal(statSync(join(result, ".first/0001")).ino, statSync(join(result, "a")).ino);
  assert.equal(readFileSync(join(result, long), "utf8"), "long\n");
});
