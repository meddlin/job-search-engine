/**
 * Metric math for the model evaluation. Pure functions, checked against
 * hand-computed fixtures in metrics.test.ts.
 */

export interface ScoredLabel {
  score: number;
  positive: boolean;
}

/**
 * ROC AUC: the chance a random positive scores above a random negative
 * (ties count half), via the Mann-Whitney U statistic. Null when either class
 * is missing.
 */
export function rocAuc(items: ScoredLabel[]): number | null {
  const positives = items.filter((item) => item.positive);
  const negatives = items.filter((item) => !item.positive);
  if (positives.length === 0 || negatives.length === 0) return null;
  let wins = 0;
  for (const positive of positives) {
    for (const negative of negatives) {
      if (positive.score > negative.score) wins += 1;
      else if (positive.score === negative.score) wins += 0.5;
    }
  }
  return wins / (positives.length * negatives.length);
}

/**
 * Standard error of an AUC (Hanley & McNeil, 1982). With few labels it is
 * large: two models whose AUCs differ by less than about two standard errors
 * can't be told apart.
 */
export function aucStandardError(auc: number, positives: number, negatives: number): number | null {
  if (positives === 0 || negatives === 0) return null;
  const q1 = auc / (2 - auc);
  const q2 = (2 * auc * auc) / (1 + auc);
  const variance =
    (auc * (1 - auc) + (positives - 1) * (q1 - auc * auc) + (negatives - 1) * (q2 - auc * auc)) / (positives * negatives);
  return Math.sqrt(Math.max(0, variance));
}

/**
 * Share of positives among the k highest scores. Ties at the cut are broken
 * by input order, so callers should pass items in a stable order. Null when
 * there are no items.
 */
export function precisionAtK(items: ScoredLabel[], k: number): number | null {
  if (items.length === 0 || k <= 0) return null;
  const top = items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => b.item.score - a.item.score || a.index - b.index)
    .slice(0, Math.min(k, items.length));
  return top.filter((entry) => entry.item.positive).length / top.length;
}

export interface Agreement {
  /** Share of postings where the model's call matched your label. */
  accuracy: number | null;
  /** Cohen's kappa: agreement beyond chance (0 = chance, 1 = perfect). */
  kappa: number | null;
  truePositives: number;
  falsePositives: number;
  trueNegatives: number;
  falseNegatives: number;
  /** Of the postings the model called a fit, the share you labeled fit. */
  precision: number | null;
  /** Of the postings you labeled fit, the share the model called a fit. */
  recall: number | null;
}

export function agreement(items: Array<{ predicted: boolean; positive: boolean }>): Agreement {
  let tp = 0;
  let fp = 0;
  let tn = 0;
  let fn = 0;
  for (const item of items) {
    if (item.predicted && item.positive) tp += 1;
    else if (item.predicted) fp += 1;
    else if (item.positive) fn += 1;
    else tn += 1;
  }
  const n = items.length;
  const accuracy = n ? (tp + tn) / n : null;
  let kappa: number | null = null;
  if (n) {
    const expected = ((tp + fp) * (tp + fn) + (tn + fn) * (tn + fp)) / (n * n);
    kappa = expected === 1 ? null : ((accuracy as number) - expected) / (1 - expected);
  }
  return {
    accuracy,
    kappa,
    truePositives: tp,
    falsePositives: fp,
    trueNegatives: tn,
    falseNegatives: fn,
    precision: tp + fp ? tp / (tp + fp) : null,
    recall: tp + fn ? tp / (tp + fn) : null,
  };
}

export interface RepeatRun {
  score: number;
  verdict: string;
}

export interface Consistency {
  pairs: number;
  /** Share of repeated postings that got the same verdict both times. */
  sameVerdict: number | null;
  /** Mean absolute difference in fitScore between the two runs. */
  meanAbsScoreDiff: number | null;
  maxAbsScoreDiff: number | null;
}

/** Run-to-run consistency over pairs of screens of the same posting. */
export function consistency(pairs: Array<[RepeatRun, RepeatRun]>): Consistency {
  if (pairs.length === 0) return { pairs: 0, sameVerdict: null, meanAbsScoreDiff: null, maxAbsScoreDiff: null };
  const diffs = pairs.map(([a, b]) => Math.abs(a.score - b.score));
  return {
    pairs: pairs.length,
    sameVerdict: pairs.filter(([a, b]) => a.verdict === b.verdict).length / pairs.length,
    meanAbsScoreDiff: diffs.reduce((sum, value) => sum + value, 0) / pairs.length,
    maxAbsScoreDiff: Math.max(...diffs),
  };
}

export function mean(values: number[]): number | null {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

/** Linear-interpolated percentile, p in [0, 100]. */
export function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = (Math.min(100, Math.max(0, p)) / 100) * (sorted.length - 1);
  const low = Math.floor(rank);
  const high = Math.ceil(rank);
  return sorted[low] + (sorted[high] - sorted[low]) * (rank - low);
}

/** The model "calls it a fit" when its verdict is strong or possible (fitScore 60+). */
export function isPositiveVerdict(verdict: string): boolean {
  return verdict === "strong" || verdict === "possible";
}
