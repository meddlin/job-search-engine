/**
 * Approving an import: the only way content enters the experience bank.
 *
 * The client sends what you saw and edited on the review screen. Provenance
 * is never taken from the client: each bullet's BulletSource text is the
 * matching span of the stored extracted text, found on the server.
 */
import type { Prisma } from "@prisma/client";

import { isAfter, isResumeDate } from "../dates";
import { matchSkills, ensureSeedSkills, findSkill } from "../skills";
import { collapseWhitespace, normalizeForMatch, similarity } from "../text";
import type { ImportApprovalInput, ImportDraft, RoleOption } from "../types";
import { checkBullet } from "./draft";

const SUFFIXES = /\b(?:inc|incorporated|llc|l\.l\.c|ltd|limited|corp|corporation|co|company|gmbh|plc|pbc|lp|llp)\b\.?/g;

/** "Contoso Robotics, Inc." -> "contoso robotics". Used to match employers across imports. */
export function normalizeEmployerName(name: string): string {
  return collapseWhitespace(
    name
      .normalize("NFKC")
      .toLowerCase()
      .replace(/&/g, " and ")
      .replace(SUFFIXES, " ")
      .replace(/[^\p{L}\p{N}]+/gu, " "),
  );
}

function yearOf(date: string | null): number | null {
  return date ? Number(date.slice(0, 4)) : null;
}

/**
 * For each draft role, the existing role that looks like the same job: same
 * employer, a similar title, and overlapping years.
 */
export function suggestRoleTargets(draft: ImportDraft, roles: RoleOption[]): Record<string, number> {
  const suggestions: Record<string, number> = {};
  for (const role of draft.roles) {
    const employer = normalizeEmployerName(role.employer);
    if (!employer) continue;
    let best: { id: number; score: number } | null = null;
    for (const option of roles) {
      if (normalizeEmployerName(option.employer) !== employer) continue;
      const titleScore = similarity(role.title, option.title);
      const draftStart = yearOf(role.start);
      const draftEnd = role.current ? 9999 : yearOf(role.end) ?? draftStart;
      const optionStart = yearOf(option.startDate);
      const optionEnd = option.endDate ? yearOf(option.endDate) : 9999;
      const overlaps =
        draftStart === null || optionStart === null || (draftStart <= (optionEnd ?? 9999) && optionStart <= (draftEnd ?? 9999));
      if (titleScore >= 0.5 && overlaps && (!best || titleScore > best.score)) best = { id: option.id, score: titleScore };
    }
    if (best) suggestions[role.key] = best.id;
  }
  return suggestions;
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

export interface ApprovedBullet {
  text: string;
  originalText: string;
}

export interface ApprovedRole {
  target: "new" | number;
  employer: string;
  title: string;
  location: string | null;
  startDate: string;
  endDate: string | null;
  bullets: ApprovedBullet[];
}

export interface ApprovedImport {
  profile: { name: string; email: string | null; phone: string | null; location: string | null; links: string[] } | null;
  roles: ApprovedRole[];
  education: Array<{ institution: string; studyType: string | null; area: string | null; startDate: string | null; endDate: string | null }>;
  certifications: Array<{ name: string; issuer: string | null; date: string | null }>;
  skills: string[];
}

function str(value: unknown, max: number): string {
  return typeof value === "string" ? collapseWhitespace(value).slice(0, max) : "";
}

function optionalDate(value: unknown, label: string, errors: string[]): string | null {
  const date = str(value, 10);
  if (!date) return null;
  if (!isResumeDate(date)) {
    errors.push(`${label}: “${date}” isn't YYYY or YYYY-MM.`);
    return null;
  }
  return date;
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/**
 * Checks the approval against the stored draft and the document's text.
 * Returns every problem at once so the review screen can show them together.
 */
export function parseApproval(
  body: unknown,
  draft: ImportDraft,
  extractedText: string,
): { ok: true; value: ApprovedImport } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const input = (body && typeof body === "object" ? body : {}) as Partial<Record<keyof ImportApprovalInput, unknown>>;

  const profileInput = (input.profile && typeof input.profile === "object" ? input.profile : {}) as Record<string, unknown>;
  let profile: ApprovedImport["profile"] = null;
  if (profileInput.save === true) {
    const name = str(profileInput.name, 255);
    if (!name) errors.push("Profile: a name is required to save your profile.");
    const email = str(profileInput.email, 255);
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push(`Profile: “${email}” isn't an email address.`);
    const links = list(profileInput.links)
      .map((link) => str(link, 500))
      .filter(Boolean)
      .slice(0, 10);
    profile = {
      name,
      email: email || null,
      phone: str(profileInput.phone, 50) || null,
      location: str(profileInput.location, 255) || null,
      links,
    };
  }

  const draftRoles = new Map(draft.roles.map((role) => [role.key, role]));
  const roles: ApprovedRole[] = [];
  for (const rawRole of list(input.roles)) {
    const role = (rawRole && typeof rawRole === "object" ? rawRole : {}) as Record<string, unknown>;
    if (role.include === false) continue;
    const draftRole = typeof role.key === "string" ? draftRoles.get(role.key) : undefined;
    if (!draftRole) {
      errors.push("A role in the approval doesn't belong to this import.");
      continue;
    }
    const employer = str(role.employer, 255);
    const title = str(role.title, 255);
    const label = `${title || "Untitled role"}${employer ? ` at ${employer}` : ""}`;
    const target = role.target === "new" ? "new" : Number.isInteger(role.target) && (role.target as number) > 0 ? (role.target as number) : null;
    if (target === null) errors.push(`${label}: choose “new role” or an existing role.`);
    if (target === "new" && !employer) errors.push(`${label}: an employer is required.`);
    if (target === "new" && !title) errors.push(`${label}: a job title is required.`);

    // An existing role keeps its own facts, so only a new role's fields are checked.
    const start = str(role.start, 10);
    const current = role.current === true;
    let end: string | null = null;
    if (target === "new") {
      if (!isResumeDate(start)) errors.push(`${label}: the start date must be YYYY or YYYY-MM.`);
      end = current ? null : optionalDate(role.end, `${label} end date`, errors);
      if (!current && !end && !str(role.end, 10)) errors.push(`${label}: enter an end date or tick Current.`);
      if (isResumeDate(start) && end && isAfter(start, end)) errors.push(`${label}: the end date is before the start date.`);
    }

    const draftBullets = new Map(draftRole.bullets.map((bullet) => [bullet.key, bullet]));
    const bullets: ApprovedBullet[] = [];
    for (const rawBullet of list(role.bullets)) {
      const bullet = (rawBullet && typeof rawBullet === "object" ? rawBullet : {}) as Record<string, unknown>;
      if (bullet.include === false) continue;
      const draftBullet = typeof bullet.key === "string" ? draftBullets.get(bullet.key) : undefined;
      if (!draftBullet) {
        errors.push(`${label}: a bullet doesn't belong to this import.`);
        continue;
      }
      const text = str(bullet.text, 2000);
      if (!text) {
        errors.push(`${label}: a bullet is empty; untick it instead.`);
        continue;
      }
      // Provenance: the stored span if the draft found one, else the user's text must be in the resume.
      let originalText = draftBullet.sourceSpan;
      if (!originalText) {
        const recheck = checkBullet(text, extractedText);
        originalText = recheck.sourceSpan;
      }
      if (!originalText) {
        errors.push(`${label}: “${text.slice(0, 80)}${text.length > 80 ? "…" : ""}” isn't in this resume's text, so it can't be imported from it. Untick it.`);
        continue;
      }
      bullets.push({ text, originalText });
    }

    roles.push({
      target: target ?? "new",
      employer,
      title,
      location: str(role.location, 255) || null,
      startDate: start,
      endDate: end,
      bullets,
    });
  }

  const education: ApprovedImport["education"] = [];
  for (const raw of list(input.education)) {
    const entry = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    if (entry.include === false) continue;
    const institution = str(entry.institution, 255);
    if (!institution) {
      errors.push("Education: an institution is required.");
      continue;
    }
    education.push({
      institution,
      studyType: str(entry.studyType, 255) || null,
      area: str(entry.area, 255) || null,
      startDate: optionalDate(entry.start, `${institution} start`, errors),
      endDate: optionalDate(entry.end, `${institution} end`, errors),
    });
  }

  const certifications: ApprovedImport["certifications"] = [];
  for (const raw of list(input.certificates)) {
    const entry = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    if (entry.include === false) continue;
    const name = str(entry.name, 255);
    if (!name) {
      errors.push("Certifications: a name is required.");
      continue;
    }
    certifications.push({
      name,
      issuer: str(entry.issuer, 255) || null,
      date: optionalDate(entry.date, `${name} date`, errors),
    });
  }

  const skills = Array.from(
    new Set(
      list(input.skills)
        .map((skill) => str(skill, 60))
        .filter(Boolean),
    ),
  ).slice(0, 150);

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value: { profile, roles, education, certifications, skills } };
}

// ---------------------------------------------------------------------------
// Writing to the bank
// ---------------------------------------------------------------------------

export class ApprovalConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ApprovalConflictError";
  }
}

export interface ApprovalSummary {
  rolesCreated: number;
  rolesMatched: number;
  bulletsCreated: number;
  sourcesAdded: number;
  skillTags: number;
  education: number;
  certifications: number;
}

type ApprovalTx = Pick<
  Prisma.TransactionClient,
  "resumeDocument" | "candidateProfile" | "employer" | "role" | "bullet" | "bulletSource" | "skill" | "bulletSkill" | "education" | "certification"
>;

const lower = (value: string | null) => (value ?? "").trim().toLowerCase();

/**
 * Writes an approved import in one transaction. New bullets enter as drafts;
 * a bullet whose text already exists in the target role just gains another
 * source. Skills are tagged by the alias table only.
 */
export async function applyApproval(
  client: { $transaction: <T>(run: (tx: ApprovalTx) => Promise<T>, options?: { timeout?: number }) => Promise<T> },
  documentId: number,
  approved: ApprovedImport,
): Promise<ApprovalSummary> {
  return client.$transaction(
    async (tx) => {
      const claimed = await tx.resumeDocument.updateMany({
        where: { id: documentId, status: "review" },
        data: { status: "imported", importedAt: new Date() },
      });
      if (claimed.count !== 1) throw new ApprovalConflictError("This import was already approved or is no longer awaiting review.");

      const summary: ApprovalSummary = {
        rolesCreated: 0,
        rolesMatched: 0,
        bulletsCreated: 0,
        sourcesAdded: 0,
        skillTags: 0,
        education: 0,
        certifications: 0,
      };

      if (approved.profile) {
        const existing = await tx.candidateProfile.findFirst({ orderBy: { id: "asc" } });
        if (existing) await tx.candidateProfile.update({ where: { id: existing.id }, data: approved.profile });
        else await tx.candidateProfile.create({ data: approved.profile });
      }

      await ensureSeedSkills(tx);
      const skills = await tx.skill.findMany({ select: { id: true, name: true, aliases: true } });
      const newBullets: Array<{ id: number; text: string }> = [];

      for (const role of approved.roles) {
        let roleId: number;
        if (role.target === "new") {
          const normName = normalizeEmployerName(role.employer) || role.employer.toLowerCase();
          const employer = await tx.employer.upsert({
            where: { normName },
            update: {},
            create: { name: role.employer, normName },
          });
          const created = await tx.role.create({
            data: {
              employerId: employer.id,
              title: role.title,
              location: role.location,
              startDate: role.startDate,
              endDate: role.endDate,
            },
          });
          roleId = created.id;
          summary.rolesCreated += 1;
        } else {
          const existing = await tx.role.findUnique({ where: { id: role.target }, select: { id: true } });
          if (!existing) throw new ApprovalConflictError("A role you chose to add bullets to no longer exists.");
          roleId = existing.id;
          summary.rolesMatched += 1;
        }

        const existingBullets = await tx.bullet.findMany({ where: { roleId }, select: { id: true, text: true, position: true } });
        const byText = new Map(existingBullets.map((bullet) => [normalizeForMatch(bullet.text), bullet.id]));
        let position = existingBullets.reduce((max, bullet) => Math.max(max, bullet.position + 1), 0);

        for (const bullet of role.bullets) {
          const key = normalizeForMatch(bullet.text);
          let bulletId = byText.get(key);
          if (!bulletId) {
            const created = await tx.bullet.create({ data: { roleId, text: bullet.text, position } });
            position += 1;
            bulletId = created.id;
            byText.set(key, bulletId);
            newBullets.push({ id: created.id, text: created.text });
            summary.bulletsCreated += 1;
          }
          await tx.bulletSource.create({ data: { bulletId, documentId, originalText: bullet.originalText } });
          summary.sourcesAdded += 1;
        }
      }

      const tags = newBullets.flatMap((bullet) =>
        matchSkills(bullet.text, skills).map((skill) => ({ bulletId: bullet.id, skillId: skill.id, origin: "alias" })),
      );
      if (tags.length > 0) {
        await tx.bulletSkill.createMany({ data: tags, skipDuplicates: true });
        summary.skillTags = tags.length;
      }

      // Skills listed in the resume's skills section become known skills.
      for (const name of approved.skills) {
        if (!findSkill(name, skills)) {
          const created = await tx.skill.upsert({ where: { name }, update: {}, create: { name }, select: { id: true, name: true, aliases: true } });
          skills.push(created);
        }
      }

      const existingEducation = await tx.education.findMany();
      for (const entry of approved.education) {
        const duplicate = existingEducation.some(
          (row) => lower(row.institution) === lower(entry.institution) && lower(row.studyType) === lower(entry.studyType) && lower(row.area) === lower(entry.area),
        );
        if (duplicate) continue;
        existingEducation.push(await tx.education.create({ data: entry }));
        summary.education += 1;
      }

      const existingCertifications = await tx.certification.findMany();
      for (const entry of approved.certifications) {
        const duplicate = existingCertifications.some((row) => lower(row.name) === lower(entry.name) && lower(row.issuer) === lower(entry.issuer));
        if (duplicate) continue;
        existingCertifications.push(await tx.certification.create({ data: entry }));
        summary.certifications += 1;
      }

      return summary;
    },
    { timeout: 30_000 },
  );
}
