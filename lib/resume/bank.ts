/**
 * The experience bank: reading it, and the per-bullet edits the /resume page
 * makes (approve, retire, tracks, metric note, skill tags).
 */
import type { PrismaClient } from "@prisma/client";

import { ensureSeedSkills, findSkill } from "./skills";
import type { BulletStatusValue, ResumeBank, TrackValue } from "./types";

type BankClient = Pick<
  PrismaClient,
  "candidateProfile" | "employer" | "education" | "certification" | "skill" | "bullet" | "bulletSkill"
>;

/** Most recent first; a current role (null end) sorts before ended ones. */
function roleOrder(a: { startDate: string; endDate: string | null }, b: { startDate: string; endDate: string | null }): number {
  const endA = a.endDate ?? "9999";
  const endB = b.endDate ?? "9999";
  if (endA !== endB) return endB.localeCompare(endA);
  return b.startDate.localeCompare(a.startDate);
}

export async function getBank(client: BankClient): Promise<ResumeBank> {
  await ensureSeedSkills(client);
  const [profile, employers, education, certifications, skills, statusCounts] = await Promise.all([
    client.candidateProfile.findFirst({ orderBy: { id: "asc" } }),
    client.employer.findMany({
      include: {
        roles: {
          include: {
            bullets: {
              orderBy: [{ position: "asc" }, { id: "asc" }],
              include: {
                skills: { include: { skill: { select: { id: true, name: true } } } },
                sources: { include: { document: { select: { id: true, filename: true } } }, orderBy: { id: "asc" } },
              },
            },
          },
        },
      },
    }),
    client.education.findMany({ orderBy: [{ endDate: "desc" }, { id: "asc" }] }),
    client.certification.findMany({ orderBy: [{ date: "desc" }, { id: "asc" }] }),
    client.skill.findMany({ orderBy: { name: "asc" }, include: { _count: { select: { bullets: true } } } }),
    client.bullet.groupBy({ by: ["status"], _count: { _all: true } }),
  ]);

  const counts: Record<BulletStatusValue, number> = { draft: 0, approved: 0, retired: 0 };
  for (const row of statusCounts) counts[row.status] = row._count._all;

  const bankEmployers = employers
    .map((employer) => ({
      id: employer.id,
      name: employer.name,
      roles: employer.roles.sort(roleOrder).map((role) => ({
        id: role.id,
        title: role.title,
        location: role.location,
        startDate: role.startDate,
        endDate: role.endDate,
        bullets: role.bullets.map((bullet) => ({
          id: bullet.id,
          text: bullet.text,
          status: bullet.status,
          tracks: bullet.tracks,
          metricNote: bullet.metricNote,
          skills: bullet.skills
            .map((tag) => ({ id: tag.skill.id, name: tag.skill.name, origin: tag.origin }))
            .sort((x, y) => x.name.localeCompare(y.name)),
          sources: bullet.sources.map((source) => ({
            documentId: source.document.id,
            filename: source.document.filename,
            originalText: source.originalText,
          })),
        })),
      })),
    }))
    .filter((employer) => employer.roles.length > 0)
    .sort((a, b) => roleOrder(a.roles[0], b.roles[0]));

  return {
    profile: profile
      ? { id: profile.id, name: profile.name, email: profile.email, phone: profile.phone, location: profile.location, links: profile.links }
      : null,
    employers: bankEmployers,
    education: education.map(({ id, institution, studyType, area, startDate, endDate }) => ({
      id,
      institution,
      studyType,
      area,
      startDate,
      endDate,
    })),
    certifications: certifications.map(({ id, name, issuer, date }) => ({ id, name, issuer, date })),
    skills: skills.map((skill) => ({
      id: skill.id,
      name: skill.name,
      aliases: skill.aliases,
      category: skill.category,
      bulletCount: skill._count.bullets,
    })),
    counts,
  };
}

export interface BulletPatch {
  status?: BulletStatusValue;
  tracks?: TrackValue[];
  metricNote?: string | null;
  addSkill?: { name: string; origin: "ollama" | "manual" };
  removeSkillId?: number;
}

const STATUSES: BulletStatusValue[] = ["draft", "approved", "retired"];
const TRACK_VALUES: TrackValue[] = ["swe", "appsec"];

export function parseBulletPatch(body: unknown): BulletPatch | { error: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "Body must be a JSON object" };
  const input = body as Record<string, unknown>;
  const patch: BulletPatch = {};

  if (input.status !== undefined) {
    if (!STATUSES.includes(input.status as BulletStatusValue)) return { error: "status must be draft, approved or retired" };
    patch.status = input.status as BulletStatusValue;
  }
  if (input.tracks !== undefined) {
    if (!Array.isArray(input.tracks) || !input.tracks.every((track) => TRACK_VALUES.includes(track as TrackValue))) {
      return { error: "tracks must be a list of swe and/or appsec" };
    }
    patch.tracks = Array.from(new Set(input.tracks as TrackValue[]));
  }
  if (input.metricNote !== undefined) {
    if (input.metricNote !== null && typeof input.metricNote !== "string") return { error: "metricNote must be text" };
    const note = typeof input.metricNote === "string" ? input.metricNote.trim() : "";
    if (note.length > 1000) return { error: "metricNote is too long (1000 characters max)" };
    patch.metricNote = note || null;
  }
  if (input.addSkill !== undefined) {
    const skill = input.addSkill as Record<string, unknown> | null;
    const name = typeof skill?.name === "string" ? skill.name.replace(/\s+/g, " ").trim() : "";
    if (name.length < 1 || name.length > 60 || /[<>{}]/.test(name)) return { error: "addSkill.name must be 1-60 characters" };
    const origin = skill?.origin === "ollama" ? "ollama" : "manual";
    patch.addSkill = { name, origin };
  }
  if (input.removeSkillId !== undefined) {
    if (!Number.isInteger(input.removeSkillId) || (input.removeSkillId as number) <= 0) return { error: "removeSkillId must be a skill ID" };
    patch.removeSkillId = input.removeSkillId as number;
  }
  if (Object.keys(patch).length === 0) return { error: "Nothing to change" };
  return patch;
}

/** Applies a patch to one bullet. Returns null when the bullet doesn't exist. */
export async function updateBullet(client: BankClient, id: number, patch: BulletPatch) {
  const existing = await client.bullet.findUnique({ where: { id }, select: { id: true } });
  if (!existing) return null;

  if (patch.addSkill) {
    await ensureSeedSkills(client);
    const skills = await client.skill.findMany({ select: { id: true, name: true, aliases: true } });
    const skill =
      findSkill(patch.addSkill.name, skills) ??
      (await client.skill.create({ data: { name: patch.addSkill.name }, select: { id: true, name: true, aliases: true } }));
    await client.bulletSkill.createMany({
      data: [{ bulletId: id, skillId: skill.id, origin: patch.addSkill.origin }],
      skipDuplicates: true,
    });
  }
  if (patch.removeSkillId) {
    await client.bulletSkill.deleteMany({ where: { bulletId: id, skillId: patch.removeSkillId } });
  }

  return client.bullet.update({
    where: { id },
    data: {
      ...(patch.status ? { status: patch.status } : {}),
      ...(patch.tracks ? { tracks: patch.tracks } : {}),
      ...(patch.metricNote !== undefined ? { metricNote: patch.metricNote } : {}),
    },
    include: { skills: { include: { skill: { select: { id: true, name: true } } } } },
  });
}
