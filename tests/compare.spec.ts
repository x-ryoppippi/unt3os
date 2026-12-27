import { expect, test } from "@playwright/test";

test("compares a script in two clean guests only after confirmation", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("footer .state")).toHaveText("Running");
  await page.getByRole("button", { name: "Compare shells" }).click();
  const dialog = page.getByRole("dialog", { name: "Compare shells" });
  await expect(dialog.locator('[data-state="ready"]')).toHaveCount(2);
  await dialog.getByRole("textbox").fill([
    '. /etc/os-release',
    'printf "%s:%s\\n" "$ID" "$(uname -m)"',
    'echo private > /workspace/temporary.txt',
    'test "$ID" = ubuntu',
  ].join("\n"));
  const editor = dialog.getByRole("textbox");
  const original = await editor.inputValue();
  await dialog.getByRole("button", { name: "Run on both" }).click();
  await editor.fill("echo changed");
  await expect(dialog.getByRole("status")).toContainText("Script changed");
  await expect(dialog.locator('[data-state="finished"]')).toHaveCount(2, { timeout: 45_000 });
  await expect(dialog.locator(".compare-card").filter({ has: page.locator(".compare-success") })).toContainText("ubuntu:aarch64");
  await expect(dialog.locator(".compare-card").filter({ has: page.locator(".compare-failure") })).toContainText("alpine:aarch64");
  await expect(dialog.getByRole("status")).toContainText("Script changed");
  await editor.fill(original);
  await expect(dialog.getByRole("status")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Close comparison" }).click();
  await page.getByRole("button", { name: "Refresh files" }).click();
  await expect(page.locator(".file-list")).not.toContainText("temporary.txt");
});
