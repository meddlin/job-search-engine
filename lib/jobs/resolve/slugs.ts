import { isValidSlug } from "../ats";
import { normalizeCompany } from "../normalize";

export const MAX_SLUG_CANDIDATES = 5;

function words(value: string): string[] {
  return value
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * Board slugs a company is likely to use, most likely first:
 * "The Trade Desk, Inc." -> tradedesk, trade-desk, thetradedeskinc, ...
 * A guess only counts once the board also lists a title from the alert
 * (see alertResolver.ts), so a same-named stranger is not accepted.
 */
export function slugCandidates(displayName: string, max = MAX_SLUG_CANDIDATES): string[] {
  const full = words(displayName);
  const stripped = normalizeCompany(full.join(" ")).split(" ").filter(Boolean);
  if (stripped.length === 0) return [];
  const withoutAnd = stripped.filter((word) => word !== "and");

  const variants = [
    stripped.join(""),
    stripped.join("-"),
    withoutAnd.join(""),
    full.join(""),
    stripped.length > 1 && stripped[0].length >= 4 ? stripped[0] : "",
    full.join("-"),
  ];

  const seen = new Set<string>();
  const candidates: string[] = [];
  for (const variant of variants) {
    if (variant.length < 2 || seen.has(variant) || !isValidSlug(variant)) continue;
    seen.add(variant);
    candidates.push(variant);
    if (candidates.length >= max) break;
  }
  return candidates;
}
