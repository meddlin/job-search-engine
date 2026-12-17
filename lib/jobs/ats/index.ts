import { ashby } from "./ashby";
import { gem } from "./gem";
import { greenhouse } from "./greenhouse";
import { lever } from "./lever";
import { personio } from "./personio";
import { pinpoint } from "./pinpoint";
import { recruitee } from "./recruitee";
import { teamtailor } from "./teamtailor";
import { ATS_VENDORS, isValidSlug, type AtsAdapter, type AtsVendor } from "./types";
import { workable } from "./workable";

export { ATS_VENDORS, isValidSlug } from "./types";
export type { AtsAdapter, AtsBoardParseResult, AtsVendor } from "./types";

export const ATS_ADAPTERS: Record<AtsVendor, AtsAdapter> = {
  greenhouse,
  lever,
  ashby,
  workable,
  recruitee,
  gem,
  pinpoint,
  teamtailor,
  personio,
};

export function isAtsVendor(value: unknown): value is AtsVendor {
  return typeof value === "string" && (ATS_VENDORS as readonly string[]).includes(value);
}

export function getAtsAdapter(vendor: string): AtsAdapter | null {
  return isAtsVendor(vendor) ? ATS_ADAPTERS[vendor] : null;
}

/** Every host rule the ATS adapters may contact (exact names and "*.vendor.com" wildcards). */
export function atsHosts(): string[] {
  return Object.values(ATS_ADAPTERS).flatMap((adapter) => adapter.hosts);
}

export interface DetectedBoard {
  vendor: AtsVendor;
  slug: string;
}

/**
 * Recognizes a careers or job URL on one of the supported ATSs and returns
 * the board slug. Company-domain careers pages (including Recruitee and
 * Teamtailor custom domains) can't be resolved from the URL alone; paste the
 * vendor-hosted board link instead.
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
