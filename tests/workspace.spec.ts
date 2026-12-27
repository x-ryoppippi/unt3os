import { readFile } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";

async function waitForRunning(workspace: Locator) {
  await expect(workspace.locator("footer .state")).toHaveText("Running", {
    timeout: 120_000,
  });
}

async function runInTerminal(page: Page, workspace: Locator, command: string, output: string) {
  await workspace.getByRole("button", { name: "Terminal", exact: true }).click();
  const terminal = workspace.getByRole("region", { name: "Guest terminal" });
  await expect(terminal).toContainText(/\/workspace\s*#/u, { timeout: 20_000 });
  await terminal.locator(".xterm-helper-textarea").focus();
  await page.keyboard.type(command, { delay: 1 });
  await page.keyboard.press("Enter");
  await expect(terminal).toContainText(output, { timeout: 20_000 });
}

async function editHello(workspace: Locator, expected: string, replacement: string, open = true) {
  if (open) {
    await workspace.locator(".file-list").getByRole("button", { name: /hello\.sh/ }).click();
  }
  const editor = workspace.getByRole("textbox", { name: "File contents" });
  const current = await editor.inputValue();
  expect(current).toContain(expected);
  await editor.fill(current.replace(expected, replacement));
  const save = workspace.getByRole("button", { name: "Save file", exact: true });
  await expect(save).toBeEnabled();
  await save.click();
  await expect(save).toBeDisabled();
}

test("edits, checks and keeps independent Ubuntu workspaces", async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto("/");

  const first = page.getByRole("region", { name: "playground" });
  await waitForRunning(first);

  await runInTerminal(
    page,
    first,
    "printf 'GUEST_VALUE_%s\\n' \"$((20+22))\"",
    "GUEST_VALUE_42",
  );

  await editHello(first, "Hello, Ada!", "Hello, Test!");
  const runTests = first.getByRole("button", { name: /Run tests/ });
  await runTests.click();
  const output = first.locator(".output");
  await expect(output.locator(".output-heading span")).toHaveText("Failed");
  await expect(output.locator("pre")).toContainText("Check failed");

  await editHello(first, "Hello, Test!", "Hello, Ada!", false);
  await runTests.click();
  await expect(output.locator(".output-heading span")).toHaveText("Passed");
  await expect(output.locator("pre")).toContainText("Check passed: Hello, Ada!");

  await first.getByRole("button", { name: "Refresh files" }).click();
  await first.getByRole("button", { name: "Close file" }).click();
  await first.locator(".file-list").getByRole("button", { name: /hello\.sh/ }).click();
  await expect(first.getByRole("textbox", { name: "File contents" })).toHaveValue(
    /Hello, Ada!/,
  );

  await runInTerminal(
    page,
    first,
    "printf 'FIRST_GUEST_%s\\n' \"$((20+1))\" > shared.txt; cat shared.txt",
    "FIRST_GUEST_21",
  );
  await first.getByRole("button", { name: "Refresh files" }).click();
  await expect(first.getByRole("button", { name: /shared\.txt/ })).toBeVisible();

  await page.getByRole("button", { name: "Switch workspace: playground" }).click();
  await page.getByRole("button", { name: "New workspace" }).click();
  const createDialog = page.getByRole("dialog", { name: "New workspace" });
  await createDialog.getByLabel("Name").fill("second-ubuntu");
  await expect(createDialog.getByRole("radio")).toHaveCount(0);
  await createDialog.getByRole("button", { name: "Create workspace" }).click();

  const second = page.getByRole("region", { name: "second-ubuntu" });
  await waitForRunning(second);
  await expect(page.getByRole("button", { name: "Switch workspace: second-ubuntu" })).toBeVisible();
  await expect(second.locator("footer")).toContainText("Ubuntu 26.04");
  await expect(second.getByRole("button", { name: /shared\.txt/ })).toHaveCount(0);

  await runInTerminal(
    page,
    second,
    "printf 'SECOND_GUEST_%s\\n' \"$((40+2))\" > shared.txt; cat shared.txt",
    "SECOND_GUEST_42",
  );
  await second.getByRole("button", { name: "Refresh files" }).click();
  await expect(second.getByRole("button", { name: /shared\.txt/ })).toBeVisible();

  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("link", { name: "Guide" }).click();
  await expect(page).toHaveURL(/\/guide$/);
  await expect(page.getByRole("dialog", { name: "Workspace guide" })).toBeVisible();
  await page.getByRole("button", { name: "Close guide" }).click();
  await expect(page).toHaveURL(/\/$/);

  await expect(page.getByRole("button", { name: "Switch workspace: second-ubuntu" })).toBeVisible();
  await runInTerminal(
    page,
    second,
    "printf 'SECOND_AFTER_%s\\n' \"$((20+22))\"",
    "SECOND_AFTER_42",
  );

  await page.getByRole("button", { name: "Switch workspace: second-ubuntu" }).click();
  await page.locator(".menu-row").filter({ hasText: "playground" }).getByRole("button").first().click();
  await expect(first).toBeVisible();
  await expect(first.getByRole("button", { name: /shared\.txt/ })).toBeVisible();
  await first.getByRole("button", { name: /shared\.txt/ }).click();
  await expect(first.getByRole("textbox", { name: "File contents" })).toHaveValue(
    /FIRST_GUEST_21/,
  );
});

test("a terminal edit after Save survives reopening the file", async ({ page }) => {
  await page.goto("/");
  const workspace = page.getByRole("region", { name: "playground" });
  await waitForRunning(workspace);
  const terminal = workspace.getByRole("region", { name: "Guest terminal" });
  const input = terminal.locator(".xterm-helper-textarea");
  await expect(terminal).toContainText(/\/workspace\s*#/u);
  await input.focus();
  await page.keyboard.type("printf 'from shell' > hello.sh && echo DONE_$((20+22))");

  const file = workspace.locator(".file-list").getByRole("button", { name: /hello\.sh/ });
  const editor = workspace.getByRole("textbox", { name: "File contents" });
  await file.click();
  await editor.fill("from editor");
  await workspace.getByRole("button", { name: "Save file", exact: true }).click();
  await workspace.getByRole("button", { name: "Terminal", exact: true }).click();
  await input.press("Enter");
  await expect(terminal).toContainText("DONE_42");
  await file.click();
  await expect(editor).toHaveValue("from shell");
});

test("preserves a CRLF script through editing, comparison, saving and download", async ({ page }) => {
  await page.goto("/");
  const workspace = page.getByRole("region", { name: "playground" });
  await waitForRunning(workspace);
  await runInTerminal(page, workspace, "printf 'echo first\\r\\necho end\\r\\n' > crlf.sh; wc -c < crlf.sh", "22");
  await workspace.getByRole("button", { name: "Refresh files" }).click();
  await workspace.locator(".file-list").getByRole("button", { name: /crlf\.sh/ }).click();
  const editor = workspace.getByRole("textbox", { name: "File contents" });
  await expect(editor).toHaveValue("echo first\necho end\n");
  await editor.fill("echo FIRST\necho end\n");
  await workspace.getByRole("button", { name: "Compare this script" }).click();
  const comparison = page.getByRole("dialog", { name: "Compare shells" });
  await expect(comparison).toContainText("22 /");
  await comparison.getByRole("button", { name: "Close comparison" }).click();
  const save = workspace.getByRole("button", { name: "Save file", exact: true });
  await save.click();
  await expect(save).toBeDisabled();
  const downloaded = page.waitForEvent("download");
  await workspace.getByRole("button", { name: "Download file" }).click();
  expect(await readFile(await (await downloaded).path(), "utf8")).toBe("echo FIRST\r\necho end\r\n");
  await runInTerminal(page, workspace, "od -An -t x1 -N12 crlf.sh", "46 49 52 53 54 0d 0a");
  await runInTerminal(page, workspace, "printf 'a\\rb\\n' > mixed.txt; wc -l mixed.txt", "1 mixed.txt");
  await workspace.getByRole("button", { name: "Refresh files" }).click();
  await workspace.locator(".file-list").getByRole("button", { name: /mixed\.txt/ }).click();
  await expect(workspace.getByRole("alert")).toContainText("Mixed line endings");
});
