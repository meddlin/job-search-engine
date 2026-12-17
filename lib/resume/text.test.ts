// @vitest-environment node
import { describe, expect, it } from "vitest";

import { bestWindowMatch, containsNormalized, novelNumbers, numbersIn, similarity, snapToLine, stripListMarker, trigramSet } from "./text";

describe("pg_trgm compatibility", () => {
  it("builds the same trigrams as pg_trgm's show_trgm()", () => {
    // SELECT show_trgm('word') -> {"  w"," wo","ord","rd ",wor}
    expect(Array.from(trigramSet("word")).sort()).toEqual(["  w", " wo", "ord", "rd ", "wor"]);
    // Punctuation separates words and case is ignored.
    expect(trigramSet("C++/K8S")).toEqual(new Set(["  c", " c ", "  k", " k8", "k8s", "8s "]));
  });

  it("matches the similarity() values in the PostgreSQL docs", () => {
    // https://www.postgresql.org/docs/16/pgtrgm.html: similarity('word', 'two words') = 0.363636
    expect(similarity("word", "two words")).toBeCloseTo(0.363636, 5);
    expect(similarity("Kubernetes", "kubernetes")).toBe(1);
    expect(similarity("", "anything")).toBe(0);
  });
});

describe("bestWindowMatch", () => {
  const resume = [
    "Senior Software Engineer, Contoso Robotics",
    "• Led migration of 40 services from VMs to k8s, cutting deploy",
    "time by 60%",
    "• Built a threat modeling program adopted by 12 product teams",
  ].join("\n");

  it("finds a bullet that wraps across lines, with its punctuation", () => {
    const match = bestWindowMatch("Led migration of 40 services from VMs to k8s, cutting deploy time by 60%", resume)!;
    expect(match.score).toBe(1);
    expect(resume.slice(match.start, match.end).replace(/\s+/g, " ")).toBe(
      "Led migration of 40 services from VMs to k8s, cutting deploy time by 60%",
    );
  });

  it("scores a reworded bullet below 1 and still points at the right place", () => {
    const match = bestWindowMatch("Built a threat-modelling program adopted by twelve product teams", resume)!;
    expect(match.score).toBeGreaterThan(0.5);
    expect(match.score).toBeLessThan(0.9);
    expect(resume.slice(match.start, match.end)).toContain("threat modeling program");
  });

  it("returns null when there are no words to compare", () => {
    expect(bestWindowMatch("", resume)).toBeNull();
    expect(bestWindowMatch("anything", "")).toBeNull();
  });
});

describe("snapToLine", () => {
  const source = "• Led migration of 40 services to k8s\n• Built a threat modeling program";

  it("widens a match to the whole line when only a few words are outside it", () => {
    const start = source.indexOf("migration");
    const end = source.indexOf("k8s") + 3;
    const snapped = snapToLine(source, start, end);
    expect(source.slice(snapped.start, snapped.end)).toBe("Led migration of 40 services to k8s");
  });

  it("leaves a match alone when much of the line is outside it", () => {
    const start = source.indexOf("services");
    const end = source.indexOf("k8s") + 3;
    expect(snapToLine(source, start, end, 2)).toEqual({ start, end });
  });
});

describe("normalization helpers", () => {
  it("ignores case, spacing, quote and dash styles when checking substrings", () => {
    expect(containsNormalized("Led “Project X” – end-to-end", 'led "project x" - END-TO-END')).toBe(true);
    expect(containsNormalized("Led Project X", "Led Project Y")).toBe(false);
    expect(containsNormalized("anything", "   ")).toBe(false);
  });

  it("strips list markers", () => {
    expect(stripListMarker("•  Built things")).toBe("Built things");
    expect(stripListMarker("- Built things")).toBe("Built things");
    expect(stripListMarker("2) Built things")).toBe("Built things");
    expect(stripListMarker("Built 2) things")).toBe("Built 2) things");
  });

  it("finds numbers that the source doesn't contain", () => {
    expect(numbersIn("Saved $1,200,000 (40%) across 3.5 years")).toEqual(["1200000", "40", "3.5"]);
    expect(novelNumbers("cut latency by 45%", "cut latency by 40%")).toEqual(["45"]);
    expect(novelNumbers("served 1,000 users", "served 1000 users")).toEqual([]);
  });
});
