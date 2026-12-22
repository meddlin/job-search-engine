// @vitest-environment node
import { describe, expect, it } from "vitest";

import { agreement, consistency } from "./metrics";
import { isEligible, parameterBillions, quality, recommend, type ModelResult } from "./recommend";

const GB = 1e9;

function result(model: string, overrides: Partial<ModelResult> = {}): ModelResult {
  return {
    model,
    sizeBytes: 5 * GB,
    parameterSize: "8.2B",
    family: "qwen3",
    attempted: 30,
    valid: 30,
    failed: 0,
    errors: 0,
    validRate: 1,
    positives: 15,
    negatives: 15,
    agreement: agreement([{ predicted: true, positive: true }]),
    auc: 0.8,
    aucStandardError: 0.08,
    k: 5,
    precisionAtK: 0.8,
    consistency: consistency([[{ score: 70, verdict: "possible" }, { score: 70, verdict: "possible" }]]),
    secondsPerPosting: 8,
    p50Seconds: 8,
    p95Seconds: 12,
    loadSeconds: 3,
    stoppedByBudget: false,
    error: null,
    ...overrides,
  };
}

const context = { sampleSize: 30, positives: 15, negatives: 15, totalMemoryBytes: 24 * GB, installed: ["qwen3:8b", "qwen3:0.6b"] };

describe("parameterBillions", () => {
  it("reads Ollama's parameter sizes", () => {
    expect(parameterBillions("8.2B")).toBe(8.2);
    expect(parameterBillions("751.63M")).toBeCloseTo(0.75163, 5);
    expect(parameterBillions(null)).toBeNull();
  });
});

describe("isEligible", () => {
  it("requires valid replies, enough screens and consistent verdicts", () => {
    expect(isEligible(result("a"), 30).ok).toBe(true);
    expect(isEligible(result("a", { validRate: 0.8 }), 30)).toEqual({ ok: false, why: "only 80% of its replies passed validation" });
    expect(isEligible(result("a", { valid: 5 }), 30).why).toMatch(/only 5 postings/);
    expect(isEligible(result("a", { valid: 5 }), 5).ok).toBe(true);
    expect(isEligible(result("a", { consistency: { pairs: 5, sameVerdict: 0.6, meanAbsScoreDiff: 9, maxAbsScoreDiff: 20 } }), 30).why).toMatch(/different verdict on 40%/);
    expect(isEligible(result("a", { error: "could not be loaded" }), 30).ok).toBe(false);
  });

  it("uses accuracy as quality when AUC is undefined", () => {
    expect(quality(result("a", { auc: null }))).toBe(1);
  });
});

describe("recommend", () => {
  it("picks the best-ranking model", () => {
    const rec = recommend([result("qwen3:0.6b", { auc: 0.6, secondsPerPosting: 1, parameterSize: "751.63M" }), result("qwen3:8b", { auc: 0.9 })], context);
    expect(rec.model).toBe("qwen3:8b");
    expect(rec.reason).toMatch(/ranks your labels best \(ROC AUC 0\.90\)/);
    expect(rec.larger.advice).toBe("not_needed");
  });

  it("prefers the faster of models within the tolerance of the best", () => {
    const rec = recommend(
      [result("qwen3:8b", { auc: 0.82, secondsPerPosting: 9 }), result("qwen2.5-coder:7b", { auc: 0.8, secondsPerPosting: 6, family: "qwen2" })],
      context,
    );
    expect(rec.model).toBe("qwen2.5-coder:7b");
    expect(rec.reason).toMatch(/fastest/);
  });

  it("recommends nothing when no model is reliable, and suggests the next size that fits in memory", () => {
    const rec = recommend([result("qwen3:8b", { validRate: 0.5 })], context);
    expect(rec.model).toBeNull();
    expect(rec.notes).toEqual(["qwen3:8b not recommended: only 50% of its replies passed validation."]);
    expect(rec.larger).toMatchObject({ advice: "pull", suggestion: "qwen3:14b" });
    expect(rec.larger.text).toMatch(/ollama pull qwen3:14b/);
  });

  it("says plainly when a larger model is worth pulling", () => {
    const rec = recommend([result("qwen3:8b", { auc: 0.66 })], context);
    expect(rec.model).toBe("qwen3:8b");
    expect(rec.larger.advice).toBe("pull");
    expect(rec.larger.text).toBe(
      "A larger model is worth pulling: the best installed model reaches only 0.66. Try ollama pull qwen3:14b (about 9.3 GB), then: npm run llm:eval -- --models qwen3:14b,qwen3:8b",
    );
  });

  it("calls a larger model optional in the middle band, and fits suggestions to memory", () => {
    expect(recommend([result("qwen3:8b", { auc: 0.8 })], context).larger.advice).toBe("optional");
    // 64 GB fits a 30B mixture-of-experts model, but the next step up is still the smallest larger one.
    expect(recommend([result("qwen3:8b", { auc: 0.6 })], { ...context, totalMemoryBytes: 64 * GB }).larger.suggestion).toBe("qwen3:14b");
    // 8 GB fits nothing larger.
    const small = recommend([result("qwen3:8b", { auc: 0.6 })], { ...context, totalMemoryBytes: 8 * GB });
    expect(small.larger).toMatchObject({ advice: "pull", suggestion: null });
    expect(small.larger.text).toMatch(/none of the usual next sizes fits/);
  });

  it("won't judge model size with too few labels", () => {
    const rec = recommend([result("qwen3:8b", { auc: 0.6 })], { ...context, positives: 3, negatives: 20 });
    expect(rec.larger.advice).toBe("unknown");
    expect(rec.notes.at(-1)).toMatch(/Only 3 fit and 20 not-fit labels/);
  });
});
