// @vitest-environment node
import { describe, expect, it } from "vitest";

import { agreement, aucStandardError, consistency, isPositiveVerdict, mean, percentile, precisionAtK, rocAuc } from "./metrics";

const p = (score: number) => ({ score, positive: true });
const n = (score: number) => ({ score, positive: false });

describe("rocAuc", () => {
  it("is 1 for a perfect ranking and 0 for a reversed one", () => {
    expect(rocAuc([p(90), p(80), n(40), n(10)])).toBe(1);
    expect(rocAuc([p(10), p(20), n(80), n(90)])).toBe(0);
  });

  it("matches a hand count with ties counted half", () => {
    // Positives 80, 60, 40; negatives 60, 30.
    // 80 beats both (2); 60 ties 60 (0.5) and beats 30 (1); 40 beats 30 (1). 4.5 of 6 pairs.
    expect(rocAuc([p(80), p(60), p(40), n(60), n(30)])).toBeCloseTo(0.75, 10);
  });

  it("is null without both kinds of label", () => {
    expect(rocAuc([p(1), p(2)])).toBeNull();
    expect(rocAuc([])).toBeNull();
  });
});

describe("aucStandardError", () => {
  it("matches Hanley & McNeil's formula on a hand-computed case", () => {
    // A = 0.75, n1 = 3, n2 = 2: Q1 = 0.75/1.25 = 0.6, Q2 = 2(0.5625)/1.75 = 0.642857…
    // var = (0.1875 + 2(0.6 - 0.5625) + 1(0.642857 - 0.5625)) / 6 = (0.1875 + 0.075 + 0.080357) / 6 = 0.0571429
    expect(aucStandardError(0.75, 3, 2)).toBeCloseTo(Math.sqrt(0.0571429), 5);
    expect(aucStandardError(0.75, 0, 2)).toBeNull();
  });

  it("shrinks as labels grow", () => {
    expect(aucStandardError(0.8, 50, 50)!).toBeLessThan(aucStandardError(0.8, 5, 5)!);
  });
});

describe("precisionAtK", () => {
  it("counts positives among the top k, breaking ties by input order", () => {
    const items = [n(95), p(90), p(70), n(70), p(20)];
    expect(precisionAtK(items, 1)).toBe(0);
    expect(precisionAtK(items, 3)).toBeCloseTo(2 / 3, 10);
    expect(precisionAtK(items, 4)).toBe(0.5);
    expect(precisionAtK(items, 10)).toBe(0.6);
    expect(precisionAtK([], 5)).toBeNull();
  });
});

describe("agreement", () => {
  it("computes accuracy, kappa, precision and recall from the confusion matrix", () => {
    // tp=3, fn=1, fp=2, tn=4 (n=10). accuracy 0.7.
    // expected = (5*4 + 5*6) / 100 = 0.5; kappa = (0.7-0.5)/0.5 = 0.4.
    const items = [
      ...Array.from({ length: 3 }, () => ({ predicted: true, positive: true })),
      { predicted: false, positive: true },
      ...Array.from({ length: 2 }, () => ({ predicted: true, positive: false })),
      ...Array.from({ length: 4 }, () => ({ predicted: false, positive: false })),
    ];
    const result = agreement(items);
    expect(result).toMatchObject({ truePositives: 3, falseNegatives: 1, falsePositives: 2, trueNegatives: 4 });
    expect(result.accuracy).toBeCloseTo(0.7, 10);
    expect(result.kappa).toBeCloseTo(0.4, 10);
    expect(result.precision).toBeCloseTo(0.6, 10);
    expect(result.recall).toBeCloseTo(0.75, 10);
  });

  it("gives kappa 0 for chance-level agreement and handles empty input", () => {
    // Always predicting fit on a balanced set: accuracy 0.5, expected 0.5.
    expect(agreement([{ predicted: true, positive: true }, { predicted: true, positive: false }]).kappa).toBe(0);
    expect(agreement([])).toMatchObject({ accuracy: null, kappa: null, precision: null, recall: null });
  });
});

describe("consistency", () => {
  it("reports same-verdict share and score drift between two runs", () => {
    const result = consistency([
      [{ score: 80, verdict: "possible" }, { score: 80, verdict: "possible" }],
      [{ score: 84, verdict: "possible" }, { score: 88, verdict: "strong" }],
      [{ score: 20, verdict: "no" }, { score: 22, verdict: "no" }],
    ]);
    expect(result.pairs).toBe(3);
    expect(result.sameVerdict).toBeCloseTo(2 / 3, 10);
    expect(result.meanAbsScoreDiff).toBe(2);
    expect(result.maxAbsScoreDiff).toBe(4);
    expect(consistency([])).toEqual({ pairs: 0, sameVerdict: null, meanAbsScoreDiff: null, maxAbsScoreDiff: null });
  });
});

describe("helpers", () => {
  it("computes mean and interpolated percentiles", () => {
    expect(mean([1, 2, 3, 4])).toBe(2.5);
    expect(mean([])).toBeNull();
    expect(percentile([4, 1, 3, 2], 50)).toBe(2.5);
    expect(percentile([1, 2, 3, 4, 5], 95)).toBeCloseTo(4.8, 10);
    expect(percentile([], 50)).toBeNull();
  });

  it("calls strong and possible verdicts a fit", () => {
    expect(["strong", "possible", "weak", "no"].map(isPositiveVerdict)).toEqual([true, true, false, false]);
  });
});
