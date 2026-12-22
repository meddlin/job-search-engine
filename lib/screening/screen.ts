/**
 * Screens one posting: posting guard → prompt → one local Ollama call (no
 * tools, schema-constrained, temperature 0) → deterministic validation. Used
 * by the worker source (run.ts) and by the model evaluation (lib/llm/eval).
 */
import { ollamaChat, OllamaDisabledError } from "@/lib/ollama/client";

import { buildCandidateSummary, postingTracks, type CandidateBank, type TargetProfile } from "./candidate";
import { guardDescription } from "./postingGuard";
import {
  buildScreenPrompt,
  MAX_DESCRIPTION_CHARS,
  PROMPT_VERSION,
  screenInputHash,
  SCREEN_NUM_CTX,
  type PastDecision,
  type PromptPosting,
} from "./prompt";
import type { FitScreen, ScreenResultJson, ScreenStatus } from "./types";
import { parseReply, SCREEN_SCHEMA, validateScreen } from "./validate";

export const DEFAULT_SCREEN_TIMEOUT_MS = 180_000;
const MAX_STORED_REPLY_CHARS = 4000;

export interface ScreenablePosting extends PromptPosting {
  id: number;
  descriptionHtml: string | null;
  descriptionText: string | null;
  matchedProfiles: string[];
}

export interface ScreenContext {
  bank: CandidateBank;
  /** Search profiles (enabled or not); the posting's matched ones become its targets. */
  profiles: TargetProfile[];
  /** Recent shortlist/dismiss decisions, newest first. */
  decisions: PastDecision[];
}

export interface ScreenOutcome {
  status: ScreenStatus;
  screen: FitScreen | null;
  result: ScreenResultJson;
  errorMessage: string | null;
  model: string;
  promptVersion: string;
  inputHash: string;
  durationMs: number;
  promptTokens: number | null;
  outputTokens: number | null;
}

export interface ScreenOptions {
  model: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  /** For tests. */
  clock?: () => number;
}

/** Builds the exact request for a posting (also used to hash inputs in the eval). */
export function prepareScreen(posting: ScreenablePosting, context: ScreenContext, model: string) {
  const guarded = guardDescription(posting, MAX_DESCRIPTION_CHARS);
  const targets = context.profiles.filter((profile) => posting.matchedProfiles.includes(profile.key));
  const candidate = buildCandidateSummary(context.bank, postingTracks(posting.matchedProfiles), targets);
  const decisions = context.decisions.filter((decision) => decision.postingId !== posting.id);
  const { system, prompt, examples } = buildScreenPrompt({
    posting,
    description: guarded.text,
    candidate: candidate.text,
    decisions,
  });
  const inputHash = screenInputHash({
    model,
    promptVersion: PROMPT_VERSION,
    system,
    prompt,
    schema: SCREEN_SCHEMA,
    numCtx: SCREEN_NUM_CTX,
  });
  return { guarded, candidate, system, prompt, examples, inputHash };
}

export async function screenPosting(
  posting: ScreenablePosting,
  context: ScreenContext,
  options: ScreenOptions,
): Promise<ScreenOutcome> {
  const clock = options.clock ?? Date.now;
  const { guarded, candidate, system, prompt, examples, inputHash } = prepareScreen(posting, context, options.model);
  const base: ScreenResultJson = {
    guard: guarded.report,
    candidate: { source: candidate.source, bullets: candidate.bulletIds.length },
    examples,
  };
  const outcome = (fields: Partial<ScreenOutcome> & Pick<ScreenOutcome, "status" | "durationMs">): ScreenOutcome => ({
    screen: null,
    result: base,
    errorMessage: null,
    model: options.model,
    promptVersion: PROMPT_VERSION,
    inputHash,
    promptTokens: null,
    outputTokens: null,
    ...fields,
  });

  const started = clock();
  let reply;
  try {
    reply = await ollamaChat({
      system,
      prompt,
      schema: SCREEN_SCHEMA as unknown as Record<string, unknown>,
      model: options.model,
      numCtx: SCREEN_NUM_CTX,
      timeoutMs: options.timeoutMs ?? DEFAULT_SCREEN_TIMEOUT_MS,
      fetchImpl: options.fetchImpl,
    });
  } catch (error) {
    if (error instanceof OllamaDisabledError) throw error;
    return outcome({
      status: "error",
      durationMs: clock() - started,
      errorMessage: error instanceof Error ? error.message : String(error),
    });
  }
  const durationMs = clock() - started;
  const stats = {
    totalMs: reply.stats.totalMs,
    loadMs: reply.stats.loadMs,
    promptTokens: reply.stats.promptTokens,
    outputTokens: reply.stats.outputTokens,
  };
  const timing = { durationMs, promptTokens: stats.promptTokens, outputTokens: stats.outputTokens };

  const parsed = parseReply(reply.content);
  const validation = parsed.ok ? validateScreen(parsed.value, guarded.text) : parsed;
  if (!validation.ok) {
    return outcome({
      status: "failed",
      ...timing,
      errorMessage: `The model's reply failed validation: ${validation.errors.join("; ")}`,
      result: { ...base, stats, errors: validation.errors, reply: reply.content.slice(0, MAX_STORED_REPLY_CHARS) },
    });
  }
  return outcome({
    status: "ok",
    ...timing,
    screen: validation.screen,
    result: { ...base, stats, screen: validation.screen, droppedRequirements: validation.droppedRequirements },
  });
}
