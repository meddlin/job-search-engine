// @vitest-environment node
import { describe, expect, it } from "vitest";

import { BULLETS, ROLES } from "./__fixtures__/bank";
import type { BulletFact } from "./retrieve";
import type { RelevanceMap } from "./score";
import { DEFAULT_SELECTION, estimateLines, selectBullets, type SelectionRequirement } from "./select";

const approved = BULLETS.filter((bullet) => bullet.status === "approved");

function relevance(entries: Array<[number, number, number]>): RelevanceMap {
  const map: RelevanceMap = new Map();
  for (const [bulletId, requirementId, value] of entries) {
    const row = map.get(bulletId) ?? new Map<number, number>();
    row.set(requirementId, value);
    map.set(bulletId, row);
  }
  return map;
}

const REQS: SelectionRequirement[] = [
  { id: 1, kind: "required", weightSource: "jd_structure", position: 0 },
  { id: 2, kind: "required", weightSource: "jd_wording", position: 1 },
  { id: 3, kind: "preferred", weightSource: "jd_structure", position: 2 },
  { id: 4, kind: "responsibility", weightSource: "inferred", position: 3 },
];

describe("selectBullets", () => {
  it("covers every required item first, then preferred, then responsibilities", () => {
    const result = selectBullets(
      ROLES,
      approved,
      REQS,
      relevance([
        [101, 1, 0.9],
        [203, 2, 0.8],
        [104, 3, 0.7],
        [105, 4, 0.6],
      ]),
    );
    const reasons = Object.fromEntries(result.selected.map((pick) => [pick.bulletId, pick.reason]));
    expect(reasons[101]).toBe("required");
    expect(reasons[203]).toBe("required");
    expect(reasons[104]).toBe("preferred");
    expect(reasons[105]).toBe("responsibility");
  });

  it("prefers the more recent role when two bullets prove the same requirement equally", () => {
    const result = selectBullets(ROLES, approved, REQS.slice(0, 1), relevance([[101, 1, 0.8], [201, 1, 0.8]]), { ...DEFAULT_SELECTION, minFill: 0 });
    const first = result.selected.find((pick) => pick.reason === "required");
    expect(first?.bulletId).toBe(101);
  });

  it("orders roles most recent first and gives each role at least one bullet", () => {
    const result = selectBullets(ROLES, approved, REQS, relevance([[101, 1, 0.9]]), { ...DEFAULT_SELECTION, minFill: 0 });
    expect(Array.from(new Set(result.selected.map((pick) => pick.roleId)))).toEqual([10, 20, 30]);
    expect(result.selected.filter((pick) => pick.reason === "role_minimum").map((pick) => pick.roleId)).toEqual([20, 30]);
  });

  it("respects per-role caps", () => {
    const many: BulletFact[] = Array.from({ length: 12 }, (_, index) => ({
      id: 900 + index,
      roleId: 10,
      text: `Shipped feature number ${index}`,
      status: "approved",
      skills: [],
      tracks: [],
      position: index,
    }));
    const result = selectBullets(ROLES, many, REQS, relevance(many.map((bullet) => [bullet.id, 1, 0.9] as [number, number, number])), {
      ...DEFAULT_SELECTION,
      roleCaps: [3],
    });
    expect(result.selected).toHaveLength(3);
  });

  it("stays within the page budget and counts what didn't fit", () => {
    const long = "x".repeat(DEFAULT_SELECTION.charsPerLine * 3);
    const bullets: BulletFact[] = [
      { id: 1, roleId: 10, text: long, status: "approved", skills: [], tracks: [], position: 0 },
      { id: 2, roleId: 20, text: long, status: "approved", skills: [], tracks: [], position: 0 },
    ];
    const result = selectBullets(ROLES, bullets, REQS, relevance([[1, 1, 0.9], [2, 2, 0.9]]), { ...DEFAULT_SELECTION, lineBudget: 4 });
    expect(result.selected.map((pick) => pick.bulletId)).toEqual([1]);
    expect(result.linesUsed).toBe(3);
    expect(result.skippedForBudget).toBe(1);
  });

  it("ignores relevance below the threshold", () => {
    const result = selectBullets(ROLES, approved, REQS, relevance([[102, 1, 0.3]]), { ...DEFAULT_SELECTION, minFill: 0 });
    expect(result.selected.find((pick) => pick.bulletId === 102)?.covers ?? []).toEqual([]);
  });

  it("is deterministic", () => {
    const rel = relevance([[101, 1, 0.9], [104, 3, 0.7], [201, 2, 0.6]]);
    expect(selectBullets(ROLES, approved, REQS, rel)).toEqual(selectBullets(ROLES, [...approved].reverse(), REQS, rel));
  });

  it("estimates lines from length", () => {
    expect(estimateLines("short", 95)).toBe(1);
    expect(estimateLines("x".repeat(96), 95)).toBe(2);
  });
});
