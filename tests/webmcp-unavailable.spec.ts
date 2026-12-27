import { expect, test } from "@playwright/test";

test("unflagged Chromium reports WebMCP unavailable without exposing callbacks", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Agent tools", exact: true }).click();

  const dialog = page.getByRole("dialog", { name: "Agent tools" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("WebMCP is unavailable");
  await expect(dialog.getByRole("button", { name: "Enable tools", exact: true })).toHaveCount(0);

  const exposedCallbacks = await page.evaluate(() =>
    ["unt3os_workspace", "unt3os_read", "unt3os_write", "unt3os_run"]
      .filter(name => Object.hasOwn(window, name)),
  );
  expect(exposedCallbacks).toEqual([]);
});
