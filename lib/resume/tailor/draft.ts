/**
 * Turns proposed bullets (from the local model or an imported Claude Code
 * draft) into draft bullets that all pass the verifier. A failing bullet gets
 * one retry with its specific violations when a retry is available; if it
 * still fails, its cited source bullets are used verbatim instead. Nothing
 * that fails the verifier is ever stored as proposed text.
 */
import { collapseWhitespace, stripListMarker } from "../text";
import type { TailorOperationValue, Verification, Violation } from "./types";
import { OPERATIONS } from "./types";
import { inferOperation, MAX_SOURCES, verifyBullet, type BankBulletFact, type CandidateBullet, type VerifyContext } from "./verify";

export interface ProposedBullet {
  roleId: number;
  text: string;
  sourceBulletIds: number[];
  operation?: TailorOperationValue;
  jdTermsUsed?: string[];
}

export interface DraftBullet {
  roleId: number;
  position: number;
  text: string;
  proposedText: string;
  sourceText: string;
  sourceBulletIds: number[];
  operation: TailorOperationValue;
  verification: Verification;
}

export type RetryFn = (proposal: ProposedBullet, violations: Violation[]) => Promise<ProposedBullet | null>;

const MAX_ROLES = 40;
const MAX_BULLETS_PER_ROLE = 30;
const MAX_TERMS = 20;

function asIds(value: unknown): number[] {
  return Array.isArray(value) ? value.map((id) => (typeof id === "string" && /^\d+$/.test(id) ? Number(id) : id)).filter((id): id is number => typeof id === "number") : [];
}

function asOperation(value: unknown): TailorOperationValue | undefined {
  const lower = typeof value === "string" ? value.trim().toLowerCase() : "";
  return OPERATIONS.find((operation) => operation === lower);
}

/**
 * Reads `{ roles: [{ roleId, bullets: [{ text, sourceBulletIds, operation, jdTermsUsed }] }] }`.
 * Any other field (employer, title, dates, location, education) is ignored:
 * those facts always come from the database. Never throws.
 */
export function parseProposals(raw: unknown): { proposals: ProposedBullet[]; warnings: string[] } {
  const warnings: string[] = [];
  const roles = raw && typeof raw === "object" && Array.isArray((raw as { roles?: unknown }).roles) ? (raw as { roles: unknown[] }).roles : null;
  if (!roles) return { proposals: [], warnings: ["The draft has no `roles` list."] };
  const proposals: ProposedBullet[] = [];
  for (const role of roles.slice(0, MAX_ROLES)) {
    const record = role && typeof role === "object" ? (role as Record<string, unknown>) : {};
    const roleId = typeof record.roleId === "string" && /^\d+$/.test(record.roleId) ? Number(record.roleId) : record.roleId;
    if (typeof roleId !== "number" || !Number.isInteger(roleId)) {
      warnings.push("A role without a numeric roleId was ignored.");
      continue;
    }
    const bullets = Array.isArray(record.bullets) ? record.bullets.slice(0, MAX_BULLETS_PER_ROLE) : [];
    for (const bullet of bullets) {
      const item = bullet && typeof bullet === "object" ? (bullet as Record<string, unknown>) : {};
      proposals.push({
        roleId,
        text: typeof item.text === "string" ? item.text : "",
        sourceBulletIds: asIds(item.sourceBulletIds),
        operation: asOperation(item.operation),
        jdTermsUsed: Array.isArray(item.jdTermsUsed) ? item.jdTermsUsed.filter((term): term is string => typeof term === "string").slice(0, MAX_TERMS) : [],
      });
    }
  }
  return { proposals, warnings };
}

function cleanText(text: string): string {
  return stripListMarker(collapseWhitespace(text));
}

export interface AssembleOptions {
  /** The selected bullets in display order; their roles decide role order. */
  selection: Array<{ bulletId: number; roleId: number }>;
  context: VerifyContext;
  retry?: RetryFn;
  /** Re-add selected bullets no proposal cited, verbatim (for model output). */
  appendMissing: boolean;
}

export async function assembleDraft(proposals: ProposedBullet[], options: AssembleOptions): Promise<{ bullets: DraftBullet[]; warnings: string[] }> {
  const { context } = options;
  const warnings: string[] = [];
  const used = new Set<number>();
  const byRole = new Map<number, DraftBullet[]>();
  const roleOrder: number[] = [];
  for (const pick of options.selection) if (!roleOrder.includes(pick.roleId)) roleOrder.push(pick.roleId);

  const push = (bullet: Omit<DraftBullet, "position">) => {
    if (!roleOrder.includes(bullet.roleId)) roleOrder.push(bullet.roleId);
    const list = byRole.get(bullet.roleId) ?? [];
    list.push({ ...bullet, position: 0 });
    byRole.set(bullet.roleId, list);
    for (const id of bullet.sourceBulletIds) used.add(id);
  };

  const sourcesOf = (ids: number[]): BankBulletFact[] => ids.map((id) => context.bullets.get(id)).filter((bullet): bullet is BankBulletFact => Boolean(bullet));

  const check = (proposal: ProposedBullet): { candidate: CandidateBullet; violations: Violation[]; similarity: number } => {
    const text = cleanText(proposal.text);
    const ids = proposal.sourceBulletIds.slice(0, MAX_SOURCES + 1);
    const candidate: CandidateBullet = {
      roleId: proposal.roleId,
      text,
      sourceBulletIds: ids,
      operation: inferOperation(text, sourcesOf(ids), proposal.operation),
      jdTermsUsed: proposal.jdTermsUsed,
    };
    const result = verifyBullet(candidate, context);
    const violations = [...result.violations];
    const reused = ids.filter((id) => used.has(id));
    if (reused.length > 0) {
      violations.push({ rule: "citation", message: `Bullet(s) ${reused.map((id) => `#${id}`).join(", ")} are already used by another bullet.`, terms: reused.map(String) });
    }
    return { candidate, violations, similarity: result.similarity };
  };

  const verbatim = (source: BankBulletFact, extra: Partial<Verification> = {}): Omit<DraftBullet, "position"> => {
    const result = verifyBullet({ roleId: source.roleId, text: source.text, sourceBulletIds: [source.id], operation: "verbatim" }, context);
    return {
      roleId: source.roleId,
      text: source.text,
      proposedText: source.text,
      sourceText: source.text,
      sourceBulletIds: [source.id],
      operation: "verbatim",
      verification: { ok: result.ok, violations: result.violations, similarity: result.similarity, attempts: 0, fallback: false, ...extra },
    };
  };

  for (const proposal of proposals) {
    let attempt = check(proposal);
    let attempts = 1;
    if (attempt.violations.length > 0 && options.retry) {
      const retried = await options.retry({ ...proposal, text: attempt.candidate.text }, attempt.violations).catch(() => null);
      if (retried) {
        attempts = 2;
        const second = check({ ...retried, roleId: proposal.roleId });
        attempt = second;
      }
    }

    if (attempt.violations.length === 0) {
      const sources = sourcesOf(attempt.candidate.sourceBulletIds);
      push({
        roleId: attempt.candidate.roleId,
        text: attempt.candidate.text,
        proposedText: attempt.candidate.text,
        sourceText: sources.map((source) => source.text).join(" "),
        sourceBulletIds: attempt.candidate.sourceBulletIds,
        operation: attempt.candidate.operation,
        verification: { ok: true, violations: [], similarity: attempt.similarity, attempts, fallback: false },
      });
      continue;
    }

    // Fail closed: fall back to the cited sources, verbatim, where they are valid and unused.
    const fallbacks = sourcesOf(attempt.candidate.sourceBulletIds).filter(
      (source) => source.status === "approved" && source.roleId === proposal.roleId && !used.has(source.id),
    );
    if (fallbacks.length === 0) {
      warnings.push(`A proposed bullet for role #${proposal.roleId} failed verification and cites no usable bank bullet, so it was dropped: ${attempt.violations.map((v) => v.message).join(" ")}`);
      continue;
    }
    for (const source of fallbacks) {
      push(verbatim(source, { attempts, fallback: true, rejected: attempt.violations, rejectedText: attempt.candidate.text }));
    }
  }

  if (options.appendMissing) {
    for (const pick of options.selection) {
      if (used.has(pick.bulletId)) continue;
      const source = context.bullets.get(pick.bulletId);
      if (!source) continue;
      warnings.push(`Bullet #${pick.bulletId} was left out of the reworded draft; it is kept verbatim.`);
      push(verbatim(source));
    }
  }

  const bullets: DraftBullet[] = [];
  for (const roleId of roleOrder) {
    (byRole.get(roleId) ?? []).forEach((bullet, index) => bullets.push({ ...bullet, position: index }));
  }
  return { bullets, warnings };
}
