/**
 * The model evaluation (npm run llm:eval). For each candidate model it runs
 * the production screen (same guard, prompt, schema and validation as the
 * worker) on a sample of your labeled postings, then measures agreement with
 * your labels, ranking quality, run-to-run consistency, valid-reply rate and
 * speed. Nothing is written to the database. A sample size and a time budget
 * cap the run.
 */
import { prisma } from "@/lib/prisma";
import { ollamaChat, unloadOllamaModel } from "@/lib/ollama/client";
import { PROMPT_VERSION } from "@/lib/screening/prompt";
import { loadScreenContext } from "@/lib/screening/run";
import { screenPosting, type ScreenContext } from "@/lib/screening/screen";

import { loadLabels, sampleLabels, type LabeledPosting } from "./labels";
import {
  agreement,
  aucStandardError,
  consistency,
  isPositiveVerdict,
  mean,
  percentile,
  precisionAtK,
  rocAuc,
  type RepeatRun,
} from "./metrics";
import { candidateModels, type CandidateModel, type SkippedModel } from "./models";
import { recommend, type ModelResult, type Recommendation } from "./recommend";

export const EVAL_DEFAULTS = { sampleSize: 40, repeat: 5, budgetMinutes: 20, seed: 1, k: 5 } as const;
export const EVAL_LIMITS = { sampleSize: 200, repeat: 20, budgetMinutes: 120 } as const;
/** One screen may take this long before it counts as an error. */
const SCREEN_TIMEOUT_MS = 180_000;
/** Loading a model from disk can take a while the first time. */
const WARM_UP_TIMEOUT_MS = 300_000;

export class EvalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EvalError";
  }
}

export interface EvalOptions {
  models?: string[];
  sampleSize?: number;
  repeat?: number;
  budgetMinutes?: number;
  seed?: number;
  k?: number;
  totalMemoryBytes: number;
  log?: (message: string) => void;
  fetchImpl?: typeof fetch;
  clock?: () => number;
  /** For tests: skip the database. */
  labels?: LabeledPosting[];
  context?: ScreenContext;
}

/** One screen of one sampled posting, as kept in the JSON report. */
export interface PostingRun {
  postingId: number;
  title: string;
  company: string;
  positive: boolean;
  reason: string | null;
  status: "ok" | "failed" | "error";
  score: number | null;
  verdict: string | null;
  seconds: number;
  error: string | null;
  droppedRequirements: number;
  repeat: boolean;
}

export interface EvalReport {
  startedAt: string;
  finishedAt: string;
  promptVersion: string;
  settings: { sampleSize: number; repeat: number; budgetMinutes: number; seed: number; k: number };
  machine: { totalMemoryGb: number };
  labels: { total: number; positives: number; negatives: number; fromTriage: number; fromLabelView: number };
  sample: { size: number; positives: number; negatives: number };
  skippedModels: SkippedModel[];
  results: ModelResult[];
  recommendation: Recommendation;
  runs: Record<string, PostingRun[]>;
}

function clampInt(value: number | undefined, fallback: number, min: number, max: number): number {
  return Number.isInteger(value) ? Math.min(max, Math.max(min, value as number)) : fallback;
}

const WARM_UP_SCHEMA = { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] };

export function summarizeRuns(
  model: CandidateModel,
  runs: PostingRun[],
  extra: { k: number; loadSeconds: number | null; stoppedByBudget: boolean; error: string | null },
): ModelResult {
  const main = runs.filter((run) => !run.repeat);
  const valid = main.filter((run) => run.status === "ok" && run.score !== null && run.verdict !== null);
  const scored = valid.map((run) => ({ score: run.score as number, positive: run.positive }));
  const positives = valid.filter((run) => run.positive).length;
  const negatives = valid.length - positives;
  const auc = rocAuc(scored);
  const pairs: Array<[RepeatRun, RepeatRun]> = [];
  for (const repeat of runs.filter((run) => run.repeat && run.status === "ok")) {
    const first = valid.find((run) => run.postingId === repeat.postingId);
    if (first) {
      pairs.push([
        { score: first.score as number, verdict: first.verdict as string },
        { score: repeat.score as number, verdict: repeat.verdict as string },
      ]);
    }
  }
  const seconds = main.map((run) => run.seconds);
  return {
    model: model.name,
    sizeBytes: model.sizeBytes,
    parameterSize: model.parameterSize,
    family: model.family,
    attempted: main.length,
    valid: valid.length,
    failed: main.filter((run) => run.status === "failed").length,
    errors: main.filter((run) => run.status === "error").length,
    validRate: main.length ? valid.length / main.length : null,
    positives,
    negatives,
    agreement: agreement(valid.map((run) => ({ predicted: isPositiveVerdict(run.verdict as string), positive: run.positive }))),
    auc,
    aucStandardError: auc === null ? null : aucStandardError(auc, positives, negatives),
    k: extra.k,
    precisionAtK: precisionAtK(scored, extra.k),
    consistency: consistency(pairs),
    secondsPerPosting: mean(seconds),
    p50Seconds: percentile(seconds, 50),
    p95Seconds: percentile(seconds, 95),
    loadSeconds: extra.loadSeconds,
    stoppedByBudget: extra.stoppedByBudget,
    error: extra.error,
  };
}

export async function runModelEval(options: EvalOptions): Promise<EvalReport> {
  const log = options.log ?? (() => {});
  const clock = options.clock ?? Date.now;
  const startedAt = new Date(clock());
  const settings = {
    sampleSize: clampInt(options.sampleSize, EVAL_DEFAULTS.sampleSize, 2, EVAL_LIMITS.sampleSize),
    repeat: clampInt(options.repeat, EVAL_DEFAULTS.repeat, 0, EVAL_LIMITS.repeat),
    budgetMinutes: clampInt(options.budgetMinutes, EVAL_DEFAULTS.budgetMinutes, 1, EVAL_LIMITS.budgetMinutes),
    seed: clampInt(options.seed, EVAL_DEFAULTS.seed, 0, 2 ** 31 - 1),
    k: clampInt(options.k, EVAL_DEFAULTS.k, 1, 50),
  };

  const labels = options.labels ?? (await loadLabels(prisma));
  const positives = labels.filter((label) => label.positive).length;
  if (labels.length === 0) {
    throw new EvalError(
      "No labels yet. Shortlist or dismiss postings on /review, or label them in its Label view, then run this again.",
    );
  }
  const sample = sampleLabels(labels, settings.sampleSize, settings.seed);
  const samplePositives = sample.filter((label) => label.positive).length;
  log(
    `Labels: ${labels.length} (${positives} fit, ${labels.length - positives} not fit); sample of ${sample.length} (${samplePositives} fit, ${sample.length - samplePositives} not fit)`,
  );

  const { models, skipped, installed } = await candidateModels({
    requested: options.models,
    totalMemoryBytes: options.totalMemoryBytes,
    fetchImpl: options.fetchImpl,
  });
  for (const entry of skipped) log(`Skipping ${entry.name}: ${entry.reason}`);
  if (models.length === 0) throw new EvalError("No installed model can be evaluated (see the skipped list above).");

  const context = options.context ?? (await loadScreenContext());
  const budgetEnd = clock() + settings.budgetMinutes * 60_000;
  const results: ModelResult[] = [];
  const runs: Record<string, PostingRun[]> = {};

  for (const [index, model] of models.entries()) {
    // Each model gets an equal share of what is left; time a fast model saves goes to the next.
    const modelStart = clock();
    const modelDeadline = modelStart + (budgetEnd - modelStart) / (models.length - index);
    const modelRuns: PostingRun[] = [];
    runs[model.name] = modelRuns;
    log(`${model.name}: loading…`);

    let loadSeconds: number | null = null;
    let error: string | null = null;
    let stoppedByBudget = false;
    try {
      const warmStart = clock();
      const warm = await ollamaChat({
        system: "Reply with JSON.",
        prompt: 'Reply with {"ok": true}.',
        schema: WARM_UP_SCHEMA,
        model: model.name,
        timeoutMs: WARM_UP_TIMEOUT_MS,
        fetchImpl: options.fetchImpl,
      });
      loadSeconds = (warm.stats.loadMs ?? clock() - warmStart) / 1000;
    } catch (warmError) {
      error = `could not be loaded: ${warmError instanceof Error ? warmError.message : String(warmError)}`;
    }

    const screen = async (label: LabeledPosting, repeat: boolean) => {
      const outcome = await screenPosting(label.posting, context, {
        model: model.name,
        timeoutMs: SCREEN_TIMEOUT_MS,
        fetchImpl: options.fetchImpl,
        clock,
      });
      const run: PostingRun = {
        postingId: label.posting.id,
        title: label.posting.title,
        company: label.posting.companyName,
        positive: label.positive,
        reason: label.reason,
        status: outcome.status,
        score: outcome.screen?.fitScore ?? null,
        verdict: outcome.screen?.verdict ?? null,
        seconds: outcome.durationMs / 1000,
        error: outcome.errorMessage,
        droppedRequirements: outcome.result.droppedRequirements?.length ?? 0,
        repeat,
      };
      modelRuns.push(run);
      return run;
    };

    if (!error) {
      for (const label of sample) {
        if (clock() >= modelDeadline) {
          stoppedByBudget = true;
          break;
        }
        const run = await screen(label, false);
        log(
          `${model.name}: ${run.status === "ok" ? `${run.score} ${run.verdict}` : run.status} (${label.positive ? "fit" : "not fit"}) ${run.seconds.toFixed(1)}s · ${label.posting.title}`,
        );
      }
      const toRepeat = modelRuns.filter((run) => !run.repeat && run.status === "ok").slice(0, settings.repeat);
      for (const first of toRepeat) {
        if (clock() >= modelDeadline) {
          stoppedByBudget = true;
          break;
        }
        const label = sample.find((entry) => entry.posting.id === first.postingId)!;
        const again = await screen(label, true);
        log(`${model.name}: repeat ${first.score} → ${again.score ?? again.status} · ${label.posting.title}`);
      }
      if (stoppedByBudget) log(`${model.name}: time budget for this model used up`);
    } else {
      log(`${model.name}: ${error}`);
    }
    await unloadOllamaModel(model.name, { fetchImpl: options.fetchImpl });
    results.push(summarizeRuns(model, modelRuns, { k: settings.k, loadSeconds, stoppedByBudget, error }));
  }

  const recommendation = recommend(results, {
    sampleSize: sample.length,
    positives: samplePositives,
    negatives: sample.length - samplePositives,
    totalMemoryBytes: options.totalMemoryBytes,
    installed: installed.map((model) => model.name),
  });

  return {
    startedAt: startedAt.toISOString(),
    finishedAt: new Date(clock()).toISOString(),
    promptVersion: PROMPT_VERSION,
    settings,
    machine: { totalMemoryGb: Math.round(options.totalMemoryBytes / 1e9) },
    labels: {
      total: labels.length,
      positives,
      negatives: labels.length - positives,
      fromTriage: labels.filter((label) => label.source === "triage").length,
      fromLabelView: labels.filter((label) => label.source === "label").length,
    },
    sample: { size: sample.length, positives: samplePositives, negatives: sample.length - samplePositives },
    skippedModels: skipped,
    results,
    recommendation,
    runs,
  };
}
