import { expect, test } from "@playwright/test";

const model = process.env.UNT3OS_TEST_LOCAL_MODEL;
test.skip(!model, "Requires an explicitly selected local Ollama model on the browser machine");
test.use({ trace: "off" });

test("a guest agent fixes the basket and a full rewind restores the shell", async ({ page, baseURL }) => {
  test.setTimeout(1_100_000);
  if (!baseURL || !/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(baseURL)) {
    throw new Error("Live model checks require a local build");
  }
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const calls: string[] = [];
  page.on("request", request => {
    if (request.url().startsWith("http://127.0.0.1:11434/")) calls.push(new URL(request.url()).pathname);
  });
  await page.goto("/agent");
  await expect(page.locator("footer .state")).toHaveText("Running", { timeout: 45000 });
  const terminal = page.locator(".xterm-rows");
  const enter = async (command: string) => {
    await page.locator(".xterm-helper-textarea").focus();
    await page.keyboard.type(command, { delay: 4 });
    await page.keyboard.press("Enter");
  };
  await enter("attempt=1; id -u; ulimit -n");
  await expect(terminal).toContainText("65536");
  await button("OpenCode").click();
  await button("Try sample").click();
  await expect(page.getByText("Sample basket", { exact: true })).toBeVisible({ timeout: 90000 });
  await page.getByRole("textbox", { name: "Local model" }).fill(model!);
  await button("Run OpenCode").click();
  expect(calls).toEqual([]);
  await button("Allow this run").click();
  const log = page.getByRole("log", { name: "OpenCode activity" });
  await expect(log.or(page.getByRole("alert"))).toContainText("Checkpoint saved", { timeout: 90000 });
  await enter("attempt=2; echo running-$attempt");
  await expect(terminal).toContainText("running-2");
  await expect(button("Stop")).toBeHidden({ timeout: 915000 });
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(log).toContainText("Run complete");
  expect(calls[0]).toBe("/api/show");
  expect(calls.slice(1)).toContain("/v1/chat/completions");
  await enter("cd project && python3 -B test.py");
  await expect(terminal).toContainText(/PASS\s+3 baskets/, { timeout: 30000 });
  await button("Review patch").click();
  await expect(page.getByLabel("Patch text")).toHaveValue(/\+    return sum\(items\)/, { timeout: 45000 });
  await button("Back to activity").click();
  await button("Rewind").click();
  await button("Restore checkpoint").click();
  await expect(log).toContainText("Rewound", { timeout: 60000 });
  await expect(page.locator("footer .state")).toHaveText("Running");
  await enter("echo restored-$attempt; cd project && python3 -B test.py");
  await expect(terminal).toContainText("restored-1");
  await expect(terminal).toContainText("expected 7, got 2", { timeout: 30000 });
  await button("Review patch").click();
  await expect(page.getByLabel("Patch text")).toHaveValue("No changes.", { timeout: 45000 });
});
