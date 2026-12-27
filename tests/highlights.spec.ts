import { expect, test, type Page } from "@playwright/test";
import { decodeRepro, encodeRepro } from "../src/repro";
import images from "../scripts/images.json" with { type: "json" };

const script = '# 🍇\r\necho "<b>unt3os</b>"\r\n';

function rangeCount(page: Page) {
  return page.evaluate(() => {
    let count = 0;
    for (const [key, group] of CSS.highlights) {
      if (key.startsWith("unt3os-")) count += group.size;
    }
    return count;
  });
}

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
  const count = () => rangeCount(page);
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

test("comparison and file editors release only their own highlights", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("footer .state")).toHaveText("Running");
  const count = () => rangeCount(page);
  await page.locator(".file-list").getByRole("button", { name: /hello\.sh/ }).click();
  const editor = page.getByRole("textbox", { name: "File contents" });
  await expect(editor).toBeFocused();
  await expect.poll(count).toBeGreaterThan(0);
  const original = await count();
  await page.getByRole("button", { name: "Compare this script" }).click();
  const dialog = page.getByRole("dialog", { name: "Compare shells" });
  await expect(dialog.getByRole("textbox")).toHaveValue(await editor.inputValue());
  await expect.poll(count).toBe(original * 2);
  await dialog.getByRole("textbox").fill("echo temporary");
  await dialog.getByRole("button", { name: "Close comparison" }).click();
  await expect.poll(count).toBe(original);
  await page.getByRole("button", { name: "Terminal", exact: true }).click();
  await expect.poll(count).toBe(0);
});

test("renders HTML as source and keeps unrecognised files plain", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("footer .state")).toHaveText("Running");
  const contents = page.getByRole("textbox", { name: "File contents" });
  for (const name of ["demo.HTML", "example.txt"]) {
    await page.getByRole("button", { name: "New file", exact: true }).click();
    await page.getByRole("textbox", { name: "File name in /workspace" }).fill(name);
    await page.getByRole("button", { name: "Create file" }).click();
    const text = '<h1 title="&amp;">Hello</h1>';
    await contents.fill(text);
    await page.getByRole("button", { name: "Save file", exact: true }).click();
    await expect(contents).toHaveValue(text);
    await expect(page.getByRole("heading", { name: "Hello" })).toHaveCount(0);
    if (name.endsWith(".HTML")) await expect.poll(() => rangeCount(page)).toBeGreaterThan(0);
    else await expect.poll(() => rangeCount(page)).toBe(0);
  }
});
