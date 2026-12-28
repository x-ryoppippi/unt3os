import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test, type TestContext } from "node:test";
import { importProject, projectPatch } from "../src/project.ts";

const script = resolve("guest/project.py");
const sampleScript = readFileSync("guest/sample.sh", "utf8");

function fixture(t: TestContext) {
  const root = resolve(".cache/project-fixtures");
  mkdirSync(root, { recursive: true });
  const cwd = mkdtempSync(join(root, "case-"));
  t.after(() => rmSync(cwd, { recursive: true }));
  const project = join(cwd, "project");
  const run = (command: string, args: string[], input?: Buffer, fails = false) => {
    const result = spawnSync(command, args, {
      cwd, input, maxBuffer: 10 * 1024 * 1024,
      env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
    });
    assert.equal(result.status, fails ? 1 : 0, result.stderr?.toString());
    if (fails) {
      assert.equal(result.stdout.length, 0);
      assert.match(result.stderr.toString(), /^Project operation failed\.[^\n]+\n$/);
    }
    return result.stdout;
  };
  const git = (dir: string, ...args: string[]) => run("git", ["-C", dir, "-c", "user.name=test",
    "-c", "user.email=test@example.invalid", ...args]);
  const cli = (action: string, input?: Buffer, fails = false) => run("python3", ["-I", script, action], input, fails);
  const zip = (body: string) => run("python3", ["-I", "-c", `import sys,zipfile
with zipfile.ZipFile(sys.stdout.buffer,"w",zipfile.ZIP_DEFLATED) as z:
 ${body}`]);
  const sample = () => spawnSync("sh", ["-ec", sampleScript], { cwd, env: { PATH: process.env.PATH } }).status;
  return { cwd, project, git, cli, zip, sample };
}

test("Git ZIP round trip preserves the index and includes committed and working changes", (t) => {
  const { cwd, project, git, cli } = fixture(t);
  const source = join(cwd, "source");
  mkdirSync(join(source, "src"), { recursive: true });
  writeFileSync(join(source, "src/run"), "original\n", { mode: 0o755 });
  writeFileSync(join(source, "old"), "remove\n");
  writeFileSync(join(source, ".gitignore"), "ignored\n");
  git(source, "init", "-q");
  git(source, "add", "--", "src/run", "old", ".gitignore");
  git(source, "commit", "-qm", "Fixture");
  const archive = git(source, "archive", "--format=zip", "HEAD");
  cli("import", archive);
  assert.equal(cli("patch").length, 0);
  assert.match(git(project, "ls-files", "-s", "src/run").toString(), /^100755/);
  cli("import", archive, true);
  git(project, "rm", "old");
  git(project, "commit", "-qm", "Remove old");
  writeFileSync(join(project, "src/run"), "staged\n");
  git(project, "add", "--", "src/run");
  writeFileSync(join(project, "src/run"), "working\n");
  writeFileSync(join(project, "ignored"), "ignored\n");
  writeFileSync(join(project, "new file"), Buffer.from([0, 1, 255]));
  const index = join(project, ".git/index");
  const before = readFileSync(index);
  const patch = cli("patch").toString();
  assert.deepEqual(readFileSync(index), before);
  assert.match(patch, /deleted file mode/);
  assert.match(patch, /\+working/);
  assert.match(patch, /GIT binary patch/);
  assert.doesNotMatch(patch, /ignored|staged/);
});

test("an interrupted baseline leaves the project slot free for a new import", t => {
  const { cwd, project, cli, zip } = fixture(t);
  const archive = zip('z.writestr("app.py", "fixture")');
  const interrupted = spawnSync("python3", ["-I", "-c", `import os, runpy, subprocess, sys
subprocess.Popen = lambda *args, **kwargs: os._exit(75)
sys.argv = [sys.argv[1], "import"]
runpy.run_path(sys.argv[0], run_name="__main__")`, script], {
    cwd, input: archive, env: { PATH: process.env.PATH },
  });
  assert.equal(interrupted.status, 75, interrupted.stderr?.toString());
  assert.ok(!existsSync(project));
  cli("import", archive);
  assert.equal(readFileSync(join(project, "app.py"), "utf8"), "fixture");
  assert.equal(cli("patch").length, 0);
});

test("a sample that fails halfway leaves nothing behind", t => {
  const { cwd } = fixture(t);
  const bin = join(cwd, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "git"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  const result = spawnSync("sh", ["-ec", sampleScript], { cwd, env: { PATH: bin + ":" + process.env.PATH } });
  assert.notEqual(result.status, 0);
  assert.deepEqual(readdirSync(cwd), ["bin"]);
});

test("the built-in task has a failing test and cannot replace an existing project", t => {
  const { cwd, project, cli, sample } = fixture(t);
  assert.equal(sample(), 0);
  const check = (...flags: string[]) => spawnSync("python3", ["-B", ...flags, "test.py"], { cwd: project, encoding: "utf8" });
  for (const failure of [check(), check("-O")]) {
    assert.equal(failure.status, 1);
    assert.equal(failure.stderr, "FAIL [2, 5] expected 7, got 2\n");
  }
  writeFileSync(join(project, "cart.py"), "def total(items):\n    return sum(items)\n");
  assert.notEqual(sample(), 0);
  assert.deepEqual(readdirSync(cwd), ["project"]);
  assert.match(check().stdout, /PASS  3 baskets/);
  const diff = cli("patch").toString();
  assert.match(diff, /\+    return sum\(items\)/);
  assert.doesNotMatch(diff, /__pycache__/);
});

test("seeded baseline refuses replacement and unsafe exports", (t) => {
  const { project, cli } = fixture(t);
  mkdirSync(project);
  writeFileSync(join(project, "demo"), "demo");
  cli("baseline");
  cli("baseline", undefined, true);
  assert.equal(cli("patch").length, 0);
  rmSync(join(project, "demo"));
  assert.match(cli("patch").toString(), /deleted file mode/);
  symlinkSync("demo", join(project, "link"));
  cli("patch", undefined, true);
  rmSync(join(project, "link"));
  writeFileSync(join(project, ".env.local"), "fixture");
  cli("patch", undefined, true);
});

test("oversized patches fail without emitting a partial diff", (t) => {
  const { project, cli } = fixture(t);
  mkdirSync(project);
  cli("baseline");
  writeFileSync(join(project, "large.txt"), "a".repeat(8 * 1024 * 1024));
  cli("patch", undefined, true);
});

test("rejects unsafe ZIPs, collisions, corrupt payloads and excessive expansion without residue", (t) => {
  const { project, cli, zip } = fixture(t);
  for (const name of ["../escape", "/absolute", "a//b", "a/./b", "a\\b", ".Git/config",
    ".env", "x/.ssh/key", "private.pem", "x/.npmrc", "a.", "x".repeat(256)]) {
    cli("import", zip(`z.writestr(${JSON.stringify(name)}, "fixture")`), true);
    assert.ok(!existsSync(project));
  }
  for (const body of [
    'z.writestr("A/x",""); z.writestr("a/y","")',
    'z.writestr("a",""); z.writestr("a/b","")',
    'z.writestr("a",""); z.writestr("a","")',
    'i=zipfile.ZipInfo("link"); i.external_attr=0o120777<<16; z.writestr(i,"target")',
    'i=zipfile.ZipInfo("fifo"); i.external_attr=0o010644<<16; z.writestr(i,"")',
    'z.writestr("big",bytes(24*1024*1024+1))',
    '[z.writestr(str(i),"") for i in range(1001)]',
  ]) {
    cli("import", zip(body), true);
    assert.ok(!existsSync(project));
  }
  const corrupt = zip('z.writestr("a","fixture"); z.writestr("b","fixture")');
  corrupt.writeUInt32LE(1, corrupt.lastIndexOf("PK\x01\x02") + 16);
  cli("import", corrupt, true);
  assert.ok(!existsSync(project));
});

test("wrapper bounds input and returns empty bytes for an unchanged guest", async () => {
  const signal = new AbortController().signal;
  const actions: string[] = [];
  const guest = {
    async execBytes(_file, args, options) {
      actions.push(args![2]!);
      if (args![2] === "import") assert.deepEqual(options?.input, new Uint8Array([1]));
      return { stdout: new Uint8Array(), stderr: new Uint8Array(), exitCode: 0, signal: null };
    },
    async exec() { throw new Error("Unexpected text command"); },
  } satisfies Parameters<typeof importProject>[0];
  await assert.rejects(importProject(guest, new File([new Uint8Array(8388609)], "large.zip"), signal));
  await importProject(guest, new File([new Uint8Array([1])], "project.zip"), signal);
  assert.equal((await projectPatch(guest, signal)).length, 0);
  assert.deepEqual(actions, ["import", "patch"]);
});
