import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { sampleDraft } from "../src/t3";
import archive from "../.cache/opencode/manifest.json" with { type: "json" };

import { blockList } from "../src/blocks.ts";

const slow = { timeout: 90_000 };
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const output = (page: Page) => page.getByRole("log", { name: "Command output" });
const command = (page: Page) => page.getByRole("textbox", { name: "Guest command" });

async function boot(page: Page) {
  const unexpected: string[] = [];
  const chunks = new Set(blockList(archive).map(item => item.sha256 + ".bin"));
  await page.route(url => url.port === "11434" || chunks.has(url.pathname.split("/").pop()!), route => {
    unexpected.push(route.request().url());
    return route.abort();
  });
  await page.goto("/agent?prompt=untrusted#private");
  await expect(page.locator("footer .state")).toHaveText("Running", slow);
  await expect(button(page, "T3 Code")).toHaveAttribute("aria-pressed", "true");
  await expect(button(page, "Run OpenCode")).toBeHidden();
  const draft = sampleDraft(new URL(page.url()));
  await expect(page.getByRole("link", { name: "Open in T3 Code" })).toHaveAttribute("href", draft.href);
  await page.getByText("Read the prompt", { exact: true }).click();
  await expect(page.getByLabel("T3 Code prompt")).toHaveValue(draft.prompt);
  await page.getByText("Read the prompt", { exact: true }).click();
  await button(page, "Try sample").click();
  await expect(page.getByText("Sample basket", { exact: true })).toBeVisible(slow);
  await expect(page.getByRole("link", { name: "Open in T3 Code" })).toHaveCount(0);
  return unexpected;
}

async function run(page: Page, script: string, result: RegExp) {
  await command(page).fill(script);
  await button(page, "Run in guest").click();
  await expect(output(page)).toContainText(result, slow);
  await expect(button(page, "Stop")).toBeHidden(slow);
}

test.describe.configure({ timeout: 300_000 });
test.use({ actionTimeout: 30_000 });

test("a T3 Code browser task fixes a live copy without local model access and exports only the fix", async ({ page }) => {
  const unexpected = await boot(page);
  await expect(command(page)).toHaveValue("python3 test.py");
  await run(page, "printf '%s\\n' AbC123\npython3 -B test.py", /Exit 1\s*AbC123\s*FAIL \[2, 5\] expected 7, got 2/);
  await expect(button(page, "Rewind")).toBeEnabled();
  await button(page, "Duplicate workspace").click();
  await expect(button(page, "Switch workspace: agent-pc copy")).toBeVisible(slow);
  await expect(page.locator("footer:visible .state")).toHaveText("Running", slow);
  await expect(command(page)).toHaveValue("");
  await expect(output(page)).toBeEmpty();
  await run(page, "cat cart.py", /return len\(items\)/);
  await run(page, "sed -i 's/len(items)/sum(items)/' cart.py\npython3 -B test.py", /Exit 0\s*PASS\s+3 baskets/);
  await button(page, "Review patch").click();
  const patch = page.getByRole("textbox", { name: "Patch text" });
  await expect(patch).toHaveValue(/-    return len\(items\)\n\+    return sum\(items\)\n$/, slow);
  const download = page.waitForEvent("download");
  await button(page, "Download patch").click();
  const text = readFileSync(await (await download).path(), "utf8");
  expect(text).toBe(await patch.inputValue());
  expect(text.match(/^diff --git .*$/gm)).toEqual(["diff --git a/cart.py b/cart.py"]);
  await button(page, "Back to activity").click();
  await button(page, "Switch workspace: agent-pc copy").click();
  await button(page, "agent-pc Agent PC").click();
  await run(page, "echo original; python3 -B test.py", /original\s*FAIL .*expected 7, got 2/);
  await button(page, "Review patch").click();
  await expect(patch).toHaveValue("No changes.", slow);
  expect(unexpected).toEqual([]);
});

test("guest output is inert, Stop releases the command and Rewind restores the first checkpoint", async ({ page }) => {
  const unexpected = await boot(page);
  await command(page).fill("echo \u202efake");
  await expect(button(page, "Run in guest")).toBeDisabled();
  await command(page).fill("x".repeat(8193));
  await expect(button(page, "Run in guest")).toBeDisabled();
  await run(page, "printf '<b>markup</b>\\033'; echo edited >note", /<b>markup<\/b>\\u001b/);
  await expect(output(page).locator("b")).toHaveCount(0);
  await run(page, "cat note", /edited/);
  await command(page).fill("sleep 45");
  await button(page, "Run in guest").click();
  await expect(button(page, "OpenCode")).toBeDisabled();
  await expect(page.locator("footer:visible")).toContainText("No host mounts");
  await button(page, "Stop").click();
  await expect(page.getByRole("alert")).toContainText(/stopped|interrupted/i);
  await button(page, "Rewind").click();
  await button(page, "Restore checkpoint").click();
  await expect(page.getByText("Restored snapshot", { exact: true })).toBeVisible(slow);
  await expect(page.locator("footer:visible .state")).toHaveText("Running", slow);
  await expect(output(page)).toBeEmpty();
  await run(page, "test ! -e note && echo clean", /Exit 0\s*clean/);
  expect(unexpected).toEqual([]);
});

test("the narrow T3 Code flow keeps the prompt, commands and result reachable", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", { value: undefined }));
  const unexpected = await boot(page);
  await button(page, "Copy prompt").click();
  const prompt = page.getByRole("textbox", { name: "T3 Code prompt" });
  await expect(prompt).toBeFocused();
  await expect(prompt).toHaveValue(/current unt3os tab/);
  await button(page, "Commands").click();
  await run(page, "echo AbC-123", /Exit 0\s*AbC-123/);
  await expect(button(page, "Review patch")).toBeInViewport();
  await expect(output(page)).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  expect(unexpected).toEqual([]);
});

test("a command survives a workflow switch and a stdin reader cannot swallow the next command", async ({ page }) => {
  const unexpected = await boot(page);
  const script = "read -r line\nfalse\n";
  await command(page).fill(script);
  await button(page, "OpenCode").click();
  await button(page, "T3 Code").click();
  await expect(command(page)).toHaveValue(script);
  await button(page, "Run in guest").click();
  await expect(output(page)).toContainText("Exit 1", slow);
  await run(page, "cat <<'END'\nMIXED-case\nEND\nprintf done", /MIXED-case\s*done/);
  expect(unexpected).toEqual([]);
});

test("cancelling the initial checkpoint leaves the command unstarted", async ({ page }) => {
  const unexpected = await boot(page);
  await command(page).fill("touch forbidden");
  await page.evaluate(() => {
    const ready = Promise.withResolvers<void>();
    window.addEventListener("release-deflate", () => ready.resolve(), { once: true });
    const Original = CompressionStream;
    window.CompressionStream = class extends Original {
      constructor(format: CompressionFormat) {
        super(format);
        document.documentElement.dataset.deflating = "yes";
        const input = new TransformStream<BufferSource, BufferSource>({
          async transform(chunk, controller) { await ready.promise; controller.enqueue(chunk); },
        });
        void input.readable.pipeTo(this.writable).catch(() => {});
        Object.defineProperty(this, "writable", { value: input.writable });
        window.CompressionStream = Original;
      }
    };
  });
  await button(page, "Run in guest").click();
  await expect(page.locator("html")).toHaveAttribute("data-deflating", "yes", slow);
  await button(page, "Stop").click();
  await page.evaluate(() => window.dispatchEvent(new Event("release-deflate")));
  await expect(page.getByRole("alert")).toBeVisible();
  expect(await page.getByRole("alert").textContent()).toContain("Stopped before running the command.");
  await expect(button(page, "Rewind")).toBeDisabled();
  await run(page, "test ! -e forbidden && echo clean", /Exit 0\s*clean/);
  expect(unexpected).toEqual([]);
});
