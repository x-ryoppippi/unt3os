import { defineConfig } from "@playwright/test";

const local = "http://127.0.0.1:8791";
const baseURL = process.env.BASE_URL || local;

export default defineConfig({
  testDir: "./tests",
  testMatch: "**/*.spec.ts",
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  use: { baseURL, browserName: "chromium", trace: "retain-on-failure" },
  webServer: baseURL === local ? {
    command: "pnpm exec wrangler dev --local --ip 127.0.0.1 --port 8791 --inspector-port 9291",
    url: local,
    env: { WRANGLER_SEND_METRICS: "false" },
  } : undefined,
});
