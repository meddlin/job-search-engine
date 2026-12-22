/**
 * The render model both renderers draw from, built from an approved
 * snapshot, plus the word sequence the round-trip check expects back. One
 * model for both formats keeps the PDF and DOCX identical in content and
 * order. Layout follows appendix 04 §5.3: single column, contact details in
 * the body under the name, standard headings, "Category: a, b" skills.
 */
import type { ResumeSnapshot } from "../types";

export const HEADINGS = {
  experience: "Experience",
  skills: "Skills",
  education: "Education",
  certifications: "Certifications",
} as const;

export interface RenderModel {
  /** PDF/DOCX document title metadata. */
  title: string;
  name: string;
  contact: string[];
  headings: typeof HEADINGS;
  experience: Array<{ title: string; employer: string; location: string | null; dates: string; bullets: string[] }>;
  skills: Array<{ category: string; names: string }>;
  education: Array<{ institution: string; detail: string; dates: string }>;
  certifications: Array<{ name: string; detail: string }>;
}

export function renderModel(snapshot: ResumeSnapshot): RenderModel {
  const { candidate } = snapshot;
  return {
    title: `${candidate.name} – Resume`,
    name: candidate.name,
    contact: [candidate.email, candidate.phone, candidate.location, ...candidate.links].filter((value): value is string => Boolean(value?.trim())),
    headings: HEADINGS,
    experience: snapshot.experience.map((role) => ({
      title: role.title,
      employer: role.employer,
      location: role.location,
      dates: role.dates,
      bullets: role.bullets.map((bullet) => bullet.text),
    })),
    skills: snapshot.skills.map((line) => ({ category: line.category, names: line.names.join(", ") })),
    education: snapshot.education,
    certifications: snapshot.certifications,
  };
}

const WORD = /[\p{L}\p{N}]+/gu;

/** Lowercased words after NFKC (folds ligatures such as "ﬁ"), the unit the round-trip compares. */
export function roundTripWords(value: string): string[] {
  return Array.from(value.normalize("NFKC").toLowerCase().matchAll(WORD), (match) => match[0]);
}

/** Every word the rendered file must contain, in reading order. */
export function expectedWords(model: RenderModel): string[] {
  const parts: string[] = [model.name, ...model.contact];
  if (model.experience.length > 0) parts.push(model.headings.experience);
  for (const role of model.experience) {
    parts.push(role.title, role.employer, role.location ?? "", role.dates, ...role.bullets);
  }
  if (model.skills.length > 0) parts.push(model.headings.skills);
  for (const line of model.skills) parts.push(line.category, line.names);
  if (model.education.length > 0) parts.push(model.headings.education);
  for (const entry of model.education) parts.push(entry.institution, entry.detail, entry.dates);
  if (model.certifications.length > 0) parts.push(model.headings.certifications);
  for (const entry of model.certifications) parts.push(entry.name, entry.detail);
  return parts.flatMap(roundTripWords);
}

/** The section headings the model renders, in order. */
export function renderedHeadings(model: RenderModel): string[] {
  const headings: Array<string | null> = [
    model.experience.length > 0 ? model.headings.experience : null,
    model.skills.length > 0 ? model.headings.skills : null,
    model.education.length > 0 ? model.headings.education : null,
    model.certifications.length > 0 ? model.headings.certifications : null,
  ];
  return headings.filter((heading): heading is string => Boolean(heading));
}

function slug(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[^\x20-\x7e]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

/** e.g. "jane-doe-acme-senior-software-engineer.pdf": ASCII only, safe in a Content-Disposition header. */
export function exportFilename(snapshot: ResumeSnapshot, format: "pdf" | "docx"): string {
  const base = [slug(snapshot.candidate.name), slug(snapshot.posting.companyName), slug(snapshot.posting.title)].filter(Boolean).join("-") || "resume";
  return `${base}.${format}`;
}
