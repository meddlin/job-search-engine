export const REMOTE_TYPES = ["remote", "hybrid", "onsite", "unknown"] as const;
export type RemoteType = (typeof REMOTE_TYPES)[number];

export const TRIAGE_STATES = ["new", "shortlisted", "dismissed", "snoozed"] as const;
export type TriageState = (typeof TRIAGE_STATES)[number];

export const DISMISS_REASONS = [
  { key: "level", label: "Wrong level" },
  { key: "location", label: "Onsite / location" },
  { key: "salary", label: "Salary" },
  { key: "stack", label: "Stack or domain" },
  { key: "company", label: "Company" },
  { key: "clearance", label: "Clearance" },
  { key: "other", label: "Other" },
] as const;
export type DismissReason = (typeof DISMISS_REASONS)[number]["key"];

/** How a run was started. */
export type RunTrigger = "manual" | "schedule" | "cli";

/**
 * A posting as produced by any source adapter (ATS board or job-alert email),
 * before it touches the database. Descriptions are raw here and sanitized
 * during upsert.
 */
export interface NormalizedPosting {
  /** Sighting source key, e.g. "greenhouse", "lever", "ashby", "linkedin_alert". */
  source: string;
  /** Stable ID within the source (ATS job ID, LinkedIn job ID, Indeed jk, ...). */
  externalId: string;
  companyName: string;
  title: string;
  locationText: string | null;
  /** ISO 3166-1 alpha-2 country when structured data provides it. */
  country: string | null;
  remoteType: RemoteType;
  compMin: number | null;
  compMax: number | null;
  compCurrency: string | null;
  compInterval: string | null;
  descriptionHtml: string | null;
  /** Human-facing URL. Board links are for a person to click, never fetched. */
  url: string | null;
  applyUrl: string | null;
  postedAt: Date | null;
  /**
   * Employer ATS data is authoritative and overwrites fields on merge;
   * job-alert emails only fill gaps.
   */
  authoritative: boolean;
  raw?: unknown;
}

export interface RunStats {
  requestCount: number;
  fetchedCount: number;
  createdCount: number;
  updatedCount: number;
  closedCount: number;
}

export function emptyRunStats(): RunStats {
  return { requestCount: 0, fetchedCount: 0, createdCount: 0, updatedCount: 0, closedCount: 0 };
}

export interface RunSummary {
  runId: number | null;
  sourceKey: string;
  status: "completed" | "failed" | "skipped";
  stats: RunStats;
  message?: string;
  details?: Record<string, unknown>;
}
