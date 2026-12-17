import * as cheerio from "cheerio";

/** Helpers shared by the ATS adapters. */

export function parseDate(value: string | number | null | undefined): Date | null {
  if (value === null || value === undefined || value === "") return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Maps a vendor pay period ("per_year", "annually", "HOUR", "two_weeks") to the posting's interval. */
export function payInterval(value: string | null | undefined): string | null {
  if (!value) return null;
  const text = value.toLowerCase();
  if (/hour/.test(text)) return "hour";
  if (/two_?weeks|biweek|fortnight/.test(text)) return "two_weeks";
  if (/day|daily/.test(text)) return "day";
  if (/week/.test(text)) return "week";
  if (/month/.test(text)) return "month";
  if (/year|annual/.test(text)) return "year";
  return text;
}

/** A number from a JSON number or a numeric string ("100", "120000.0"); anything else is null. */
export function toNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && /^\s*\d+(?:\.\d+)?\s*$/.test(value)) return Number(value);
  return null;
}

/**
 * One ISO alpha-2 country for a posting with several locations: "US" if any
 * location is in the US (so a US option is never filtered out), the shared
 * code if all agree, otherwise null (location text decides).
 */
export function countryFromCodes(codes: Array<string | null | undefined>): string | null {
  const clean = [...new Set(codes.map((code) => code?.trim().toUpperCase()).filter((code) => code && /^[A-Z]{2}$/.test(code)))];
  if (clean.includes("US")) return "US";
  return clean.length === 1 ? clean[0]! : null;
}

/** One place from its parts: "Austin, Texas, United States" (empty and repeated parts dropped). */
export function formatPlace(parts: Array<string | null | undefined>): string | null {
  const clean = parts.map((part) => part?.trim()).filter((part): part is string => Boolean(part));
  return [...new Set(clean)].join(", ") || null;
}

/** Distinct, non-empty location strings joined for display. */
export function joinLocations(values: Array<string | null | undefined>): string | null {
  const clean = values.map((value) => value?.trim()).filter((value): value is string => Boolean(value));
  return [...new Set(clean)].join("; ") || null;
}

const DNS_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * The employer label of "{label}.{suffix}" (e.g. "acme" from
 * "acme.recruitee.com"), the same one-label shape the fetcher allows. Vendor
 * hosts such as "www" or "app" are not employers.
 */
export function subdomainSlug(url: URL, suffix: string, reserved: readonly string[] = []): string | null {
  const host = url.hostname.toLowerCase();
  if (!host.endsWith(`.${suffix}`)) return null;
  const label = host.slice(0, -(suffix.length + 1));
  if (!DNS_LABEL.test(label) || reserved.includes(label)) return null;
  return label;
}

/** Labels every subdomain vendor uses for itself rather than for an employer. */
export const VENDOR_LABELS = ["www", "app", "api", "help", "support", "docs", "status", "blog", "developers"] as const;

const HTML_ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** Escapes text that an adapter wraps in HTML of its own (section headings). */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]!);
}

/** Parses an RSS or XML feed. Entities and CDATA come back decoded from `.text()`. */
export function loadXml(body: string) {
  return cheerio.load(body, { xml: true });
}
