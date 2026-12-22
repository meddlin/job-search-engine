/**
 * The frozen snapshot of an approved tailored resume: the only input to the
 * PDF and DOCX renderers. Every structural fact (name, contact details,
 * employers, titles, dates, education, certifications) is copied from the
 * database here; only bullet text comes from the reviewed draft. The skills
 * section lists only skills the included bullets show.
 */
import { formatResumeDate } from "../dates";
import type { TrackValue } from "../types";
import { bulletSkillSet, roleRecencyOrder, type TailorBank } from "./retrieve";
import type { ResumeSnapshot } from "./types";

const CATEGORY_LABELS: Array<{ label: string; categories: Array<string | null> }> = [
  { label: "Languages", categories: ["language"] },
  { label: "Security", categories: ["appsec", "compliance"] },
  { label: "Platforms and cloud", categories: ["platform", "cloud"] },
  { label: "Frameworks and data", categories: ["framework", "data"] },
  { label: "Tools and practices", categories: ["tool", "practice", null] },
];

export function formatRange(start: string | null, end: string | null): string {
  if (!start && !end) return "";
  if (!start) return formatResumeDate(end);
  return `${formatResumeDate(start)} – ${formatResumeDate(end)}`;
}

export interface SnapshotInput {
  id: number;
  track: TrackValue;
  posting: { id: number; companyName: string; title: string };
  bank: TailorBank;
  bullets: Array<{ roleId: number; position: number; text: string; sourceBulletIds: number[] }>;
  frozenAt: Date;
}

export function buildSnapshot(input: SnapshotInput): ResumeSnapshot {
  const { bank } = input;
  if (!bank.profile) throw new Error("No candidate profile");

  const roleIds = Array.from(new Set(input.bullets.map((bullet) => bullet.roleId)));
  const roles = roleIds
    .map((roleId) => bank.roles.get(roleId))
    .filter((role): role is NonNullable<typeof role> => Boolean(role))
    .sort(roleRecencyOrder);

  const experience = roles.map((role) => ({
    roleId: role.id,
    employer: role.employer,
    title: role.title,
    location: role.location,
    startDate: role.startDate,
    endDate: role.endDate,
    dates: formatRange(role.startDate, role.endDate),
    bullets: input.bullets
      .filter((bullet) => bullet.roleId === role.id)
      .sort((a, b) => a.position - b.position)
      .map((bullet) => ({ text: bullet.text, sourceBulletIds: [...bullet.sourceBulletIds] })),
  }));

  // Skills shown by the source bullets of what's on the page, grouped by category.
  const shown = new Set<string>();
  for (const bullet of input.bullets) {
    for (const id of bullet.sourceBulletIds) {
      const source = bank.bullets.get(id);
      if (source) for (const name of bulletSkillSet(source, bank.skills)) shown.add(name);
    }
  }
  const skills = CATEGORY_LABELS.map(({ label, categories }) => ({
    category: label,
    names: bank.skills
      .filter((skill) => shown.has(skill.name.toLowerCase()) && categories.includes(skill.category ?? null))
      .map((skill) => skill.name)
      .sort((a, b) => a.localeCompare(b)),
  }));
  const categorized = new Set(skills.flatMap((line) => line.names.map((name) => name.toLowerCase())));
  const other = bank.skills
    .filter((skill) => shown.has(skill.name.toLowerCase()) && !categorized.has(skill.name.toLowerCase()))
    .map((skill) => skill.name)
    .sort((a, b) => a.localeCompare(b));
  if (other.length > 0) skills.push({ category: "Other", names: other });

  return {
    version: 1,
    frozenAt: input.frozenAt.toISOString(),
    tailoredResumeId: input.id,
    track: input.track,
    posting: { ...input.posting },
    candidate: {
      name: bank.profile.name,
      email: bank.profile.email,
      phone: bank.profile.phone,
      location: bank.profile.location,
      links: [...bank.profile.links],
    },
    experience,
    skills: skills.filter((line) => line.names.length > 0),
    education: bank.education.map((entry) => ({
      institution: entry.institution,
      detail: [entry.studyType, entry.area].filter(Boolean).join(", "),
      dates: formatRange(entry.startDate, entry.endDate),
    })),
    certifications: bank.certifications.map((entry) => ({
      name: entry.name,
      detail: [entry.issuer, entry.date ? formatResumeDate(entry.date) : null].filter(Boolean).join(", "),
    })),
  };
}

/** Why a snapshot can't be built from this bank, or null when it can. */
export function profileBlocker(bank: Pick<TailorBank, "profile">): string | null {
  const profile = bank.profile;
  if (!profile || !profile.name.trim()) {
    return "There is no profile (name and contact details) yet. Import and approve a resume on /resume with \"Save profile\" ticked first.";
  }
  if (!profile.email?.trim() && !profile.phone?.trim()) {
    return "Your profile has no email address or phone number. Approve a resume import on /resume that includes them first.";
  }
  return null;
}
