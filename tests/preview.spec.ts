import { expect, test } from "@playwright/test";

test("renders a guest report, then previews edited HTML without active content", async ({ page }) => {
  await page.goto("/");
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
