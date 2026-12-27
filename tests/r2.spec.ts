import { expect, test } from "@playwright/test";
import { join } from "node:path";
import { readFile } from "node:fs/promises";
import agent from "../.cache/agent/manifest.json" with { type: "json" };
import ubuntu from "../.cache/ubuntu/manifest.json" with { type: "json" };

const origin = "https://images.example.test";

test.skip(process.env.UNT3OS_IMAGE_ORIGIN !== origin, "Build with the fixture image origin first");

test("boots Ubuntu from credential-free, cross-origin static objects", async ({ page }) => {
  const seen: string[] = [];
  const objects = new Map<string, string>();
  for (const [name, image] of Object.entries({ ubuntu, agent })) {
    for (const block of image.chunks) {
      const key = "/" + image.sha256 + "/runtime/" + block.sha256 + ".bin";
      objects.set(key, join(".cache/r2", name, key));
    }
  }
  await page.route(origin + "/**", async route => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const file = objects.get(pathname);
    if (!file) throw new Error("Unexpected image request: " + pathname);
    seen.push(pathname);
    expect(request.method()).toBe("GET");
    expect(await request.headerValue("cookie")).toBeNull();
    expect(await request.headerValue("authorization")).toBeNull();
    await route.fulfill({
      body: await readFile(file),
      contentType: "application/octet-stream",
      headers: { "access-control-allow-origin": "*" },
    });
  });
  const response = await page.goto("/");
  const csp = response?.headers()["content-security-policy"];
  const sources = csp?.split(";").map(value => value.trim()).find(value => value.startsWith("connect-src "));
  expect([
    "connect-src 'self' blob: " + origin,
    "connect-src 'self' blob: http://127.0.0.1:11434/v1/chat/completions " + origin,
  ]).toContain(sources);
  await expect(page.locator(".state")).toHaveText("Running", { timeout: 30_000 });
  expect(new Set(seen)).toEqual(new Set([...objects.keys()].filter(path => path.startsWith("/" + ubuntu.sha256 + "/"))));
});
