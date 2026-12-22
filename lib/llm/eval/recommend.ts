/**
 * Turns per-model results into a recommended OLLAMA_MODEL and plain advice
 * on whether a larger model is worth pulling. The rules are code you can
 * read, not a model's opinion.
 */
import type { Agreement, Consistency } from "./metrics";

export interface ModelResult {
  model: string;
  sizeBytes: number;
  parameterSize: string | null;
  family: string | null;
  /** Postings screened in the main pass (repeats not counted). */
  attempted: number;
  valid: number;
  /** Replies that failed validation. */
  failed: number;
  /** Timeouts and HTTP errors. */
  errors: number;
  validRate: number | null;
  /** Labels behind the valid screens. */
  positives: number;
  negatives: number;
  agreement: Agreement;
  auc: number | null;
  aucStandardError: number | null;
  k: number;
  precisionAtK: number | null;
  consistency: Consistency;
  /** Mean wall time per screen, model already loaded. */
  secondsPerPosting: number | null;
  p50Seconds: number | null;
  p95Seconds: number | null;
  /** Time to load the model into memory (the warm-up call). */
  loadSeconds: number | null;
  /** The time budget ran out before every sampled posting was screened. */
  stoppedByBudget: boolean;
  /** The model could not be run at all (load failed). */
  error: string | null;
}

export type LargerModelAdvice = "pull" | "optional" | "not_needed" | "unknown";

export interface Recommendation {
  model: string | null;
  reason: string;
  larger: { advice: LargerModelAdvice; text: string; suggestion: string | null };
  notes: string[];
}

export const RECOMMENDATION_RULES = {
  /** A model must produce a valid screen this often. */
  minValidRate: 0.9,
  /** ...on at least this many postings (or the whole sample when it is smaller). */
  minValid: 8,
  /** ...and give the same verdict on a repeated posting this often. */
  minSameVerdict: 0.8,
  /** Models within this much ranking quality of the best count as tied; the faster one wins. */
  qualityTolerance: 0.03,
  /** Fewer labels of either kind than this and quality can't be judged. */
  minLabelsPerClass: 8,
  /** Below this ranking quality a larger model is worth pulling. */
  pullBelow: 0.75,
  /** At or above this, a larger model is unlikely to be worth it. */
  goodEnough: 0.85,
  /** A suggested model's download must fit in this share of memory, leaving room for the OS and the context cache. */
  maxSuggestedMemoryShare: 0.6,
} as const;

/** The usual next sizes up, with approximate Q4_K_M download sizes (ollama.com/library). */
export const LARGER_MODELS = [
  { name: "gemma3:12b", family: "gemma3", billions: 12.2, sizeGb: 8.1 },
  { name: "qwen3:14b", family: "qwen3", billions: 14.8, sizeGb: 9.3 },
  { name: "gemma3:27b", family: "gemma3", billions: 27.4, sizeGb: 17 },
  { name: "qwen3:30b-a3b", family: "qwen3", billions: 30.5, sizeGb: 19 },
  { name: "qwen3:32b", family: "qwen3", billions: 32.8, sizeGb: 20 },
] as const;

/** "8.2B" → 8.2, "751.63M" → 0.75. */
export function parameterBillions(parameterSize: string | null): number | null {
  const match = /^(\d+(?:\.\d+)?)\s*([BMK])$/i.exec(parameterSize?.trim() ?? "");
  if (!match) return null;
  const value = Number(match[1]);
  const unit = match[2].toUpperCase();
  return unit === "B" ? value : unit === "M" ? value / 1000 : value / 1_000_000;
}

/** Ranking quality: ROC AUC, or plain accuracy when only one kind of label was sampled. */
export function quality(result: ModelResult): number | null {
  return result.auc ?? result.agreement.accuracy;
}

export function isEligible(result: ModelResult, sampleSize: number): { ok: boolean; why: string | null } {
  const rules = RECOMMENDATION_RULES;
  if (result.error) return { ok: false, why: result.error };
  if (result.validRate === null || result.validRate < rules.minValidRate) {
    return { ok: false, why: `only ${Math.round((result.validRate ?? 0) * 100)}% of its replies passed validation` };
  }
  if (result.valid < Math.min(rules.minValid, sampleSize)) {
    return { ok: false, why: `only ${result.valid} postings screened before the time budget ran out` };
  }
  const same = result.consistency.sameVerdict;
  if (same !== null && same < rules.minSameVerdict) {
    return { ok: false, why: `gave a different verdict on ${Math.round((1 - same) * 100)}% of repeated postings` };
  }
  if (quality(result) === null) return { ok: false, why: "no valid screens to measure" };
  return { ok: true, why: null };
}

function gb(bytes: number): string {
  return `${Math.round(bytes / 1e9)} GB`;
}

/**
 * The next step up from the largest model evaluated: the smallest known
 * larger model that fits in memory and isn't installed, from the same family
 * when there is one.
 */
function suggestLarger(results: ModelResult[], installed: string[], totalMemoryBytes: number): (typeof LARGER_MODELS)[number] | null {
  const budgetGb = (totalMemoryBytes / 1e9) * RECOMMENDATION_RULES.maxSuggestedMemoryShare;
  const largest = [...results].sort(
    (a, b) => (parameterBillions(b.parameterSize) ?? 0) - (parameterBillions(a.parameterSize) ?? 0),
  )[0];
  const current = parameterBillions(largest?.parameterSize ?? null) ?? 0;
  const fits = LARGER_MODELS.filter(
    (model) => model.sizeGb <= budgetGb && model.billions > current && !installed.includes(model.name),
  );
  const sameFamily = fits.filter((model) => largest?.family && model.family === largest.family);
  return [...(sameFamily.length ? sameFamily : fits)].sort((a, b) => a.billions - b.billions)[0] ?? null;
}

export function recommend(
  results: ModelResult[],
  context: { sampleSize: number; positives: number; negatives: number; totalMemoryBytes: number; installed: string[] },
): Recommendation {
  const rules = RECOMMENDATION_RULES;
  const notes: string[] = [];
  const eligible = results.filter((result) => isEligible(result, context.sampleSize).ok);
  for (const result of results) {
    const check = isEligible(result, context.sampleSize);
    if (!check.ok) notes.push(`${result.model} not recommended: ${check.why}.`);
  }

  let chosen: ModelResult | null = null;
  let reason: string;
  if (eligible.length === 0) {
    reason = "No installed model produced reliable screens on this sample.";
  } else {
    const best = Math.max(...eligible.map((result) => quality(result) as number));
    const tied = eligible.filter((result) => (quality(result) as number) >= best - rules.qualityTolerance);
    chosen = [...tied].sort(
      (a, b) => (a.secondsPerPosting ?? Infinity) - (b.secondsPerPosting ?? Infinity) || a.sizeBytes - b.sizeBytes,
    )[0];
    const measure = chosen.auc !== null ? `ROC AUC ${chosen.auc.toFixed(2)}` : `agreement ${Math.round((chosen.agreement.accuracy ?? 0) * 100)}%`;
    reason =
      tied.length > 1
        ? `${chosen.model} ranks about as well as the best (${measure}, within ${rules.qualityTolerance}) and is the fastest of those (${chosen.secondsPerPosting?.toFixed(1)} s per posting).`
        : `${chosen.model} ranks your labels best (${measure}) with ${Math.round((chosen.validRate ?? 0) * 100)}% valid replies at ${chosen.secondsPerPosting?.toFixed(1)} s per posting.`;
  }

  const fewLabels = Math.min(context.positives, context.negatives) < rules.minLabelsPerClass;
  if (fewLabels) {
    notes.push(
      `Only ${context.positives} fit and ${context.negatives} not-fit labels were sampled; with so few, quality differences between models are mostly noise. Label more on /review (Label view) and run again.`,
    );
  }

  const suggestion = suggestLarger(results, context.installed, context.totalMemoryBytes);
  const pullLine = suggestion
    ? `ollama pull ${suggestion.name} (about ${suggestion.sizeGb} GB), then: npm run llm:eval -- --models ${suggestion.name}${chosen ? `,${chosen.model}` : ""}`
    : null;
  const memory = gb(context.totalMemoryBytes);
  const chosenQuality = chosen ? quality(chosen) : null;

  let larger: Recommendation["larger"];
  if (fewLabels && chosen) {
    larger = {
      advice: "unknown",
      text: `Can't tell yet whether a larger model would help: there are too few labels to measure quality.${suggestion ? ` On this machine (${memory}), the next size up that fits is ${suggestion.name}.` : ""}`,
      suggestion: suggestion?.name ?? null,
    };
  } else if (!chosen || (chosenQuality !== null && chosenQuality < rules.pullBelow)) {
    larger = suggestion
      ? {
          advice: "pull",
          text: `A larger model is worth pulling: ${chosen ? `the best installed model reaches only ${chosenQuality?.toFixed(2)}` : "no installed model was reliable"}. Try ${pullLine}`,
          suggestion: suggestion.name,
        }
      : {
          advice: "pull",
          text: `A larger model would likely help, but none of the usual next sizes fits comfortably in ${memory} of memory.`,
          suggestion: null,
        };
  } else if (chosenQuality !== null && chosenQuality < rules.goodEnough) {
    larger = {
      advice: "optional",
      text: suggestion
        ? `A larger model might add a little; worth one try if you have time: ${pullLine}`
        : `A larger model might add a little, but none of the usual next sizes fits comfortably in ${memory} of memory.`,
      suggestion: suggestion?.name ?? null,
    };
  } else {
    larger = {
      advice: "not_needed",
      text: `A larger model is unlikely to be worth it: ${chosen.model} already ranks your labels well (${chosenQuality?.toFixed(2)}).`,
      suggestion: null,
    };
  }

  return { model: chosen?.model ?? null, reason, larger, notes };
}
