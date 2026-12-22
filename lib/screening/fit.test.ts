import { describe, expect, it } from "vitest";

import { describeFit, fitBand, fitSortKey, pickScreen, sortByFit, toFitSummary, type ScreenRow } from "./fit";

const current = { model: "qwen3:8b", promptVersion: "fit-v1" };

function row(id: number, overrides: Partial<ScreenRow> = {}): ScreenRow {
  return {
    id,
    status: "ok",
    fitScore: 70,
    verdict: "possible",
    contentHash: "h1",
    model: "qwen3:8b",
    promptVersion: "fit-v1",
    createdAt: new Date(Date.UTC(2026, 11, 1, 0, id)),
    ...overrides,
  };
}

describe("pickScreen", () => {
  it("prefers a valid screen of the current content by the current model and prompt", () => {
    const screens = [row(1, { fitScore: 50 }), row(2, { model: "qwen3:0.6b", fitScore: 90 }), row(3, { contentHash: "old", fitScore: 99 })];
    expect(pickScreen(screens, { contentHash: "h1" }, current)).toEqual({ row: screens[0], state: "scored" });
  });

  it("uses another model's valid screen of the same content", () => {
    const other = row(2, { model: "qwen3:0.6b" });
    expect(pickScreen([other], { contentHash: "h1" }, current)).toEqual({ row: other, state: "scored" });
  });

  it("shows a failed screen of the current content rather than an older score", () => {
    const failed = row(5, { status: "failed", fitScore: null, verdict: null, contentHash: "h2" });
    const old = row(1, { contentHash: "h1" });
    expect(pickScreen([old, failed], { contentHash: "h2" }, current)).toEqual({ row: failed, state: "failed" });
  });

  it("falls back to the latest valid screen of older content, marked stale", () => {
    const older = row(1, { contentHash: "a" });
    const newer = row(2, { contentHash: "b" });
    expect(pickScreen([older, newer], { contentHash: "c" }, current)).toEqual({ row: newer, state: "stale" });
  });

  it("returns null with no usable screen", () => {
    expect(pickScreen([row(1, { status: "failed", fitScore: null, model: "other" })], { contentHash: "h1" }, current)).toBeNull();
  });
});

describe("describeFit", () => {
  it("separates postings without a description from those waiting for a run", () => {
    expect(describeFit(null, true, current).state).toBe("pending");
    expect(describeFit(null, false, current).state).toBe("unscreenable");
  });

  it("reads the screen, dealbreakers and guard details from the stored result", () => {
    const detail = describeFit(
      {
        state: "scored",
        row: row(1, {
          fitScore: 41,
          verdict: "weak",
          model: "qwen3:0.6b",
          result: {
            screen: { fitScore: 41, verdict: "weak", track: "appsec", mustHaves: [], whyFit: [], concerns: [], dealbreakers: ["Requires TS/SCI"], oneLine: "" },
            droppedRequirements: ["x", "y"],
            guard: { hiddenElements: 1, invisibleChars: 0, droppedLines: [], truncated: false },
            candidate: { source: "roles", bullets: 0 },
            examples: 3,
          },
        }),
      },
      true,
      current,
    );
    expect(toFitSummary(detail)).toEqual({
      state: "scored",
      score: 41,
      verdict: "weak",
      dealbreaker: "Requires TS/SCI",
      dealbreakerCount: 1,
      model: "qwen3:0.6b",
      otherModel: true,
    });
    expect(detail.droppedRequirements).toBe(2);
    expect(detail.candidateSource).toBe("roles");
    expect(detail.guard?.hiddenElements).toBe(1);
  });

  it("never shows a score for a failed screen", () => {
    const detail = describeFit({ state: "failed", row: row(1, { status: "failed", fitScore: null, verdict: null, errorMessage: "bad" }) }, true, current);
    expect(detail).toMatchObject({ state: "failed", score: null, verdict: null, screen: null, errorMessage: "bad" });
  });
});

describe("fitSortKey and sortByFit", () => {
  const now = new Date("2026-12-21T12:00:00Z");
  const posting = (days: number, salary = false) => ({
    postedAt: new Date(now.getTime() - days * 86_400_000),
    firstSeenAt: now,
    compMin: salary ? 150000 : null,
    compMax: null,
  });

  it("subtracts 10 per dealbreaker (at most 20) and adds small boosts for freshness and salary", () => {
    expect(fitSortKey({ state: "scored", score: 80, dealbreakerCount: 0 }, posting(10), now)).toBe(80);
    expect(fitSortKey({ state: "scored", score: 80, dealbreakerCount: 1 }, posting(10), now)).toBe(70);
    expect(fitSortKey({ state: "scored", score: 80, dealbreakerCount: 3 }, posting(10), now)).toBe(60);
    expect(fitSortKey({ state: "scored", score: 80, dealbreakerCount: 0 }, posting(2, true), now)).toBe(85);
    expect(fitSortKey({ state: "scored", score: 80, dealbreakerCount: 0 }, posting(5), now)).toBe(81);
    expect(fitSortKey({ state: "failed", score: null, dealbreakerCount: 0 }, posting(1), now)).toBeNull();
    expect(fitSortKey(undefined, posting(1), now)).toBeNull();
  });

  it("puts the best fit first and unscored postings last in their original order", () => {
    const items = [
      { id: "a", key: null },
      { id: "b", key: 60 },
      { id: "c", key: 90 },
      { id: "d", key: null },
      { id: "e", key: 60 },
    ];
    expect(sortByFit(items, (item) => item.key).map((item) => item.id)).toEqual(["c", "b", "e", "a", "d"]);
  });

  it("bands scores like the rubric", () => {
    expect([90, 70, 40, 10].map(fitBand)).toEqual(["strong", "possible", "weak", "no"]);
  });
});
