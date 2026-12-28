import type { Page } from "@playwright/test";
import { blockCount, type Manifest } from "../src/blocks.ts";

/** Resolves once the background fill has asked for the last block. Call it before the boot it watches. */
export function diskFilled(page: Page, manifest: Manifest) {
  const offset = (blockCount(manifest) - 1) * manifest.chunkSize;
  return page.waitForEvent("requestfinished", {
    predicate: request => request.url().includes("/_disk/") && request.headers().range === `bytes=${offset}-${offset}`,
    timeout: 60_000,
  });
}
