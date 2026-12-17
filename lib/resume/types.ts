/**
 * Shapes shared by the resume API routes and the /resume page. No server-only
 * imports here: client components import this file.
 */

export type BulletStatusValue = "draft" | "approved" | "retired";
export type TrackValue = "swe" | "appsec";
export const TRACKS: Array<{ key: TrackValue; label: string }> = [
  { key: "swe", label: "SWE" },
  { key: "appsec", label: "AppSec" },
];

// ---------------------------------------------------------------------------
// Import review
// ---------------------------------------------------------------------------

/** Something a deterministic check (or the model) wants you to look at. */
export interface DraftFlag {
  /** The field it is about, e.g. "start", "email", "employer". */
  field: string;
  message: string;
  source: "check" | "model";
}

export type BulletMatch = "verbatim" | "near" | "missing";

export interface DraftBullet {
  key: string;
  /** Text proposed for the bank: the resume's own wording when it was found. */
  text: string;
  /** What the model returned. */
  modelText: string;
  match: BulletMatch;
  /** pg_trgm similarity to the best-matching run of words in the resume, 0..1. */
  score: number;
  /** That run of words, verbatim from the extracted text. Null when not found. */
  sourceSpan: string | null;
  /** Numbers in the model's text that the resume's wording doesn't have. */
  novelNumbers: string[];
  include: boolean;
}

export interface DraftRole {
  key: string;
  employer: string;
  title: string;
  location: string;
  startRaw: string;
  start: string;
  endRaw: string;
  end: string;
  current: boolean;
  flags: DraftFlag[];
  bullets: DraftBullet[];
}

export interface DraftEducation {
  key: string;
  institution: string;
  studyType: string;
  area: string;
  start: string;
  end: string;
  include: boolean;
  flags: DraftFlag[];
}

export interface DraftCertificate {
  key: string;
  name: string;
  issuer: string;
  date: string;
  include: boolean;
  flags: DraftFlag[];
}

export interface DraftSkill {
  name: string;
  include: boolean;
  flags: DraftFlag[];
}

export interface ImportDraft {
  version: 1;
  basics: {
    name: string;
    email: string;
    phone: string;
    location: string;
    links: string[];
    flags: DraftFlag[];
  };
  roles: DraftRole[];
  education: DraftEducation[];
  certificates: DraftCertificate[];
  skills: DraftSkill[];
  /** Model-reported uncertainties that don't map to a single field. */
  uncertain: Array<{ path: string; reason: string }>;
  /** Problems with the reply as a whole (truncation, dropped items). */
  warnings: string[];
}

/** What the review screen sends back when you approve an import. */
export interface ImportApprovalInput {
  profile: { save: boolean; name: string; email: string; phone: string; location: string; links: string[] };
  roles: Array<{
    key: string;
    include: boolean;
    /** "new", or the ID of an existing role to add these bullets to. */
    target: "new" | number;
    employer: string;
    title: string;
    location: string;
    start: string;
    end: string;
    current: boolean;
    bullets: Array<{ key: string; include: boolean; text: string }>;
  }>;
  education: Array<{ key: string; include: boolean; institution: string; studyType: string; area: string; start: string; end: string }>;
  certificates: Array<{ key: string; include: boolean; name: string; issuer: string; date: string }>;
  skills: string[];
}

export type ResumeDocumentStatusValue = "extracted" | "structuring" | "review" | "imported" | "failed";

export interface ResumeDocumentSummary {
  id: number;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  status: ResumeDocumentStatusValue;
  pageCount: number | null;
  errorMessage: string | null;
  createdAt: string;
  importedAt: string | null;
  bulletCount: number;
}

export interface RoleOption {
  id: number;
  employer: string;
  title: string;
  startDate: string;
  endDate: string | null;
}

export interface ResumeDocumentDetail extends ResumeDocumentSummary {
  extractor: string | null;
  llmModel: string | null;
  promptVersion: string | null;
  extractedText: string | null;
  draft: ImportDraft | null;
  roleOptions: RoleOption[];
  /** Draft role key -> existing role that looks like the same job. */
  suggestedTargets: Record<string, number>;
  /** True when a profile is already saved (the review screen then doesn't offer to replace it by default). */
  hasProfile: boolean;
}

// ---------------------------------------------------------------------------
// Experience bank
// ---------------------------------------------------------------------------

export interface BankBullet {
  id: number;
  text: string;
  status: BulletStatusValue;
  tracks: TrackValue[];
  metricNote: string | null;
  skills: Array<{ id: number; name: string; origin: string }>;
  sources: Array<{ documentId: number; filename: string; originalText: string }>;
}

export interface BankRole {
  id: number;
  title: string;
  location: string | null;
  startDate: string;
  endDate: string | null;
  bullets: BankBullet[];
}

export interface BankEmployer {
  id: number;
  name: string;
  roles: BankRole[];
}

export interface ResumeBank {
  profile: { id: number; name: string; email: string | null; phone: string | null; location: string | null; links: string[] } | null;
  employers: BankEmployer[];
  education: Array<{ id: number; institution: string; studyType: string | null; area: string | null; startDate: string | null; endDate: string | null }>;
  certifications: Array<{ id: number; name: string; issuer: string | null; date: string | null }>;
  skills: Array<{ id: number; name: string; aliases: string[]; category: string | null; bulletCount: number }>;
  counts: Record<BulletStatusValue, number>;
}

export interface ClusterBullet {
  id: number;
  text: string;
  status: BulletStatusValue;
  sources: Array<{ documentId: number; filename: string; originalText: string }>;
}

export interface BulletCluster {
  roleId: number;
  roleLabel: string;
  /** Highest pairwise similarity inside the cluster. */
  score: number;
  bullets: ClusterBullet[];
}

export interface SkillSuggestion {
  name: string;
  evidence: string;
  /** True when the name is already a skill in your table. */
  known: boolean;
}
