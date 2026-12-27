import { expect, test, type Page, type Route } from "@playwright/test";
import { decodeRepro, encodeRepro } from "../src/repro";
import images from "../scripts/images.json" with { type: "json" };

const script = '# 🍇\r\necho "<b>unt3os</b>"\r\n';
const syntaxModule = /\/highlights[.-]/;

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

test("skips oversized and malformed drafts and resumes on valid edits", async ({ page }) => {
  const editor = await openScript(page);
  const count = () => rangeCount(page);
  await expect.poll(count).toBeGreaterThan(0);
  const large = "echo start\n" + "#".repeat(32 * 1024);
  await editor.fill(large);
  await expect.poll(count).toBe(0);
  await expect(editor).toHaveValue(large);
  await editor.fill("echo restored");
  await expect.poll(count).toBeGreaterThan(0);
  await editor.evaluate((area: HTMLTextAreaElement) => {
    area.value = "echo \ud800";
    area.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await expect.poll(count).toBe(0);
  await editor.fill("echo 🍇");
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
  const pending = Promise.withResolvers<Route>();
  await page.route(syntaxModule, route => pending.resolve(route), { times: 1 });
  await page.goto("/");
  await expect(page.locator("footer .state")).toHaveText("Running");
  const count = () => rangeCount(page);
  await page.locator(".file-list").getByRole("button", { name: /hello\.sh/ }).click();
  const editor = page.getByRole("textbox", { name: "File contents" });
  await expect(editor).toBeFocused();
  const request = await pending.promise;
  const terminal = page.getByRole("button", { name: "Terminal", exact: true });
  await terminal.click();
  await expect(editor).toHaveCount(0);
  await request.continue();
  await page.locator(".file-list").getByRole("button", { name: /hello\.sh/ }).click();
  await expect.poll(count).toBeGreaterThan(0);
  const original = await count();
  await page.getByRole("button", { name: "Compare this script" }).click();
  const dialog = page.getByRole("dialog", { name: "Compare shells" });
  await expect(dialog.getByRole("textbox")).toHaveValue(await editor.inputValue());
  await expect.poll(count).toBe(original * 2);
  await dialog.getByRole("textbox").fill("echo temporary");
  await dialog.getByRole("button", { name: "Close comparison" }).click();
  await expect.poll(count).toBe(original);
  await terminal.click();
  await expect.poll(count).toBe(0);
});

test("loads syntax only for supported files and treats HTML as source", async ({ page }) => {
  const downloads: string[] = [];
  page.on("request", request => {
    if (syntaxModule.test(new URL(request.url()).pathname)) downloads.push(request.url());
  });
  await page.goto("/");
  await expect(page.locator("footer .state")).toHaveText("Running");
  const contents = page.getByRole("textbox", { name: "File contents" });
  for (const { name, coloured, loaded } of [
    { name: "example.txt", coloured: false, loaded: false },
    { name: "sh", coloured: false, loaded: false },
    { name: "demo.HTML", coloured: true, loaded: true },
    { name: "notes.txt", coloured: false, loaded: true },
  ]) {
    await page.getByRole("button", { name: "New file", exact: true }).click();
    await page.getByRole("textbox", { name: "File name in /workspace" }).fill(name);
    await page.getByRole("button", { name: "Create file" }).click();
    const text = '<h1 title="&amp;">Hello</h1>';
    await contents.fill(text);
    await page.getByRole("button", { name: "Save file", exact: true }).click();
    await expect(contents).toHaveValue(text);
    await expect(page.getByRole("heading", { name: "Hello" })).toHaveCount(0);
    await expect.poll(async () => (await rangeCount(page)) > 0).toBe(coloured);
    expect(downloads.length > 0).toBe(loaded);
  }
});
