import { expect, test } from "@playwright/test";

test("compares a script in separate Ubuntu guests with Dash and Bash", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("footer .state")).toHaveText("Running");
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("button", { name: "Compare shells" }).click();
  const dialog = page.getByRole("dialog", { name: "Compare shells" });
  await expect(dialog.locator('[data-state="ready"]')).toHaveCount(2);
  const dash = dialog.getByRole("region", { name: "Dash" });
  const bash = dialog.getByRole("region", { name: "Bash" });
  const editor = dialog.getByRole("textbox");
  await editor.fill([
    '. /etc/os-release',
    'printf "os:%s:%s\\n" "$ID" "$(uname -m)"',
    'echo private > /workspace/temporary.txt',
    'test -n "$BASH_VERSION"',
  ].join("\n"));
  const original = await editor.inputValue();
  await dialog.getByRole("button", { name: "Run on both" }).click();
  await editor.fill("echo changed");
  await expect(dialog.getByRole("status")).toContainText("Script changed");
  await expect(dialog.locator('[data-state="finished"]')).toHaveCount(2, { timeout: 45_000 });
  await expect(dash).toContainText("os:ubuntu:aarch64");
  await expect(bash).toContainText("os:ubuntu:aarch64");
  await expect(dash).toContainText("Exit 1");
  await expect(bash).toContainText("Exit 0");
  await expect(dialog.getByRole("status")).toContainText("Script changed");
  await editor.fill(original);
  await expect(dialog.getByRole("status")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Close comparison" }).click();
  await page.getByRole("button", { name: "Refresh files" }).click();
  await expect(page.locator(".file-list")).not.toContainText("temporary.txt");
});
