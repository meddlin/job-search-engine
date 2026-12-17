// @vitest-environment node
import { describe, expect, it } from "vitest";

import { normalizeTitle } from "./normalize";
import {
  compilePattern,
  DEFAULT_SEARCH_PROFILES,
  hasNestedQuantifier,
  evaluateProfile,
  invalidPatterns,
  matchProfiles,
  type FilterablePosting,
  type ProfileRule,
} from "./profiles";

const profiles: ProfileRule[] = DEFAULT_SEARCH_PROFILES.map((profile) => ({ ...profile, enabled: true }));
const swe = profiles.find((profile) => profile.key === "swe")!;
const appsec = profiles.find((profile) => profile.key === "appsec")!;

function posting(title: string, overrides: Partial<FilterablePosting> = {}): FilterablePosting {
  return {
    title,
    normTitle: normalizeTitle(title),
    remoteType: "remote",
    locationText: "Remote, United States",
    country: null,
    descriptionText: null,
    compMin: null,
    compMax: null,
    compInterval: null,
    ...overrides,
  };
}

describe("default profiles", () => {
  it.each([
    ["Senior Software Engineer", ["swe"]],
    ["Sr. Backend Engineer, Payments", ["swe"]],
    ["Staff Software Engineer - Platform", ["swe"]],
    ["Software Engineer III, Infrastructure", ["swe"]],
    ["Senior Application Security Engineer", ["appsec"]],
    ["AppSec Engineer", ["appsec"]],
    ["Product Security Engineer", ["appsec"]],
    ["Staff Security Engineer", ["appsec"]],
    ["Software Engineer", []],
    ["Junior Software Engineer", []],
    ["Engineering Manager, Platform", []],
    ["Senior Developer Advocate", []],
    ["Senior Business Systems Engineer", []],
    ["Senior Sales Engineer", []],
    ["SOC Analyst", []],
    ["Security Engineer, Insider Risk", []],
    ["Associate Security Engineer", []],
    ["Director of Security Engineering", []],
  ])("%s matches %j", (title, expected) => {
    expect(matchProfiles(posting(title), profiles)).toEqual(expected);
  });
});

describe("evaluateProfile", () => {
  it("drops non-US locations but keeps unknown ones", () => {
    expect(evaluateProfile(posting("Senior Software Engineer", { locationText: "London, UK" }), swe).matched).toBe(false);
    expect(evaluateProfile(posting("Senior Software Engineer", { locationText: null }), swe).matched).toBe(true);
    expect(
      evaluateProfile(posting("Senior Software Engineer", { locationText: "Somewhere", country: "US" }), swe).matched,
    ).toBe(true);
    expect(
      evaluateProfile(posting("Senior Software Engineer", { locationText: "Somewhere", country: "DE" }), swe).matched,
    ).toBe(false);
  });

  it("filters by workplace type", () => {
    const result = evaluateProfile(posting("Senior Software Engineer", { remoteType: "onsite" }), swe);
    expect(result.matched).toBe(false);
    expect(result.reasons.join()).toContain("onsite");
    expect(evaluateProfile(posting("Senior Software Engineer", { remoteType: "unknown" }), swe).matched).toBe(true);
  });

  it("applies a salary floor only when a salary is stated", () => {
    const withFloor = { ...appsec, minSalary: 180_000 };
    expect(evaluateProfile(posting("AppSec Engineer", { compMax: 150_000, compInterval: "year" }), withFloor).matched).toBe(false);
    expect(evaluateProfile(posting("AppSec Engineer", { compMax: 200_000, compInterval: "year" }), withFloor).matched).toBe(true);
    expect(evaluateProfile(posting("AppSec Engineer", { compMax: 70, compInterval: "hour" }), withFloor).matched).toBe(false);
    expect(evaluateProfile(posting("AppSec Engineer"), withFloor).matched).toBe(true);
  });

  it("applies dealbreakers to the description", () => {
    const strict = { ...appsec, textExclude: [String.raw`\bTS/SCI\b`] };
    const result = evaluateProfile(
      posting("AppSec Engineer", { descriptionText: "Requires an active TS/SCI clearance." }),
      strict,
    );
    expect(result.matched).toBe(false);
    expect(result.reasons[0]).toContain("dealbreaker");
  });

  it("never matches a disabled profile", () => {
    expect(evaluateProfile(posting("Senior Software Engineer"), { ...swe, enabled: false }).matched).toBe(false);
  });
});

describe("patterns", () => {
  it("refuses nested quantifiers that can backtrack catastrophically", () => {
    expect(hasNestedQuantifier("(a+)+$")).toBe(true);
    expect(hasNestedQuantifier(String.raw`(\w*x)*`)).toBe(true);
    expect(hasNestedQuantifier("(ab{2,})+")).toBe(true);
    expect(compilePattern("(a+)+$")).toBeNull();
    for (const profile of DEFAULT_SEARCH_PROFILES) {
      for (const pattern of [...profile.titleInclude, ...profile.titleExclude]) {
        expect(hasNestedQuantifier(pattern)).toBe(false);
        expect(compilePattern(pattern)).not.toBeNull();
      }
    }
  });

  it("reports invalid and oversized patterns instead of throwing", () => {
    expect(compilePattern("(unclosed")).toBeNull();
    expect(compilePattern("a".repeat(600))).toBeNull();
    expect(invalidPatterns(["ok", "(bad", ""])).toEqual(["(bad"]);
  });
});
