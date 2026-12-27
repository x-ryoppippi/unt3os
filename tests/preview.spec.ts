import { expect, test } from "@playwright/test";

test("renders a guest report, then previews edited HTML without active content", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("footer .state")).toHaveText("Running", { timeout: 30_000 });
  await expect(page.getByTitle("Guest output")).toHaveCount(0);
  await page.getByRole("button", { name: "View report" }).click();
  const frame = page.frameLocator('iframe[title="Guest output"]');
  await expect(frame.getByRole("heading", { name: "Workspace report" })).toBeVisible();
  await expect(frame.locator("body")).toContainText("Ubuntu 26.04");
  await expect(frame.locator("body")).toContainText("5 files");
  await page.getByRole("button", { name: "New file", exact: true }).click();
  await page.getByRole("textbox", { name: "File name in /workspace" }).fill("page.html");
  await page.getByRole("button", { name: "Create file" }).click();
  await page.getByRole("button", { name: "Refresh report" }).click();
  await expect(frame.locator("body")).toContainText("6 files");
  const editor = page.getByRole("textbox", { name: "File contents" });
  const requests: string[] = [];
  await page.route("**/preview-fixture-*", route => {
    requests.push(route.request().url());
    return route.abort();
  });
  const blocked = page.waitForEvent("requestfailed", request => request.url().endsWith("/preview-fixture-bg"));
  await editor.fill([
    "<h1>Guest page</h1>",
    "<style>h1{color:purple;background-image:url('/preview-fixture-bg')}</style>",
    "<script>document.body.textContent='Script ran'</script>",
    '<a href="/preview-fixture-link">Link</a>',
    '<img src="/preview-fixture-image"><iframe src="/preview-fixture-frame"></iframe>',
    '<meta http-equiv="refresh" content="0; URL=/preview-fixture-nav">',
  ].join("\n"));
  await page.getByRole("button", { name: "Preview HTML" }).click();
  await expect(frame.locator("h1")).toHaveText("Guest page");
  await expect(frame.locator("h1")).toHaveCSS("color", "rgb(128, 0, 128)");
  await expect(frame.locator("script,a,iframe,img,meta[http-equiv=refresh]")).toHaveCount(0);
  expect(await page.locator("iframe").getAttribute("sandbox")).toBe("");
  expect((await blocked).failure()?.errorText).toBe("csp");
  await editor.fill("<h1>Updated live</h1>");
  await expect(frame.locator("h1")).toHaveText("Updated live");
  expect(requests).toEqual([]);
});

test("a pinned HTML preview keeps saved edits but drops discarded drafts", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "View report" }).click();
  const frame = page.frameLocator('iframe[title="Guest output"]');
  await expect(frame.getByRole("heading", { name: "Workspace report" })).toBeVisible();
  await page.getByRole("button", { name: "New file", exact: true }).click();
  await page.getByRole("textbox", { name: "File name in /workspace" }).fill("note.html");
  await page.getByRole("button", { name: "Create file" }).click();
  const editor = page.getByRole("textbox", { name: "File contents" });
  const preview = page.getByRole("button", { name: "Preview HTML" });
  const save = page.getByRole("button", { name: "Save file", exact: true });

  await editor.fill("<h1>First draft</h1>");
  await preview.click();
  await expect(frame.locator("h1")).toHaveText("First draft");
  await editor.fill("<h1>Saved</h1>");
  await save.click();
  await expect(save).toBeDisabled();
  await page.locator(".file-list").getByRole("button", { name: /hello\.sh/ }).click();
  await expect(editor).toHaveValue(/Hello, Ada!/);
  await expect(frame.locator("h1")).toHaveText("Saved");

  await page.locator(".file-list").getByRole("button", { name: /note\.html/ }).click();
  await expect(editor).toHaveValue("<h1>Saved</h1>");
  await editor.fill("<h1>Discard me</h1>");
  await preview.click();
  await expect(frame.locator("h1")).toHaveText("Discard me");
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button", { name: "Close file" }).click();
  await expect(editor).toBeHidden();
  await expect(frame.locator("h1")).toHaveText("Saved");
});
