import { ashby } from "./ashby";
import { greenhouse } from "./greenhouse";
import { lever } from "./lever";
import { ATS_VENDORS, isValidSlug, type AtsAdapter, type AtsVendor } from "./types";

export { ATS_VENDORS, isValidSlug } from "./types";
export type { AtsAdapter, AtsBoardParseResult, AtsVendor } from "./types";

export const ATS_ADAPTERS: Record<AtsVendor, AtsAdapter> = { greenhouse, lever, ashby };

export function isAtsVendor(value: unknown): value is AtsVendor {
  return typeof value === "string" && (ATS_VENDORS as readonly string[]).includes(value);
}

export function getAtsAdapter(vendor: string): AtsAdapter | null {
  return isAtsVendor(vendor) ? ATS_ADAPTERS[vendor] : null;
}

/** Every API host the ATS adapters may contact. */
export function atsHosts(): string[] {
  return Object.values(ATS_ADAPTERS).flatMap((adapter) => adapter.hosts);
}

export interface DetectedBoard {
  vendor: AtsVendor;
  slug: string;
}

/**
 * Recognizes a Greenhouse, Lever or Ashby careers/job URL and returns the
 * board slug. Company-domain careers pages that embed a board can't be
 * resolved from the URL alone; paste the board link instead.
 */
export function detectBoardFromUrl(rawUrl: string): DetectedBoard | null {
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  for (const adapter of Object.values(ATS_ADAPTERS)) {
    const slug = adapter.slugFromUrl(url);
    if (slug && isValidSlug(slug)) return { vendor: adapter.vendor, slug };
  }
  return null;
}
