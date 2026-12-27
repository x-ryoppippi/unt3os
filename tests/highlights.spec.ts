import { expect, test, type Page } from "@playwright/test";
import { decodeRepro, encodeRepro } from "../src/repro";
import images from "../scripts/images.json" with { type: "json" };

const script = '# 🍇\r\necho "<b>unt3os</b>"\r\n';

async function openScript(page: Page) {
  const link = await encodeRepro({ image: images.ubuntu.sha256, script, input: "unchanged" });
  await page.goto("/repro" + link);
  const editor = page.getByLabel("run.sh");
  await expect(editor).toHaveValue(script.replaceAll("\r\n", "\n"));
  return editor;
}

test("colours a shared script in place and tracks edits after Unicode text", async ({ page }) => {
  const editor = await openScript(page);
  const highlighted = () => editor.evaluate((area: HTMLTextAreaElement) => {
    const words: string[] = [];
    for (const [key, group] of CSS.highlights) {
      if (!key.startsWith("unt3os-")) continue;
      for (const range of group) words.push(area.value.slice(range.startOffset, range.endOffset).trim());
    }
    return words;
  });
  await expect.poll(highlighted).toContain("echo");
  await expect(page.locator(".lab-source b")).toHaveCount(0);
  await editor.fill("printf 'ok'\n");
  await expect.poll(highlighted).toContain("printf");
  expect(await highlighted()).not.toContain("echo");
  await page.getByRole("button", { name: "Share repro" }).click();
  const url = await page.getByLabel("Reproduction link").inputValue();
  expect((await decodeRepro(new URL(url).hash)).script).toBe("printf 'ok'\r\n");
  await page.getByRole("button", { name: "Close sharing" }).click();
  await editor.fill("");
  await expect.poll(highlighted).toEqual([]);
});

test("a dense script stays editable without thousands of live text ranges", async ({ page }) => {
  const editor = await openScript(page);
  const count = () => page.evaluate(() => Array.from(CSS.highlights.values()).reduce((n, h) => n + h.size, 0));
  await expect.poll(count).toBeGreaterThan(0);
  const dense = "x=1\n".repeat(3000);
  await editor.fill(dense);
  await expect(editor).toHaveValue(dense);
  await expect.poll(count).toBe(0);
  await editor.fill("exit 0");
  await expect.poll(count).toBeGreaterThan(0);
});

test("still edits and shares plain text when native value ranges are unavailable", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(HTMLTextAreaElement.prototype, "createValueRange", { value: undefined }));
  const editor = await openScript(page);
  await editor.fill("echo plain");
  await page.getByRole("button", { name: "Share repro" }).click();
  const url = await page.getByLabel("Reproduction link").inputValue();
  expect((await decodeRepro(new URL(url).hash)).script).toBe("echo plain");
});
