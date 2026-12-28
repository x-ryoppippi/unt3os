import { expect, test, type Page } from "@playwright/test";
import { join } from "node:path";
import { readFile } from "node:fs/promises";
import agent from "../.cache/agent/manifest.json" with { type: "json" };
import ubuntu from "../.cache/ubuntu/manifest.json" with { type: "json" };

import { blockList } from "../src/blocks.ts";
import { diskFilled } from "./disk.ts";

const origin = "https://images.example.test";

test.skip(process.env.UNT3OS_IMAGE_ORIGIN !== origin, "Build with the fixture image origin first");

async function boot(page: Page, path: string, disk: typeof ubuntu) {
  const seen: string[] = [];
  const objects = new Map<string, string>();
  for (const [name, image] of Object.entries({ ubuntu, agent })) {
    for (const block of blockList(image)) {
      const key = "/" + image.sha256 + "/runtime/" + block.sha256 + ".bin";
      objects.set(key, join(".cache/r2", name, key));
    }
  }
  await page.context().route(origin + "/**", async route => {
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
  const filled = diskFilled(page, disk);
  const response = await page.goto(path);
  const csp = response?.headers()["content-security-policy"];
  const sources = csp?.split(";").map(value => value.trim()).find(value => value.startsWith("connect-src "));
  expect(sources).toBe("connect-src 'self' blob: http://127.0.0.1:11434/api/show http://127.0.0.1:11434/v1/chat/completions " + origin);
  await expect(page.locator(".state")).toHaveText("Running", { timeout: 30_000 });
  await filled;
  expect(new Set(seen)).toEqual(new Set([...objects.keys()].filter(key => key.startsWith("/" + disk.sha256 + "/"))));
}

test("boots Ubuntu from credential-free, cross-origin static objects", async ({ page }) => {
  await boot(page, "/", ubuntu);
});

test("only requests the Agent PC disk for a fresh agent workspace", async ({ page }) => {
  await boot(page, "/agent", agent);
  await expect(page.getByRole("button", { name: "Try sample" })).toBeEnabled();
});
