// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import { BULLETS, makeBank, SKILLS } from "./__fixtures__/bank";
import { eligibleBullets, retrieveCandidates, tsQueryFor, type TextSearch } from "./retrieve";
import { combineRelevance, retrievalRelevance, scoreRelevance, validateScores } from "./score";

describe("eligibleBullets", () => {
  it("keeps approved bullets on the track or on no track", () => {
    const bank = makeBank();
    expect(eligibleBullets(bank, "appsec").map((bullet) => bullet.id).sort()).toEqual([101, 103, 105, 203]);
    const swe = eligibleBullets(bank, "swe").map((bullet) => bullet.id);
    expect(swe).toContain(102);
    expect(swe).not.toContain(401);
    expect(swe).not.toContain(402);
  });
});

describe("tsQueryFor", () => {
  it("builds an OR query of significant words with no tsquery operators", () => {
    expect(tsQueryFor("Experience with Semgrep & (SAST) | !DAST: <-> tools")).toBe("semgrep | sast | dast | tools");
    expect(tsQueryFor("and the for")).toBe("");
  });
});

describe("retrieveCandidates", () => {
  const appsec = BULLETS.filter((bullet) => bullet.status === "approved");
  const search: TextSearch = {
    fullText: vi.fn(async (query: string) => (query.includes("pull requests") ? [{ id: 105, rank: 0.4 }, { id: 101, rank: 0.2 }] : [])),
    trigram: vi.fn(async () => [{ id: 203, score: 0.45 }]),
  };

  it("finds bullets by skill tag, then full-text search, then trigrams", async () => {
    const hits = await retrieveCandidates(
      [
        { id: 1, text: "Semgrep experience", skills: ["Semgrep"] },
        { id: 2, text: "Review pull requests", skills: [] },
        { id: 3, text: "Pen testing", skills: [] },
      ],
      appsec,
      SKILLS,
      search,
    );
    expect(hits).toContainEqual({ bulletId: 101, requirementId: 1, via: "skill", score: 0.7 });
    expect(hits).toContainEqual({ bulletId: 105, requirementId: 2, via: "fts", score: 0.65 });
    expect(hits).toContainEqual({ bulletId: 101, requirementId: 2, via: "fts", score: 0.5 });
    // Trigram only where full-text search found nothing.
    expect(hits).toContainEqual({ bulletId: 203, requirementId: 3, via: "trigram", score: 0.45 });
    expect(hits.some((hit) => hit.requirementId === 2 && hit.via === "trigram")).toBe(false);
  });
});

describe("retrieveCandidates when search fails", () => {
  it("keeps skill-tag hits and reports the failure once", async () => {
    const warnings: string[] = [];
    const failing: TextSearch = {
      fullText: async () => {
        throw new Error("function word_similarity does not exist");
      },
      trigram: async () => {
        throw new Error("function word_similarity does not exist");
      },
    };
    const hits = await retrieveCandidates(
      [
        { id: 1, text: "Semgrep", skills: ["Semgrep"] },
        { id: 2, text: "Burp", skills: [] },
      ],
      BULLETS.filter((bullet) => bullet.status === "approved"),
      SKILLS,
      failing,
      (message) => warnings.push(message),
    );
    expect(hits.map((hit) => hit.bulletId)).toEqual([101]);
    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toMatch(/Full-text search failed/);
  });
});

describe("relevance scoring", () => {
  it("keeps only known IDs and clamps scores", () => {
    const scores = validateScores(
      {
        scores: [
          { bulletId: 101, requirementIds: [1, 99], score: 14 },
          { bulletId: 555, requirementIds: [1], score: 9 },
          { bulletId: 103, requirementIds: [2], score: "high" },
          { bulletId: 104, requirementIds: [2], score: 4, text: "a rewritten bullet is ignored" },
        ],
      },
      new Set([101, 103, 104]),
      new Set([1, 2]),
    );
    expect(scores).toEqual(new Map([[101, new Map([[1, 1]])], [104, new Map([[2, 0.4]])]]));
  });

  it("uses the model's score but keeps a skill-tag match at 0.6 or more", () => {
    const hits = [
      { bulletId: 101, requirementId: 1, via: "skill" as const, score: 0.7 },
      { bulletId: 102, requirementId: 1, via: "fts" as const, score: 0.5 },
      { bulletId: 103, requirementId: 1, via: "fts" as const, score: 0.4 },
    ];
    const combined = combineRelevance(new Map([[101, new Map([[1, 0.2]])], [102, new Map([[1, 0.9]])]]), hits);
    expect(combined.get(101)?.get(1)).toBe(0.6);
    expect(combined.get(102)?.get(1)).toBe(0.9);
    // Not scored by the model: retrieval's score stands.
    expect(combined.get(103)?.get(1)).toBe(0.4);
  });

  it("sends the model IDs and text only and never asks it to write", async () => {
    vi.stubEnv("OLLAMA_ENABLED", "1");
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ message: { content: JSON.stringify({ scores: [{ bulletId: 101, requirementIds: [1], score: 8 }] }) } })));
    const result = await scoreRelevance(
      [{ id: 1, kind: "required", text: "Semgrep" }],
      [{ id: 101, text: "Integrated Semgrep" }],
      [{ bulletId: 101, requirementId: 1, via: "fts", score: 0.4 }],
      { fetchImpl: fetchImpl as unknown as typeof fetch },
    );
    expect(result.scoring).toBe("ollama");
    expect(result.relevance.get(101)?.get(1)).toBe(0.8);
    const body = JSON.parse((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(JSON.stringify(body.format)).not.toMatch(/"text"/);
    expect(body.messages[0].content).toMatch(/Do not rewrite, merge, reorder, or invent bullets/);
    vi.unstubAllEnvs();
  });

  it("falls back to retrieval scores when Ollama is off", async () => {
    vi.stubEnv("OLLAMA_ENABLED", "0");
    const hits = [{ bulletId: 101, requirementId: 1, via: "fts" as const, score: 0.4 }];
    const result = await scoreRelevance([{ id: 1, kind: "required", text: "x" }], [{ id: 101, text: "y" }], hits);
    expect(result).toEqual({ relevance: retrievalRelevance(hits), scoring: "retrieval", warnings: [] });
    vi.unstubAllEnvs();
  });
});
