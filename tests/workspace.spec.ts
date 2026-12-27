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
  const save = workspace.getByRole("button", { name: "Save" });
  await expect(save).toBeEnabled();
  await save.click();
  await expect(save).toBeDisabled();
}

test("edits, checks and keeps independent Alpine workspaces", async ({ page }) => {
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

  await page.getByRole("button", { name: "New workspace" }).click();
  const createDialog = page.getByRole("dialog", { name: "New workspace" });
  await createDialog.getByLabel("Name").fill("alpine-e2e");
  await createDialog.getByRole("radio", { name: "Alpine Linux" }).check();
  await createDialog.getByRole("button", { name: "Create workspace" }).click();

  const second = page.getByRole("region", { name: "alpine-e2e" });
  await waitForRunning(second);
  await expect(page.getByRole("button", { name: "Switch workspace: alpine-e2e" })).toBeVisible();
  await expect(second.locator("footer")).toContainText("Alpine Linux");
  await expect(second.getByRole("button", { name: /shared\.txt/ })).toHaveCount(0);

  await runInTerminal(
    page,
    second,
    "printf 'SECOND_GUEST_%s\\n' \"$((40+2))\" > shared.txt; cat shared.txt",
    "SECOND_GUEST_42",
  );
  await second.getByRole("button", { name: "Refresh files" }).click();
  await expect(second.getByRole("button", { name: /shared\.txt/ })).toBeVisible();

  await page.getByRole("link", { name: "Guide" }).click();
  await expect(page).toHaveURL(/\/guide$/);
  await expect(page.getByRole("dialog", { name: "Workspace guide" })).toBeVisible();
  await page.getByRole("button", { name: "Close guide" }).click();
  await expect(page).toHaveURL(/\/$/);

  await expect(page.getByRole("button", { name: "Switch workspace: alpine-e2e" })).toBeVisible();
  await runInTerminal(
    page,
    second,
    "printf 'SECOND_AFTER_%s\\n' \"$((20+22))\"",
    "SECOND_AFTER_42",
  );

  await page.getByRole("button", { name: "Switch workspace: alpine-e2e" }).click();
  await page.locator(".menu-row").filter({ hasText: "playground" }).getByRole("button").first().click();
  await expect(first).toBeVisible();
  await expect(first.getByRole("button", { name: /shared\.txt/ })).toBeVisible();
  await first.getByRole("button", { name: /shared\.txt/ }).click();
  await expect(first.getByRole("textbox", { name: "File contents" })).toHaveValue(
    /FIRST_GUEST_21/,
  );
});
