import { readFile } from "node:fs/promises";
import { gunzipSync, gzipSync } from "node:zlib";
import { expect, test, type Page } from "@playwright/test";

const workspace = (page: Page) => page.locator(".workspace:visible");
const snapshots = (page: Page) => page.getByRole("dialog", { name: "Snapshots" });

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

async function showSnapshots(page: Page) {
  await page.getByRole("button", { name: "Snapshots", exact: true }).click();
  await expect(snapshots(page)).toBeVisible();
}

async function download(page: Page) {
  await showSnapshots(page);
  const pending = page.waitForEvent("download");
  await snapshots(page).getByRole("button", { name: "Download snapshot" }).click();
  const file = await pending;
  expect(file.suggestedFilename()).toMatch(/\.unt3os$/);
  await expect(snapshots(page)).toBeHidden();
  const path = await file.path();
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
  await showSnapshots(page);
  const dialog = snapshots(page);
  await dialog.locator("input[type=file]").setInputFiles(file);
  await expect(dialog).toContainText("trust");
  await expect(page.getByRole("button", { name: "Switch workspace: playground", exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Open workspace" }).click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });
  await running(page);
  await expect(page.getByRole("button", { name: "Switch workspace: playground", exact: true })).toHaveCount(0);
  await terminal(page, 'test ! -f /workspace/ran.txt && echo RESTORED_$count:$PWD:$(cat /etc/probe):$(cat /workspace/hello.sh)', "RESTORED_37:/tmp:before:changed");
  await expect(workspace(page).getByTitle("Guest output")).toHaveCount(0);
});

test("copies a waiting process, keeps both terminals independent and restarts cleanly", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/");
  await running(page);
  const requests: string[] = [];
  page.on("request", request => {
    if (request.method() !== "GET" || request.url().endsWith(".bin")) requests.push(request.url());
  });
  await terminal(page, "turn=14; echo WAITING_$turn; read answer; echo $answer > branch; echo BRANCH_$answer", "WAITING_14");

  async function duplicate(name: string) {
    await showSnapshots(page);
    await snapshots(page).getByRole("button", { name: "Duplicate workspace" }).click();
    await expect(snapshots(page)).toBeHidden({ timeout: 30_000 });
    await expect(page.getByRole("button", { name: "Switch workspace: " + name })).toBeVisible();
    await running(page);
  }

  await duplicate("workspace-1");
  await terminal(page, "copy", "BRANCH_copy");
  await page.getByRole("button", { name: "Switch workspace: workspace-1" }).click();
  await page.locator(".menu-row").filter({ hasText: "playground" }).getByRole("button").first().click();
  await terminal(page, "parent", "BRANCH_parent");
  await duplicate("workspace-2");
  await terminal(page, "echo NEW_$turn:$(cat branch)", "NEW_14:parent");
  await showSnapshots(page);
  const dialog = snapshots(page);
  await expect(dialog.getByRole("button", { name: "Duplicate workspace" })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Open snapshot" })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Download snapshot" })).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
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
  await showSnapshots(page);
  const dialog = snapshots(page);
  await expect(dialog.getByRole("button", { name: "Download snapshot" })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Duplicate workspace" })).toBeDisabled();
  await expect(dialog).toContainText("Save your editor changes");
  const chooser = page.waitForEvent("filechooser");
  await dialog.getByRole("button", { name: "Open snapshot" }).click();
  const file = { name: "broken.unt3os", mimeType: "application/octet-stream", buffer: Buffer.from("broken") };
  await (await chooser).setFiles(file);
  await expect(dialog).toContainText(file.name);
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Open workspace" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Could not open");
  await dialog.getByRole("button", { name: "Back" }).click();
  await dialog.getByRole("button", { name: "Close snapshots" }).click();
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
  await showSnapshots(page);
  const dialog = snapshots(page);
  await dialog.locator("input[type=file]").setInputFiles({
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
    await showSnapshots(page);
    const dialog = snapshots(page);
    if (action === "file") {
      await dialog.locator("input[type=file]").setInputFiles(file);
      await dialog.getByRole("button", { name: "Open workspace" }).click();
    } else {
      await dialog.getByRole("button", { name: "Duplicate workspace" }).click();
    }
    await expect(dialog).toBeHidden({ timeout: 30_000 });
    await running(page);
    await expect(workspace(page).getByRole("region", { name: "Guest terminal" })).toContainText("QUERY-done");
    await terminal(page, "hello", "GOT-5-END");
  }
});
