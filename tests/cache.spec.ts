import { expect, test, type Page } from "@playwright/test";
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

async function observeDisks(page: Page) {
  await page.addInitScript(size => {
    const create = URL.createObjectURL.bind(URL);
    const revoke = URL.revokeObjectURL.bind(URL);
    const disks = new Set<string>();
    URL.createObjectURL = object => {
      const url = create(object);
      if (object instanceof Blob && object.size === size) {
        disks.add(url);
        document.documentElement.dataset.disks = String(disks.size);
      }
      return url;
    };
    URL.revokeObjectURL = url => {
      if (disks.delete(url)) document.documentElement.dataset.disks = String(disks.size);
      revoke(url);
    };
  }, ubuntu.size);
}

test("releases the disk when the kernel fails to start and can boot again", async ({ page }) => {
  await observeDisks(page);
  await page.route("**/*.wasm", route => route.fulfill({ status: 503 }));
  await page.goto("/");
  await expect(page.locator("footer .state")).toHaveText("Failed");
  await expect(page.locator("html")).toHaveAttribute("data-disks", "0");

  await page.unroute("**/*.wasm");
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button", { name: "Restart workspace" }).click();
  await expect(page.locator("footer .state")).toHaveText("Running");
  await expect(page.locator("html")).toHaveAttribute("data-disks", "1");
});

test("cancelling a duplicate releases its disk and keeps the original live", async ({ page }) => {
  await observeDisks(page);
  await page.goto("/");
  const running = page.locator("footer .state.running");
  await expect(running).toBeVisible({ timeout: 30_000 });
  const html = page.locator("html");
  await expect(html).toHaveAttribute("data-disks", "1");

  const gate = Promise.withResolvers<void>();
  await page.route("**/*.wasm", async route => {
    await gate.promise;
    await route.continue();
  });
  const snapshotButton = page.getByRole("button", { name: "Snapshots" });
  const duplicate = page.getByRole("button", { name: "Duplicate workspace" });
  try {
    await snapshotButton.click();
    const request = page.waitForRequest("**/*.wasm");
    await duplicate.click();
    await request;
    await expect(html).toHaveAttribute("data-disks", "2");
    await page.keyboard.press("Escape");
    await expect(html).toHaveAttribute("data-disks", "1");
  } finally {
    gate.resolve();
    await page.unrouteAll({ behavior: "wait" });
  }
  await expect(running).toHaveCount(1);
  await snapshotButton.click();
  await duplicate.click();
  await expect(running).toHaveCount(2);
  await expect(html).toHaveAttribute("data-disks", "2");
});
