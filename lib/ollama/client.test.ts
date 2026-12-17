// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

import { isOllamaAvailable, ollamaBaseUrl, ollamaChatJson, OllamaDisabledError, ollamaModel } from "./client";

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
