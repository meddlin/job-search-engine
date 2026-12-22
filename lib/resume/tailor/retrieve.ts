/**
 * Loads the experience bank as plain facts and finds candidate bullets for
 * each requirement: shared skill tags first, then Postgres full-text search,
 * then pg_trgm word similarity when full-text search finds nothing.
 * Only approved bullets on the requested track (or on no track) qualify.
 */
import { Prisma, type PrismaClient } from "@prisma/client";

import { ensureSeedSkills, matchSkills, containsTerm, findSkill, type SkillLike } from "../skills";
import type { TrackValue } from "../types";
import type { BankBulletFact } from "./verify";

export interface RoleFact {
  id: number;
  employer: string;
  title: string;
  location: string | null;
  startDate: string;
  endDate: string | null;
}

export interface BulletFact extends BankBulletFact {
  tracks: TrackValue[];
  position: number;
}

export interface SkillFact extends SkillLike {
  id: number;
  category: string | null;
}

export interface TailorBank {
  roles: Map<number, RoleFact>;
  /** Every bullet, any status: the verifier must be able to say "not approved". */
  bullets: Map<number, BulletFact>;
  skills: SkillFact[];
  profile: { name: string; email: string | null; phone: string | null; location: string | null; links: string[] } | null;
  education: Array<{ institution: string; studyType: string | null; area: string | null; startDate: string | null; endDate: string | null }>;
  certifications: Array<{ name: string; issuer: string | null; date: string | null }>;
}

type BankClient = Pick<PrismaClient, "role" | "bullet" | "skill" | "candidateProfile" | "education" | "certification">;

export async function loadTailorBank(client: BankClient): Promise<TailorBank> {
  await ensureSeedSkills(client);
  const [roles, bullets, skills, profile, education, certifications] = await Promise.all([
    client.role.findMany({ include: { employer: { select: { name: true } } } }),
    client.bullet.findMany({ include: { skills: { include: { skill: { select: { name: true } } } } } }),
    client.skill.findMany({ select: { id: true, name: true, aliases: true, category: true } }),
    client.candidateProfile.findFirst({ orderBy: { id: "asc" } }),
    client.education.findMany({ orderBy: [{ endDate: "desc" }, { id: "asc" }] }),
    client.certification.findMany({ orderBy: [{ date: "desc" }, { id: "asc" }] }),
  ]);
  return {
    roles: new Map(
      roles.map((role) => [
        role.id,
        { id: role.id, employer: role.employer.name, title: role.title, location: role.location, startDate: role.startDate, endDate: role.endDate },
      ]),
    ),
    bullets: new Map(
      bullets.map((bullet) => [
        bullet.id,
        {
          id: bullet.id,
          roleId: bullet.roleId,
          text: bullet.text,
          status: bullet.status,
          tracks: bullet.tracks,
          position: bullet.position,
          skills: bullet.skills.map((tag) => tag.skill.name),
        },
      ]),
    ),
    skills,
    profile: profile ? { name: profile.name, email: profile.email, phone: profile.phone, location: profile.location, links: profile.links } : null,
    education: education.map(({ institution, studyType, area, startDate, endDate }) => ({ institution, studyType, area, startDate, endDate })),
    certifications: certifications.map(({ name, issuer, date }) => ({ name, issuer, date })),
  };
}

/** Approved bullets on the track. A bullet tagged with no track counts for both. */
export function eligibleBullets(bank: TailorBank, track: TrackValue): BulletFact[] {
  return Array.from(bank.bullets.values()).filter(
    (bullet) => bullet.status === "approved" && bank.roles.has(bullet.roleId) && (bullet.tracks.length === 0 || bullet.tracks.includes(track)),
  );
}

/** Most recent first; a current role (no end date) sorts before ended ones. */
export function roleRecencyOrder(a: { startDate: string; endDate: string | null }, b: { startDate: string; endDate: string | null }): number {
  const endA = a.endDate ?? "9999";
  const endB = b.endDate ?? "9999";
  if (endA !== endB) return endB.localeCompare(endA);
  return b.startDate.localeCompare(a.startDate);
}

// ---------------------------------------------------------------------------
// Retrieval
// ---------------------------------------------------------------------------

export interface RequirementInput {
  id: number;
  text: string;
  skills: string[];
}

export type RetrievalVia = "skill" | "fts" | "trigram";

export interface RetrievalHit {
  bulletId: number;
  requirementId: number;
  via: RetrievalVia;
  /** 0..1, comparable across methods. */
  score: number;
}

export interface TextSearch {
  /** Postgres full-text search over the given bullets, best first. */
  fullText(query: string, bulletIds: number[], limit: number): Promise<Array<{ id: number; rank: number }>>;
  /** pg_trgm word similarity over the given bullets, best first. */
  trigram(query: string, bulletIds: number[], limit: number): Promise<Array<{ id: number; score: number }>>;
}

const STOP_WORDS = new Set([
  "and", "the", "for", "with", "you", "your", "our", "are", "will", "have", "has", "that", "this", "from", "into", "who",
  "experience", "years", "year", "strong", "ability", "knowledge", "understanding", "work", "working", "using", "such",
  "including", "plus", "preferred", "required", "must", "least", "more", "other", "across", "within", "able", "etc",
]);

/**
 * An OR query of the requirement's significant words for `to_tsquery`. Words
 * are reduced to letters and digits, so no tsquery operator can get in.
 */
export function tsQueryFor(text: string): string {
  const terms = Array.from(text.toLowerCase().matchAll(/[a-z0-9]+/g), (match) => match[0]).filter(
    (word) => word.length >= 3 && !STOP_WORDS.has(word),
  );
  return Array.from(new Set(terms)).slice(0, 24).join(" | ");
}

/** Full-text and trigram search through Prisma's parameterized raw queries. */
export function prismaTextSearch(client: Pick<PrismaClient, "$queryRaw">): TextSearch {
  return {
    async fullText(query, bulletIds, limit) {
      const tsquery = tsQueryFor(query);
      if (!tsquery || bulletIds.length === 0) return [];
      const rows = await client.$queryRaw<Array<{ id: number; rank: number }>>(Prisma.sql`
        SELECT b.id, ts_rank(to_tsvector('english', b.text), q) AS rank
        FROM bullets b, to_tsquery('english', ${tsquery}) q
        WHERE b.id = ANY(${bulletIds}::int[]) AND to_tsvector('english', b.text) @@ q
        ORDER BY rank DESC, b.id ASC
        LIMIT ${limit}`);
      return rows.map((row) => ({ id: Number(row.id), rank: Number(row.rank) }));
    },
    async trigram(query, bulletIds, limit) {
      if (!query.trim() || bulletIds.length === 0) return [];
      const rows = await client.$queryRaw<Array<{ id: number; score: number }>>(Prisma.sql`
        SELECT b.id, word_similarity(${query}, b.text) AS score
        FROM bullets b
        WHERE b.id = ANY(${bulletIds}::int[]) AND word_similarity(${query}, b.text) >= 0.3
        ORDER BY score DESC, b.id ASC
        LIMIT ${limit}`);
      return rows.map((row) => ({ id: Number(row.id), score: Number(row.score) }));
    },
  };
}

/** Lowercased canonical skills a bullet shows: its tags plus alias-table matches in its text. */
export function bulletSkillSet(bullet: { text: string; skills: string[] }, skills: SkillLike[]): Set<string> {
  const out = new Set<string>();
  for (const tag of bullet.skills) out.add((findSkill(tag, skills)?.name ?? tag).toLowerCase());
  for (const skill of matchSkills(bullet.text, skills)) out.add(skill.name.toLowerCase());
  return out;
}

/** The requirement skills a bullet shows, by tag, alias or literal term. */
export function sharedSkills(requirementSkills: string[], bullet: { text: string; skills: string[] }, skills: SkillLike[]): string[] {
  const shown = bulletSkillSet(bullet, skills);
  return requirementSkills.filter((name) => shown.has((findSkill(name, skills)?.name ?? name).toLowerCase()) || containsTerm(bullet.text, name));
}

const FTS_LIMIT = 8;
const TRIGRAM_LIMIT = 5;

/**
 * Candidate bullets per requirement, with the method that found them. A
 * failing search (e.g. pg_trgm not installed) is reported, not fatal: skill
 * tags still work.
 */
export async function retrieveCandidates(
  requirements: RequirementInput[],
  bullets: BulletFact[],
  skills: SkillLike[],
  search: TextSearch,
  warn: (message: string) => void = () => {},
): Promise<RetrievalHit[]> {
  const warned = new Set<string>();
  const safely = async <T,>(kind: string, run: () => Promise<T[]>): Promise<T[]> => {
    try {
      return await run();
    } catch (error) {
      if (!warned.has(kind)) {
        warned.add(kind);
        warn(`${kind} search failed (${error instanceof Error ? error.message.split("\n")[0] : String(error)}); skill tags were still used.`);
      }
      return [];
    }
  };
  const ids = bullets.map((bullet) => bullet.id);
  const hits = new Map<string, RetrievalHit>();
  const keep = (raw: RetrievalHit) => {
    const hit = { ...raw, score: Math.round(raw.score * 1000) / 1000 };
    const key = `${hit.requirementId}:${hit.bulletId}`;
    const existing = hits.get(key);
    if (!existing || existing.score < hit.score) hits.set(key, hit);
  };

  for (const requirement of requirements) {
    if (requirement.skills.length > 0) {
      for (const bullet of bullets) {
        const shared = sharedSkills(requirement.skills, bullet, skills);
        if (shared.length > 0) {
          keep({ bulletId: bullet.id, requirementId: requirement.id, via: "skill", score: Math.min(1, 0.7 + 0.15 * (shared.length - 1)) });
        }
      }
    }
    const fts = await safely("Full-text", () => search.fullText(requirement.text, ids, FTS_LIMIT));
    const top = fts[0]?.rank ?? 0;
    for (const row of fts) {
      keep({ bulletId: row.id, requirementId: requirement.id, via: "fts", score: top > 0 ? 0.35 + 0.3 * (row.rank / top) : 0.35 });
    }
    if (fts.length === 0) {
      for (const row of await safely("Trigram", () => search.trigram(requirement.text, ids, TRIGRAM_LIMIT))) {
        keep({ bulletId: row.id, requirementId: requirement.id, via: "trigram", score: Math.min(0.6, row.score) });
      }
    }
  }
  return Array.from(hits.values());
}
