import { readFile } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";

interface WebMcpTool {
  name: string;
  annotations?: { readOnlyHint?: boolean; untrustedContentHint?: boolean };
}
interface WebMcpContext {
  getTools(): Promise<WebMcpTool[]>;
  executeTool(tool: WebMcpTool, input: unknown): Promise<string>;
}
type ToolCall = { ok: true; text: string } | { ok: false; error: string };

const liveWebMcp = process.env.TEST_WEBMCP === "1";
const toolNames = ["unt3os_workspace", "unt3os_read", "unt3os_write", "unt3os_run"];

async function getTools(page: Page) {
  return page.evaluate(async () => {
    const context = (document as Document & { modelContext?: WebMcpContext }).modelContext;
    return context ? (await context.getTools()).map(tool => ({ name: tool.name, annotations: tool.annotations })) : [];
  });
}

async function callTool(page: Page, name: string, input: unknown): Promise<ToolCall> {
  return page.evaluate(async ({ name, input }) => {
    const context = (document as Document & { modelContext?: WebMcpContext }).modelContext;
    if (!context) return { ok: false, error: "WebMCP is unavailable" };
    const tool = (await context.getTools()).find(candidate => candidate.name === name);
    if (!tool) return { ok: false, error: `Tool not found: ${name}` };
    try {
      return { ok: true, text: await context.executeTool(tool, input) };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
      };
    }
  }, { name, input });
}

function parseToolValue<T>(result: ToolCall): T {
  expect(result.ok, result.ok ? undefined : result.error).toBe(true);
  if (!result.ok) throw new Error(result.error);
  return JSON.parse(result.text) as T;
}

function expectToolError(result: ToolCall) {
  if (result.ok) expect(JSON.parse(result.text)).toMatchObject({ error: expect.any(String) });
  else expect(result.error).not.toBe("");
}

async function expectReviewedPayload(dialog: Locator, expected: Record<string, unknown>) {
  expect(JSON.parse(await dialog.locator("pre").innerText())).toEqual(expected);
}

async function openAgentTools(page: Page) {
  const dialog = page.getByRole("dialog", { name: "Agent tools" });
  if (!(await dialog.isVisible())) {
    await page.getByRole("button", { name: "Agent tools", exact: true }).click();
  }
  await expect(dialog).toBeVisible();
  return dialog;
}

async function enableTools(page: Page) {
  const dialog = await openAgentTools(page);
  expect((await getTools(page)).map(tool => tool.name)).not.toContain("unt3os_workspace");
  await dialog.getByRole("button", { name: "Enable tools", exact: true }).click();
  await expect.poll(async () => (await getTools(page)).map(tool => tool.name).sort())
    .toEqual([...toolNames].sort());
  await expect(dialog).toBeHidden();
}

test.skip(!liveWebMcp, "Set TEST_WEBMCP=1 to run against Chrome with the WebMCP testing flags");

test.use({
  launchOptions: {
    channel: "chrome",
    args: [
      "--enable-experimental-web-platform-features",
      "--enable-features=WebMCPTesting",
    ],
  },
});

test("scopes tools to the enabled workspace and gates write and run requests", async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto("/");

  const workspace = page.getByRole("region", { name: "playground" });
  await expect(workspace.locator("footer .state")).toHaveText("Running", {
    timeout: 120_000,
  });

  await enableTools(page);

  const tools = await getTools(page);
  const byName = new Map(tools.map(tool => [tool.name, tool]));
  for (const name of toolNames) {
    expect(byName.get(name)?.annotations?.untrustedContentHint, name).toBe(true);
  }
  expect(byName.get("unt3os_workspace")?.annotations?.readOnlyHint).toBe(true);
  expect(byName.get("unt3os_read")?.annotations?.readOnlyHint).toBe(true);

  const listing = parseToolValue<{ system: unknown; files: Array<{ name: string }> }>(
    await callTool(page, "unt3os_workspace", {}),
  );
  expect(listing.system).toBeTruthy();
  expect(listing.files.map(file => file.name)).toContain("hello.sh");

  const read = parseToolValue<{ name: string; text: string }>(
    await callTool(page, "unt3os_read", { name: "hello.sh" }),
  );
  expect(read.name).toBe("hello.sh");
  expect(read.text).toContain("Hello, Ada!");
  expectToolError(await callTool(page, "unt3os_read", { name: "../etc/passwd" }));

  const deniedPayload = {
    name: "agent-approval-probe.html",
    text: "This write should stay blocked until it is approved.",
    expected: null,
  };
  let deniedSettled = false;
  const deniedWrite = callTool(page, "unt3os_write", deniedPayload).then(result => {
    deniedSettled = true;
    return result;
  });
  const review = page.getByRole("dialog", { name: "Review agent request" });
  await expect(review).toBeVisible();
  await expectReviewedPayload(review, { kind: "write", ...deniedPayload });
  expect(deniedSettled).toBe(false);
  await review.getByRole("button", { name: "Deny", exact: true }).click();
  expectToolError(await deniedWrite);
  await expect(review).toBeHidden();

  const deniedListing = parseToolValue<{ files: Array<{ name: string }> }>(
    await callTool(page, "unt3os_workspace", {}),
  );
  expect(deniedListing.files.map(file => file.name)).not.toContain(deniedPayload.name);

  const approvedWrite = callTool(page, "unt3os_write", deniedPayload);
  await expect(review).toBeVisible();
  await expectReviewedPayload(review, { kind: "write", ...deniedPayload });
  await review.getByRole("button", { name: "Approve once", exact: true }).click();
  expect(parseToolValue<{ name: string; saved: boolean }>(await approvedWrite)).toEqual({
    name: deniedPayload.name,
    saved: true,
  });
  await expect(review).toBeHidden();

  const savedRead = parseToolValue<{ name: string; text: string }>(
    await callTool(page, "unt3os_read", { name: deniedPayload.name }),
  );
  expect(savedRead).toEqual({ name: deniedPayload.name, text: deniedPayload.text });

  await page.locator(".file-list").getByRole("button", { name: /agent-approval-probe\.html/ }).click();
  await page.getByRole("button", { name: "Preview HTML" }).click();
  const frame = page.frameLocator('iframe[title="Guest output"]');
  await expect(frame.locator("body")).toHaveText(deniedPayload.text);
  await page.locator(".file-list").getByRole("button", { name: /hello\.sh/ }).click();
  const editor = page.getByRole("textbox", { name: "File contents" });
  await expect(editor).toHaveValue(read.text);

  const update = { name: savedRead.name, expected: savedRead.text, text: "<h1>Updated</h1><script>void 0</script>" };
  const previewWrite = callTool(page, "unt3os_write", update);
  await expectReviewedPayload(review, { kind: "write", ...update });
  await expect(frame.locator("body")).toHaveText(savedRead.text);
  await review.getByRole("button", { name: "Approve once" }).click();
  expect(parseToolValue(await previewWrite)).toEqual({ name: update.name, saved: true });
  await expect(frame.locator("h1")).toHaveText("Updated");
  await expect(frame.locator("script")).toHaveCount(0);
  await expect(editor).toHaveValue(read.text);

  const conflict = callTool(page, "unt3os_write", { ...update, text: "<h1>Conflicting edit</h1>" });
  await review.getByRole("button", { name: "Approve once" }).click();
  expectToolError(await conflict);
  await expect(frame.locator("h1")).toHaveText("Updated");

  const script = "printf UNT3OS_AGENT_OK";
  const pendingRun = callTool(page, "unt3os_run", { script });
  await expect(review).toBeVisible();
  await expectReviewedPayload(review, { kind: "run", script });
  await review.getByRole("button", { name: "Approve once", exact: true }).click();
  expect(parseToolValue<{ stdout: string; stderr: string; exitCode: number }>(await pendingRun))
    .toMatchObject({ stdout: "UNT3OS_AGENT_OK", stderr: "", exitCode: 0 });
  await expect(review).toBeHidden();

  const staleReadTool = await page.evaluateHandle(async () => {
    const context = (document as Document & { modelContext?: WebMcpContext }).modelContext;
    if (!context) throw new Error("WebMCP is unavailable");
    const tool = (await context.getTools()).find(candidate => candidate.name === "unt3os_read");
    if (!tool) throw new Error("unt3os_read was not registered");
    return tool;
  });

  try {
    await page.getByRole("button", { name: "Disconnect agent", exact: true }).click();
    await expect.poll(async () => (await getTools(page)).length).toBe(0);

    const staleCall = await page.evaluate(async (tool): Promise<ToolCall> => {
      const context = (document as Document & { modelContext?: WebMcpContext }).modelContext;
      if (!context) return { ok: false, error: "WebMCP is unavailable" };
      try {
        return { ok: true, text: await context.executeTool(tool as WebMcpTool, { name: "hello.sh" }) };
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
        };
      }
    }, staleReadTool);
    expectToolError(staleCall);
  } finally {
    await staleReadTool.dispose();
  }
});

test("opening a snapshot starts a new guest without the current agent tools", async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto("/");

  const original = page.getByRole("region", { name: "playground" });
  await expect(original.locator("footer .state")).toHaveText("Running", { timeout: 120_000 });

  await enableTools(page);
  const snapshots = page.getByRole("dialog");
  await page.getByRole("button", { name: "Save machine" }).click();
  await expect(snapshots).toBeVisible();
  expectToolError(await callTool(page, "unt3os_workspace", {}));
  const downloaded = page.waitForEvent("download");
  await snapshots.getByRole("button", { name: "Download snapshot", exact: true }).click();
  const snapshot = await downloaded;
  await expect(snapshots).toBeHidden();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Open machine" }).click();
  await (await chooser).setFiles({ name: "session.unt3os", mimeType: "application/octet-stream", buffer: await readFile(await snapshot.path()) });
  await snapshots.getByRole("button", { name: "Open workspace", exact: true }).click();
  await expect(snapshots).toBeHidden({ timeout: 30_000 });
  const opened = page.getByRole("region", { name: "session" });
  await expect(opened.locator("footer .state")).toHaveText("Running");
  await expect.poll(async () => (await getTools(page)).length).toBe(0);

  await page.getByRole("button", { name: "Switch workspace: session" }).click();
  await page.locator(".menu-row").filter({ hasText: "playground" }).getByRole("button").first().click();
  await expect(original).toBeVisible();
  await expect(original.locator("footer .state")).toHaveText("Running");
  await expect.poll(async () => (await getTools(page)).length).toBe(0);
  await expect(original.getByRole("button", { name: "Agent tools", exact: true })).toBeVisible();
});
