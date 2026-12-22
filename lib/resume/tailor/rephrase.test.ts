// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { makeBank, makeContext } from "./__fixtures__/bank";
import { assembleDraft, parseProposals } from "./draft";
import { REPHRASE_SCHEMA, rephraseSelection } from "./rephrase";

const bank = makeBank();
const selection = [
  { bulletId: 101, roleId: 10 },
  { bulletId: 105, roleId: 10 },
  { bulletId: 203, roleId: 20 },
];

/** A fetch that answers each Ollama call with the next reply in order. */
function ollamaSequence(...replies: unknown[]) {
  const queue = [...replies];
  return vi.fn(async () => new Response(JSON.stringify({ message: { content: JSON.stringify(queue.shift()) } }), { status: 200 }));
}

function sentPrompt(fetchImpl: ReturnType<typeof vi.fn>, call: number): string {
  const body = JSON.parse((fetchImpl.mock.calls[call] as unknown as [string, RequestInit])[1].body as string);
  return body.messages[1].content as string;
}

beforeEach(() => vi.stubEnv("OLLAMA_ENABLED", "1"));
afterEach(() => vi.unstubAllEnvs());

describe("the rephrase schema", () => {
  it("has no field for employer, title, dates, location or education", () => {
    const schema = JSON.stringify(REPHRASE_SCHEMA).toLowerCase();
    for (const field of ["employer", "title", "company", "date", "start", "end", "location", "education", "degree", "email", "phone", "name\""]) {
      expect(schema).not.toContain(field);
    }
    expect(JSON.stringify(REPHRASE_SCHEMA)).toContain('"sourceBulletIds"');
  });
});

describe("rephraseSelection", () => {
  it("keeps verified rewordings and records one attempt", async () => {
    const fetchImpl = ollamaSequence({
      roles: [
        {
          roleId: 10,
          bullets: [
            { text: "Integrated Semgrep SAST scanning into GitLab CI across 40 services, cutting security review time by 30%", sourceBulletIds: [101], operation: "reword", jdTermsUsed: [] },
            { text: "Reviewed pull requests for OAuth and OIDC changes", sourceBulletIds: [105], operation: "verbatim", jdTermsUsed: [] },
          ],
        },
        { roleId: 20, bullets: [{ text: "Ran quarterly penetration tests with Burp Suite", sourceBulletIds: [203], operation: "verbatim", jdTermsUsed: [] }] },
      ],
    });
    const result = await rephraseSelection({ selection, bullets: bank.bullets, allowedTerms: [], context: makeContext(), fetchImpl: fetchImpl as unknown as typeof fetch, model: "m" });
    expect(result.model).toBe("m");
    expect(result.bullets.map((bullet) => [bullet.roleId, bullet.operation, bullet.verification.ok, bullet.verification.attempts])).toEqual([
      [10, "reword", true, 1],
      [10, "verbatim", true, 1],
      [20, "verbatim", true, 1],
    ]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("retries a failing bullet once with its specific violation, then accepts the fix", async () => {
    const fetchImpl = ollamaSequence(
      {
        roles: [
          {
            roleId: 10,
            bullets: [
              { text: "Integrated Semgrep SAST into GitLab CI for 40 services, cutting review time by 45%", sourceBulletIds: [101], operation: "reword", jdTermsUsed: [] },
              { text: "Reviewed pull requests for OAuth and OIDC changes", sourceBulletIds: [105], operation: "verbatim", jdTermsUsed: [] },
            ],
          },
          { roleId: 20, bullets: [{ text: "Ran quarterly penetration tests with Burp Suite", sourceBulletIds: [203], operation: "verbatim", jdTermsUsed: [] }] },
        ],
      },
      { text: "Integrated Semgrep SAST into GitLab CI for 40 services, cutting review time by 30%", sourceBulletIds: [101], operation: "reword", jdTermsUsed: [] },
    );
    const result = await rephraseSelection({ selection, bullets: bank.bullets, allowedTerms: [], context: makeContext(), fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(sentPrompt(fetchImpl, 1)).toMatch(/"45%" is not in the source bullet/);
    expect(result.bullets[0]).toMatchObject({ text: "Integrated Semgrep SAST into GitLab CI for 40 services, cutting review time by 30%", verification: { ok: true, attempts: 2, fallback: false } });
  });

  it("falls back to the source verbatim when the retry fails too", async () => {
    const fetchImpl = ollamaSequence(
      {
        roles: [
          {
            roleId: 10,
            bullets: [
              { text: "Led org-wide SAST adoption with Semgrep in GitLab CI for 40 services", sourceBulletIds: [101], operation: "reword", jdTermsUsed: [] },
              { text: "Reviewed pull requests for OAuth and OIDC changes", sourceBulletIds: [105], operation: "verbatim", jdTermsUsed: [] },
            ],
          },
          { roleId: 20, bullets: [{ text: "Ran quarterly penetration tests with Burp Suite", sourceBulletIds: [203], operation: "verbatim", jdTermsUsed: [] }] },
        ],
      },
      { text: "Led SAST adoption with Semgrep in GitLab CI for 40 services", sourceBulletIds: [101], operation: "reword", jdTermsUsed: [] },
    );
    const result = await rephraseSelection({ selection, bullets: bank.bullets, allowedTerms: [], context: makeContext(), fetchImpl: fetchImpl as unknown as typeof fetch });
    const first = result.bullets[0];
    expect(first.text).toBe(bank.bullets.get(101)!.text);
    expect(first.operation).toBe("verbatim");
    expect(first.verification).toMatchObject({ ok: true, fallback: true, attempts: 2, rejectedText: "Led SAST adoption with Semgrep in GitLab CI for 40 services" });
    expect(first.verification.rejected?.map((violation) => violation.rule)).toContain("verb_inflation");
  });

  it("splits a failed cross-role merge back into verbatim source bullets in their own roles", async () => {
    const fetchImpl = ollamaSequence(
      {
        roles: [
          {
            roleId: 10,
            bullets: [
              { text: "Integrated Semgrep SAST and ran penetration tests with Burp Suite", sourceBulletIds: [101, 203], operation: "merge", jdTermsUsed: [] },
              { text: "Reviewed pull requests for OAuth and OIDC changes", sourceBulletIds: [105], operation: "verbatim", jdTermsUsed: [] },
            ],
          },
        ],
      },
      { text: "Integrated Semgrep SAST and ran penetration tests with Burp Suite", sourceBulletIds: [101, 203], operation: "merge", jdTermsUsed: [] },
    );
    const result = await rephraseSelection({ selection, bullets: bank.bullets, allowedTerms: [], context: makeContext(), fetchImpl: fetchImpl as unknown as typeof fetch });
    // 101 falls back in role 10; 203 was never validly used, so it is re-added verbatim under role 20.
    expect(result.bullets.map((bullet) => [bullet.roleId, bullet.sourceBulletIds])).toEqual([
      [10, [101]],
      [10, [105]],
      [20, [203]],
    ]);
    expect(result.warnings.join(" ")).toMatch(/#203 was left out/);
  });

  it("ignores employer, title and date fields in the model's reply", async () => {
    const fetchImpl = ollamaSequence({
      roles: [
        {
          roleId: 10,
          employer: "Google",
          title: "Principal Engineer",
          startDate: "2010",
          bullets: [{ text: "Reviewed pull requests for OAuth and OIDC changes", sourceBulletIds: [105], operation: "verbatim", jdTermsUsed: [], employer: "Google" }],
        },
      ],
    });
    const result = await rephraseSelection({ selection: [selection[1]], bullets: bank.bullets, allowedTerms: [], context: makeContext(), fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(JSON.stringify(result.bullets)).not.toMatch(/Google|Principal|2010/);
  });

  it("uses the selection verbatim when Ollama is unreachable", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("connect ECONNREFUSED");
    });
    const result = await rephraseSelection({ selection, bullets: bank.bullets, allowedTerms: [], context: makeContext(), fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(result.model).toBe("none");
    expect(result.bullets.every((bullet) => bullet.operation === "verbatim" && bullet.verification.ok)).toBe(true);
  });
});

describe("assembleDraft", () => {
  it("rejects a bullet that reuses a source already used by another bullet", async () => {
    const { bullets } = await assembleDraft(
      [
        { roleId: 10, text: "Reviewed pull requests for OAuth and OIDC changes", sourceBulletIds: [105] },
        { roleId: 10, text: "Reviewed OAuth and OIDC pull requests", sourceBulletIds: [105] },
      ],
      { selection: [], context: makeContext(), appendMissing: false },
    );
    expect(bullets).toHaveLength(1);
  });

  it("parses proposals defensively", () => {
    expect(parseProposals({ roles: [{ roleId: "10", bullets: [{ text: "x", sourceBulletIds: ["101", "abc", 102], operation: "REWORD" }] }] }).proposals).toEqual([
      { roleId: 10, text: "x", sourceBulletIds: [101, 102], operation: "reword", jdTermsUsed: [] },
    ]);
    expect(parseProposals({}).warnings).toEqual(["The draft has no `roles` list."]);
  });
});
