import { expect, type Page } from "@playwright/test";
import { blockList, cachePrefix, type Manifest } from "../src/blocks.ts";

export const keptBlocks = (page: Page, manifest: Manifest) => page.evaluate(
  async name => await caches.has(name) ? (await (await caches.open(name)).keys()).length : 0,
  cachePrefix + manifest.sha256,
);

/** Waits until the background fill has stored the whole disk. */
export async function diskFilled(page: Page, manifest: Manifest) {
  const distinct = new Set(blockList(manifest).map(({ sha256 }) => sha256)).size;
  await expect.poll(() => keptBlocks(page, manifest), { timeout: 60_000 }).toBe(distinct);
}
