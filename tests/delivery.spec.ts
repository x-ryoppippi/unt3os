import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";
import manifest from "../.cache/ubuntu/manifest.json" with { type: "json" };

const chunk = manifest.chunks[0]!;

test("serves the UI with Unkernel's required browser capabilities", async ({ request }) => {
  const response = await request.get("/");
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("text/html");

  const headers = response.headers();
  expect(headers["cross-origin-opener-policy"]).toBe("same-origin");
  expect(headers["cross-origin-embedder-policy"]).toBe("require-corp");
  expect(headers["cross-origin-resource-policy"]).toBe("same-origin");

  const csp = headers["content-security-policy"];
  expect(csp, "the deployed page should have a restrictive CSP").toBeTruthy();
  expect(csp).toContain("default-src 'self'");
  expect(csp).toMatch(/(?:^|;)\s*connect-src\s+'self'\s+blob:(?:\s*;|$)/);
  expect(csp).toMatch(/(?:^|;)\s*worker-src\s+'self'\s+blob:(?:\s*;|$)/);
  expect(csp).toContain("frame-ancestors 'none'");
});

test("serves the app shell for a directly opened and reloaded route", async ({ request }) => {
  const [root, guide] = await Promise.all([
    request.get("/"),
    request.get("/guide", {
      headers: { accept: "text/html", "sec-fetch-mode": "navigate" },
    }),
  ]);

  expect(guide.status()).toBe(200);
  expect(guide.headers()["content-type"]).toContain("text/html");
  expect(await guide.text()).toBe(await root.text());
});

test("serves an Ubuntu guest chunk as a static object", async ({ request }) => {
  const full = await request.get("/runtime/" + chunk.sha256 + ".bin");
  expect(full.status()).toBe(200);
  expect(full.headers()["cache-control"]).toContain("immutable");
  const bytes = await full.body();
  expect(bytes.byteLength).toBe(chunk.size);
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(chunk.sha256);
});

test("loads Unkernel's WebAssembly from the app origin", async ({ page }) => {
  const kernel = page.waitForResponse(
    (response) => response.headers()["content-type"]?.includes("application/wasm") ?? false,
  );

  await page.goto("/");
  const response = await kernel;
  await expect(page.locator(".running")).toBeVisible();
  await expect(page.locator(".xterm-rows")).toContainText("Ubuntu 26.04");
  expect(new URL(response.url()).origin).toBe(new URL(page.url()).origin);
  expect(await response.headerValue("cross-origin-resource-policy")).toBe("same-origin");
  expect(await response.headerValue("content-type")).toContain("application/wasm");
  expect(await response.headerValue("cache-control")).toContain("immutable");
});

test("never caches missing assets as immutable HTML", async ({ request }) => {
  for (const path of ["/runtime/absent.bin", "/assets/absent.js"]) {
    const result = await request.get(path);
    expect(result.headers()["cache-control"] ?? "").not.toContain("immutable");
  }
});
