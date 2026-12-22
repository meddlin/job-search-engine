/**
 * The candidate side of the screening prompt, built deterministically from
 * the experience bank: approved bullets only (docs/research §5.1), chosen for
 * the posting's track(s). No model is involved.
 */
import type { PrismaClient } from "@prisma/client";

import type { TrackValue } from "@/lib/resume/types";

import type { CandidateSource } from "./types";

export const CANDIDATE_LIMITS = {
  bullets: 24,
  bulletsPerRole: 6,
  bulletChars: 300,
  skills: 30,
  /** The summary as a whole; keeps the prompt prefix small and stable. */
  chars: 4500,
} as const;

/** An approved bullet with the role facts it belongs to. */
export interface BankBullet {
  id: number;
  text: string;
  tracks: TrackValue[];
  position: number;
  roleId: number;
  roleTitle: string;
  employerName: string;
  startDate: string;
  endDate: string | null;
  skills: string[];
}

/** A role held, used when no bullet is approved yet. */
export interface RoleFact {
  id: number;
  title: string;
  employerName: string;
  startDate: string;
  endDate: string | null;
}

/** What the search profiles say about the roles being looked for. */
export interface TargetProfile {
  key: string;
  name: string;
  remoteTypes: string[];
  countries: string[];
}

export interface CandidateBank {
  bullets: BankBullet[];
  roles: RoleFact[];
}

export interface CandidateSummary {
  text: string;
  source: CandidateSource;
  bulletIds: number[];
}

const RESUME_TRACKS: TrackValue[] = ["swe", "appsec"];

/**
 * The resume tracks a posting belongs to, from the profiles it matched.
 * The default profiles are keyed `swe` and `appsec`; a posting matched only
 * by a custom profile uses both tracks.
 */
export function postingTracks(matchedProfiles: string[]): TrackValue[] {
  const tracks = RESUME_TRACKS.filter((track) => matchedProfiles.includes(track));
  return tracks.length > 0 ? tracks : [...RESUME_TRACKS];
}

/** Most recent first; a current role (no end date) before ended ones. */
function recency(a: { startDate: string; endDate: string | null }, b: { startDate: string; endDate: string | null }): number {
  const endA = a.endDate ?? "9999";
  const endB = b.endDate ?? "9999";
  if (endA !== endB) return endB.localeCompare(endA);
  return b.startDate.localeCompare(a.startDate);
}

function dates(role: { startDate: string; endDate: string | null }): string {
  return `${role.startDate} to ${role.endDate ?? "present"}`;
}

function cut(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

const REMOTE_WORDS: Record<string, string> = { remote: "remote", hybrid: "hybrid", onsite: "onsite" };

function targetLines(targets: TargetProfile[]): string[] {
  const names = [...new Set(targets.map((target) => target.name))];
  const lines = [`Target roles: ${names.length ? names.join("; ") : "Senior Software Engineer; Application Security Engineer"}`];
  const arrangements = [...new Set(targets.flatMap((target) => target.remoteTypes))]
    .map((type) => REMOTE_WORDS[type])
    .filter(Boolean);
  const countries = [...new Set(targets.flatMap((target) => target.countries))];
  const wants = [
    arrangements.length ? `work arrangement ${arrangements.join(" or ")}` : null,
    countries.length ? `country ${countries.join(" or ")}` : null,
  ].filter(Boolean);
  if (wants.length) lines.push(`Wants: ${wants.join("; ")}`);
  return lines;
}

/** Chooses bullets: per role (most recent role first) in bank order, capped per role and overall. */
function selectBullets(bullets: BankBullet[]): BankBullet[] {
  const byRole = new Map<number, BankBullet[]>();
  for (const bullet of bullets) {
    const list = byRole.get(bullet.roleId) ?? [];
    list.push(bullet);
    byRole.set(bullet.roleId, list);
  }
  const roles = [...byRole.values()]
    .map((list) => list.sort((a, b) => a.position - b.position || a.id - b.id))
    .sort((a, b) => recency(a[0], b[0]));
  const chosen: BankBullet[] = [];
  for (const list of roles) {
    for (const bullet of list.slice(0, CANDIDATE_LIMITS.bulletsPerRole)) {
      if (chosen.length >= CANDIDATE_LIMITS.bullets) return chosen;
      chosen.push(bullet);
    }
  }
  return chosen;
}

/**
 * Builds the candidate summary for a posting's tracks. Falls back, in order,
 * to all approved bullets (none tagged for these tracks), to the roles held
 * (no bullet approved yet), and to the target roles alone (empty bank).
 * Bullets with no track tag count for every track.
 */
export function buildCandidateSummary(bank: CandidateBank, tracks: TrackValue[], targets: TargetProfile[]): CandidateSummary {
  const header = targetLines(targets);
  const forTracks = bank.bullets.filter(
    (bullet) => bullet.tracks.length === 0 || bullet.tracks.some((track) => tracks.includes(track)),
  );
  const pool = forTracks.length > 0 ? forTracks : bank.bullets;
  const source: CandidateSource | null = forTracks.length > 0 ? "track_bullets" : bank.bullets.length > 0 ? "all_bullets" : null;

  if (source) {
    const chosen = selectBullets(pool);
    const lines = [...header, "Experience (approved resume bullets, most recent role first):"];
    let currentRole = -1;
    let length = lines.join("\n").length;
    const used: BankBullet[] = [];
    for (const bullet of chosen) {
      const roleLine = bullet.roleId !== currentRole ? `${bullet.employerName}, ${bullet.roleTitle} (${dates(bullet)})` : null;
      const bulletLine = `- ${cut(bullet.text, CANDIDATE_LIMITS.bulletChars)}`;
      const added = (roleLine ? roleLine.length + 1 : 0) + bulletLine.length + 1;
      if (length + added > CANDIDATE_LIMITS.chars) break;
      if (roleLine) {
        lines.push(roleLine);
        currentRole = bullet.roleId;
      }
      lines.push(bulletLine);
      length += added;
      used.push(bullet);
    }
    const skillCounts = new Map<string, number>();
    for (const bullet of used) for (const skill of bullet.skills) skillCounts.set(skill, (skillCounts.get(skill) ?? 0) + 1);
    const skills = [...skillCounts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, CANDIDATE_LIMITS.skills)
      .map(([name]) => name);
    if (skills.length) lines.push(`Skills shown in these bullets: ${skills.join(", ")}`);
    return { text: lines.join("\n"), source, bulletIds: used.map((bullet) => bullet.id) };
  }

  if (bank.roles.length > 0) {
    const roles = [...bank.roles].sort(recency).slice(0, 10);
    return {
      text: [
        ...header,
        "No resume bullets are approved yet. Roles held (most recent first):",
        ...roles.map((role) => `- ${role.title}, ${role.employerName} (${dates(role)})`),
        "Judge level and track from these titles; treat specific skills as unknown and mark requirements you cannot judge as partial.",
      ].join("\n"),
      source: "roles",
      bulletIds: [],
    };
  }

  return {
    text: [
      ...header,
      "No experience is on file yet. Judge only level, track, location and dealbreakers; mark requirements you cannot judge as partial.",
    ].join("\n"),
    source: "profiles",
    bulletIds: [],
  };
}

type BankClient = Pick<PrismaClient, "bullet" | "role">;

/** Approved bullets with their role facts and skill names, plus every role. */
export async function loadCandidateBank(client: BankClient): Promise<CandidateBank> {
  const [bullets, roles] = await Promise.all([
    client.bullet.findMany({
      where: { status: "approved" },
      include: {
        role: { include: { employer: { select: { name: true } } } },
        skills: { include: { skill: { select: { name: true } } } },
      },
      orderBy: [{ position: "asc" }, { id: "asc" }],
    }),
    client.role.findMany({ include: { employer: { select: { name: true } } } }),
  ]);
  return {
    bullets: bullets.map((bullet) => ({
      id: bullet.id,
      text: bullet.text,
      tracks: bullet.tracks,
      position: bullet.position,
      roleId: bullet.roleId,
      roleTitle: bullet.role.title,
      employerName: bullet.role.employer.name,
      startDate: bullet.role.startDate,
      endDate: bullet.role.endDate,
      skills: bullet.skills.map((tag) => tag.skill.name),
    })),
    roles: roles.map((role) => ({
      id: role.id,
      title: role.title,
      employerName: role.employer.name,
      startDate: role.startDate,
      endDate: role.endDate,
    })),
  };
}
