import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import archive from "../.cache/opencode/manifest.json" with { type: "json" };

const slow = { timeout: 90_000 };
const model = "fixture:local";
const local = { details: {}, capabilities: ["completion", "tools"] };
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const off = (page: Page) => expect(page.locator("footer:visible")).toContainText("Ollama access off");

async function boot(page: Page, replies: unknown[] = []) {
  const calls: string[] = [];
  const chunks: string[] = [];
  await page.route("http://127.0.0.1:11434/**", async route => {
    const request = route.request();
    calls.push(request.method() + " " + new URL(request.url()).pathname);
    expect(request.postDataJSON()).toEqual({ model });
    await route.fulfill({ json: replies.shift() ?? {}, headers: { "Access-Control-Allow-Origin": "*" } });
  });
  const names = new Set(archive.chunks.map(block => block.sha256 + ".bin"));
  await page.route(url => names.has(url.pathname.split("/").pop()!), async route => {
    chunks.push(route.request().url());
    await route.abort();
  });
  await page.goto("/agent");
  await expect(page.locator("footer .state")).toHaveText("Running", slow);
  await off(page);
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
  await off(page);
  expect(calls).toEqual([]);
  expect(chunks).toEqual([]);
});
