/**
 * Rewording with the local model. The structured-output schema has no field
 * for employer, title, dates, location or education: the renderer takes
 * those from the database by roleId, so the model can't change them. Each
 * bullet must cite its source bullet IDs; the verifier checks everything,
 * one retry gets the specific violations, and the source is used verbatim
 * when the retry fails too.
 */
import { ollamaChatJson, ollamaEnabled, ollamaModel } from "@/lib/ollama/client";

import { assembleDraft, parseProposals, type DraftBullet, type ProposedBullet } from "./draft";
import type { BulletFact } from "./retrieve";
import { OPERATIONS } from "./types";
import { describeViolations, type VerifyContext } from "./verify";

export const REPHRASE_PROMPT_VERSION = "tailor-rephrase-v1";
const REPHRASE_TIMEOUT_MS = 300_000;
const RETRY_TIMEOUT_MS = 120_000;
const REPHRASE_NUM_CTX = 16_384;
export const TARGET_BULLET_CHARS = 220;

const bulletSchema = {
  type: "object",
  properties: {
    text: { type: "string" },
    sourceBulletIds: { type: "array", items: { type: "integer" }, minItems: 1 },
    operation: { type: "string", enum: OPERATIONS },
    jdTermsUsed: { type: "array", items: { type: "string" } },
  },
  required: ["text", "sourceBulletIds", "operation", "jdTermsUsed"],
  additionalProperties: false,
} as const;

/** Deliberately no employer, title, dates, location, education or contact fields. */
export const REPHRASE_SCHEMA = {
  type: "object",
  properties: {
    roles: {
      type: "array",
      items: {
        type: "object",
        properties: {
          roleId: { type: "integer" },
          bullets: { type: "array", items: bulletSchema },
        },
        required: ["roleId", "bullets"],
        additionalProperties: false,
      },
    },
  },
  required: ["roles"],
  additionalProperties: false,
} as const;

export const RETRY_SCHEMA = bulletSchema;

export const REPHRASE_RULES = [
  "Every output bullet lists `sourceBulletIds`: the IDs of the input bullets it is based on.",
  "Allowed operations: verbatim (text unchanged), reword (same facts, new wording), merge (combine exactly two bullets of the SAME role into one), reorder_only (text unchanged, moved up or down).",
  "Never add a number, percentage, dollar amount, unit, date, tool, technology, company, product, customer, team size or scope that the source bullet doesn't state.",
  "Never upgrade a verb or a role: 'used' must not become 'built', 'contributed' or 'helped' must not become 'led' or 'owned'.",
  "Never move a bullet to another role. Never mention employers, titles or dates: those are added separately.",
  "You may use a job term from the allowed list only where the source bullet already shows it. List the terms you used in `jdTermsUsed`.",
  `Keep each bullet under ${TARGET_BULLET_CHARS} characters, one line, no bullet symbol.`,
  "If a bullet can't be improved without adding facts, return it verbatim.",
];

const SYSTEM_PROMPT = [
  "You lightly reword resume bullets so they read well for one job. The bullets are true facts about the candidate; you change wording only, never facts.",
  ...REPHRASE_RULES,
  "Use every input bullet exactly once.",
].join(" ");

export interface RephraseInput {
  /** Selected bullets in display order. */
  selection: Array<{ bulletId: number; roleId: number }>;
  bullets: Map<number, BulletFact>;
  /** Job terms the selected bullets already evidence. */
  allowedTerms: string[];
  context: VerifyContext;
  fetchImpl?: typeof fetch;
  model?: string;
}

export interface RephraseResult {
  bullets: DraftBullet[];
  /** The model, or "none" when nothing was sent to one. */
  model: string;
  warnings: string[];
}

function rolesPayload(selection: RephraseInput["selection"], bullets: Map<number, BulletFact>) {
  const roles: Array<{ roleId: number; bullets: Array<{ id: number; text: string }> }> = [];
  for (const pick of selection) {
    let role = roles.find((entry) => entry.roleId === pick.roleId);
    if (!role) {
      role = { roleId: pick.roleId, bullets: [] };
      roles.push(role);
    }
    const bullet = bullets.get(pick.bulletId);
    if (bullet) role.bullets.push({ id: bullet.id, text: bullet.text });
  }
  return roles;
}

/** The selection, verbatim: used when Ollama is off or fails outright. */
export function verbatimProposals(selection: RephraseInput["selection"], bullets: Map<number, BulletFact>): ProposedBullet[] {
  return selection
    .map((pick) => bullets.get(pick.bulletId))
    .filter((bullet): bullet is BulletFact => Boolean(bullet))
    .map((bullet) => ({ roleId: bullet.roleId, text: bullet.text, sourceBulletIds: [bullet.id], operation: "verbatim" as const, jdTermsUsed: [] }));
}

export async function rephraseSelection(input: RephraseInput): Promise<RephraseResult> {
  const context: VerifyContext = { ...input.context, allowedJdTerms: input.allowedTerms };
  const assemble = (proposals: ProposedBullet[], retry?: Parameters<typeof assembleDraft>[1]["retry"]) =>
    assembleDraft(proposals, { selection: input.selection, context, retry, appendMissing: true });

  if (!ollamaEnabled()) {
    const result = await assemble(verbatimProposals(input.selection, input.bullets));
    return { bullets: result.bullets, model: "none", warnings: ["Ollama is off (OLLAMA_ENABLED=0); bullets are verbatim from your bank.", ...result.warnings] };
  }

  const model = input.model ?? ollamaModel();
  const roles = rolesPayload(input.selection, input.bullets);
  let raw: unknown;
  try {
    raw = await ollamaChatJson<unknown>({
      system: SYSTEM_PROMPT,
      prompt: [
        `Allowed job terms: ${JSON.stringify(input.allowedTerms)}`,
        "",
        "Resume bullets by role (reword them; keep each roleId and cite source IDs):",
        JSON.stringify({ roles }),
      ].join("\n"),
      schema: REPHRASE_SCHEMA,
      model,
      timeoutMs: REPHRASE_TIMEOUT_MS,
      numCtx: REPHRASE_NUM_CTX,
      fetchImpl: input.fetchImpl,
    });
  } catch (error) {
    const result = await assemble(verbatimProposals(input.selection, input.bullets));
    return {
      bullets: result.bullets,
      model: "none",
      warnings: [`Ollama failed (${error instanceof Error ? error.message : String(error)}); bullets are verbatim from your bank.`, ...result.warnings],
    };
  }

  const parsed = parseProposals(raw);
  const retry = async (proposal: ProposedBullet, violations: Parameters<typeof describeViolations>[0]): Promise<ProposedBullet | null> => {
    const sources = proposal.sourceBulletIds
      .map((id) => input.bullets.get(id))
      .filter((bullet): bullet is BulletFact => Boolean(bullet) && bullet!.roleId === proposal.roleId);
    if (sources.length === 0) return null;
    const reply = await ollamaChatJson<unknown>({
      system: SYSTEM_PROMPT,
      prompt: [
        `Allowed job terms: ${JSON.stringify(input.allowedTerms)}`,
        "",
        `Source bullet(s): ${JSON.stringify(sources.map((bullet) => ({ id: bullet.id, text: bullet.text })))}`,
        `Your previous version: ${JSON.stringify(proposal.text)}`,
        "It failed these checks:",
        describeViolations(violations),
        "",
        "Write it again from the source bullet(s) without these problems, or return the source text unchanged with operation verbatim.",
      ].join("\n"),
      schema: RETRY_SCHEMA,
      model,
      timeoutMs: RETRY_TIMEOUT_MS,
      numCtx: REPHRASE_NUM_CTX,
      fetchImpl: input.fetchImpl,
    });
    const again = parseProposals({ roles: [{ roleId: proposal.roleId, bullets: [reply] }] });
    return again.proposals[0] ?? null;
  };

  const result = await assemble(parsed.proposals, retry);
  return { bullets: result.bullets, model, warnings: [...parsed.warnings, ...result.warnings] };
}
