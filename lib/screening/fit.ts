/**
 * What the review inbox shows about a posting's fit, and how "sort by fit"
 * orders it. Pure and client-safe: the API and the inbox both import it.
 */
import type { FitScreen, GuardReport, ScreenResultJson, Verdict } from "./types";

/**
 * - scored: a valid screen of the posting as it is now;
 * - stale: a valid screen of an earlier version of the posting (shown, and re-scored by the worker);
 * - failed: the model's reply failed validation, so there is no score;
 * - pending: screenable but not screened yet;
 * - unscreenable: no description to judge (job-alert emails carry only a summary).
 */
export type FitState = "scored" | "stale" | "failed" | "pending" | "unscreenable";

/** The compact form the list shows. */
export interface FitSummary {
  state: FitState;
  score: number | null;
  verdict: Verdict | null;
  /** The first dealbreaker, if any (shown as a warning in the list). */
  dealbreaker: string | null;
  dealbreakerCount: number;
  model: string | null;
  /** True when the screen came from a different model or prompt version than the current one. */
  otherModel: boolean;
}

/** Everything the detail pane shows. */
export interface FitDetail extends FitSummary {
  screen: FitScreen | null;
  guard: GuardReport | null;
  candidateSource: ScreenResultJson["candidate"]["source"] | null;
  droppedRequirements: number;
  promptVersion: string | null;
  screenedAt: string | null;
  durationMs: number | null;
  errorMessage: string | null;
}

/** The columns of a job_screens row the inbox needs. */
export interface ScreenRow {
  id: number;
  status: string;
  fitScore: number | null;
  verdict: string | null;
  contentHash: string | null;
  model: string;
  promptVersion: string;
  createdAt: Date | string;
  durationMs?: number | null;
  errorMessage?: string | null;
  result?: unknown;
}

export interface CurrentScreener {
  model: string;
  promptVersion: string;
}

function time(value: Date | string): number {
  return typeof value === "string" ? new Date(value).getTime() : value.getTime();
}

/**
 * Chooses the screen to show: a valid screen of the current content (the
 * current model and prompt version first), else a failed screen of the
 * current content by the current model, else the latest valid screen of
 * older content.
 */
export function pickScreen<T extends ScreenRow>(
  screens: T[],
  posting: { contentHash: string | null },
  current: CurrentScreener,
): { row: T; state: "scored" | "stale" | "failed" } | null {
  const newestFirst = [...screens].sort((a, b) => time(b.createdAt) - time(a.createdAt) || b.id - a.id);
  const isCurrent = (row: T) => row.model === current.model && row.promptVersion === current.promptVersion;
  const sameContent = (row: T) => row.contentHash === posting.contentHash;
  const ok = newestFirst.filter((row) => row.status === "ok" && row.fitScore !== null);

  const scored = ok.find((row) => sameContent(row) && isCurrent(row)) ?? ok.find(sameContent);
  if (scored) return { row: scored, state: "scored" };
  const failed = newestFirst.find((row) => row.status === "failed" && sameContent(row) && isCurrent(row));
  if (failed) return { row: failed, state: "failed" };
  if (ok[0]) return { row: ok[0], state: "stale" };
  return null;
}

function resultOf(row: ScreenRow | null | undefined): ScreenResultJson | null {
  const value = row?.result;
  return value && typeof value === "object" ? (value as ScreenResultJson) : null;
}

/** Builds the inbox's view of a posting's fit from its screens. */
export function describeFit(
  picked: { row: ScreenRow; state: "scored" | "stale" | "failed" } | null,
  screenable: boolean,
  current: CurrentScreener,
): FitDetail {
  if (!picked) {
    return {
      state: screenable ? "pending" : "unscreenable",
      score: null,
      verdict: null,
      dealbreaker: null,
      dealbreakerCount: 0,
      model: null,
      otherModel: false,
      screen: null,
      guard: null,
      candidateSource: null,
      droppedRequirements: 0,
      promptVersion: null,
      screenedAt: null,
      durationMs: null,
      errorMessage: null,
    };
  }
  const { row, state } = picked;
  const result = resultOf(row);
  const screen = state === "failed" ? null : (result?.screen ?? null);
  const dealbreakers = screen?.dealbreakers ?? [];
  return {
    state,
    score: state === "failed" ? null : row.fitScore,
    verdict: state === "failed" ? null : ((row.verdict as Verdict | null) ?? null),
    dealbreaker: dealbreakers[0] ?? null,
    dealbreakerCount: dealbreakers.length,
    model: row.model,
    otherModel: row.model !== current.model || row.promptVersion !== current.promptVersion,
    screen,
    guard: result?.guard ?? null,
    candidateSource: result?.candidate?.source ?? null,
    droppedRequirements: result?.droppedRequirements?.length ?? 0,
    promptVersion: row.promptVersion,
    screenedAt: new Date(time(row.createdAt)).toISOString(),
    durationMs: row.durationMs ?? null,
    errorMessage: state === "failed" ? (row.errorMessage ?? null) : null,
  };
}

export function toFitSummary(detail: FitDetail): FitSummary {
  const { state, score, verdict, dealbreaker, dealbreakerCount, model, otherModel } = detail;
  return { state, score, verdict, dealbreaker, dealbreakerCount, model, otherModel };
}

/** Badge colour band for a score (the rubric's verdict bands). */
export function fitBand(score: number): Verdict {
  if (score >= 85) return "strong";
  if (score >= 60) return "possible";
  if (score >= 30) return "weak";
  return "no";
}

const DAY_MS = 86_400_000;

/**
 * The "sort by fit" key (docs/research §4.2): the score, minus 10 per
 * dealbreaker (at most 20), plus up to 3 for a fresh posting and 2 for a
 * stated salary. Null for postings without a score, which sort last.
 */
export function fitSortKey(
  fit: Pick<FitSummary, "score" | "dealbreakerCount" | "state"> | null | undefined,
  posting: { postedAt: string | Date | null; firstSeenAt: string | Date; compMin: number | null; compMax: number | null },
  now: Date = new Date(),
): number | null {
  if (!fit || fit.score === null || (fit.state !== "scored" && fit.state !== "stale")) return null;
  const seen = posting.postedAt ?? posting.firstSeenAt;
  const ageDays = (now.getTime() - time(seen)) / DAY_MS;
  const freshness = ageDays <= 3 ? 3 : ageDays <= 7 ? 1 : 0;
  const salary = posting.compMin !== null || posting.compMax !== null ? 2 : 0;
  return fit.score - 10 * Math.min(fit.dealbreakerCount, 2) + freshness + salary;
}

/** Stable sort: best fit first, postings without a score after, in their original order. */
export function sortByFit<T>(items: T[], keyOf: (item: T) => number | null): T[] {
  return items
    .map((item, index) => ({ item, index, key: keyOf(item) }))
    .sort((a, b) => {
      if (a.key === null && b.key === null) return a.index - b.index;
      if (a.key === null) return 1;
      if (b.key === null) return -1;
      return b.key - a.key || a.index - b.index;
    })
    .map((entry) => entry.item);
}
