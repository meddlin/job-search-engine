// @vitest-environment node
import { describe, expect, it } from "vitest";

import { normalizeTitle } from "../normalize";
import { bestTitleMatch, TITLE_MATCH_THRESHOLD, titleSimilarity } from "./match";

const t = normalizeTitle;

describe("titleSimilarity", () => {
  it("is 1 for identical titles and ignores filler words", () => {
    expect(titleSimilarity(t("Senior Software Engineer"), t("Sr. Software Engineer"))).toBe(1);
    expect(titleSimilarity(t("Senior Software Engineer (Remote)"), t("Senior Software Engineer"))).toBe(1);
  });

  it("stays high for small additions and low for different roles", () => {
    expect(titleSimilarity(t("Senior Software Engineer, Payments"), t("Senior Software Engineer - Payments Platform"))).toBeGreaterThanOrEqual(0.8);
    expect(titleSimilarity(t("Senior Software Engineer"), t("Senior Security Engineer"))).toBeLessThan(TITLE_MATCH_THRESHOLD);
    expect(titleSimilarity(t("Staff Engineer"), t("Engineering Manager"))).toBeLessThan(TITLE_MATCH_THRESHOLD);
  });

  it("is 0 when either title has no meaningful words", () => {
    expect(titleSimilarity("", t("Senior Engineer"))).toBe(0);
  });
});

describe("bestTitleMatch", () => {
  const board = [
    { normTitle: t("Senior Application Security Engineer"), locationText: "New York, NY" },
    { normTitle: t("Senior Application Security Engineer"), locationText: "Seattle, WA" },
    { normTitle: t("Senior Backend Engineer"), locationText: "Remote" },
  ];

  it("prefers the exact title in the same location", () => {
    expect(bestTitleMatch({ normTitle: t("Sr. Application Security Engineer"), locationText: "Seattle, WA" }, board)).toBe(1);
    expect(bestTitleMatch({ normTitle: t("Senior Application Security Engineer"), locationText: null }, board)).toBe(0);
  });

  it("returns -1 when nothing is close enough", () => {
    expect(bestTitleMatch({ normTitle: t("Product Designer"), locationText: null }, board)).toBe(-1);
    expect(bestTitleMatch({ normTitle: t("Senior Engineer"), locationText: null }, [])).toBe(-1);
  });
});
