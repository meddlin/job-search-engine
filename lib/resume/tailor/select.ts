/**
 * Picks which approved bullets go on the resume. Code decides, not the
 * model: per-role caps, a page budget in estimated lines, a recency weight,
 * and coverage in order (every required item first, then preferred, then
 * responsibilities, then each role's best bullet, then the most valuable rest).
 */
import { roleRecencyOrder, type BulletFact, type RoleFact } from "./retrieve";
import type { RelevanceMap } from "./score";
import type { RequirementKindValue, WeightSourceValue } from "./types";

export interface SelectionOptions {
  /** Estimated rendered lines for bullets: about one page with four roles. */
  lineBudget: number;
  charsPerLine: number;
  /** Bullet caps by role recency: most recent role first. */
  roleCaps: number[];
  /** Cap for roles past the end of `roleCaps`. */
  defaultCap: number;
  /** Relevance at or above this counts as evidence for a requirement. */
  threshold: number;
  /** Fill with the best remaining bullets until this share of the budget is used. */
  minFill: number;
}

export const DEFAULT_SELECTION: SelectionOptions = {
  lineBudget: 30,
  charsPerLine: 95,
  roleCaps: [6, 5, 4, 3],
  defaultCap: 2,
  threshold: 0.5,
  minFill: 0.6,
};

export interface SelectionRequirement {
  id: number;
  kind: RequirementKindValue;
  weightSource: WeightSourceValue;
  position: number;
}

export interface SelectedBullet {
  bulletId: number;
  roleId: number;
  value: number;
  /** Requirement IDs this bullet is evidence for. */
  covers: number[];
  reason: "required" | "preferred" | "responsibility" | "role_minimum" | "fill";
}

export interface SelectionResult {
  /** Grouped by role (most recent first), best bullet first within a role. */
  selected: SelectedBullet[];
  linesUsed: number;
  lineBudget: number;
  /** Requirements with evidence in the bank that didn't fit the caps or budget. */
  skippedForBudget: number;
}

const KIND_WEIGHT: Record<RequirementKindValue, number> = { required: 3, preferred: 1, responsibility: 1.5 };
const SOURCE_WEIGHT: Record<WeightSourceValue, number> = { jd_wording: 1, jd_structure: 1, inferred: 0.7 };

export function estimateLines(text: string, charsPerLine: number): number {
  return Math.max(1, Math.ceil(text.length / charsPerLine));
}

export function selectBullets(
  roles: RoleFact[],
  bullets: BulletFact[],
  requirements: SelectionRequirement[],
  relevance: RelevanceMap,
  options: SelectionOptions = DEFAULT_SELECTION,
): SelectionResult {
  const orderedRoles = roles.filter((role) => bullets.some((bullet) => bullet.roleId === role.id)).sort(roleRecencyOrder);
  const rank = new Map(orderedRoles.map((role, index) => [role.id, index]));
  const recency = (roleId: number) => 1 / (1 + 0.25 * (rank.get(roleId) ?? orderedRoles.length));
  const cap = (roleId: number) => options.roleCaps[rank.get(roleId) ?? Number.MAX_SAFE_INTEGER] ?? options.defaultCap;
  const requirementById = new Map(requirements.map((requirement) => [requirement.id, requirement]));

  const relevant = (bulletId: number, requirementId: number) => (relevance.get(bulletId)?.get(requirementId) ?? 0) >= options.threshold;
  const coversOf = (bulletId: number) =>
    Array.from(relevance.get(bulletId)?.entries() ?? [])
      .filter(([requirementId, value]) => value >= options.threshold && requirementById.has(requirementId))
      .map(([requirementId]) => requirementId)
      .sort((a, b) => a - b);
  const value = (bullet: BulletFact) => {
    let sum = 0.1;
    for (const requirementId of coversOf(bullet.id)) {
      const requirement = requirementById.get(requirementId)!;
      sum += (relevance.get(bullet.id)?.get(requirementId) ?? 0) * KIND_WEIGHT[requirement.kind] * SOURCE_WEIGHT[requirement.weightSource];
    }
    return Math.round(sum * recency(bullet.roleId) * 1000) / 1000;
  };

  const eligible = bullets.filter((bullet) => rank.has(bullet.roleId));
  const values = new Map(eligible.map((bullet) => [bullet.id, value(bullet)]));
  const byValue = (a: BulletFact, b: BulletFact) => values.get(b.id)! - values.get(a.id)! || a.position - b.position || a.id - b.id;

  const chosen = new Map<number, SelectedBullet>();
  const perRole = new Map<number, number>();
  let linesUsed = 0;
  let skippedForBudget = 0;

  const canAdd = (bullet: BulletFact) =>
    !chosen.has(bullet.id) &&
    (perRole.get(bullet.roleId) ?? 0) < cap(bullet.roleId) &&
    linesUsed + estimateLines(bullet.text, options.charsPerLine) <= options.lineBudget;
  const add = (bullet: BulletFact, reason: SelectedBullet["reason"]) => {
    chosen.set(bullet.id, { bulletId: bullet.id, roleId: bullet.roleId, value: values.get(bullet.id)!, covers: coversOf(bullet.id), reason });
    perRole.set(bullet.roleId, (perRole.get(bullet.roleId) ?? 0) + 1);
    linesUsed += estimateLines(bullet.text, options.charsPerLine);
  };
  const covered = (requirementId: number) => Array.from(chosen.values()).some((pick) => pick.covers.includes(requirementId));

  // Coverage passes: required, then preferred, then responsibilities.
  for (const kind of ["required", "preferred", "responsibility"] as const) {
    const pending = requirements.filter((requirement) => requirement.kind === kind).sort((a, b) => a.position - b.position);
    for (const requirement of pending) {
      if (covered(requirement.id)) continue;
      const evidence = eligible
        .filter((bullet) => relevant(bullet.id, requirement.id))
        .sort(
          (a, b) =>
            (relevance.get(b.id)!.get(requirement.id)! * recency(b.roleId)) - (relevance.get(a.id)!.get(requirement.id)! * recency(a.roleId)) ||
            byValue(a, b),
        );
      if (evidence.length === 0) continue;
      const pick = evidence.find(canAdd);
      if (pick) add(pick, kind);
      else skippedForBudget += 1;
    }
  }

  // Every role gets its best bullet, most recent roles first.
  for (const role of orderedRoles) {
    if ((perRole.get(role.id) ?? 0) > 0) continue;
    const pick = eligible.filter((bullet) => bullet.roleId === role.id).sort(byValue).find(canAdd);
    if (pick) add(pick, "role_minimum");
  }

  // Then the most valuable bullets that are evidence for something, and, if
  // the page is still thin, the best of the rest.
  for (const bullet of eligible.filter((candidate) => coversOf(candidate.id).length > 0).sort(byValue)) {
    if (canAdd(bullet)) add(bullet, "fill");
  }
  for (const bullet of [...eligible].sort(byValue)) {
    if (linesUsed >= options.lineBudget * options.minFill) break;
    if (canAdd(bullet)) add(bullet, "fill");
  }

  const selected = Array.from(chosen.values()).sort(
    (a, b) =>
      (rank.get(a.roleId)! - rank.get(b.roleId)!) ||
      b.value - a.value ||
      (eligible.find((bullet) => bullet.id === a.bulletId)!.position - eligible.find((bullet) => bullet.id === b.bulletId)!.position) ||
      a.bulletId - b.bulletId,
  );
  return { selected, linesUsed, lineBudget: options.lineBudget, skippedForBudget };
}
