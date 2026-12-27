import { expect, test } from "@playwright/test";
import { join } from "node:path";
import { readFile } from "node:fs/promises";
import image from "../.cache/ubuntu/manifest.json" with { type: "json" };

const origin = "https://images.example.test";

test.skip(process.env.UNT3OS_IMAGE_ORIGIN !== origin, "Build with the fixture image origin first");

test("boots Ubuntu from credential-free, cross-origin static objects", async ({ page }) => {
  const seen: string[] = [];
  const names = image.chunks.map(block => block.sha256 + ".bin");
  const keys = new Set(names.map(name => "/" + image.sha256 + "/runtime/" + name));
  await page.route(origin + "/**", async route => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    expect(keys.has(pathname)).toBe(true);
    seen.push(pathname);
    expect(request.method()).toBe("GET");
    expect(await request.headerValue("cookie")).toBeNull();
    expect(await request.headerValue("authorization")).toBeNull();
    await route.fulfill({
      body: await readFile(join(".cache/r2/ubuntu", pathname)),
      contentType: "application/octet-stream",
      headers: { "access-control-allow-origin": "*" },
    });
  });
  const response = await page.goto("/");
  expect(response?.headers()["content-security-policy"]).toContain("connect-src 'self' blob: " + origin + ";");
  await expect(page.locator(".state")).toHaveText("Running", { timeout: 30_000 });
  expect(new Set(seen)).toEqual(keys);
});
