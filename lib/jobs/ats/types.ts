import type { NormalizedPosting } from "../types";

export const ATS_VENDORS = ["greenhouse", "lever", "ashby"] as const;
export type AtsVendor = (typeof ATS_VENDORS)[number];

export interface AtsBoardParseResult {
  postings: NormalizedPosting[];
  /** Total the API reports, when it reports one; used to check the fetch was complete. */
  reportedTotal: number | null;
  /** Number of entries in the response before skipping unlisted ones. */
  rawCount: number;
  /** Company name as the ATS knows it, when the response includes one. */
  companyName: string | null;
}

export interface AtsAdapter {
  vendor: AtsVendor;
  label: string;
  /** API hosts this adapter may contact (the fetcher allowlist). */
  hosts: string[];
  /** The vendor documentation that makes this access "allowed" (research doc §2.1). */
  basisUrl: string;
  /** Public board URL a person can open. */
  boardUrl(slug: string): string;
  listUrl(slug: string): string;
  parseList(body: string, context: { slug: string; companyName: string }): AtsBoardParseResult;
  /** Extracts the board slug from a careers-page or job URL on this ATS. */
  slugFromUrl(url: URL): string | null;
}

/** Board slugs are path segments; anything else is refused before it reaches a URL. */
export const SLUG_PATTERN = /^[a-z0-9][a-z0-9._-]{0,99}$/i;

export function isValidSlug(slug: string): boolean {
  return SLUG_PATTERN.test(slug) && !slug.includes("..");
}
