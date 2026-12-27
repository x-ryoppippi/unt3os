const base = "http://127.0.0.1:11434";
const inputLimit = 512 * 1024;
const outputLimit = 1024 * 1024;
const modelName = /^(?:[a-z0-9][a-z0-9_-]{0,63}\/)?[a-z0-9][a-z0-9._-]{0,95}(?::[a-z0-9][a-z0-9._-]{0,63})?$/i;
const cloud = /(?:^|[\/:._-])cloud(?:$|[\/:._-])/i;

export const validModel = (name: string) => modelName.test(name) && !cloud.test(name);

function parse(data: string): unknown {
  try { return JSON.parse(data); }
  catch { throw new Error("Expected a JSON message from OpenCode or Ollama."); }
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export async function boundedText(stream: ReadableStream<Uint8Array>, limit: number, signal: AbortSignal) {
  signal.throwIfAborted();
  const reader = stream.getReader();
  const cancel = () => void reader.cancel().catch(() => {});
  signal.addEventListener("abort", cancel, { once: true });
  let count = 0;
  let text = "";
  const decoder = new TextDecoder("utf-8", { fatal: true });
  try {
    for (;;) {
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) return text + decoder.decode();
      count += value.byteLength;
      if (count > limit) throw new Error("Local model message exceeded its size limit.");
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    cancel();
    reader.releaseLock();
  }
}

async function post(path: "/api/show" | "/v1/chat/completions", payload: object, signal: AbortSignal, limit: number) {
  signal.throwIfAborted();
  let response: Response;
  try {
    response = await fetch(base + path, {
      method: "POST", mode: "cors", credentials: "omit", redirect: "error",
      cache: "no-store", referrerPolicy: "no-referrer", signal,
      headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
    });
  } catch {
    signal.throwIfAborted();
    throw new Error("Cannot reach Ollama at " + base + ". Check that it is running and allows this page’s origin.");
  }
  if (!response.ok || !response.body) {
    void response.body?.cancel().catch(() => {});
    if (response.status === 404) throw new Error("Model not found. Choose an installed model from ollama list.");
    throw new Error("Ollama rejected the request (HTTP " + response.status + ").");
  }
  return boundedText(response.body, limit, signal);
}

export async function checkModel(model: string, signal: AbortSignal) {
  if (!validModel(model)) throw new Error("Choose an installed local model. Cloud models are unavailable.");
  const active = AbortSignal.any([signal, AbortSignal.timeout(15_000)]);
  const info = parse(await post("/api/show", { model }, active, outputLimit));
  if (!record(info) || !record(info.details) || info.remote_host || info.remote_model || info.details.remote_host || info.details.remote_model) {
    throw new Error("Ollama must serve this model locally.");
  }
  if (!Array.isArray(info.capabilities) || !info.capabilities.includes("tools") || !info.capabilities.includes("completion")) {
    throw new Error("Choose a local chat model that supports tool calls.");
  }
}

function message(value: unknown) {
  const invalid = new Error("OpenCode must send text messages and function calls only.");
  if (!record(value)) throw invalid;
  const { role, content, tool_calls, tool_call_id } = value;
  if (role !== "system" && role !== "user" && role !== "assistant" && role !== "tool") throw invalid;
  if (content != null && typeof content !== "string" && !(Array.isArray(content) && content.every(
    part => record(part) && part.type === "text" && typeof part.text === "string",
  ))) throw invalid;
  const text = Array.isArray(content) ? content.map(part => part.text).join("\n") : content;
  if (role === "tool" && typeof tool_call_id !== "string") throw invalid;
  if (tool_calls != null && (role !== "assistant" || !Array.isArray(tool_calls))) throw invalid;
  const calls = tool_calls?.map((call: unknown) => {
    if (!record(call) || call.type !== "function" || !record(call.function) || typeof call.function.name !== "string" ||
        typeof call.function.arguments !== "string" || typeof call.id !== "string") throw invalid;
    const { name, arguments: args } = call.function;
    return { type: "function", id: call.id, function: { name, arguments: args } };
  });
  return { role, content: text, tool_calls: calls, tool_call_id: role === "tool" ? tool_call_id : undefined };
}

function request(raw: string, model: string) {
  const parsed = parse(raw);
  const invalid = new Error("Unsupported OpenCode request.");
  if (!record(parsed) || !Array.isArray(parsed.messages) || !parsed.messages.length ||
      parsed.messages.length > 256 || (parsed.tools !== undefined &&
      (!Array.isArray(parsed.tools) || parsed.tools.length > 64))) throw invalid;
  const tools = parsed.tools?.map((tool: unknown) => {
    if (!record(tool) || tool.type !== "function" || !record(tool.function)) throw invalid;
    const { name, description, parameters } = tool.function;
    if (typeof name !== "string" || (description !== undefined && typeof description !== "string") ||
        (parameters !== undefined && !record(parameters))) throw invalid;
    return { type: "function", function: { name, description, parameters } };
  });
  // The guest has no say in the destination, model, headers or Ollama runtime options.
  return {
    model, messages: parsed.messages.map(message), tools,
    stream: parsed.stream === true, temperature: 0, max_tokens: 4096, reasoning_effort: "none",
  };
}

export function modelBridge(model: string, lifetime: AbortSignal, report: (count: number) => void) {
  if (!validModel(model)) throw new Error("Invalid local model name.");
  let inflight = false;
  let count = 0;
  return async (source: ReadableStream<Uint8Array>, signal: AbortSignal) => {
    const active = AbortSignal.any([signal, lifetime, AbortSignal.timeout(120_000)]);
    active.throwIfAborted();
    if (inflight || count >= 32) throw new Error("Model request limit reached for this run.");
    inflight = true;
    try {
      const payload = request(await boundedText(source, inputLimit, active), model);
      active.throwIfAborted();
      report(++count);
      return await post("/v1/chat/completions", payload, active, outputLimit);
    } finally {
      inflight = false;
    }
  };
}
