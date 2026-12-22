/**
 * Coverage report per requirement:
 * - covered: a bullet the draft cites proves it;
 * - injectable: an approved bank bullet on this track proves it, but the
 *   draft doesn't use it (you choose whether to add it);
 * - gap: nothing in the bank proves it. Gaps are never filled by a model;
 *   the page says "if true, add a bullet to your bank".
 *
 * "Proves" means a shared skill (tag, alias or literal term) or a relevance
 * score at or above the threshold, always tied to a bullet ID.
 */
import type { SkillLike } from "../skills";
import { sharedSkills, type BulletFact } from "./retrieve";
import type { RelevanceMap } from "./score";
import type { CoverageItem, CoverageReport, RequirementKindValue, WeightSourceValue } from "./types";

/** Model relevance of 7/10 or more counts as proof; 5 means "related but indirect" in the scoring prompt. */
export const COVERAGE_THRESHOLD = 0.7;
const MAX_INJECTABLE = 3;

export interface CoverageRequirement {
  id: number;
  kind: RequirementKindValue;
  text: string;
  weightSource: WeightSourceValue;
  skills: string[];
  position: number;
}

const GENERIC_WORDS = new Set([
  "experience", "experienced", "strong", "ability", "knowledge", "understanding", "familiarity", "work", "working", "with",
  "such", "including", "years", "team", "teams", "using", "used", "skills", "demonstrated", "track", "record", "other",
  "more", "into", "from", "your", "their", "that", "this", "will", "have", "been", "across", "within", "about", "able",
  "well", "good", "great", "level", "plus", "preferred", "required", "build", "built", "building",
]);

/** Lowercased content words of 4+ letters with a crude suffix strip, so "reviewed" and "review" meet. */
function contentStems(text: string): Set<string> {
  const out = new Set<string>();
  for (const match of text.toLowerCase().matchAll(/[a-z][a-z0-9]{3,}/g)) {
    const word = match[0];
    if (GENERIC_WORDS.has(word)) continue;
    out.add(word.replace(/(?:ing|ed|es|s|ly)$/, ""));
  }
  return out;
}

/**
 * A model score alone is not proof: the bullet must also share a content word
 * with the requirement. This keeps a generous score ("TLS configuration" for
 * "package managers") from marking a requirement covered.
 */
export function sharesContent(requirementText: string, bulletText: string): boolean {
  const required = contentStems(requirementText);
  for (const stem of contentStems(bulletText)) if (required.has(stem)) return true;
  return false;
}

function proof(
  requirement: CoverageRequirement,
  bullet: BulletFact,
  relevance: RelevanceMap,
  skills: SkillLike[],
): Array<"skill" | "score"> {
  const via: Array<"skill" | "score"> = [];
  if (requirement.skills.length > 0 && sharedSkills(requirement.skills, bullet, skills).length > 0) via.push("skill");
  if ((relevance.get(bullet.id)?.get(requirement.id) ?? 0) >= COVERAGE_THRESHOLD && sharesContent(requirement.text, bullet.text)) via.push("score");
  return via;
}

const KIND_ORDER: Record<RequirementKindValue, number> = { required: 0, preferred: 1, responsibility: 2 };

export function computeCoverage(
  requirements: CoverageRequirement[],
  draftSourceIds: Iterable<number>,
  eligible: BulletFact[],
  relevance: RelevanceMap,
  skills: SkillLike[],
): CoverageReport {
  const inDraft = new Set(draftSourceIds);
  const items: CoverageItem[] = [];
  const ordered = [...requirements].sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.position - b.position);

  for (const requirement of ordered) {
    const base = { requirementId: requirement.id, kind: requirement.kind, text: requirement.text, weightSource: requirement.weightSource };
    const proving = eligible
      .map((bullet) => ({ bullet, via: proof(requirement, bullet, relevance, skills) }))
      .filter((entry) => entry.via.length > 0)
      .sort((a, b) => (relevance.get(b.bullet.id)?.get(requirement.id) ?? 0) - (relevance.get(a.bullet.id)?.get(requirement.id) ?? 0) || a.bullet.id - b.bullet.id);
    const used = proving.filter((entry) => inDraft.has(entry.bullet.id));
    if (used.length > 0) {
      items.push({ ...base, status: "covered", bulletIds: used.map((entry) => entry.bullet.id), via: Array.from(new Set(used.flatMap((entry) => entry.via))) });
      continue;
    }
    if (proving.length > 0) {
      const top = proving.slice(0, MAX_INJECTABLE);
      items.push({ ...base, status: "injectable", bulletIds: top.map((entry) => entry.bullet.id), via: Array.from(new Set(top.flatMap((entry) => entry.via))) });
      continue;
    }
    items.push({ ...base, status: "gap", bulletIds: [], via: [] });
  }

  const counts = { covered: 0, injectable: 0, gap: 0 };
  for (const item of items) counts[item.status] += 1;
  return { items, counts };
}

/** RelevanceMap to and from plain JSON, for storing with the draft. */
export function relevanceToJson(map: RelevanceMap): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {};
  for (const [bulletId, row] of map) {
    out[String(bulletId)] = Object.fromEntries(Array.from(row.entries(), ([requirementId, value]) => [String(requirementId), Math.round(value * 1000) / 1000]));
  }
  return out;
}

export function relevanceFromJson(value: unknown): RelevanceMap {
  const map: RelevanceMap = new Map();
  if (!value || typeof value !== "object") return map;
  for (const [bulletKey, row] of Object.entries(value as Record<string, unknown>)) {
    const bulletId = Number(bulletKey);
    if (!Number.isInteger(bulletId) || !row || typeof row !== "object") continue;
    const inner = new Map<number, number>();
    for (const [requirementKey, score] of Object.entries(row as Record<string, unknown>)) {
      const requirementId = Number(requirementKey);
      if (Number.isInteger(requirementId) && typeof score === "number" && Number.isFinite(score)) inner.set(requirementId, score);
    }
    map.set(bulletId, inner);
  }
  return map;
}
