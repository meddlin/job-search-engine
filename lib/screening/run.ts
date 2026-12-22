/**
 * The fit-screening worker source. Each run screens, newest first and one at
 * a time, the postings the review inbox would show (profile-matched, open,
 * fresh, not yet triaged) that have a description and no screen for the
 * current model and prompt version, or whose content changed since. Runs are
 * capped by count and by time so the local model never hogs the machine.
 */
import { prisma } from "@/lib/prisma";
import { reviewWhere } from "@/lib/jobs/review";
import { completeSourceRun, failSourceRun, heartbeatSourceRun, startSourceRun } from "@/lib/jobs/runs";
import { loadProfiles } from "@/lib/jobs/store";
import { emptyRunStats, type RunSummary, type RunTrigger } from "@/lib/jobs/types";
import {
  isOllamaAvailable,
  listOllamaModels,
  ollamaBaseUrl,
  ollamaEnabled,
  ollamaModel,
  type OllamaModelSummary,
} from "@/lib/ollama/client";

import { loadCandidateBank } from "./candidate";
import { PROMPT_VERSION, type PastDecision } from "./prompt";
import { screenPosting, type ScreenablePosting, type ScreenContext } from "./screen";

export const SCREEN_SOURCE_KEY = "fit_screen";

export const DEFAULT_MAX_PER_RUN = 30;
export const DEFAULT_MAX_MINUTES = 10;
/** Below this many characters of description there is too little to judge fit. */
export const MIN_DESCRIPTION_CHARS = 200;
/** A posting whose call timed out or errored is retried in later runs up to this many times. */
export const MAX_ERROR_ATTEMPTS = 3;
/** A run stops early after this many errors in a row (Ollama is struggling). */
const MAX_CONSECUTIVE_ERRORS = 3;
/** Candidates read per run before the in-code selection. */
const CANDIDATE_QUERY_LIMIT = 1000;

export interface ScreenHistoryEntry {
  status: string;
  contentHash: string | null;
}

/**
 * Whether a posting needs a (new) screen, given its screens by the current
 * model and prompt version. A valid or failed screen of the same content is
 * final: the model is deterministic at temperature 0, so asking again would
 * give the same answer. Timeouts and HTTP errors are retried a few times.
 */
export function needsScreen(posting: { contentHash: string | null }, history: ScreenHistoryEntry[]): boolean {
  const sameContent = history.filter((entry) => entry.contentHash === posting.contentHash);
  if (sameContent.some((entry) => entry.status === "ok" || entry.status === "failed")) return false;
  return sameContent.filter((entry) => entry.status === "error").length < MAX_ERROR_ATTEMPTS;
}

export interface CandidatePosting {
  id: number;
  companyName: string;
  normTitle: string;
  contentHash: string | null;
  descriptionText: string | null;
  postedAt: Date | null;
  firstSeenAt: Date;
}

export function isScreenable(posting: { descriptionText: string | null }): boolean {
  return (posting.descriptionText?.trim().length ?? 0) >= MIN_DESCRIPTION_CHARS;
}

function groupKey(posting: CandidatePosting): string {
  const company = posting.companyName.trim().toLowerCase();
  return company ? `${company}|${posting.normTitle}` : `id:${posting.id}`;
}

/**
 * Picks this run's postings: screenable ones that need a screen, newest
 * first (posted date, else first seen). The same role at several locations
 * is one review item, so each such group gets one screen before any group
 * gets a second.
 */
export function selectForScreening<T extends CandidatePosting>(
  postings: T[],
  historyByPosting: Map<number, ScreenHistoryEntry[]>,
  maxPerRun: number,
): { selected: T[]; eligible: number } {
  const eligible = postings
    .filter((posting) => isScreenable(posting) && needsScreen(posting, historyByPosting.get(posting.id) ?? []))
    .sort(
      (a, b) =>
        (b.postedAt ?? b.firstSeenAt).getTime() - (a.postedAt ?? a.firstSeenAt).getTime() || b.id - a.id,
    );
  const firsts: T[] = [];
  const rest: T[] = [];
  const seen = new Set<string>();
  for (const posting of eligible) {
    const key = groupKey(posting);
    if (seen.has(key)) rest.push(posting);
    else {
      seen.add(key);
      firsts.push(posting);
    }
  }
  return { selected: [...firsts, ...rest].slice(0, Math.max(0, maxPerRun)), eligible: eligible.length };
}

function positiveIntFromEnv(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

/** `qwen3:8b` matches `qwen3:8b`; `nomic-embed-text` matches `nomic-embed-text:latest`. */
export function isModelInstalled(model: string, installed: OllamaModelSummary[]): boolean {
  const wanted = model.includes(":") ? model : `${model}:latest`;
  return installed.some((entry) => entry.name === model || entry.name === wanted);
}

/** The last shortlist/dismiss decisions, newest first, for the prompt's examples. */
export async function loadRecentDecisions(limit = 20): Promise<PastDecision[]> {
  const rows = await prisma.jobPosting.findMany({
    where: { triage: { in: ["shortlisted", "dismissed"] }, reviewedAt: { not: null } },
    select: { id: true, title: true, companyName: true, triage: true, dismissReason: true },
    orderBy: [{ reviewedAt: "desc" }, { id: "desc" }],
    take: limit,
  });
  return rows.map((row) => ({
    postingId: row.id,
    title: row.title,
    companyName: row.companyName,
    decision: row.triage === "shortlisted" ? "shortlisted" : "dismissed",
    reason: row.dismissReason,
  }));
}

export async function loadScreenContext(): Promise<ScreenContext> {
  const [bank, profiles, decisions] = await Promise.all([loadCandidateBank(prisma), loadProfiles(), loadRecentDecisions()]);
  return {
    bank,
    profiles: profiles.map(({ key, name, remoteTypes, countries }) => ({ key, name, remoteTypes, countries })),
    decisions,
  };
}

export interface FitScreeningOptions {
  trigger: RunTrigger;
  log?: (message: string) => void;
  now?: Date;
  model?: string;
  maxPerRun?: number;
  maxMinutes?: number;
  fetchImpl?: typeof fetch;
  /** For tests. */
  clock?: () => number;
}

const postingSelect = {
  id: true,
  title: true,
  companyName: true,
  normTitle: true,
  locationText: true,
  remoteType: true,
  compMin: true,
  compMax: true,
  compCurrency: true,
  compInterval: true,
  descriptionHtml: true,
  descriptionText: true,
  matchedProfiles: true,
  contentHash: true,
  postedAt: true,
  firstSeenAt: true,
} as const;

export async function runFitScreening(options: FitScreeningOptions): Promise<RunSummary> {
  const log = options.log ?? (() => {});
  const now = options.now ?? new Date();
  const clock = options.clock ?? Date.now;
  const model = options.model ?? ollamaModel();
  const maxPerRun = options.maxPerRun ?? positiveIntFromEnv("JOB_SCREEN_MAX_PER_RUN", DEFAULT_MAX_PER_RUN);
  const maxMinutes = options.maxMinutes ?? positiveIntFromEnv("JOB_SCREEN_MAX_MINUTES", DEFAULT_MAX_MINUTES);
  const stats = emptyRunStats();
  const skipped = (message: string): RunSummary => ({ runId: null, sourceKey: SCREEN_SOURCE_KEY, status: "skipped", stats, message });

  if (!ollamaEnabled()) return skipped("Ollama is turned off (OLLAMA_ENABLED=0)");

  const profiles = await loadProfiles();
  const postings = await prisma.jobPosting.findMany({
    where: { ...reviewWhere("new", null, profiles, now), descriptionText: { not: null } },
    select: postingSelect,
    orderBy: [{ firstSeenAt: "desc" }, { id: "desc" }],
    take: CANDIDATE_QUERY_LIMIT,
  });
  const screens = postings.length
    ? await prisma.jobScreen.findMany({
        where: { postingId: { in: postings.map((posting) => posting.id) }, model, promptVersion: PROMPT_VERSION },
        select: { postingId: true, status: true, contentHash: true },
      })
    : [];
  const history = new Map<number, ScreenHistoryEntry[]>();
  for (const screen of screens) history.set(screen.postingId, [...(history.get(screen.postingId) ?? []), screen]);
  const { selected, eligible } = selectForScreening(postings, history, maxPerRun);
  if (selected.length === 0) return skipped("Every posting in the inbox is already scored");

  const runId = await startSourceRun(SCREEN_SOURCE_KEY, options.trigger);
  stats.fetchedCount = eligible;
  const details = {
    model,
    promptVersion: PROMPT_VERSION,
    eligible,
    selected: selected.length,
    scored: 0,
    failed: 0,
    errors: 0,
    remaining: eligible,
    stoppedBy: null as null | "time" | "errors",
    averageSeconds: null as number | null,
    errorMessages: [] as string[],
  };

  try {
    if (!(await isOllamaAvailable({ fetchImpl: options.fetchImpl }))) {
      throw new Error(`Ollama is not reachable at ${ollamaBaseUrl()}`);
    }
    if (!isModelInstalled(model, await listOllamaModels({ fetchImpl: options.fetchImpl }))) {
      throw new Error(`Model ${model} is not installed in Ollama; run: ollama pull ${model}`);
    }

    const context = await loadScreenContext();
    const started = clock();
    const deadline = started + maxMinutes * 60_000;
    let consecutiveErrors = 0;
    let totalMs = 0;

    for (const posting of selected) {
      if (clock() >= deadline) {
        details.stoppedBy = "time";
        log(`Time cap of ${maxMinutes} min reached; the rest wait for the next run`);
        break;
      }
      const outcome = await screenPosting(posting as ScreenablePosting, context, { model, fetchImpl: options.fetchImpl, clock });
      stats.requestCount += 1;
      totalMs += outcome.durationMs;
      await prisma.jobScreen.create({
        data: {
          postingId: posting.id,
          model: outcome.model,
          promptVersion: outcome.promptVersion,
          status: outcome.status,
          fitScore: outcome.screen?.fitScore ?? null,
          verdict: outcome.screen?.verdict ?? null,
          result: JSON.parse(JSON.stringify(outcome.result)),
          errorMessage: outcome.errorMessage?.slice(0, 4000) ?? null,
          contentHash: posting.contentHash,
          inputHash: outcome.inputHash,
          durationMs: outcome.durationMs,
          promptTokens: outcome.promptTokens,
          outputTokens: outcome.outputTokens,
        },
      });

      if (outcome.status === "ok") {
        details.scored += 1;
        stats.createdCount += 1;
        consecutiveErrors = 0;
        log(`${posting.title} (${posting.companyName}): ${outcome.screen?.fitScore} ${outcome.screen?.verdict} in ${(outcome.durationMs / 1000).toFixed(1)}s`);
      } else if (outcome.status === "failed") {
        details.failed += 1;
        stats.updatedCount += 1;
        consecutiveErrors = 0;
        log(`${posting.title} (${posting.companyName}): ${outcome.errorMessage}`);
      } else {
        details.errors += 1;
        consecutiveErrors += 1;
        if (details.errorMessages.length < 5 && outcome.errorMessage) details.errorMessages.push(outcome.errorMessage);
        log(`${posting.title} (${posting.companyName}): ${outcome.errorMessage}`);
      }
      details.remaining = eligible - details.scored - details.failed;
      await heartbeatSourceRun(runId, stats);
      if (consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
        details.stoppedBy = "errors";
        break;
      }
    }

    const calls = details.scored + details.failed + details.errors;
    details.averageSeconds = calls ? Math.round(totalMs / calls / 100) / 10 : null;
    const message =
      `${details.scored} scored, ${details.failed} failed validation, ${details.errors} errors with ${model}` +
      (details.remaining > 0 ? `; ${details.remaining} left for later runs` : "");
    if (details.stoppedBy === "errors") {
      const error = new Error(`Stopped after ${MAX_CONSECUTIVE_ERRORS} errors in a row: ${details.errorMessages.at(-1) ?? "unknown error"}`);
      await failSourceRun(runId, error, stats, details);
      return { runId, sourceKey: SCREEN_SOURCE_KEY, status: "failed", stats, message: error.message, details };
    }
    await completeSourceRun(runId, stats, details);
    return { runId, sourceKey: SCREEN_SOURCE_KEY, status: "completed", stats, message, details };
  } catch (error) {
    await failSourceRun(runId, error, stats, details);
    return {
      runId,
      sourceKey: SCREEN_SOURCE_KEY,
      status: "failed",
      stats,
      message: error instanceof Error ? error.message : String(error),
      details,
    };
  }
}
