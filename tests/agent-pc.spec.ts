import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import archive from "../.cache/opencode/manifest.json" with { type: "json" };

import { blockList } from "../src/blocks.ts";

const slow = { timeout: 90_000 };
const model = "fixture:local";
const local = { details: {}, capabilities: ["completion", "tools"] };
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const off = (page: Page) => expect(page.locator("footer:visible")).toContainText("Ollama access off");

async function boot(page: Page, replies: unknown[] = [], archiveMode: "fail" | "download" = "fail") {
  const calls: string[] = [];
  const chunks: string[] = [];
  await page.route("http://127.0.0.1:11434/**", async route => {
    const request = route.request();
    calls.push(request.method() + " " + new URL(request.url()).pathname);
    expect(request.postDataJSON()).toEqual({ model });
    await route.fulfill({ json: replies.shift() ?? {}, headers: { "Access-Control-Allow-Origin": "*" } });
  });
  const names = new Set(blockList(archive).map(block => block.sha256 + ".bin"));
  await page.route(url => names.has(url.pathname.split("/").pop()!), async route => {
    chunks.push(route.request().url());
    if (archiveMode === "download") await route.continue();
    else await route.abort();
  });
  await page.goto("/agent");
  await expect(page.locator("footer .state")).toHaveText("Running", slow);
  await expect(page.locator("footer:visible")).toContainText("No host mounts");
  expect(calls).toEqual([]);
  expect(chunks).toEqual([]);
  return { calls, chunks };
}

async function shell(page: Page, command: string, output: string) {
  await page.locator(".xterm-helper-textarea:visible").focus();
  await page.keyboard.type(command, { delay: 5 });
  await page.keyboard.press("Enter");
  await expect(page.locator(".xterm-rows:visible")).toContainText(output, { timeout: 30_000 });
}

async function sample(page: Page) {
  await button(page, "Try sample").click();
  await expect(page.getByText("Sample basket", { exact: true })).toBeVisible(slow);
  await button(page, "OpenCode").click();
  await page.getByLabel("Local model").fill(model);
  await button(page, "Run OpenCode").click();
  await expect(button(page, "Allow this run")).toBeVisible();
  await off(page);
}

test.describe.configure({ timeout: 300_000 });
test.use({ actionTimeout: 30_000 });

test("consent can be cancelled and invalid or remote model metadata blocks the run", async ({ page }) => {
  const { calls, chunks } = await boot(page, [{ capabilities: local.capabilities }, { ...local, remote_host: "https://example.invalid" }]);
  await sample(page);
  await button(page, "Cancel").click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await off(page);
  expect(calls).toEqual([]);
  expect(chunks).toEqual([]);

  await button(page, "Review patch").click();
  await expect(page.getByLabel("Patch text")).toHaveValue("No changes.", slow);
  for (const count of [1, 2]) {
    await button(page, "Run OpenCode").click();
    await button(page, "Allow this run").click();
    await expect(page.getByRole("alert")).toContainText("Ollama must serve this model locally.");
    await off(page);
    await expect(button(page, "Rewind")).toBeDisabled();
    expect(calls).toEqual(Array(count).fill("POST /api/show"));
    expect(chunks).toEqual([]);
  }
});

test("rewinding after an archive failure restores guest files and the live shell without access", async ({ page }) => {
  const { calls, chunks } = await boot(page, [local]);
  await shell(page, "v=old; echo $v > note; echo saved-$v", "saved-old");
  await sample(page);
  expect(calls).toEqual([]);
  expect(chunks).toEqual([]);
  await button(page, "Allow this run").click();
  const log = page.getByRole("log", { name: "OpenCode activity" });
  await expect(log).toContainText("Checkpoint saved", slow);
  await expect(page.getByRole("alert")).toBeVisible();
  expect(chunks.length).toBeGreaterThan(0);
  await off(page);
  await shell(page, "v=new; echo $v > note; echo changed-$v-$(cat note)", "changed-new-new");
  await button(page, "Rewind").click();
  await button(page, "Restore checkpoint").click();
  await expect(log).toContainText("Rewound", slow);
  await off(page);
  await shell(page, "echo restored-$v-$(cat note)", "restored-old-old");
  expect(calls).toEqual(["POST /api/show"]);
});

async function pauseRewind(page: Page) {
  await page.evaluate(() => {
    const open = CacheStorage.prototype.open;
    const resume = new Promise<void>(resolve => addEventListener("release-restore", () => resolve(), { once: true }));
    CacheStorage.prototype.open = async function (name) {
      if (name.startsWith("unt3os-disk-")) {
        document.documentElement.dataset.restoring = "yes";
        await resume;
      }
      return open.call(this, name);
    };
  });
  await button(page, "Rewind").click();
  await button(page, "Restore checkpoint").click();
  await expect(page.locator("html")).toHaveAttribute("data-restoring", "yes", slow);
  await expect(page.getByRole("status")).toHaveText("Restoring checkpoint…");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(button(page, "Run OpenCode")).toBeDisabled();
  await expect(page.getByText("Wait for the current step to finish.")).toBeVisible();
}

test("Stop releases a pending cache write and a failed terminal can still rewind", async ({ page }) => {
  await page.addInitScript(image => {
    window.Worker = class extends Worker {
      constructor(...args: ConstructorParameters<typeof Worker>) {
        super(...args);
        addEventListener("kernel-fault", () => this.dispatchEvent(new ErrorEvent("error")), { once: true });
      }
    };
    const resume = new Promise<void>(resolve => addEventListener("resume-cache", () => resolve(), { once: true }));
    const put = Cache.prototype.put;
    Cache.prototype.put = async function (key, response) {
      if (typeof key !== "string" || !image.includes(key.replace("/runtime/", ""))) return put.call(this, key, response);
      document.documentElement.dataset.write = "pending";
      await resume;
      document.documentElement.dataset.write = "done";
    };
  }, archive.digests);
  const { calls } = await boot(page, [local], "download");
  await sample(page);
  await button(page, "Allow this run").click();
  const html = page.locator("html");
  await expect(html).toHaveAttribute("data-write", "pending", slow);
  await button(page, "Stop").click();
  await off(page);
  await expect(button(page, "Rewind")).toBeEnabled();
  await page.evaluate(() => window.dispatchEvent(new Event("resume-cache")));
  await expect(html).toHaveAttribute("data-write", "done");

  await page.evaluate(() => window.dispatchEvent(new Event("kernel-fault")));
  await button(page, "Open another shell").click();
  await expect(page.locator("footer .state")).toHaveText("Failed");
  await expect(button(page, "Review patch")).toBeDisabled();
  await expect(button(page, "Restart")).toBeVisible();
  await pauseRewind(page);
  await page.evaluate(() => window.dispatchEvent(new Event("release-restore")));
  await expect(page.getByRole("log", { name: "OpenCode activity" })).toContainText("Rewound", slow);
  await expect(page.locator("footer .state")).toHaveText("Running", slow);
  await off(page);
  await shell(page, "echo restored-$(id -u)", "restored-0");
  expect(calls).toEqual(["POST /api/show"]);
});

test("switching workspaces cancels a pending rewind and keeps the old PC usable", async ({ page }) => {
  await boot(page, [local]);
  await sample(page);
  await button(page, "Allow this run").click();
  await expect(button(page, "Rewind")).toBeEnabled(slow);
  await shell(page, "attempt=2; echo changed-$attempt", "changed-2");
  await pauseRewind(page);
  await button(page, "New Agent PC").click();
  await button(page, "Switch workspace: agent-pc 2").click();
  await button(page, "agent-pc Agent PC").click();
  await expect(button(page, "Rewind")).toBeEnabled();
  await page.evaluate(() => window.dispatchEvent(new Event("release-restore")));
  await shell(page, "echo retained-$attempt", "retained-2");
  await off(page);
});

test("a downloaded Agent PC resumes from the workbench with no model access", async ({ page }, info) => {
  const { calls, chunks } = await boot(page);
  await sample(page);
  await button(page, "Cancel").click();
  await shell(page, "cd project; attempt=7; echo before-$attempt", "before-7");
  await button(page, "Save machine").click();
  const download = page.waitForEvent("download", slow);
  await button(page, "Download snapshot").click();
  const file = info.outputPath("basket.unt3os");
  await (await download).saveAs(file);
  await page.goto("/");
  await expect(page.locator("footer .state")).toHaveText("Running", slow);
  await page.locator('input[accept=".unt3os"]').setInputFiles(file);
  await expect(page.getByRole("dialog")).toContainText("Only open files you trust");
  await button(page, "Open workspace").click();
  await expect(page.getByText("Restored snapshot", { exact: true })).toBeVisible(slow);
  await expect(page.locator("footer:visible .state")).toHaveText("Running", slow);
  await button(page, "OpenCode").click();
  await off(page);
  await expect(page.getByLabel("Local model", { exact: true })).toHaveValue("");
  await expect(button(page, "Rewind")).toBeDisabled();
  await shell(page, "echo after-$attempt-$PWD", "after-7-/workspace/project");
  await shell(page, "python3 -B test.py", "expected 7, got 2");
  expect(calls).toEqual([]);
  expect(chunks).toEqual([]);
});

test("guest root has no /Users mount and a Git ZIP edit exports the exact patch", async ({ page }, info) => {
  const cwd = info.outputPath("fixture");
  const env = { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  const git = (...args: string[]) => execFileSync("git", args, { cwd, env });
  execFileSync("git", ["init", "-q", "--template=", cwd], { env });
  const file = join(cwd, "note.txt");
  writeFileSync(file, "before\n");
  git("add", "note.txt");
  const buffer = git("archive", "--format=zip", git("write-tree").toString().trim());
  writeFileSync(file, "after\n");
  const patch = git("diff", "--binary", "--no-ext-diff");

  const { calls, chunks } = await boot(page);
  await shell(page, "test ! -e /Users && echo isolated-$(id -u)", "isolated-0");
  await page.locator('input[accept*=".zip"]').setInputFiles({ name: "project.zip", mimeType: "application/zip", buffer });
  await expect(page.getByText("Imported ZIP", { exact: true })).toBeVisible(slow);
  await shell(page, "echo after > project/note.txt; echo edit-$(cat project/note.txt)", "edit-after");
  await button(page, "Review patch").click();
  const preview = page.getByLabel("Patch text");
  await expect(preview).toHaveValue(patch.toString(), slow);
  await expect(preview).not.toBeEditable();
  await expect.poll(() => page.evaluate(() => [...CSS.highlights].filter(([key]) => key.startsWith("unt3os-"))
    .some(([, ranges]) => ranges.size > 0))).toBe(true);
  const download = page.waitForEvent("download");
  await button(page, "Download patch").click();
  expect(readFileSync(await (await download).path())).toEqual(patch);
  await button(page, "Duplicate workspace").click();
  await expect(button(page, "Switch workspace: agent-pc copy")).toBeVisible(slow);
  await expect(page.getByText("Restored snapshot", { exact: true })).toBeVisible(slow);
  await expect(page.locator("footer:visible .state")).toHaveText("Running", slow);
  await shell(page, "echo copy-$(cat project/note.txt)", "copy-after");
  await expect(page.locator("footer:visible")).toContainText("No host mounts");
  expect(calls).toEqual([]);
  expect(chunks).toEqual([]);
});
