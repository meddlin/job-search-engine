// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  isOllamaAvailable,
  listOllamaModels,
  ollamaBaseUrl,
  ollamaChat,
  ollamaChatJson,
  OllamaDisabledError,
  ollamaModel,
  OllamaTimeoutError,
  showOllamaModel,
  unloadOllamaModel,
} from "./client";

afterEach(() => {
  vi.unstubAllEnvs();
});

function chatResponse(content: string, status = 200) {
  return new Response(JSON.stringify({ message: { role: "assistant", content } }), { status });
}

describe("Ollama config", () => {
  it("defaults to the local server and qwen3:8b", () => {
    expect(ollamaBaseUrl({})).toBe("http://localhost:11434");
    expect(ollamaModel({})).toBe("qwen3:8b");
    expect(ollamaBaseUrl({ OLLAMA_BASE_URL: "http://host.docker.internal:11434/" })).toBe("http://host.docker.internal:11434");
  });
});

describe("ollamaChatJson", () => {
  it("sends a non-streaming, thinking-off, temperature-0 structured request to OLLAMA_BASE_URL", async () => {
    vi.stubEnv("OLLAMA_BASE_URL", "http://127.0.0.1:11434");
    vi.stubEnv("OLLAMA_MODEL", "qwen3:8b");
    const fetchImpl = vi.fn(async () => chatResponse('{"jobs":[]}'));
    const schema = { type: "object", properties: { jobs: { type: "array" } } };

    await expect(ollamaChatJson({ system: "sys", prompt: "hi", schema, fetchImpl: fetchImpl as unknown as typeof fetch })).resolves.toEqual({ jobs: [] });

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://127.0.0.1:11434/api/chat");
    expect(JSON.parse(String(init.body))).toEqual({
      model: "qwen3:8b",
      stream: false,
      think: false,
      format: schema,
      options: { temperature: 0 },
      messages: [
        { role: "system", content: "sys" },
        { role: "user", content: "hi" },
      ],
    });
  });

  it("refuses to run when OLLAMA_ENABLED=0", async () => {
    vi.stubEnv("OLLAMA_ENABLED", "0");
    const fetchImpl = vi.fn();
    await expect(ollamaChatJson({ system: "", prompt: "", schema: {}, fetchImpl: fetchImpl as unknown as typeof fetch })).rejects.toBeInstanceOf(
      OllamaDisabledError,
    );
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await isOllamaAvailable({ fetchImpl: fetchImpl as unknown as typeof fetch })).toBe(false);
  });

  it("reports HTTP errors and non-JSON replies", async () => {
    await expect(
      ollamaChatJson({ system: "", prompt: "", schema: {}, fetchImpl: (async () => new Response("model not found", { status: 404 })) as unknown as typeof fetch }),
    ).rejects.toThrow(/HTTP 404/);
    await expect(
      ollamaChatJson({ system: "", prompt: "", schema: {}, fetchImpl: (async () => chatResponse("not json")) as unknown as typeof fetch }),
    ).rejects.toThrow(/not valid JSON/);
  });
});

describe("isOllamaAvailable", () => {
  it("is true when /api/version answers and false on network errors", async () => {
    expect(await isOllamaAvailable({ fetchImpl: (async () => new Response('{"version":"0.40.11"}')) as unknown as typeof fetch })).toBe(true);
    expect(
      await isOllamaAvailable({
        fetchImpl: (async () => {
          throw new TypeError("fetch failed");
        }) as unknown as typeof fetch,
      }),
    ).toBe(false);
  });
});

describe("ollamaChat", () => {
  it("returns the raw reply with Ollama's timings converted to milliseconds, and never offers tools", async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            model: "qwen3:8b",
            message: { content: '{"a":1}' },
            total_duration: 3_400_000_000,
            load_duration: 120_000_000,
            prompt_eval_count: 812,
            prompt_eval_duration: 900_000_000,
            eval_count: 140,
            eval_duration: 2_300_000_000,
          }),
        ),
    );
    const reply = await ollamaChat({ system: "s", prompt: "p", schema: {}, numCtx: 8192, fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(reply).toEqual({
      content: '{"a":1}',
      model: "qwen3:8b",
      stats: { totalMs: 3400, loadMs: 120, promptTokens: 812, promptMs: 900, outputTokens: 140, outputMs: 2300 },
    });
    const body = JSON.parse(String((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(body).not.toHaveProperty("tools");
    expect(body.options).toEqual({ temperature: 0, num_ctx: 8192 });
  });

  it("turns an abort after the timeout into OllamaTimeoutError", async () => {
    const fetchImpl = vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_, reject) => {
          init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
        }),
    );
    await expect(
      ollamaChat({ system: "", prompt: "", schema: {}, timeoutMs: 10, fetchImpl: fetchImpl as unknown as typeof fetch }),
    ).rejects.toBeInstanceOf(OllamaTimeoutError);
  });
});

describe("model management", () => {
  it("lists installed models with their details", async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            models: [
              { name: "qwen3:8b", size: 5225388164, details: { family: "qwen3", parameter_size: "8.2B", quantization_level: "Q4_K_M" } },
              { name: "odd" },
              { size: 1 },
            ],
          }),
        ),
    );
    await expect(listOllamaModels({ fetchImpl: fetchImpl as unknown as typeof fetch })).resolves.toEqual([
      { name: "qwen3:8b", sizeBytes: 5225388164, family: "qwen3", parameterSize: "8.2B", quantization: "Q4_K_M" },
      { name: "odd", sizeBytes: 0, family: null, parameterSize: null, quantization: null },
    ]);
  });

  it("reads a model's capabilities and template, and unloads without throwing", async () => {
    const show = vi.fn(async () => new Response(JSON.stringify({ capabilities: ["completion", 3], template: "{{ .Prompt }}" })));
    await expect(showOllamaModel("qwen3:8b", { fetchImpl: show as unknown as typeof fetch })).resolves.toEqual({
      capabilities: ["completion"],
      template: "{{ .Prompt }}",
    });
    const unload = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    await expect(unloadOllamaModel("qwen3:8b", { fetchImpl: unload as unknown as typeof fetch })).resolves.toBeUndefined();
    expect(JSON.parse(String((unload.mock.calls[0] as unknown as [string, RequestInit])[1].body))).toEqual({ model: "qwen3:8b", keep_alive: 0 });
  });
});
