import type { NormalizedPosting } from "../types";

export const ATS_VENDORS = [
  "greenhouse",
  "lever",
  "ashby",
  "workable",
  "recruitee",
  "gem",
  "pinpoint",
  "teamtailor",
  "personio",
] as const;
export type AtsVendor = (typeof ATS_VENDORS)[number];

export interface AtsBoardParseResult {
  postings: NormalizedPosting[];
  /** Total the API reports, when it reports one; used to check the fetch was complete. */
  reportedTotal: number | null;
  /** Number of entries in the response before skipping unlisted ones. */
  rawCount: number;
  /** Company name as the ATS knows it, when the response includes one. */
  companyName: string | null;
  /**
   * False when the response is known to be partial (a paged feed that returned
   * a full page), so postings missing from it must not be closed. Omitted means
   * complete unless `reportedTotal` says otherwise.
   */
  complete?: boolean;
}

export interface AtsAdapter {
  vendor: AtsVendor;
  label: string;
  /**
   * Hosts this adapter may contact (the fetcher allowlist): exact names, or
   * "*.vendor.com" for vendors that give each employer a subdomain.
   */
  hosts: string[];
  /** The vendor documentation that makes this access "allowed" (research doc §2.1). */
  basisUrl: string;
  /** Public board URL a person can open. */
  boardUrl(slug: string): string;
  listUrl(slug: string): string;
  /** Accept header for listUrl; JSON when omitted. */
  accept?: string;
  parseList(body: string, context: { slug: string; companyName: string }): AtsBoardParseResult;
  /** Extracts the board slug from a careers-page or job URL on this ATS. */
  slugFromUrl(url: URL): string | null;
  /**
   * True when the vendor answers an unknown slug with a clean 404 at a fixed
   * API host, verified by a probe (research doc 02, §2.1 "Validation"). Only
   * these vendors are safe to probe with a guessed slug: the others put the
   * slug in the hostname, so a guess means a new host (DNS lookup and
   * robots.txt) and an answer that was never checked.
   */
  unknownSlugReturns404: boolean;
}

/** Board slugs are path segments; anything else is refused before it reaches a URL. */
export const SLUG_PATTERN = /^[a-z0-9][a-z0-9._-]{0,99}$/i;

export function isValidSlug(slug: string): boolean {
  return SLUG_PATTERN.test(slug) && !slug.includes("..");
}
