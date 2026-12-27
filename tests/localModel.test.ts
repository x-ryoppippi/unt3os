import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { boundedText, checkModel, modelBridge, validModel } from "../src/localModel.ts";

const model = "example/coder-3.2:7b";
const local = { details: { format: "gguf" }, capabilities: ["tools", "completion"] };
const signal = new AbortController().signal;
const stream = (content: unknown) => new Blob([JSON.stringify(content)]).stream();
const input = () => stream({ messages: [{ role: "user", content: "Check the sums." }] });
const bridge = (scope: AbortSignal = signal) => modelBridge(model, scope, () => {});

function mock(t: TestContext, reply: () => Response) {
  const sent: Request[] = [];
  t.mock.method(globalThis, "fetch", async (url: RequestInfo | URL, options: RequestInit) => {
    sent.push(new Request(url, options));
    return reply();
  });
  return sent;
}

test("model names cannot choose an endpoint or a cloud variant", async t => {
  const sent = mock(t, () => Response.json(local));
  for (const name of ["", ".", "..", "/test", "test/", "host:11434/a", "a/b/c", "--x",
    "coder?x", "test\n", "cloud", "a/CLOUD:test", "coder.cloud", "test:7b-CLOUD",
    "http://a.test", "x@y", "x/y#tag", "c".repeat(97), "a:" + "x".repeat(65)]) {
    assert.equal(validModel(name), false, name);
    await assert.rejects(checkModel(name, signal), /installed local model/);
    assert.throws(() => modelBridge(name, signal, () => {}), /Invalid local model/);
  }
  for (const name of ["qwen3-coder:30b", model, "local", "one/two:latest"]) assert.ok(validModel(name));
  assert.equal(sent.length, 0);
});

test("only local tool-capable models pass metadata checks", async t => {
  let body: unknown;
  const sent = mock(t, () => Response.json(body));
  for (body of [null, [], { capabilities: local.capabilities }, { ...local, remote_host: "https://example.invalid" },
    { ...local, remote_model: "other" }, { ...local, details: { remote_model: "other" } },
    { ...local, details: { remote_host: "https://example.invalid" } }]) {
    await assert.rejects(checkModel(model, signal), /serve this model locally/);
  }
  for (body of [{ details: {} }, { ...local, capabilities: ["tools"] }, { ...local, capabilities: ["completion"] }]) {
    await assert.rejects(checkModel(model, signal), /supports tool calls/);
  }
  body = local;
  await checkModel(model, signal);
  for (const req of sent) {
    assert.equal(req.url, "http://127.0.0.1:11434/api/show");
    assert.deepEqual(await req.json(), { model });
  }
});

test("rebuilds the request with a fixed destination, selected model and text-only data", async t => {
  const sent = mock(t, () => new Response("data: [DONE]\n\n"));
  const calls: number[] = [];
  const ask = modelBridge(model, signal, n => calls.push(n));
  const tool = { type: "function", function: { name: "read", description: "Read file", parameters: { type: "object" } } };
  const action = { id: "1", type: "function", function: { name: "read", arguments: "{}" } };
  const content = [{ type: "text", text: "a" }, { type: "text", text: "b" }];
  const messages = [
    { role: "system", content: "test" },
    { role: "user", content, images: ["ignore"] },
    { role: "assistant", content: null, tool_calls: [{ ...action, extra: "drop" }] },
    { role: "tool", content: "done", tool_call_id: "1" },
  ];
  const reply = await ask(stream({
    model: "other:cloud", baseURL: "https://example.invalid/", headers: { extra: "ignore" }, messages,
    tools: [{ ...tool, extra: "drop" }], stream: true, options: { num_gpu: 1 }, keep_alive: -1, max_tokens: 90000,
  }), signal);
  assert.equal(reply, "data: [DONE]\n\n");
  assert.deepEqual(calls, [1]);
  assert.equal(sent.length, 1);
  const [req] = sent;
  assert.ok(req);
  assert.equal(req.url, "http://127.0.0.1:11434/v1/chat/completions");
  assert.equal(req.method, "POST");
  assert.equal(req.mode, "cors");
  assert.equal(req.credentials, "omit");
  assert.equal(req.redirect, "error");
  assert.equal(req.referrerPolicy, "no-referrer");
  assert.equal(req.cache, "no-store");
  assert.deepEqual([...req.headers], [["content-type", "application/json"]]);
  assert.deepEqual(await req.json(), {
    model, stream: true, temperature: 0, max_tokens: 4096, reasoning_effort: "none", tools: [tool],
    messages: [messages[0], { role: "user", content: "a\nb" },
      { role: "assistant", content: null, tool_calls: [action] }, messages[3]],
  });
});

test("rejects unsupported messages before any host request", async t => {
  const sent = mock(t, () => new Response(""));
  const ask = bridge();
  const msg = { role: "user", content: "hello" };
  for (const value of [
    null, {}, { messages: [] }, { messages: Array(257).fill(msg) },
    { messages: [msg], tools: Array(65).fill({ type: "function", function: { name: "x" } }) },
    { messages: [msg], tools: [{ type: "image" }] },
    { messages: [{ role: "user", content: [{ type: "image_url", image_url: { url: "https://example.invalid/" } }] }] },
    { messages: [{ role: "other", content: "hi" }] }, { messages: [{ role: "tool", content: "hi" }] },
    { messages: [{ role: "assistant", tool_calls: [{ type: "function" }] }] },
    { messages: [{ ...msg, tool_calls: [] }] },
  ]) await assert.rejects(ask(stream(value), signal), /OpenCode/);
  await assert.rejects(ask(new Blob(["invalid content"]).stream(), signal), { message: "Expected a JSON message from OpenCode or Ollama." });
  await assert.rejects(ask(stream("x".repeat(512 * 1024)), signal), /size limit/);
  assert.equal(sent.length, 0);
});

test("handles split UTF-8, malformed bytes and bounded responses", async t => {
  const bytes = new TextEncoder().encode("£6");
  const source = () => new ReadableStream<Uint8Array>({
    start(controller) {
      for (const b of bytes) controller.enqueue(Uint8Array.of(b));
      controller.close();
    },
  });
  assert.equal(await boundedText(source(), bytes.length, signal), "£6");
  await assert.rejects(boundedText(source(), bytes.length - 1, signal), /size limit/);
  await assert.rejects(boundedText(new Blob([Uint8Array.of(255)]).stream(), 1, signal), TypeError);
  mock(t, () => new Response("x".repeat(1024 * 1024 + 1)));
  await assert.rejects(bridge()(input(), signal), /size limit/);
});

test("revoking consent stops an active response and rejects further calls", async t => {
  const started = Promise.withResolvers<void>();
  const cancelled = Promise.withResolvers<void>();
  const grant = new AbortController();
  const sent = mock(t, () => new Response(new ReadableStream({
    pull() { started.resolve(); },
    cancel() { cancelled.resolve(); },
  })));
  const ask = bridge(grant.signal);
  const active = ask(input(), signal);
  await started.promise;
  await assert.rejects(ask(input(), signal), /limit/);
  grant.abort();
  await assert.rejects(active, { name: "AbortError" });
  await cancelled.promise;
  await assert.rejects(ask(input(), signal), { name: "AbortError" });
  assert.equal(sent.length, 1);
});

test("serial chat calls are capped per run and errors omit response bodies", async t => {
  let status = 200;
  const sent = mock(t, () => new Response("do not display", { status }));
  const ask = bridge();
  for (let i = 0; i < 32; i++) await ask(input(), signal);
  await assert.rejects(ask(input(), signal), /limit/);
  assert.equal(sent.length, 32);
  status = 404;
  await assert.rejects(checkModel(model, signal), /Model not found/);
  status = 500;
  await assert.rejects(bridge()(input(), signal), { message: "Ollama rejected the request (HTTP 500)." });
});
