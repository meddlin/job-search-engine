// @vitest-environment node
import { describe, expect, it } from "vitest";

import { BULLETS, SKILLS } from "./__fixtures__/bank";
import { computeCoverage, relevanceFromJson, relevanceToJson, sharesContent, type CoverageRequirement } from "./coverage";
import type { RelevanceMap } from "./score";

const eligible = BULLETS.filter((bullet) => bullet.status === "approved");

const REQS: CoverageRequirement[] = [
  { id: 1, kind: "required", text: "Experience with Semgrep or similar static analysis tools", weightSource: "jd_structure", skills: ["Semgrep", "SAST"], position: 0 },
  { id: 2, kind: "preferred", text: "Kubernetes experience", weightSource: "jd_structure", skills: ["Kubernetes"], position: 1 },
  { id: 3, kind: "required", text: "Active TS/SCI clearance", weightSource: "jd_wording", skills: [], position: 2 },
  { id: 4, kind: "responsibility", text: "Contribute to threat models for new payment services", weightSource: "inferred", skills: [], position: 3 },
];

describe("computeCoverage", () => {
  it("classifies covered, injectable and gap", () => {
    const relevance: RelevanceMap = new Map([[103, new Map([[4, 0.7]])]]);
    // The draft cites 101 (Semgrep) only.
    const report = computeCoverage(REQS, [101], eligible, relevance, SKILLS);
    const byId = Object.fromEntries(report.items.map((item) => [item.requirementId, item]));

    expect(byId[1]).toMatchObject({ status: "covered", bulletIds: [101], via: ["skill"] });
    // 104 shows Kubernetes but isn't in the draft.
    expect(byId[2]).toMatchObject({ status: "injectable", bulletIds: [104], via: ["skill"] });
    // Nothing in the bank proves a clearance: a gap, never filled.
    expect(byId[3]).toMatchObject({ status: "gap", bulletIds: [] });
    // Proven only by the model's relevance score, tied to bullet 103.
    expect(byId[4]).toMatchObject({ status: "injectable", bulletIds: [103], via: ["score"] });
    expect(report.counts).toEqual({ covered: 1, injectable: 2, gap: 1 });
  });

  it("doesn't count a high score without a shared content word as proof", () => {
    // A generous model score for an unrelated bullet (TLS work for "package managers").
    const requirement: CoverageRequirement = { id: 9, kind: "required", text: "Familiarity with package managers such as npm or Maven", weightSource: "jd_structure", skills: [], position: 0 };
    const relevance: RelevanceMap = new Map([[102, new Map([[9, 0.9]])], [104, new Map([[9, 0.9]])]]);
    expect(computeCoverage([requirement], [102, 104], eligible, relevance, SKILLS).items[0].status).toBe("gap");
    expect(sharesContent("Reviewed pull requests", "Experience with code review")).toBe(true);
    expect(sharesContent("Fixed TLS configuration issues", "package managers and dependency management")).toBe(false);
  });

  it("orders required before preferred before responsibilities", () => {
    const report = computeCoverage(REQS, [], eligible, new Map(), SKILLS);
    expect(report.items.map((item) => item.kind)).toEqual(["required", "required", "preferred", "responsibility"]);
  });

  it("counts a bullet as covered only through the draft's citations", () => {
    expect(computeCoverage(REQS.slice(1, 2), [104], eligible, new Map(), SKILLS).items[0].status).toBe("covered");
    expect(computeCoverage(REQS.slice(1, 2), [101], eligible, new Map(), SKILLS).items[0].status).toBe("injectable");
  });

  it("ignores bullets that aren't eligible (other track, retired)", () => {
    expect(computeCoverage(REQS.slice(1, 2), [], [], new Map(), SKILLS).items[0].status).toBe("gap");
  });

  it("round-trips relevance through JSON", () => {
    const map: RelevanceMap = new Map([[5, new Map([[1, 0.12345], [2, 1]])]]);
    expect(relevanceFromJson(JSON.parse(JSON.stringify(relevanceToJson(map))))).toEqual(new Map([[5, new Map([[1, 0.123], [2, 1]])]]));
    expect(relevanceFromJson("garbage")).toEqual(new Map());
  });
});
