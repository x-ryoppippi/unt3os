import { expect, test, type Page } from "@playwright/test";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

async function start(page: Page, width: number) {
  await page.setViewportSize({ width, height: 812 });
  await page.goto("/");
  await expect(page.locator("footer .state")).toHaveText("Running", { timeout: 30_000 });
}

async function fits(page: Page) {
  await expect.poll(() => page.evaluate(() =>
    [...document.querySelectorAll(".app-header, .tabs, .workspace, .workspace footer, dialog[open]")]
      .filter(element => element.scrollWidth > element.clientWidth + 1 || (element.matches("footer") && element.scrollHeight > element.clientHeight + 1))
      .map(element => element.className || element.localName)
  )).toEqual([]);
}

test("switching between the desktop and phone keeps the terminal usable and the drawer closed", async ({ page }) => {
  await start(page, 1440);
  const explorer = page.getByRole("complementary");
  await expect(explorer).toBeVisible();
  await expect(page.getByTitle("Guest output")).toHaveCount(0);
  await expect(page.locator("footer .wide").filter({ hasText: "×" })).toHaveText(/^\d{3} × /);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(explorer).toBeHidden();
  await button(page, "Toggle explorer").click();
  await expect(explorer).toBeVisible();
  await expect(button(page, "Quick commands")).toHaveAttribute("aria-expanded", "false");
  await button(page, "Quick commands").click();
  await page.getByRole("button", { name: "View report" }).click();
  await expect(explorer).toBeHidden();
  await expect(page.frameLocator("iframe").getByText("Workspace report")).toBeVisible();
  await button(page, "Close preview").click();
  await page.setViewportSize({ width: 1280, height: 780 });
  await expect(explorer).toBeVisible();
  await expect(page.getByRole("region", { name: "Guest terminal" })).toBeVisible();
});

test("the welcome adapts until the first keystroke and leaves the shell history alone", async ({ page }) => {
  await start(page, 1320);
  const terminal = page.getByRole("region", { name: "Guest terminal" });
  await expect(terminal).toContainText("/workspace#");
  await expect(terminal).toContainText("Unkernel · WebAssembly");
  await page.setViewportSize({ width: 390, height: 820 });
  await expect(terminal).toContainText("Save machine to resume.");
  await page.setViewportSize({ width: 285, height: 750 });
  await expect(terminal).toContainText("Runs in this browser tab.");
  await expect(terminal).toContainText("/workspace#");
  await page.setViewportSize({ width: 1320, height: 820 });
  await expect(terminal).toContainText("Unkernel · WebAssembly");
  await terminal.locator(".xterm-helper-textarea").focus();
  await page.keyboard.type("echo first_$((2+3))");
  await page.keyboard.press("Enter");
  await expect(terminal).toContainText("first_5");
  await page.keyboard.type("echo second_");
  await page.setViewportSize({ width: 420, height: 820 });
  await expect(terminal).toContainText("first_5");
  await page.keyboard.type("$((3+4))");
  await page.keyboard.press("Enter");
  await expect(terminal).toContainText("second_7");
  await expect(terminal).toContainText("first_5");
});

test("a narrow screen keeps the file actions, editor and duplicate accessible", async ({ page }) => {
  await start(page, 320);
  await expect(button(page, "Open machine")).toHaveText("Open");
  await expect(button(page, "Duplicate workspace")).toHaveText("Duplicate");
  await expect(button(page, "Switch workspace: playground")).toBeVisible();
  await expect(page.locator(".terminal-host")).toContainText("/workspace");
  await expect(button(page, "Save machine")).toBeVisible();
  await fits(page);
  await button(page, "Toggle explorer").click();
  await page.locator(".file-list").getByRole("button", { name: /hello\.sh/ }).click();
  await expect(page.getByRole("textbox", { name: "File contents" })).toBeVisible();
  await fits(page);
  await button(page, "Terminal").click();
  const feedback = page.locator("footer").getByRole("status");
  await expect(feedback).toBeEmpty();
  await button(page, "Save before reloading").click();
  await expect(page.getByRole("dialog")).toContainText("playground.unt3os");
  await expect(page.getByRole("dialog")).toContainText("never uploads");
  await fits(page);
  const download = page.waitForEvent("download");
  await button(page, "Download snapshot").click();
  expect((await download).suggestedFilename()).toBe("playground.unt3os");
  await expect(feedback).toContainText("Download started");
  await expect(feedback.getByText(/at \d{2}:\d{2}/)).toBeVisible();
  await fits(page);
  await page.setViewportSize({ width: 761, height: 820 });
  await fits(page);
  await page.setViewportSize({ width: 320, height: 812 });
  await button(page, "Duplicate workspace").click();
  await expect(button(page, "Switch workspace: playground copy")).toBeVisible();
  await expect(page.locator(".workspace:visible footer .state")).toHaveText("Running");
  await fits(page);
});
