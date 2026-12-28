import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";
import agent from "../.cache/agent/manifest.json" with { type: "json" };
import opencode from "../.cache/opencode/manifest.json" with { type: "json" };
import ubuntu from "../.cache/ubuntu/manifest.json" with { type: "json" };

import { blockList } from "../src/blocks.ts";

const localSources = "connect-src 'self' blob: http://127.0.0.1:11434/api/show http://127.0.0.1:11434/v1/chat/completions";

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
  expect(csp?.split(";").map(value => value.trim()).filter(value => value.startsWith("connect-src "))).toEqual([localSources]);
  expect(csp).toMatch(/(?:^|;)\s*worker-src\s+'self'\s+blob:(?:\s*;|$)/);
  expect(csp).toContain("frame-ancestors 'none'");
});

test("serves the app shell for a directly opened and reloaded route", async ({ request }) => {
  const root = await request.get("/");
  for (const path of ["/agent", "/guide", "/repro"]) {
    const response = await request.get(path, { headers: { accept: "text/html", "sec-fetch-mode": "navigate" } });
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toContain("text/html");
    expect(await response.text()).toBe(await root.text());
  }
});

for (const [name, manifest] of Object.entries({ ubuntu, agent, opencode })) {
  test(`serves a static chunk from the ${name} release`, async ({ request }) => {
    const chunk = blockList(manifest)[0]!;
    const full = await request.get("/runtime/" + chunk.sha256 + ".bin");
    expect(full.status()).toBe(200);
    const bytes = await full.body();
    expect(bytes.byteLength).toBe(chunk.size);
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(chunk.sha256);
  });
}

test("serves the disk worker from the root with the page's policy", async ({ request }) => {
  const response = await request.get("/disk-sw.js");
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("javascript");
  expect(response.headers()["content-security-policy"]).toBe((await request.get("/")).headers()["content-security-policy"]);
  expect(response.headers()["cache-control"] ?? "").not.toContain("immutable");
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

test("blocks a script that the host injects with its own nonce", async ({ page }) => {
  let injected = "";
  await page.route("**/injected.js", route => { injected = route.request().url(); return route.fulfill({ contentType: "text/javascript", body: "" }); });
  await page.route("**/guide", async route => {
    const response = await route.fetch();
    const headers = response.headers();
    headers["content-security-policy"] = headers["content-security-policy"]!.replace("script-src 'self'", "script-src 'self' 'nonce-host'");
    const script = "<script nonce=\"host\">window.hostScript = true; document.head.append(Object.assign(document.createElement('script'), { src: '/injected.js' }))</script>";
    await route.fulfill({ response, headers, body: (await response.text()).replace("</head>", script + "</head>") });
  });
  await page.goto("/guide");
  await expect(page.getByRole("dialog", { name: "Workspace guide" })).toBeVisible();
  expect(await page.evaluate(() => "hostScript" in window)).toBe(false);
  expect(injected).toBe("");
});
