// @vitest-environment node
import { describe, expect, it } from "vitest";

import { clampScore, parseReply, SCREEN_LIMITS, SCREEN_SCHEMA, validateScreen, verdictForScore } from "./validate";

const description = [
  "Senior Application Security Engineer",
  "Requirements:",
  "- 5+ years of application security experience",
  "- Hands-on threat modeling and secure code review",
  "- Experience with SAST and DAST tooling",
].join("\n");

function reply(overrides: Record<string, unknown> = {}) {
  return {
    track: "appsec",
    mustHaves: [
      { requirement: "5+ years of application security experience", met: "yes" },
      { requirement: "Experience with SAST and DAST tooling", met: "partial" },
    ],
    whyFit: ["Led threat modeling at two companies"],
    concerns: ["No DAST evidence"],
    dealbreakers: [],
    oneLine: "Strong AppSec match with a DAST gap.",
    fitScore: 88,
    verdict: "strong",
    ...overrides,
  };
}

describe("SCREEN_SCHEMA", () => {
  it("asks for the evidence before the score and verdict, and requires every field", () => {
    expect(Object.keys(SCREEN_SCHEMA.properties).slice(-2)).toEqual(["fitScore", "verdict"]);
    expect([...SCREEN_SCHEMA.required].sort()).toEqual(Object.keys(SCREEN_SCHEMA.properties).sort());
  });
});

describe("validateScreen", () => {
  it("accepts a well-formed reply", () => {
    const result = validateScreen(reply(), description);
    expect(result).toEqual({
      ok: true,
      droppedRequirements: [],
      screen: {
        fitScore: 88,
        verdict: "strong",
        track: "appsec",
        mustHaves: [
          { requirement: "5+ years of application security experience", met: "yes" },
          { requirement: "Experience with SAST and DAST tooling", met: "partial" },
        ],
        whyFit: ["Led threat modeling at two companies"],
        concerns: ["No DAST evidence"],
        dealbreakers: [],
        oneLine: "Strong AppSec match with a DAST gap.",
      },
    });
  });

  it("drops requirements that are not exact substrings of the description", () => {
    const result = validateScreen(
      reply({
        mustHaves: [
          { requirement: "5+ years of application security experience", met: "yes" },
          { requirement: "5+ years of appsec experience", met: "yes" }, // paraphrase
          { requirement: "Kubernetes expertise", met: "no" }, // invented
          { requirement: "5+ years of APPLICATION security experience", met: "yes" }, // case differs
          { requirement: "5+", met: "yes" }, // too short to be evidence
        ],
      }),
      description,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.screen.mustHaves).toEqual([{ requirement: "5+ years of application security experience", met: "yes" }]);
    expect(result.droppedRequirements).toEqual([
      "5+ years of appsec experience",
      "Kubernetes expertise",
      "5+ years of APPLICATION security experience",
      "5+",
    ]);
  });

  it("matches a quote that spans a line break, ignoring whitespace differences only", () => {
    const reworded = validateScreen(
      reply({ mustHaves: [{ requirement: "threat modeling and code review", met: "yes" }] }),
      description,
    );
    expect(reworded.ok && reworded.droppedRequirements).toEqual(["threat modeling and code review"]);
    const spanning = validateScreen(
      reply({ mustHaves: [{ requirement: "review\n- Experience with SAST", met: "yes" }] }),
      description,
    );
    expect(spanning.ok && spanning.screen.mustHaves).toEqual([{ requirement: "review - Experience with SAST", met: "yes" }]);
  });

  it("clamps and rounds the score", () => {
    expect(clampScore(150)).toBe(100);
    expect(clampScore(-5)).toBe(0);
    expect(clampScore(72.6)).toBe(73);
    const high = validateScreen(reply({ fitScore: 140 }), description);
    expect(high.ok && high.screen.fitScore).toBe(100);
    const low = validateScreen(reply({ fitScore: -3, verdict: "no" }), description);
    expect(low.ok && low.screen.fitScore).toBe(0);
  });

  it("caps lists, cuts long items, trims and de-duplicates", () => {
    const long = "x".repeat(500);
    const result = validateScreen(
      reply({
        whyFit: ["  One  ", "one", "Two", "Three", "Four", 5, ""],
        concerns: [long],
        dealbreakers: ["Clearance", "Onsite", "Junior", "Manager"],
        mustHaves: Array.from({ length: 10 }, () => ({ requirement: "Experience with SAST and DAST tooling", met: "yes" })),
      }),
      description,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.screen.whyFit).toEqual(["One", "Two", "Three"]);
    expect(result.screen.concerns[0]).toHaveLength(SCREEN_LIMITS.itemChars);
    expect(result.screen.concerns[0].endsWith("…")).toBe(true);
    expect(result.screen.dealbreakers).toEqual(["Clearance", "Onsite", "Junior"]);
    expect(result.screen.mustHaves).toHaveLength(1);
  });

  it("fails a reply with missing or wrongly typed fields", () => {
    expect(validateScreen(null, description)).toEqual({ ok: false, errors: ["The reply is not a JSON object"] });
    expect(validateScreen([reply()], description).ok).toBe(false);
    const result = validateScreen(
      reply({ fitScore: "90", verdict: "great", track: "frontend", whyFit: "yes", mustHaves: {}, oneLine: 3 }),
      description,
    );
    expect(result).toEqual({
      ok: false,
      errors: [
        "fitScore is missing or not a number",
        "verdict must be one of strong, possible, weak, no",
        "track must be one of swe, appsec, both, neither",
        "whyFit must be a list",
        "oneLine must be a string",
        "mustHaves must be a list",
      ],
    });
  });

  it("fails a verdict two or more bands away from the score, but allows a neighbouring band", () => {
    expect(validateScreen(reply({ fitScore: 92, verdict: "no" }), description)).toEqual({
      ok: false,
      errors: ['verdict "no" contradicts fitScore 92'],
    });
    expect(validateScreen(reply({ fitScore: 82, verdict: "strong" }), description).ok).toBe(true);
    expect(verdictForScore(85)).toBe("strong");
    expect(verdictForScore(60)).toBe("possible");
    expect(verdictForScore(30)).toBe("weak");
    expect(verdictForScore(29)).toBe("no");
  });
});

describe("parseReply", () => {
  it("parses JSON and reports anything else as a validation error", () => {
    expect(parseReply('{"a":1}')).toEqual({ ok: true, value: { a: 1 } });
    expect(parseReply("Sure! Here is the JSON:")).toEqual({ ok: false, errors: ["The reply is not valid JSON"] });
  });
});
