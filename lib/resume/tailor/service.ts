/**
 * Database side of tailoring: running the pipeline for a posting, the review
 * page's data, per-bullet decisions, and approval (which freezes the
 * snapshot). Every change to a bullet's text goes through the verifier.
 */
import type { Prisma, PrismaClient } from "@prisma/client";

import { sanitizeForModel } from "@/lib/llm/postingGuard";

import type { TrackValue } from "../types";
import { collapseWhitespace } from "../text";
import { computeCoverage, relevanceFromJson, relevanceToJson, type CoverageRequirement } from "./coverage";
import { assembleDraft, type DraftBullet, type ProposedBullet } from "./draft";
import { extractRequirements } from "./requirements";
import { rephraseSelection, REPHRASE_PROMPT_VERSION } from "./rephrase";
import { eligibleBullets, loadTailorBank, prismaTextSearch, retrieveCandidates, roleRecencyOrder, sharedSkills, type TailorBank } from "./retrieve";
import { loadRules, type TailorRules } from "./rules";
import { scoreRelevance, type RelevanceMap } from "./score";
import { DEFAULT_SELECTION, selectBullets } from "./select";
import { buildSnapshot, profileBlocker } from "./snapshot";
import type {
  BulletDecisionValue,
  CoverageReport,
  ExportView,
  RequirementView,
  RoundTripReport,
  SelectionSummary,
  TailoredBulletView,
  TailoredResumeView,
  TailoredStatusValue,
  TailorOperationValue,
  TailoredSummary,
  TailorPageData,
  Verification,
} from "./types";
import { inferOperation, verifyBullet, type VerifyContext } from "./verify";

export type TailorClient = PrismaClient;

export class TailorError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly details: string[] = [],
  ) {
    super(message);
    this.name = "TailorError";
  }
}

const EDITABLE: TailoredStatusValue[] = ["draft", "verified"];

function verifyContext(bank: TailorBank, rules: TailorRules): VerifyContext {
  return { bullets: bank.bullets, skills: bank.skills, rules };
}

function json(value: unknown): Prisma.InputJsonValue {
  return value as Prisma.InputJsonValue;
}

// ---------------------------------------------------------------------------
// Requirements
// ---------------------------------------------------------------------------

function requirementView(row: {
  id: number;
  kind: RequirementView["kind"];
  text: string;
  sourceSpan: string;
  weightSource: RequirementView["weightSource"];
  skills: string[];
  position: number;
}): RequirementView {
  return { id: row.id, kind: row.kind, text: row.text, sourceSpan: row.sourceSpan, weightSource: row.weightSource, skills: row.skills, position: row.position };
}

async function loadPosting(client: TailorClient, postingId: number) {
  const posting = await client.jobPosting.findUnique({
    where: { id: postingId },
    select: { id: true, title: true, companyName: true, url: true, descriptionText: true, application: { select: { id: true } } },
  });
  if (!posting) throw new TailorError("Posting not found", 404);
  return posting;
}

/** Stored requirements for a posting; extracted (and stored) when there are none or `reextract` is set. */
export async function ensureRequirements(
  client: TailorClient,
  posting: { id: number; descriptionText: string | null },
  bank: TailorBank,
  options: { reextract?: boolean; fetchImpl?: typeof fetch } = {},
): Promise<{ requirements: RequirementView[]; extractor: string; warnings: string[] }> {
  const existing = await client.jobRequirement.findMany({ where: { postingId: posting.id }, orderBy: [{ position: "asc" }, { id: "asc" }] });
  if (existing.length > 0 && !options.reextract) {
    return { requirements: existing.map(requirementView), extractor: existing[0].extractor, warnings: [] };
  }
  if (!posting.descriptionText?.trim()) throw new TailorError("This posting has no description to tailor against.", 422);

  const extraction = await extractRequirements(posting.descriptionText, bank.skills, { fetchImpl: options.fetchImpl });
  if (extraction.requirements.length === 0) {
    throw new TailorError("No requirements could be found in this posting's description.", 422, extraction.warnings);
  }
  const rows = await client.$transaction(async (tx) => {
    await tx.jobRequirement.deleteMany({ where: { postingId: posting.id } });
    await tx.jobRequirement.createMany({
      data: extraction.requirements.map((requirement, position) => ({
        postingId: posting.id,
        kind: requirement.kind,
        text: requirement.text,
        sourceSpan: requirement.sourceSpan,
        weightSource: requirement.weightSource,
        skills: requirement.skills,
        position,
        extractor: extraction.extractor,
        promptVersion: extraction.promptVersion,
      })),
    });
    return tx.jobRequirement.findMany({ where: { postingId: posting.id }, orderBy: [{ position: "asc" }, { id: "asc" }] });
  });
  return { requirements: rows.map(requirementView), extractor: extraction.extractor, warnings: extraction.warnings };
}

/** Requirement skills that the given bullets already show: the only job terms a rewording may use. */
export function evidencedTerms(requirements: Array<{ skills: string[] }>, bullets: Array<{ text: string; skills: string[] }>, bank: TailorBank): string[] {
  const out = new Map<string, string>();
  for (const requirement of requirements) {
    for (const term of requirement.skills) {
      if (out.has(term.toLowerCase())) continue;
      if (bullets.some((bullet) => sharedSkills([term], bullet, bank.skills).length > 0)) out.set(term.toLowerCase(), term);
    }
  }
  return Array.from(out.values()).slice(0, 40);
}

// ---------------------------------------------------------------------------
// The pipeline
// ---------------------------------------------------------------------------

export interface TailorOptions {
  track: TrackValue;
  reextract?: boolean;
  fetchImpl?: typeof fetch;
}

/**
 * Extract (or reuse) requirements, retrieve and score candidate bullets,
 * select in code, reword with the local model, verify, and store a new draft.
 */
export async function tailorPosting(client: TailorClient, postingId: number, options: TailorOptions): Promise<{ id: number; warnings: string[] }> {
  const posting = await loadPosting(client, postingId);
  const [bank, { rules, warning: rulesWarning }] = await Promise.all([loadTailorBank(client), loadRules()]);
  const warnings: string[] = rulesWarning ? [rulesWarning] : [];

  const eligible = eligibleBullets(bank, options.track);
  if (eligible.length === 0) {
    throw new TailorError(`Your bank has no approved bullets for the ${options.track === "swe" ? "SWE" : "AppSec"} track yet. Approve some on /resume first.`, 422);
  }

  const { requirements, extractor, warnings: extractWarnings } = await ensureRequirements(client, posting, bank, options);
  warnings.push(...extractWarnings);

  const hits = await retrieveCandidates(requirements, eligible, bank.skills, prismaTextSearch(client), (message) => warnings.push(message));
  const scored = await scoreRelevance(requirements, eligible, hits, { fetchImpl: options.fetchImpl });
  warnings.push(...scored.warnings);

  const roles = Array.from(bank.roles.values());
  const selection = selectBullets(roles, eligible, requirements, scored.relevance, DEFAULT_SELECTION);
  if (selection.selected.length === 0) throw new TailorError("Nothing could be selected within the page budget.", 422);

  const selectedFacts = selection.selected.map((pick) => bank.bullets.get(pick.bulletId)!);
  const allowedTerms = evidencedTerms(requirements, selectedFacts, bank);
  const rephrased = await rephraseSelection({
    selection: selection.selected,
    bullets: bank.bullets,
    allowedTerms,
    context: verifyContext(bank, rules),
    fetchImpl: options.fetchImpl,
  });
  warnings.push(...rephrased.warnings);

  const summary: SelectionSummary = {
    linesUsed: selection.linesUsed,
    lineBudget: selection.lineBudget,
    candidates: new Set(hits.map((hit) => hit.bulletId)).size,
    selected: selection.selected.length,
    skippedForBudget: selection.skippedForBudget,
    scoring: scored.scoring,
    extractor,
    warnings,
  };
  const coverage = computeCoverage(requirements, rephrased.bullets.flatMap((bullet) => bullet.sourceBulletIds), eligible, scored.relevance, bank.skills);

  const id = await storeDraft(client, {
    postingId: posting.id,
    applicationId: posting.application?.id ?? null,
    track: options.track,
    model: rephrased.model,
    promptVersion: REPHRASE_PROMPT_VERSION,
    bullets: rephrased.bullets,
    selection: { summary, relevance: scored.relevance, allowedTerms },
    coverage,
  });
  return { id, warnings };
}

export interface StoreDraftInput {
  postingId: number;
  applicationId: number | null;
  track: TrackValue;
  model: string;
  promptVersion: string;
  bullets: DraftBullet[];
  selection: { summary: SelectionSummary; relevance: RelevanceMap; allowedTerms: string[] };
  coverage: CoverageReport;
}

export async function storeDraft(client: TailorClient, input: StoreDraftInput): Promise<number> {
  if (input.bullets.length === 0) throw new TailorError("The draft has no bullets.", 422);
  for (const bullet of input.bullets) {
    // The database enforces this too (CHECK constraint); fail before trying.
    if (bullet.sourceBulletIds.length === 0) throw new TailorError("Every tailored bullet must cite a bank bullet.", 500);
  }
  // Text that is already the bank's own wording needs no decision.
  const autoAccepted = (bullet: DraftBullet) => bullet.operation === "verbatim" && !bullet.verification.fallback && bullet.verification.ok;
  const status: TailoredStatusValue = input.bullets.every(autoAccepted) ? "verified" : "draft";
  return client.$transaction(async (tx) => {
    const resume = await tx.tailoredResume.create({
      data: {
        postingId: input.postingId,
        applicationId: input.applicationId,
        track: input.track,
        status,
        model: input.model,
        promptVersion: input.promptVersion,
        selection: json({ summary: input.selection.summary, relevance: relevanceToJson(input.selection.relevance), allowedTerms: input.selection.allowedTerms }),
        coverage: json(input.coverage),
      },
      select: { id: true },
    });
    await tx.tailoredBullet.createMany({
      data: input.bullets.map((bullet, index) => ({
        tailoredResumeId: resume.id,
        roleId: bullet.roleId,
        position: index,
        text: bullet.text,
        proposedText: bullet.proposedText,
        sourceText: bullet.sourceText,
        sourceBulletIds: bullet.sourceBulletIds,
        operation: bullet.operation,
        verification: json(bullet.verification),
        decision: autoAccepted(bullet) ? "accepted" : "pending",
      })),
    });
    return resume.id;
  });
}

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------

type ResumeRow = Prisma.TailoredResumeGetPayload<{ include: { bullets: true; exports: { omit: { bytes: true } } } }>;

async function loadResume(client: TailorClient, id: number): Promise<ResumeRow> {
  const row = await client.tailoredResume.findUnique({
    where: { id },
    include: { bullets: { orderBy: [{ position: "asc" }, { id: "asc" }] }, exports: { omit: { bytes: true }, orderBy: { createdAt: "desc" } } },
  });
  if (!row) throw new TailorError("Tailored resume not found", 404);
  return row;
}

function bulletView(row: ResumeRow["bullets"][number]): TailoredBulletView {
  return {
    id: row.id,
    roleId: row.roleId,
    position: row.position,
    text: row.text,
    proposedText: row.proposedText,
    sourceText: row.sourceText,
    sourceBulletIds: row.sourceBulletIds,
    operation: row.operation,
    verification: row.verification as unknown as Verification,
    userEdited: row.userEdited,
    decision: row.decision,
  };
}

function blockersFor(bullets: TailoredBulletView[], bank: TailorBank): string[] {
  const blockers: string[] = [];
  if (bullets.length === 0) blockers.push("The draft has no bullets.");
  const pending = bullets.filter((bullet) => bullet.decision === "pending").length;
  if (pending > 0) blockers.push(`${pending} bullet(s) still need a decision: accept, reject or edit.`);
  const failing = bullets.filter((bullet) => !bullet.verification.ok).length;
  if (failing > 0) blockers.push(`${failing} bullet(s) fail the verifier.`);
  const profile = profileBlocker(bank);
  if (profile) blockers.push(profile);
  return blockers;
}

export function resumeView(row: ResumeRow, bank: TailorBank): TailoredResumeView {
  const bullets = row.bullets.map(bulletView);
  const roleIds = Array.from(new Set(bullets.map((bullet) => bullet.roleId)));
  const roles = roleIds
    .map((roleId) => {
      const role = bank.roles.get(roleId);
      return {
        roleId,
        employer: role?.employer ?? "(role no longer in your bank)",
        title: role?.title ?? `Role #${roleId}`,
        location: role?.location ?? null,
        startDate: role?.startDate ?? "",
        endDate: role?.endDate ?? null,
        bullets: bullets.filter((bullet) => bullet.roleId === roleId),
      };
    })
    .sort((a, b) => roleRecencyOrder(a, b));
  const selection = row.selection as { summary?: SelectionSummary } | null;
  return {
    id: row.id,
    postingId: row.postingId,
    applicationId: row.applicationId,
    track: row.track,
    status: row.status,
    model: row.model,
    promptVersion: row.promptVersion,
    createdAt: row.createdAt.toISOString(),
    approvedAt: row.approvedAt?.toISOString() ?? null,
    roles,
    coverage: (row.coverage as unknown as CoverageReport | null) ?? null,
    selection: selection?.summary ?? null,
    exports: row.exports.map(
      (entry): ExportView => ({
        id: entry.id,
        format: entry.format,
        renderer: entry.renderer,
        filename: entry.filename,
        sha256: entry.sha256,
        sizeBytes: entry.sizeBytes,
        createdAt: entry.createdAt.toISOString(),
        roundTripReport: entry.roundTripReport as unknown as RoundTripReport,
      }),
    ),
    blockers: EDITABLE.includes(row.status) ? blockersFor(bullets, bank) : [],
  };
}

export async function getTailoredResume(client: TailorClient, id: number): Promise<TailoredResumeView> {
  const [row, bank] = await Promise.all([loadResume(client, id), loadTailorBank(client)]);
  return resumeView(row, bank);
}

export async function getTailorPage(client: TailorClient, postingId: number, draftId?: number | null): Promise<TailorPageData> {
  const posting = await loadPosting(client, postingId);
  const [requirements, drafts, { rules }] = await Promise.all([
    client.jobRequirement.findMany({ where: { postingId }, orderBy: [{ position: "asc" }, { id: "asc" }] }),
    client.tailoredResume.findMany({
      where: { postingId },
      orderBy: { createdAt: "desc" },
      select: { id: true, track: true, status: true, model: true, createdAt: true },
      take: 20,
    }),
    loadRules(),
  ]);
  const chosen = draftId ? drafts.find((draft) => draft.id === draftId) : drafts[0];
  const current = chosen ? await getTailoredResume(client, chosen.id) : null;
  const injectable = Array.from(new Set((current?.coverage?.items ?? []).filter((item) => item.status === "injectable").flatMap((item) => item.bulletIds)));
  const bankRows = injectable.length > 0
    ? await client.bullet.findMany({ where: { id: { in: injectable } }, select: { id: true, text: true, roleId: true } })
    : [];
  return {
    posting: {
      id: posting.id,
      title: posting.title,
      companyName: posting.companyName,
      url: posting.url,
      applicationId: posting.application?.id ?? null,
      hasDescription: Boolean(posting.descriptionText?.trim()),
    },
    requirements: requirements.map(requirementView),
    guardFindings: posting.descriptionText ? sanitizeForModel(posting.descriptionText).findings : [],
    drafts: drafts.map((draft) => ({ ...draft, createdAt: draft.createdAt.toISOString() })),
    current,
    bankBullets: Object.fromEntries(bankRows.map((row) => [row.id, { text: row.text, roleId: row.roleId }])),
    rules: { verbInflation: rules.verbInflation, scopePhrases: rules.scopePhrases, minSimilarity: rules.minSimilarity, source: rules.source },
  };
}

// ---------------------------------------------------------------------------
// Review actions
// ---------------------------------------------------------------------------

/** Recomputes status (draft/verified) and coverage after a change. Approved drafts are left alone. */
async function refresh(client: TailorClient, id: number, bank: TailorBank): Promise<void> {
  const row = await loadResume(client, id);
  if (!EDITABLE.includes(row.status)) return;
  const bullets = row.bullets.map(bulletView);
  const verified = bullets.length > 0 && bullets.every((bullet) => bullet.decision !== "pending" && bullet.verification.ok);
  const requirements = await client.jobRequirement.findMany({ where: { postingId: row.postingId } });
  const relevance = relevanceFromJson((row.selection as { relevance?: unknown } | null)?.relevance);
  const coverage = computeCoverage(
    requirements as CoverageRequirement[],
    bullets.flatMap((bullet) => bullet.sourceBulletIds),
    eligibleBullets(bank, row.track),
    relevance,
    bank.skills,
  );
  await client.tailoredResume.update({ where: { id }, data: { status: verified ? "verified" : "draft", coverage: json(coverage) } });
}

export type DecisionInput = { decision: "accept" } | { decision: "reject" } | { decision: "edit"; text: string };

export function parseDecision(body: unknown): DecisionInput | { error: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "Body must be a JSON object" };
  const input = body as Record<string, unknown>;
  if (input.decision === "accept" || input.decision === "reject") return { decision: input.decision };
  if (input.decision === "edit") {
    if (typeof input.text !== "string") return { error: "text is required for an edit" };
    const text = collapseWhitespace(input.text);
    if (!text) return { error: "text can't be empty" };
    if (text.length > 1000) return { error: "text is too long" };
    return { decision: "edit", text };
  }
  return { error: "decision must be accept, reject or edit" };
}

async function editableResume(client: TailorClient, id: number): Promise<ResumeRow> {
  const row = await loadResume(client, id);
  if (!EDITABLE.includes(row.status)) throw new TailorError("This resume is approved and frozen. Tailor a new draft to change it.", 409);
  return row;
}

/**
 * Accept (keep the proposed text), reject (fall back to the source text;
 * a merge splits back into its source bullets) or edit (your text, which
 * must pass the verifier or nothing is saved).
 */
export async function decideBullet(client: TailorClient, resumeId: number, bulletId: number, input: DecisionInput): Promise<TailoredResumeView> {
  const row = await editableResume(client, resumeId);
  const bullet = row.bullets.find((entry) => entry.id === bulletId);
  if (!bullet) throw new TailorError("Bullet not found", 404);
  const [bank, { rules }] = await Promise.all([loadTailorBank(client), loadRules()]);
  const context = verifyContext(bank, rules);

  const verifyText = (text: string, operation: TailorOperationValue, attempts: number): Verification => {
    const result = verifyBullet({ roleId: bullet.roleId, text, sourceBulletIds: bullet.sourceBulletIds, operation }, context);
    return { ok: result.ok, violations: result.violations, similarity: result.similarity, attempts, fallback: false };
  };
  const sources = bullet.sourceBulletIds.map((id) => bank.bullets.get(id)).filter((entry): entry is NonNullable<typeof entry> => Boolean(entry));

  if (input.decision === "accept") {
    const verification = verifyText(bullet.proposedText, bullet.operation, (bullet.verification as unknown as Verification).attempts ?? 1);
    if (!verification.ok) throw new TailorError("The proposed text no longer passes the verifier.", 422, verification.violations.map((v) => v.message));
    const previous = bullet.verification as unknown as Verification;
    await client.tailoredBullet.update({
      where: { id: bullet.id },
      data: {
        text: bullet.proposedText,
        decision: "accepted",
        userEdited: false,
        verification: json({ ...verification, fallback: previous.fallback, rejected: previous.rejected, rejectedText: previous.rejectedText }),
      },
    });
  } else if (input.decision === "reject") {
    if (sources.length !== bullet.sourceBulletIds.length) throw new TailorError("A cited bank bullet no longer exists; tailor a new draft.", 409);
    if (sources.length <= 1) {
      const verification = verifyText(bullet.sourceText, "verbatim", 0);
      await client.tailoredBullet.update({
        where: { id: bullet.id },
        data: { text: bullet.sourceText, operation: "verbatim", decision: "rejected", userEdited: false, verification: json(verification) },
      });
    } else {
      // A rejected merge goes back to its source bullets, each verbatim.
      await client.$transaction(async (tx) => {
        await tx.tailoredBullet.updateMany({
          where: { tailoredResumeId: resumeId, position: { gt: bullet.position } },
          data: { position: { increment: sources.length - 1 } },
        });
        await tx.tailoredBullet.delete({ where: { id: bullet.id } });
        await tx.tailoredBullet.createMany({
          data: sources.map((source, index) => {
            const result = verifyBullet({ roleId: bullet.roleId, text: source.text, sourceBulletIds: [source.id], operation: "verbatim" }, context);
            return {
              tailoredResumeId: resumeId,
              roleId: bullet.roleId,
              position: bullet.position + index,
              text: source.text,
              proposedText: source.text,
              sourceText: source.text,
              sourceBulletIds: [source.id],
              operation: "verbatim" as const,
              verification: json({ ok: result.ok, violations: result.violations, similarity: result.similarity, attempts: 0, fallback: false }),
              decision: "rejected" as BulletDecisionValue,
            };
          }),
        });
      });
    }
  } else {
    const operation = inferOperation(input.text, sources, undefined);
    const verification = verifyText(input.text, operation, 0);
    if (!verification.ok) {
      throw new TailorError("Your edit didn't pass the verifier, so it wasn't saved.", 422, verification.violations.map((v) => v.message));
    }
    await client.tailoredBullet.update({
      where: { id: bullet.id },
      data: { text: input.text, operation, decision: "edited", userEdited: true, verification: json(verification) },
    });
  }

  await refresh(client, resumeId, bank);
  return getTailoredResume(client, resumeId);
}

/** Adds an approved bank bullet (e.g. an "injectable" one) to the draft, verbatim, at the end of its role. */
export async function addBankBullet(client: TailorClient, resumeId: number, bankBulletId: number): Promise<TailoredResumeView> {
  const row = await editableResume(client, resumeId);
  const [bank, { rules }] = await Promise.all([loadTailorBank(client), loadRules()]);
  const source = bank.bullets.get(bankBulletId);
  if (!source) throw new TailorError("Bank bullet not found", 404);
  if (!eligibleBullets(bank, row.track).some((bullet) => bullet.id === bankBulletId)) {
    throw new TailorError("Only approved bullets on this track can be added.", 422);
  }
  if (row.bullets.some((bullet) => bullet.sourceBulletIds.includes(bankBulletId))) throw new TailorError("That bullet is already in the draft.", 409);

  const { bullets } = await assembleDraft(
    [{ roleId: source.roleId, text: source.text, sourceBulletIds: [source.id], operation: "verbatim" } satisfies ProposedBullet],
    { selection: [], context: verifyContext(bank, rules), appendMissing: false },
  );
  const added = bullets[0];
  if (!added?.verification.ok) throw new TailorError("That bullet doesn't pass the verifier.", 422);
  const lastInRole = row.bullets.filter((bullet) => bullet.roleId === source.roleId).reduce((max, bullet) => Math.max(max, bullet.position), -1);
  const position = lastInRole >= 0 ? lastInRole + 1 : row.bullets.length;
  await client.$transaction(async (tx) => {
    await tx.tailoredBullet.updateMany({ where: { tailoredResumeId: resumeId, position: { gte: position } }, data: { position: { increment: 1 } } });
    await tx.tailoredBullet.create({
      data: {
        tailoredResumeId: resumeId,
        roleId: source.roleId,
        position,
        text: added.text,
        proposedText: added.proposedText,
        sourceText: added.sourceText,
        sourceBulletIds: added.sourceBulletIds,
        operation: "verbatim",
        verification: json(added.verification),
        decision: "accepted",
      },
    });
  });
  await refresh(client, resumeId, bank);
  return getTailoredResume(client, resumeId);
}

/** Removes one bullet from the draft (its bank bullet is untouched). */
export async function removeBullet(client: TailorClient, resumeId: number, bulletId: number): Promise<TailoredResumeView> {
  const row = await editableResume(client, resumeId);
  if (!row.bullets.some((bullet) => bullet.id === bulletId)) throw new TailorError("Bullet not found", 404);
  if (row.bullets.length <= 1) throw new TailorError("A resume needs at least one bullet.", 422);
  await client.tailoredBullet.delete({ where: { id: bulletId } });
  await refresh(client, resumeId, await loadTailorBank(client));
  return getTailoredResume(client, resumeId);
}

/**
 * Approves a reviewed draft: re-verifies every bullet against the bank as it
 * is now (fail closed), builds the snapshot from database facts, and freezes it.
 */
export async function approveTailoredResume(client: TailorClient, id: number): Promise<TailoredResumeView> {
  const row = await editableResume(client, id);
  const [bank, { rules }] = await Promise.all([loadTailorBank(client), loadRules()]);
  const context = verifyContext(bank, rules);

  const failures: string[] = [];
  for (const bullet of row.bullets) {
    const result = verifyBullet({ roleId: bullet.roleId, text: bullet.text, sourceBulletIds: bullet.sourceBulletIds, operation: bullet.operation }, context);
    if (!result.ok) failures.push(`Bullet "${bullet.text.slice(0, 60)}…": ${result.violations.map((v) => v.message).join(" ")}`);
  }
  const blockers = blockersFor(row.bullets.map(bulletView), bank);
  if (blockers.length > 0 || failures.length > 0) throw new TailorError("This draft can't be approved yet.", 409, [...blockers, ...failures]);

  const posting = await loadPosting(client, row.postingId);
  const frozenAt = new Date();
  const snapshot = buildSnapshot({
    id,
    track: row.track,
    posting: { id: posting.id, companyName: posting.companyName, title: posting.title },
    bank,
    bullets: row.bullets,
    frozenAt,
  });
  const updated = await client.tailoredResume.updateMany({
    where: { id, status: { in: EDITABLE } },
    data: { status: "approved", snapshot: json(snapshot), approvedAt: frozenAt },
  });
  if (updated.count !== 1) throw new TailorError("This draft changed while approving; reload and try again.", 409);
  return getTailoredResume(client, id);
}

// ---------------------------------------------------------------------------
// Lists (Kanban cards and the /resume page)
// ---------------------------------------------------------------------------

/** The newest tailored resume per posting (when `postingIds` is given), or the most recent ones, with their latest files. */
export async function listTailoredResumes(client: TailorClient, options: { postingIds?: number[]; limit?: number } = {}): Promise<TailoredSummary[]> {
  const rows = await client.tailoredResume.findMany({
    where: options.postingIds ? { postingId: { in: options.postingIds } } : undefined,
    orderBy: { createdAt: "desc" },
    take: options.postingIds ? undefined : (options.limit ?? 10),
    select: {
      id: true,
      postingId: true,
      track: true,
      status: true,
      createdAt: true,
      posting: { select: { title: true, companyName: true } },
      exports: { select: { id: true, format: true, createdAt: true }, orderBy: { createdAt: "desc" } },
    },
  });
  // Newest resume per posting; its files are the newest of each format across that posting's resumes.
  const byPosting = new Map<number, TailoredSummary>();
  const out: TailoredSummary[] = [];
  for (const row of rows) {
    const files = row.exports.map((entry) => ({ id: entry.id, format: entry.format, createdAt: entry.createdAt.toISOString() }));
    const existing = options.postingIds ? byPosting.get(row.postingId) : undefined;
    if (existing) {
      for (const file of files) if (!existing.exports.some((entry) => entry.format === file.format)) existing.exports.push(file);
      continue;
    }
    const summary: TailoredSummary = {
      id: row.id,
      postingId: row.postingId,
      postingTitle: row.posting.title,
      companyName: row.posting.companyName,
      track: row.track,
      status: row.status,
      createdAt: row.createdAt.toISOString(),
      exports: files.filter((file, index) => files.findIndex((entry) => entry.format === file.format) === index),
    };
    byPosting.set(row.postingId, summary);
    out.push(summary);
  }
  return out;
}
