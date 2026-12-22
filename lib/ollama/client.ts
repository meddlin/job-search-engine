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

export class OllamaTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`Ollama did not answer within ${Math.round(timeoutMs / 1000)}s`);
    this.name = "OllamaTimeoutError";
  }
}

async function withTimeout<T>(timeoutMs: number, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await run(controller.signal);
  } catch (error) {
    if (controller.signal.aborted) throw new OllamaTimeoutError(timeoutMs);
    throw error;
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

/** Ollama's own counters for one call; durations converted from nanoseconds. */
export interface OllamaChatStats {
  totalMs: number | null;
  /** Time spent loading the model into memory (large on the first call). */
  loadMs: number | null;
  promptTokens: number | null;
  promptMs: number | null;
  outputTokens: number | null;
  outputMs: number | null;
}

export interface OllamaChatReply {
  /** The reply text, unparsed. */
  content: string;
  model: string;
  stats: OllamaChatStats;
}

interface OllamaChatBody {
  model?: string;
  message?: { content?: string };
  total_duration?: number;
  load_duration?: number;
  prompt_eval_count?: number;
  prompt_eval_duration?: number;
  eval_count?: number;
  eval_duration?: number;
}

function nsToMs(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? Math.round(value / 1e6) : null;
}

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * One non-streaming chat call with structured output (`format` = JSON
 * schema), thinking off and temperature 0, returning the raw reply text and
 * Ollama's timings. The request never offers the model any tools.
 */
export async function ollamaChat(request: OllamaJsonRequest): Promise<OllamaChatReply> {
  if (!ollamaEnabled()) throw new OllamaDisabledError();
  const fetchImpl = request.fetchImpl ?? fetch;
  const model = request.model ?? ollamaModel();

  const body = await withTimeout(request.timeoutMs ?? 120_000, async (signal) => {
    const response = await fetchImpl(`${ollamaBaseUrl()}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal,
      body: JSON.stringify({
        model,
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
    return (await response.json()) as OllamaChatBody;
  });

  const content = body.message?.content;
  if (typeof content !== "string" || !content.trim()) throw new Error("Ollama returned an empty message");
  return {
    content,
    model: typeof body.model === "string" ? body.model : model,
    stats: {
      totalMs: nsToMs(body.total_duration),
      loadMs: nsToMs(body.load_duration),
      promptTokens: count(body.prompt_eval_count),
      promptMs: nsToMs(body.prompt_eval_duration),
      outputTokens: count(body.eval_count),
      outputMs: nsToMs(body.eval_duration),
    },
  };
}

/**
 * Like `ollamaChat`, but returns the parsed JSON. Callers must still
 * validate it.
 */
export async function ollamaChatJson<T>(request: OllamaJsonRequest): Promise<T> {
  const { content } = await ollamaChat(request);
  try {
    return JSON.parse(content) as T;
  } catch {
    throw new Error("Ollama reply was not valid JSON");
  }
}

// ---------------------------------------------------------------------------
// Model management (used by the model evaluation, npm run llm:eval)
// ---------------------------------------------------------------------------

export interface OllamaModelSummary {
  name: string;
  sizeBytes: number;
  family: string | null;
  parameterSize: string | null;
  quantization: string | null;
}

/** The models installed on the server (`/api/tags`). */
export async function listOllamaModels(options: { fetchImpl?: FetchLike; timeoutMs?: number } = {}): Promise<OllamaModelSummary[]> {
  if (!ollamaEnabled()) throw new OllamaDisabledError();
  const body = await withTimeout(options.timeoutMs ?? 10_000, async (signal) => {
    const response = await (options.fetchImpl ?? fetch)(`${ollamaBaseUrl()}/api/tags`, { signal });
    if (!response.ok) throw new Error(`Ollama returned HTTP ${response.status} for /api/tags`);
    return (await response.json()) as { models?: Array<Record<string, unknown>> };
  });
  return (body.models ?? [])
    .filter((entry) => typeof entry.name === "string")
    .map((entry) => {
      const details = (entry.details ?? {}) as Record<string, unknown>;
      return {
        name: entry.name as string,
        sizeBytes: typeof entry.size === "number" ? entry.size : 0,
        family: typeof details.family === "string" ? details.family : null,
        parameterSize: typeof details.parameter_size === "string" ? details.parameter_size : null,
        quantization: typeof details.quantization_level === "string" ? details.quantization_level : null,
      };
    });
}

export interface OllamaModelDetails {
  /** e.g. ["completion", "tools", "thinking"], or ["embedding"]. */
  capabilities: string[];
  /** The prompt template; base models have none that handles chat messages. */
  template: string;
}

/** One model's capabilities and template (`/api/show`). */
export async function showOllamaModel(
  name: string,
  options: { fetchImpl?: FetchLike; timeoutMs?: number } = {},
): Promise<OllamaModelDetails> {
  if (!ollamaEnabled()) throw new OllamaDisabledError();
  const body = await withTimeout(options.timeoutMs ?? 10_000, async (signal) => {
    const response = await (options.fetchImpl ?? fetch)(`${ollamaBaseUrl()}/api/show`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal,
      body: JSON.stringify({ model: name }),
    });
    if (!response.ok) throw new Error(`Ollama returned HTTP ${response.status} for /api/show ${name}`);
    return (await response.json()) as { capabilities?: unknown; template?: unknown };
  });
  return {
    capabilities: Array.isArray(body.capabilities) ? body.capabilities.filter((entry): entry is string => typeof entry === "string") : [],
    template: typeof body.template === "string" ? body.template : "",
  };
}

/** Asks the server to unload a model now (`keep_alive: 0`), freeing its memory. Never throws. */
export async function unloadOllamaModel(name: string, options: { fetchImpl?: FetchLike } = {}): Promise<void> {
  if (!ollamaEnabled()) return;
  try {
    await withTimeout(10_000, async (signal) => {
      await (options.fetchImpl ?? fetch)(`${ollamaBaseUrl()}/api/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal,
        body: JSON.stringify({ model: name, keep_alive: 0 }),
      });
    });
  } catch {
    // Best effort: Ollama unloads idle models on its own after a few minutes.
  }
}
