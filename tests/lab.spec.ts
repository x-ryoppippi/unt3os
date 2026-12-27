import { expect, test } from "@playwright/test";
import { decodeRepro, encodeRepro, parseRepro } from "../src/repro";
import images from "../scripts/images.json" with { type: "json" };
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";

test("opens a failing example, compresses a script and input, and waits for consent in another tab", async ({ page, context }) => {
  await page.goto("/repro");
  const output = page.getByRole("region", { name: "Run result" });
  await expect(output).toContainText("Exit 1");
  await expect(page.frameLocator("iframe").locator("body")).toContainText("Check failed");
  const script = page.getByLabel("run.sh");
  const text = await script.inputValue();
  expect(text).toContain("key = $0");
  await script.fill(text.replace("key = $0", "key = tolower($0)"));
  await page.getByRole("button", { name: "Run in Ubuntu" }).click();
  await expect(output).toContainText("Exit 0");
  await expect(page.frameLocator("iframe").locator("body")).toContainText("Check passed");

  const replacement = 'test ! -e state && echo created > state && head -n 1 input.txt && echo "<h1>Report</h1>" > index.html';
  const input = "こんにちは\n" + "repetitive data\n".repeat(600);
  await script.fill(replacement);
  await page.getByLabel("input.txt").fill(input);
  await page.getByRole("button", { name: "Share repro" }).click();
  const url = await page.getByLabel("Reproduction link").inputValue();
  expect(new URL(url).search).toBe("");
  expect(new URL(url).hash).toMatch(/^#repro=1\.[A-Za-z0-9_-]+$/);
  expect(url.length).toBeLessThan(600);

  const other = await context.newPage();
  const requests: string[] = [];
  other.on("request", r => requests.push(r.url()));
  await other.goto(url);
  await expect(other.getByLabel("run.sh")).toHaveValue(replacement);
  await expect(other.getByLabel("input.txt")).toHaveValue(input);
  await expect(other.locator(".lab-result")).toContainText("Run the script");
  expect(requests.some(item => item.includes("/runtime/") || item.includes("/.cache/images/") || /\.wasm(?:$|\?)/.test(item) && !item.includes("?import"))).toBe(false);
  await other.getByRole("button", { name: "Run in Ubuntu" }).click();
  await expect(other.locator(".lab-result")).toContainText("こんにちは");
  await expect(other.frameLocator("iframe").locator("h1")).toHaveText("Report");
  await other.getByRole("button", { name: "Run in Ubuntu" }).click();
  await expect(other.locator(".lab-result")).toContainText("Exit 0");
  await expect(other.locator(".lab-result")).toContainText("こんにちは");
  expect(requests.filter(url => url.startsWith("http")).every(url => !url.includes("#repro") && !url.includes("repetitive"))).toBe(true);
});

test("oversize links round-trip offline as a JSON file without running on import", async ({ page }) => {
  await page.goto("/repro");
  await expect(page.locator(".lab-result")).toContainText("Exit 1");
  const input = randomBytes(10500).toString("base64");
  await page.getByLabel("input.txt").fill(input);
  await page.getByRole("button", { name: "Share repro" }).click();
  await expect(page.getByRole("alert")).toContainText("12,288");
  await expect(page.getByRole("button", { name: "Copy link" })).toHaveCount(0);
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download JSON" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("unt3os-repro.json");
  await page.getByRole("button", { name: "Close sharing" }).click();
  await page.getByLabel("input.txt").fill("edited");
  page.once("dialog", dialog => dialog.accept());
  await page.locator('input[type="file"]').setInputFiles(await download.path());
  await expect(page.getByLabel("input.txt")).toHaveValue(input);
  await expect(page.locator(".lab-result")).toContainText("Run the script");
});

test("invalid links never fall back to executing a script", async ({ page }) => {
  await page.goto("/repro#repro=1.!!");
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByRole("button", { name: "Run in Ubuntu" })).toHaveCount(0);
});

test("keeps a script's exit status if it generates a binary report and can stop the next run", async ({ page }) => {
  await page.goto("/repro");
  const output = page.locator(".lab-result");
  await expect(output).toContainText("Exit 1");
  await page.getByLabel("run.sh").fill("echo done; printf '\\000' > index.html; exit 23");
  await page.getByRole("button", { name: "Run in Ubuntu" }).click();
  await expect(output).toContainText("Exit 23");
  await expect(output).toContainText("done");
  await expect(output).toContainText("Binary files");
  await expect(output.locator("iframe")).toHaveCount(0);
  await page.getByLabel("run.sh").fill("sleep 20");
  await page.getByRole("button", { name: "Run in Ubuntu" }).click();
  await expect(output).toContainText("Running sh run.sh");
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(page.getByRole("alert")).toContainText("Run stopped.");
  await page.getByLabel("run.sh").fill("echo recovered");
  await page.getByRole("button", { name: "Run in Ubuntu" }).click();
  await expect(output).toContainText("recovered");
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("reload permission stays with one history entry and the exact approved example", async ({ page, context }) => {
  const script = "head -n 1 input.txt";
  const link = async (input: string) => "/repro" + await encodeRepro({ script, input, image: images.ubuntu.sha256 });
  const url = await link("approved");
  await page.goto(url);
  const replay = page.getByRole("checkbox", { name: "Run this exact link on reload in this tab" });
  const output = page.getByRole("region", { name: "Run result" });
  await expect(replay).toHaveCount(0);
  await page.getByRole("button", { name: "Run in Ubuntu" }).click();
  await expect(output).toContainText("approved");
  await replay.check();
  await page.reload();
  await expect(output).toContainText("approved");
  await expect(replay).toBeChecked();

  const other = await context.newPage();
  await other.goto(url);
  await expect(other.locator(".lab-result")).toContainText("Run the script");
  await other.close();
  await replay.uncheck();
  await page.reload();
  await expect(output).toContainText("Run the script");
  await page.getByRole("button", { name: "Run in Ubuntu" }).click();
  await replay.check();
  await page.evaluate(changed => history.replaceState(history.state, "", changed), await link("edited"));
  await page.reload();
  await expect(page.getByLabel("input.txt")).toHaveValue("edited");
  await expect(output).toContainText("Run the script");
});

test("an exact copy of the bundled example opens with its failing report", async ({ page }) => {
  await page.goto("/repro");
  await expect(page.locator(".lab-result")).toContainText("Exit 1");
  await page.getByRole("button", { name: "Share repro" }).click();
  const url = await page.getByLabel("Reproduction link").inputValue();
  await page.goto("about:blank");
  await page.goto(url);
  await expect(page.locator(".lab-result")).toContainText("Exit 1");
  await expect(page.frameLocator("iframe").locator("body")).toContainText("Check failed");
});

test("keeps an older image identity on export until explicitly updated", async ({ page }) => {
  const original = { image: "0".repeat(64), script: "echo demo", input: "fixture" };
  await page.goto("/repro" + await encodeRepro(original));
  const notice = page.locator(".lab-notice");
  await expect(notice).toContainText("different Ubuntu image");
  const share = page.getByRole("button", { name: "Share repro" });
  await share.click();
  const link = page.getByLabel("Reproduction link");
  expect(await decodeRepro(new URL(await link.inputValue()).hash)).toEqual(original);
  const next = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download JSON" }).click();
  const file = await next;
  expect(parseRepro(await readFile(await file.path(), "utf8"))).toEqual(original);
  await page.getByRole("button", { name: "Close sharing" }).click();
  await page.getByRole("button", { name: "Use the current image for sharing" }).click();
  await expect(notice).not.toContainText("different Ubuntu image");
  await share.click();
  expect((await decodeRepro(new URL(await link.inputValue()).hash)).image).toEqual(images.ubuntu.sha256);
});

test("keeps each file's own line endings when a shared reproduction is edited", async ({ page }) => {
  const original = { image: images.ubuntu.sha256, script: "wc -c input.txt\n", input: "a\r\nb\r\n" };
  await page.goto("/repro" + await encodeRepro(original));
  await page.getByLabel("input.txt").fill("c\nb\n");
  await page.getByRole("button", { name: "Run in Ubuntu" }).click();
  await expect(page.locator(".lab-result pre")).toContainText("6 input.txt");
  await page.getByRole("button", { name: "Share repro" }).click();
  const url = await page.getByLabel("Reproduction link").inputValue();
  expect(await decodeRepro(new URL(url).hash)).toEqual({ ...original, input: "c\r\nb\r\n" });
});
