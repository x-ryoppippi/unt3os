import { expect, test, type Browser, type Page } from "@playwright/test";
import ubuntu from "../.cache/ubuntu/manifest.json" with { type: "json" };
import boot from "../src/bootBlocks.json" with { type: "json" };
import { blockList, cachePrefix } from "../src/blocks.ts";
import { diskFilled, keptBlocks } from "./disk.ts";

const blocks = blockList(ubuntu);
const file = (index: number) => blocks[index]!.sha256 + ".bin";
const names = new Set(blocks.map((_, index) => file(index)));
const bootNames = new Set(boot.ubuntu.blocks.map(file));
const disk = "/_disk/ubuntu/" + ubuntu.sha256;
const running = (page: Page) => expect(page.locator("footer .state:visible")).toHaveText("Running", { timeout: 45_000 });

// The disk worker's requests are only visible to the browser context.
function imageRequests(page: Page) {
  const seen: string[] = [];
  page.context().on("request", request => {
    if (request.url().endsWith(".bin")) seen.push(request.url().split("/").pop()!);
  });
  return seen;
}

const cacheName = cachePrefix + ubuntu.sha256;
const slot = "/runtime/" + blocks[0]!.sha256;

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

test("reads no boot block from the network twice and replaces only a corrupt cached block", async ({ page }) => {
  test.setTimeout(150_000);
  const seen = imageRequests(page);
  await observeDisks(page);
  await page.goto("/");
  await running(page);
  await diskFilled(page, ubuntu);
  expect(new Set(seen)).toEqual(names);
  await expect(page.locator("html")).not.toHaveAttribute("data-disks");

  seen.length = 0;
  await page.reload();
  await running(page);
  await diskFilled(page, ubuntu);
  expect(seen).toEqual([]);

  await page.evaluate(async ({ cacheName, slot, size }) => {
    const cache = await caches.open(cacheName);
    await cache.put(slot, new Response(new Uint8Array(size)));
  }, { cacheName, slot, size: blocks[0]!.size });
  await page.reload();
  await running(page);
  await diskFilled(page, ubuntu);
  expect(seen).toEqual([file(0)]);

  // Every block is local now, so a new machine boots without the server.
  await page.context().route("**/*.bin", route => route.abort());
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button", { name: "Restart workspace" }).click();
  await running(page);
  expect(seen).toEqual([file(0)]);
});

test("boots before the whole image is downloaded", async ({ page }) => {
  // The SDK reads up to 4 MiB ahead of the guest, so only hold back blocks further than that from a boot block.
  const far = new Set(blocks.flatMap((_, index) =>
    boot.ubuntu.blocks.some(read => index >= read && index <= read + 16) ? [] : [file(index)]));
  for (const name of bootNames) far.delete(name);
  const gate = Promise.withResolvers<void>();
  await page.context().route("**/*.bin", async route => {
    if (far.has(route.request().url().split("/").pop()!)) await gate.promise;
    await route.continue();
  });
  try {
    await page.goto("/");
    await running(page);
    expect(far.size).toBeGreaterThan(0);
    expect(await keptBlocks(page, ubuntu)).toBeLessThan(blocks.length);
  } finally {
    gate.resolve();
    await page.context().unrouteAll({ behavior: "ignoreErrors" });
  }
});

test("removes the previous release's image cache", async ({ page }) => {
  await page.goto("/guide");
  await page.evaluate(async () => (await caches.open("unt3os-images-v1")).put("/runtime/ubuntu/0", new Response("old")));
  await page.goto("/");
  await running(page);
  expect(await page.evaluate(() => caches.has("unt3os-images-v1"))).toBe(false);
});

test("keeps another release's blocks until its last tab closes", async ({ context, page }) => {
  const other = cachePrefix + "0".repeat(64);
  const old = await context.newPage();
  await old.goto("/guide");
  await old.evaluate(async name => {
    await (await caches.open(name)).put("/runtime/block", new Response("old"));
    await new Promise<void>(resolve => {
      void navigator.locks.request(name, { mode: "shared" }, () => { resolve(); return new Promise(() => {}); });
    });
  }, other);
  await page.goto("/");
  await running(page);
  await diskFilled(page, ubuntu);
  expect(await page.evaluate(name => caches.has(name), other)).toBe(true);

  await old.close();
  await page.reload();
  await running(page);
  await expect.poll(() => page.evaluate(name => caches.has(name), other)).toBe(false);
});

test("fills the disk for a new workspace after one with a stuck cache closes", async ({ page }) => {
  await page.addInitScript(() => {
    const match = Cache.prototype.match;
    Cache.prototype.match = function (...args) {
      const { dataset } = document.documentElement;
      if (dataset.stuck === "no") return match.apply(this, args);
      dataset.stuck = "yes";
      return new Promise(() => {});
    };
  });
  await page.goto("/");
  await running(page);
  await expect(page.locator("html")).toHaveAttribute("data-stuck", "yes");
  await page.evaluate(() => { document.documentElement.dataset.stuck = "no"; });
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button", { name: "Restart workspace" }).click();
  await running(page);
  await diskFilled(page, ubuntu);
});

test("never uses a corrupt block from the network", async ({ page }) => {
  await page.context().route("**/" + file(0), route => route.fulfill({ body: Buffer.alloc(blocks[0]!.size) }));
  await page.goto("/");
  await expect(page.locator("footer .state")).toHaveText("Failed", { timeout: 45_000 });
  expect(await page.evaluate(async ({ cacheName, slot }) => !!await (await caches.open(cacheName)).match(slot), { cacheName, slot })).toBe(false);
});

test("answers single ranges of a disk and refuses others", async ({ page }) => {
  await page.goto("/");
  await running(page);
  const result = await page.evaluate(async ({ disk, size }) => {
    const get = async (range: string) => {
      const response = await fetch(disk, { headers: { range } });
      return [response.status, response.headers.get("content-range"), (await response.arrayBuffer()).byteLength];
    };
    const response = await fetch(disk, { headers: { range: "bytes=262100-262199" } });
    return {
      headers: ["content-range", "content-length", "etag", "cross-origin-resource-policy"].map(name => response.headers.get(name)),
      end: await get(`bytes=${size - 10}-`),
      refused: await Promise.all(["bytes=0-1,4-5", "bytes=-5", "items=0-1", "bytes=9-1", `bytes=${size}-`].map(get)),
      // Only disk paths are answered by the worker; this one reaches the server.
      other: (await fetch("/_disk/ubuntu/absent", { headers: { range: "bytes=0-1,4-5" } })).status,
    };
  }, { disk, size: ubuntu.size });
  expect(result.headers).toEqual([`bytes 262100-262199/${ubuntu.size}`, "100", `"${ubuntu.sha256}"`, "same-origin"]);
  expect(result.end).toEqual([206, `bytes ${ubuntu.size - 10}-${ubuntu.size - 1}/${ubuntu.size}`, 10]);
  expect(result.refused.map(([status]) => status)).toEqual([416, 416, 416, 416, 416]);
  expect(result.other).not.toBe(416);
});

test("takes control of the page again after a hard reload", async ({ page }) => {
  await observeDisks(page);
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      document.documentElement.dataset.uncontrolled = String(!navigator.serviceWorker.controller);
    });
  });
  await page.goto("/");
  await running(page);
  const session = await page.context().newCDPSession(page);
  const reloaded = page.waitForEvent("load");
  await session.send("Page.reload", { ignoreCache: true });
  await reloaded;
  await expect(page.locator("html")).toHaveAttribute("data-uncontrolled", "true");
  await running(page);
  expect(await page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await expect(page.locator("html")).not.toHaveAttribute("data-disks");
});

async function snapshotWithoutWorker(browser: Browser, baseURL: string) {
  const context = await browser.newContext({ baseURL, serviceWorkers: "block" });
  const page = await context.newPage();
  await page.goto("/");
  await running(page);
  await page.getByRole("button", { name: "Save machine", exact: true }).click();
  const pending = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download snapshot" }).click();
  const path = test.info().outputPath("blob.unt3os");
  await (await pending).saveAs(path);
  await context.close();
  return path;
}

test("opens a machine saved from a whole-image disk", async ({ page, browser, baseURL }) => {
  test.setTimeout(120_000);
  const path = await snapshotWithoutWorker(browser, baseURL!);
  await page.goto("/");
  await running(page);
  const picker = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Open machine", exact: true }).click();
  await (await picker).setFiles(path);
  await page.getByRole("button", { name: "Open workspace" }).click();
  await expect(page.getByRole("button", { name: "Switch workspace: blob", exact: true })).toBeVisible({ timeout: 45_000 });
  await running(page);
});

test.describe("without a service worker", () => {
  test.use({ serviceWorkers: "block" });

  test("downloads and verifies the whole image once", async ({ page }) => {
    const seen = imageRequests(page);
    await observeDisks(page);
    await page.goto("/");
    await running(page);
    expect(seen).toHaveLength(blocks.length);
    expect(new Set(seen)).toEqual(names);
    await expect(page.locator("html")).toHaveAttribute("data-disks", "1");

    seen.length = 0;
    await page.reload();
    await running(page);
    expect(seen).toEqual([]);

    await page.evaluate(async ({ cacheName, slot, size }) => {
      const cache = await caches.open(cacheName);
      await cache.put(slot, new Response(new Uint8Array(size)));
    }, { cacheName, slot, size: blocks[0]!.size });
    await page.reload();
    await running(page);
    expect(seen).toEqual([file(0)]);
  });

  test("rejects a corrupt block from the network", async ({ page }) => {
    await page.route("**/" + file(blocks.length - 1), route => route.fulfill({ body: Buffer.alloc(blocks.at(-1)!.size) }));
    await page.goto("/");
    await expect(page.locator("footer .state")).toHaveText("Failed", { timeout: 45_000 });
  });

  test("boots with integrity checks when persistent storage is disabled", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, "caches", {
        get: () => { throw new DOMException("Unavailable", "SecurityError"); },
      });
    });
    await page.goto("/");
    await running(page);
  });

  test("releases the disk when the kernel fails to start and can boot again", async ({ page }) => {
    await observeDisks(page);
    await page.route("**/*.wasm", route => route.fulfill({ status: 503 }));
    await page.goto("/");
    await expect(page.locator("footer .state")).toHaveText("Failed", { timeout: 45_000 });
    await expect(page.locator("html")).toHaveAttribute("data-disks", "0");

    await page.unroute("**/*.wasm");
    page.once("dialog", dialog => dialog.accept());
    await page.getByRole("button", { name: "Restart workspace" }).click();
    await running(page);
    await expect(page.locator("html")).toHaveAttribute("data-disks", "1");
  });

  test("cancelling a duplicate releases its disk and keeps the original live", async ({ page }) => {
    await observeDisks(page);
    await page.goto("/");
    const active = page.locator("footer .state.running");
    await expect(active).toBeVisible({ timeout: 45_000 });
    const html = page.locator("html");
    await expect(html).toHaveAttribute("data-disks", "1");

    const gate = Promise.withResolvers<void>();
    await page.route("**/*.wasm", async route => {
      await gate.promise;
      await route.continue();
    });
    const duplicate = page.getByRole("button", { name: "Duplicate workspace" });
    try {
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
    await expect(active).toHaveCount(1);
    await duplicate.click();
    await expect(active).toHaveCount(2);
    await expect(html).toHaveAttribute("data-disks", "2");
  });
});
