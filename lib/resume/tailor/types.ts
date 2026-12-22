/**
 * Shapes shared by the tailoring pipeline, its API routes and the /tailor
 * page. No server-only imports here: client components import this file.
 */
import type { TrackValue } from "../types";

export type RequirementKindValue = "required" | "preferred" | "responsibility";
export type WeightSourceValue = "jd_wording" | "jd_structure" | "inferred";
export type TailorOperationValue = "verbatim" | "reword" | "merge" | "reorder_only";
export type BulletDecisionValue = "pending" | "accepted" | "rejected" | "edited";
export type TailoredStatusValue = "draft" | "verified" | "approved" | "exported";
export type ExportFormatValue = "pdf" | "docx";

export const OPERATIONS: TailorOperationValue[] = ["verbatim", "reword", "merge", "reorder_only"];

export interface RequirementView {
  id: number;
  kind: RequirementKindValue;
  text: string;
  sourceSpan: string;
  weightSource: WeightSourceValue;
  skills: string[];
  position: number;
}

// ---------------------------------------------------------------------------
// Verification
// ---------------------------------------------------------------------------

export type ViolationRule =
  | "format"
  | "citation"
  | "operation"
  | "novel_number"
  | "novel_skill"
  | "novel_term"
  | "jd_term"
  | "verb_inflation"
  | "scope_word"
  | "drift";

export interface Violation {
  rule: ViolationRule;
  message: string;
  /** The offending words, numbers or IDs. */
  terms: string[];
}

export interface Verification {
  ok: boolean;
  violations: Violation[];
  /** Share of the text's trigrams found in the cited sources, 0..1. */
  similarity: number;
  /** Model attempts behind this text: 1, or 2 after the one retry. 0 for text you wrote. */
  attempts: number;
  /** True when the model's text failed twice and the source was used verbatim instead. */
  fallback: boolean;
  /** Violations of the model's last attempt, kept when it fell back to the source. */
  rejected?: Violation[];
  /** The model's last attempt, kept when it fell back to the source. */
  rejectedText?: string;
}

// ---------------------------------------------------------------------------
// Coverage
// ---------------------------------------------------------------------------

export type CoverageStatus = "covered" | "injectable" | "gap";

export interface CoverageItem {
  requirementId: number;
  kind: RequirementKindValue;
  text: string;
  weightSource: WeightSourceValue;
  status: CoverageStatus;
  /** Covered: draft bullets' source IDs that prove it. Injectable: approved bank bullets that would. */
  bulletIds: number[];
  /** How the proof was found: a shared skill tag or term, or the model's relevance score. */
  via: Array<"skill" | "score">;
}

export interface CoverageReport {
  items: CoverageItem[];
  counts: Record<CoverageStatus, number>;
}

// ---------------------------------------------------------------------------
// Review
// ---------------------------------------------------------------------------

export interface TailoredBulletView {
  id: number;
  roleId: number;
  position: number;
  text: string;
  proposedText: string;
  sourceText: string;
  sourceBulletIds: number[];
  operation: TailorOperationValue;
  verification: Verification;
  userEdited: boolean;
  decision: BulletDecisionValue;
}

export interface TailoredRoleView {
  roleId: number;
  employer: string;
  title: string;
  location: string | null;
  startDate: string;
  endDate: string | null;
  bullets: TailoredBulletView[];
}

export interface RoundTripCheck {
  name: "name_first" | "contact_in_body" | "words_in_order" | "no_private_use" | "headings";
  ok: boolean;
  detail: string;
}

export interface RoundTripReport {
  ok: boolean;
  format: ExportFormatValue;
  extractor: string;
  extractedChars: number;
  checks: RoundTripCheck[];
}

export interface ExportView {
  id: number;
  format: ExportFormatValue;
  renderer: string;
  filename: string;
  sha256: string;
  sizeBytes: number;
  createdAt: string;
  roundTripReport: RoundTripReport;
}

export interface GuardFindingView {
  kind: string;
  sample: string;
}

export interface TailoredResumeView {
  id: number;
  postingId: number;
  applicationId: number | null;
  track: TrackValue;
  status: TailoredStatusValue;
  model: string;
  promptVersion: string;
  createdAt: string;
  approvedAt: string | null;
  roles: TailoredRoleView[];
  coverage: CoverageReport | null;
  selection: SelectionSummary | null;
  exports: ExportView[];
  /** Why it can't be approved yet; empty when it can. */
  blockers: string[];
}

export interface PostingSummary {
  id: number;
  title: string;
  companyName: string;
  url: string | null;
  applicationId: number | null;
  hasDescription: boolean;
}

export interface TailorPageData {
  posting: PostingSummary;
  requirements: RequirementView[];
  guardFindings: GuardFindingView[];
  drafts: Array<{ id: number; track: TrackValue; status: TailoredStatusValue; model: string; createdAt: string }>;
  current: TailoredResumeView | null;
  /** Text of the bank bullets the coverage report offers to add ("injectable"). */
  bankBullets: Record<number, { text: string; roleId: number }>;
  rules: { verbInflation: Array<{ from: string[]; to: string[] }>; scopePhrases: string[]; minSimilarity: number; source: string };
}

export interface SelectionSummary {
  /** Estimated rendered lines used by the selected bullets, and the budget. */
  linesUsed: number;
  lineBudget: number;
  candidates: number;
  selected: number;
  /** Requirements nothing could cover within the caps and budget. */
  skippedForBudget: number;
  /** "ollama" when the model scored relevance, "retrieval" when only skill tags and search did. */
  scoring: "ollama" | "retrieval";
  /** Requirement extraction: the model name or "heuristic". */
  extractor: string;
  warnings: string[];
}

// ---------------------------------------------------------------------------
// Snapshot (the only input to exports)
// ---------------------------------------------------------------------------

export interface ResumeSnapshot {
  version: 1;
  frozenAt: string;
  tailoredResumeId: number;
  track: TrackValue;
  posting: { id: number; companyName: string; title: string };
  candidate: { name: string; email: string | null; phone: string | null; location: string | null; links: string[] };
  experience: Array<{
    roleId: number;
    employer: string;
    title: string;
    location: string | null;
    startDate: string;
    endDate: string | null;
    /** e.g. "Jan 2021 – Present", formatted once so PDF and DOCX agree. */
    dates: string;
    bullets: Array<{ text: string; sourceBulletIds: number[] }>;
  }>;
  skills: Array<{ category: string; names: string[] }>;
  education: Array<{ institution: string; detail: string; dates: string }>;
  certifications: Array<{ name: string; detail: string }>;
}

/** One row of the tailored-resume lists (Kanban cards, /resume). */
export interface TailoredSummary {
  id: number;
  postingId: number;
  postingTitle: string;
  companyName: string;
  track: TrackValue;
  status: TailoredStatusValue;
  createdAt: string;
  exports: Array<{ id: number; format: ExportFormatValue; createdAt: string }>;
}
