import { readFile } from "node:fs/promises";
import { gunzipSync, gzipSync } from "node:zlib";
import { expect, test, type Page } from "@playwright/test";

import ubuntu from "../.cache/ubuntu/manifest.json" with { type: "json" };
import { diskFilled } from "./disk.ts";

const workspace = (page: Page) => page.locator(".workspace:visible");
const snapshots = (page: Page) => page.getByRole("dialog");
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

async function choose(page: Page, file: string | { name: string; mimeType: string; buffer: Buffer }) {
  const picker = page.waitForEvent("filechooser");
  await button(page, "Open machine").click();
  await (await picker).setFiles(file);
  await expect(snapshots(page)).toHaveAccessibleName("Open machine");
}

async function running(page: Page) {
  await expect(workspace(page).locator("footer .state")).toHaveText("Running", { timeout: 45_000 });
}

async function terminal(page: Page, command: string, expected: string) {
  const screen = workspace(page).getByRole("region", { name: "Guest terminal" });
  await screen.locator(".xterm-helper-textarea").focus();
  await page.keyboard.type(command);
  await page.keyboard.press("Enter");
  await expect(screen).toContainText(expected);
}

async function download(page: Page, name = "playground") {
  await button(page, "Save machine").click();
  await expect(snapshots(page)).toContainText("unencrypted");
  const pending = page.waitForEvent("download");
  await snapshots(page).getByRole("button", { name: "Download snapshot" }).click();
  const file = await pending;
  expect(file.suggestedFilename()).toBe(name + ".unt3os");
  await expect(snapshots(page)).toBeHidden();
  await expect(workspace(page).locator("footer")).toContainText("Download started");
  const path = test.info().outputPath(file.suggestedFilename());
  await file.saveAs(path);
  const data = await readFile(path);
  expect(data.byteLength).toBeLessThan(12 * 1024 * 1024);
  expect(data.subarray(0, 2)).toEqual(Buffer.from([0x1f, 0x8b]));
  return path;
}

test("reopens a downloaded machine after reload without reseeding it or running its report", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/");
  await running(page);
  await terminal(page, "echo 'touch /workspace/ran.txt' > report.sh; echo changed > hello.sh; echo before >/etc/probe; cd /tmp; count=37; echo READY_$count", "READY_37");
  const file = await download(page);
  await terminal(page, "count=38; echo after >/etc/probe; echo SOURCE_$count", "SOURCE_38");

  await page.reload();
  await running(page);
  await choose(page, file);
  const dialog = snapshots(page);
  await expect(dialog).toContainText("trust");
  await expect(page.getByRole("button", { name: "Switch workspace: playground", exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Open workspace" }).click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });
  await running(page);
  await expect(page.getByRole("button", { name: "Switch workspace: playground", exact: true })).toHaveCount(0);
  await terminal(page, 'test ! -f /workspace/ran.txt && echo RESTORED_$count:$PWD:$(cat /etc/probe):$(cat /workspace/hello.sh)', "RESTORED_37:/tmp:before:changed");
  await expect(workspace(page).getByTitle("Guest output")).toHaveCount(0);
});

test("the snapshot demo resumes both answers from the same downloaded process", async ({ page }) => {
  await page.goto("/");
  await running(page);
  await terminal(page, "unt3os demo", "Use sort -V? [fix/keep]");
  const terminalText = workspace(page).getByRole("region", { name: "Guest terminal" });
  const pid = (await terminalText.innerText()).match(/Snapshot demo · PID (\d+)/)?.[1];
  expect(pid).toBeTruthy();
  const file = await download(page);

  for (const [number, answer, result, exit] of [[2, "fix", "PASS · v1.10", 0], [3, "keep", "FAIL · v1.9", 1]] as const) {
    await choose(page, file);
    await expect(snapshots(page)).toContainText("Only open files you trust");
    await button(page, "Open workspace").click();
    await expect(button(page, "Switch workspace: playground " + number)).toBeVisible({ timeout: 30_000 });
    await running(page);
    await terminal(page, answer, "PID " + pid + " · " + result);
    await terminal(page, "echo STATUS_$?", "STATUS_" + exit);
  }
});

test("preserves spaces and dots through download and open", async ({ page }) => {
  await page.goto("/");
  await running(page);
  await button(page, "Duplicate workspace").click();
  await expect(button(page, "Switch workspace: playground copy")).toBeVisible();
  await running(page);
  const copy = await download(page, "playground copy");
  await button(page, "Switch workspace: playground copy").click();
  await button(page, "New workspace").click();
  await page.getByLabel("Name", { exact: true }).fill("release.1");
  await button(page, "Create workspace").click();
  await expect(button(page, "Switch workspace: release.1")).toBeVisible();
  await running(page);
  const release = await download(page, "release.1");

  await page.reload();
  await running(page);
  for (const [path, name] of [[copy, "playground copy"], [release, "release.1"]] as const) {
    await choose(page, path);
    await button(page, "Open workspace").click();
    await expect(button(page, "Switch workspace: " + name)).toBeVisible();
    await running(page);
  }
});

test("copies a waiting process, keeps both terminals independent and restarts cleanly", async ({ page }) => {
  test.setTimeout(120_000);
  const filled = diskFilled(page, ubuntu);
  await page.goto("/");
  await running(page);
  await filled;
  const requests: string[] = [];
  page.context().on("request", request => {
    if (request.method() !== "GET" || request.url().endsWith(".bin")) requests.push(request.url());
  });
  await terminal(page, "turn=14; echo WAITING_$turn; read answer; echo $answer > branch; echo BRANCH_$answer", "WAITING_14");

  async function duplicate(name: string) {
    await button(page, "Duplicate workspace").click();
    await expect(snapshots(page)).toBeHidden({ timeout: 30_000 });
    await expect(page.getByRole("button", { name: "Switch workspace: " + name })).toBeVisible();
    await running(page);
  }

  await duplicate("playground copy");
  await terminal(page, "copy", "BRANCH_copy");
  await page.getByRole("button", { name: "Switch workspace: playground copy" }).click();
  await page.locator(".menu-row").filter({ hasText: "playground" }).getByRole("button").first().click();
  await terminal(page, "parent", "BRANCH_parent");
  await duplicate("playground copy 2");
  await terminal(page, "echo NEW_$turn:$(cat branch)", "NEW_14:parent");
  await expect(button(page, "Duplicate workspace")).toBeDisabled();
  await expect(button(page, "Open machine")).toBeDisabled();
  await button(page, "Save machine").click();
  await expect(button(page, "Download snapshot")).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(snapshots(page)).toBeHidden();
  page.once("dialog", alert => alert.accept());
  await workspace(page).getByRole("button", { name: "Restart workspace" }).click();
  await running(page);
  await terminal(page, "test ! -f branch && echo CLEAN_$((5+8))", "CLEAN_13");
  expect(requests).toEqual([]);
});

test("rejects a broken file without replacing the workspace or including an unsaved edit", async ({ page }) => {
  await page.goto("/");
  await running(page);
  await workspace(page).locator(".file-list").getByRole("button", { name: /hello\.sh/ }).click();
  const editor = workspace(page).getByRole("textbox", { name: "File contents" });
  await editor.fill("unsaved changes");
  const dialog = snapshots(page);
  await button(page, "Save machine").click();
  await expect(button(page, "Download snapshot")).toBeDisabled();
  await expect(dialog).toContainText("Save your editor changes");
  await page.keyboard.press("Escape");
  await button(page, "Duplicate workspace").click();
  await expect(dialog).toContainText("Save your editor changes");
  await page.keyboard.press("Escape");
  const file = { name: "broken.unt3os", mimeType: "application/octet-stream", buffer: Buffer.from("broken") };
  await choose(page, file);
  await expect(dialog).toContainText(file.name);
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Open workspace" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Could not open");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(page.locator(".workspace")).toHaveCount(1);
  await expect(editor).toHaveValue("unsaved changes");
  await running(page);
});

test("keeps the source running when a snapshot belongs to another kernel", async ({ page }) => {
  await page.goto("/");
  await running(page);
  await terminal(page, "turn=39; echo SOURCE_$turn", "SOURCE_39");
  const raw = gunzipSync(await readFile(await download(page)));
  const end = 12 + raw.readUInt32LE(8);
  const header = JSON.parse(raw.toString("utf8", 12, end));
  header.fingerprint = "another kernel";
  const data = Buffer.from(JSON.stringify(header));
  raw.writeUInt32LE(data.length, 8);
  const buffer = gzipSync(Buffer.concat([raw.subarray(0, 12), data, raw.subarray(end)]));
  const dialog = snapshots(page);
  await choose(page, {
    name: "older.unt3os", mimeType: "application/octet-stream", buffer,
  });
  await dialog.getByRole("button", { name: "Open workspace" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Could not open");
  await page.keyboard.press("Escape");
  await expect(page.locator(".workspace")).toHaveCount(1);
  await terminal(page, "echo STILL_$((turn+3))", "STILL_42");
});

test("resuming a screen does not send a second terminal reply to a pending read", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/");
  await running(page);
  const query = "stty -echo; printf '\\033[6n'; read -rd R answer; stty echo; echo 'QUERY-'done; read -r typed; printf 'GOT-%s-END\\n' \"${#typed}\"";
  await terminal(page, query, "QUERY-done");
  const file = await download(page);
  for (const action of ["duplicate", "file"]) {
    const dialog = snapshots(page);
    if (action === "file") {
      await choose(page, file);
      await dialog.getByRole("button", { name: "Open workspace" }).click();
    } else {
      await button(page, "Duplicate workspace").click();
      await expect(button(page, "Switch workspace: playground copy")).toBeVisible();
    }
    await expect(dialog).toBeHidden({ timeout: 30_000 });
    await running(page);
    await expect(workspace(page).getByRole("region", { name: "Guest terminal" })).toContainText("QUERY-done");
    await terminal(page, "hello", "GOT-5-END");
  }
});
