import { expect, test } from "@playwright/test";
import ubuntu from "../.cache/ubuntu/manifest.json" with { type: "json" };

test("reuses verified Ubuntu blocks across visits and replaces only a stale block", async ({ page }) => {
  const seen: string[] = [];
  page.on("request", request => {
    if (request.url().endsWith(".bin")) seen.push(request.url());
  });
  await page.goto("/");
  const ready = page.locator("footer .state.running");
  await expect(ready).toBeVisible({ timeout: 30_000 });
  expect(seen.length).toBe(ubuntu.chunks.length);
  seen.length = 0;
  await page.reload();
  await expect(ready).toBeVisible({ timeout: 30_000 });
  expect(seen).toEqual([]);

  await page.evaluate(async size => {
    const cache = await caches.open("unt3os-images-v1");
    await cache.put("/runtime/ubuntu/0", new Response(new Uint8Array(size)));
  }, ubuntu.chunks[0]!.size);
  await page.reload();
  await expect(ready).toBeVisible({ timeout: 30_000 });
  expect(seen).toHaveLength(1);
  expect(seen[0]).toContain(ubuntu.chunks[0]!.sha256 + ".bin");
});

test("boots with integrity checks when persistent storage is disabled", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "caches", {
      get: () => { throw new DOMException("Unavailable", "SecurityError"); },
    });
  });
  await page.goto("/");
  await expect(page.locator("footer .state.running")).toBeVisible({ timeout: 30_000 });
});
