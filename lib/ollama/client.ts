/**
 * Minimal client for a local Ollama server. Every request goes to
 * OLLAMA_BASE_URL only; nothing is sent to a hosted model.
 */

type FetchLike = typeof fetch;

export const DEFAULT_OLLAMA_BASE_URL = "http://localhost:11434";
export const DEFAULT_OLLAMA_MODEL = "qwen3:8b";

export function ollamaBaseUrl(env: Record<string, string | undefined> = process.env): string {
  return (env.OLLAMA_BASE_URL?.trim() || DEFAULT_OLLAMA_BASE_URL).replace(/\/+$/, "");
}

export function ollamaModel(env: Record<string, string | undefined> = process.env): string {
  return env.OLLAMA_MODEL?.trim() || DEFAULT_OLLAMA_MODEL;
}

/** `OLLAMA_ENABLED=0` turns every Ollama call into a no-op. */
export function ollamaEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.OLLAMA_ENABLED !== "0";
}

export class OllamaDisabledError extends Error {
  constructor() {
    super("Ollama is disabled (OLLAMA_ENABLED=0)");
    this.name = "OllamaDisabledError";
  }
}

async function withTimeout<T>(timeoutMs: number, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await run(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

/** True when the server answers /api/version quickly. Never throws. */
export async function isOllamaAvailable(options: { fetchImpl?: FetchLike; timeoutMs?: number } = {}): Promise<boolean> {
  if (!ollamaEnabled()) return false;
  try {
    return await withTimeout(options.timeoutMs ?? 2000, async (signal) => {
      const response = await (options.fetchImpl ?? fetch)(`${ollamaBaseUrl()}/api/version`, { signal });
      return response.ok;
    });
  } catch {
    return false;
  }
}

export interface OllamaJsonRequest {
  system: string;
  prompt: string;
  /** JSON schema passed as Ollama's `format`, constraining the reply. */
  schema: Record<string, unknown>;
  model?: string;
  timeoutMs?: number;
  /** Context window in tokens (Ollama's `num_ctx`); raise it for long inputs. */
  numCtx?: number;
  fetchImpl?: FetchLike;
}

/**
 * One non-streaming chat call with structured output (`format` = JSON
 * schema), thinking off and temperature 0. Returns the parsed JSON; callers
 * must still validate it.
 */
export async function ollamaChatJson<T>(request: OllamaJsonRequest): Promise<T> {
  if (!ollamaEnabled()) throw new OllamaDisabledError();
  const fetchImpl = request.fetchImpl ?? fetch;

  const body = await withTimeout(request.timeoutMs ?? 120_000, async (signal) => {
    const response = await fetchImpl(`${ollamaBaseUrl()}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal,
      body: JSON.stringify({
        model: request.model ?? ollamaModel(),
        stream: false,
        think: false,
        format: request.schema,
        options: request.numCtx ? { temperature: 0, num_ctx: request.numCtx } : { temperature: 0 },
        messages: [
          { role: "system", content: request.system },
          { role: "user", content: request.prompt },
        ],
      }),
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new Error(`Ollama returned HTTP ${response.status}${detail ? `: ${detail.slice(0, 200)}` : ""}`);
    }
    return (await response.json()) as { message?: { content?: string } };
  });

  const content = body.message?.content;
  if (typeof content !== "string" || !content.trim()) throw new Error("Ollama returned an empty message");
  try {
    return JSON.parse(content) as T;
  } catch {
    throw new Error("Ollama reply was not valid JSON");
  }
}
