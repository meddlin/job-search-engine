// @vitest-environment node
import type { PrismaClient } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";

import { listTailoredResumes, parseDecision, storeDraft } from "./service";

const at = (minute: number) => new Date(Date.UTC(2026, 11, 21, 12, minute));

describe("listTailoredResumes", () => {
  it("returns the newest resume per posting with the newest file of each format across its drafts", async () => {
    const rows = [
      { id: 3, postingId: 153, track: "appsec", status: "draft", createdAt: at(30), posting: { title: "AppSec", companyName: "GitLab" }, exports: [] },
      {
        id: 2,
        postingId: 153,
        track: "appsec",
        status: "exported",
        createdAt: at(20),
        posting: { title: "AppSec", companyName: "GitLab" },
        exports: [
          { id: 9, format: "docx", createdAt: at(25) },
          { id: 8, format: "pdf", createdAt: at(24) },
          { id: 7, format: "docx", createdAt: at(21) },
        ],
      },
      { id: 1, postingId: 99, track: "swe", status: "approved", createdAt: at(10), posting: { title: "SWE", companyName: "Acme" }, exports: [] },
    ];
    const client = { tailoredResume: { findMany: vi.fn(async () => rows) } } as unknown as PrismaClient;
    const result = await listTailoredResumes(client, { postingIds: [153, 99] });
    expect(result.map((entry) => [entry.id, entry.exports.map((file) => file.id)])).toEqual([
      [3, [9, 8]],
      [1, []],
    ]);
  });
});

describe("parseDecision", () => {
  it("accepts the three decisions and normalizes edit text", () => {
    expect(parseDecision({ decision: "accept" })).toEqual({ decision: "accept" });
    expect(parseDecision({ decision: "reject" })).toEqual({ decision: "reject" });
    expect(parseDecision({ decision: "edit", text: "  a\n b " })).toEqual({ decision: "edit", text: "a b" });
    expect(parseDecision({ decision: "edit" })).toEqual({ error: "text is required for an edit" });
    expect(parseDecision({ decision: "approve" })).toHaveProperty("error");
    expect(parseDecision([])).toHaveProperty("error");
  });
});

describe("storeDraft", () => {
  it("refuses a bullet without a citation before touching the database", async () => {
    const transaction = vi.fn();
    const client = { $transaction: transaction } as unknown as PrismaClient;
    await expect(
      storeDraft(client, {
        postingId: 1,
        applicationId: null,
        track: "swe",
        model: "m",
        promptVersion: "p",
        bullets: [
          { roleId: 1, position: 0, text: "x", proposedText: "x", sourceText: "x", sourceBulletIds: [], operation: "verbatim", verification: { ok: true, violations: [], similarity: 1, attempts: 0, fallback: false } },
        ],
        selection: { summary: { linesUsed: 0, lineBudget: 30, candidates: 0, selected: 0, skippedForBudget: 0, scoring: "retrieval", extractor: "heuristic", warnings: [] }, relevance: new Map(), allowedTerms: [] },
        coverage: { items: [], counts: { covered: 0, injectable: 0, gap: 0 } },
      }),
    ).rejects.toThrow(/must cite a bank bullet/);
    expect(transaction).not.toHaveBeenCalled();
  });
});
