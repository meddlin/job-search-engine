import { createHash } from "node:crypto";
import * as cheerio from "cheerio";
import sanitizeHtml from "sanitize-html";

import type { RemoteType } from "./types";

const TITLE_TOKEN_MAP: Record<string, string> = {
  sr: "senior",
  snr: "senior",
  jr: "junior",
  appsec: "application security",
  prodsec: "product security",
  swe: "software engineer",
  sde: "software engineer",
  eng: "engineer",
  engr: "engineer",
  dev: "developer",
  mgr: "manager",
  fullstack: "full stack",
  backend: "back end",
};

/**
 * Lowercased, punctuation-free title used for matching and dedup.
 * "Sr. AppSec Engineer (R12345)" -> "senior application security engineer".
 */
export function normalizeTitle(title: string): string {
  const cleaned = title
    .normalize("NFKC")
    .toLowerCase()
    .replace(/&/g, " and ")
    // requisition numbers such as "R12345", "REQ-1234", "JR123456"
    .replace(/\b(?:req|requisition|job)\s*(?:id|#)?\s*[:#-]?\s*[a-z]{0,3}\d{3,}\b/g, " ")
    .replace(/\b[a-z]{0,3}\d{5,}\b/g, " ")
    .replace(/[^a-z0-9+#.]+/g, " ");

  return cleaned
    .split(" ")
    .map((token) => token.replace(/^\.+|\.+$/g, ""))
    .filter(Boolean)
    .map((token) => TITLE_TOKEN_MAP[token] ?? token)
    .join(" ")
    .trim();
}

const COMPANY_SUFFIXES = new Set([
  "inc",
  "incorporated",
  "llc",
  "ltd",
  "limited",
  "corp",
  "corporation",
  "co",
  "company",
  "plc",
  "gmbh",
  "ag",
  "sa",
  "bv",
  "pbc",
  "the",
]);

/** "Acme, Inc." -> "acme"; used for dedup across sources. */
export function normalizeCompany(name: string): string {
  return name
    .normalize("NFKC")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((token) => token && !COMPANY_SUFFIXES.has(token))
    .join(" ")
    .trim();
}

/** Best-effort remote/hybrid/onsite detection from free text (location, title). */
export function detectRemoteType(...texts: Array<string | null | undefined>): RemoteType {
  const text = texts.filter(Boolean).join(" ").toLowerCase();
  if (!text) return "unknown";
  if (/\bhybrid\b/.test(text)) return "hybrid";
  if (/\b(?:not|no)\s+remote\b/.test(text)) return "onsite";
  if (/\bremote\b|\bwork from home\b|\bwfh\b|\banywhere\b|\bdistributed\b/.test(text)) return "remote";
  if (/\bon-?site\b|\bin[- ]office\b|\bin[- ]person\b/.test(text)) return "onsite";
  return "unknown";
}

const US_STATES = [
  "alabama", "alaska", "arizona", "arkansas", "california", "colorado", "connecticut",
  "delaware", "florida", "georgia", "hawaii", "idaho", "illinois", "indiana", "iowa",
  "kansas", "kentucky", "louisiana", "maine", "maryland", "massachusetts", "michigan",
  "minnesota", "mississippi", "missouri", "montana", "nebraska", "nevada", "new hampshire",
  "new jersey", "new mexico", "new york", "north carolina", "north dakota", "ohio",
  "oklahoma", "oregon", "pennsylvania", "rhode island", "south carolina", "south dakota",
  "tennessee", "texas", "utah", "vermont", "virginia", "washington", "west virginia",
  "wisconsin", "wyoming", "district of columbia",
];
const US_STATE_CODES =
  "AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC";
const US_STRONG = new RegExp(
  [
    String.raw`\b(?:united states|usa|us|${US_STATES.join("|")})\b`,
    String.raw`(?<![a-z])u\.s\.(?:a\.)?`,
    String.raw`\b(?:san francisco|new york city|nyc|seattle|austin|boston|chicago|denver|los angeles|atlanta|bay area|silicon valley)\b`,
  ].join("|"),
  "i",
);
const US_WEAK = new RegExp(String.raw`,\s*(?:${US_STATE_CODES})\b`);
const NON_US_STRONG =
  /\b(?:canada|united kingdom|uk|england|scotland|ireland|germany|france|spain|portugal|italy|netherlands|belgium|switzerland|austria|poland|sweden|norway|denmark|finland|israel|india|china|japan|korea|singapore|australia|new zealand|brazil|mexico|argentina|colombia|chile|philippines|vietnam|indonesia|malaysia|south africa|nigeria|kenya|egypt|uae|united arab emirates|saudi arabia|turkey|romania|ukraine|czech|hungary|greece|emea|apac|latam|latin america|south america|central america|europe|toronto|vancouver|montreal|ottawa|london|dublin|berlin|munich|paris|amsterdam|madrid|barcelona|lisbon|stockholm|zurich|warsaw|tel aviv|bangalore|bengaluru|hyderabad|pune|mumbai|delhi|chennai|tokyo|seoul|sydney|melbourne|sao paulo|mexico city|manila|krakow)\b/i;

/**
 * "US" when the location mentions the US, "NON_US" when it only mentions other
 * countries, null when it can't tell (unknown never filters a job out).
 */
export function detectCountry(locationText: string | null | undefined): "US" | "NON_US" | null {
  if (!locationText) return null;
  if (US_STRONG.test(locationText)) return "US";
  if (NON_US_STRONG.test(locationText)) return "NON_US";
  if (US_WEAK.test(locationText)) return "US";
  return null;
}

const TRACKING_PARAMS = [
  /^utm_/i,
  /^trackingid$/i,
  /^refid$/i,
  /^trk$/i,
  /^trkemail$/i,
  /^lipi$/i,
  /^midtoken$/i,
  /^midsig$/i,
  /^eid$/i,
  /^otptoken$/i,
  /^gh_src$/i,
  /^lever-source/i,
  /^source$/i,
  /^ref$/i,
  /^from$/i,
  /^tk$/i,
];

/** Removes tracking parameters but keeps identifiers such as Indeed `jk` or Greenhouse `gh_jid`. */
export function stripTrackingParams(rawUrl: string): string {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return rawUrl;
  }
  for (const key of [...url.searchParams.keys()]) {
    if (TRACKING_PARAMS.some((pattern) => pattern.test(key))) url.searchParams.delete(key);
  }
  url.hash = "";
  return url.toString();
}

/** Only http(s) URLs are kept; anything else (javascript:, data:) becomes null. */
export function safeHttpUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  try {
    const url = new URL(rawUrl);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

/** Greenhouse returns entity-escaped HTML (`&lt;div&gt;`); decode it before sanitizing. */
export function decodeEntityEscapedHtml(html: string): string {
  if (!/&lt;[a-z/!]/i.test(html) || /<[a-z/!]/i.test(html)) return html;
  return cheerio.load(`<textarea>${html}</textarea>`)("textarea").text();
}

const SANITIZE_OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: [
    "p", "br", "div", "span", "ul", "ol", "li", "strong", "b", "em", "i", "u",
    "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "code", "pre", "a", "hr",
  ],
  allowedAttributes: { a: ["href", "rel", "target"] },
  allowedSchemes: ["http", "https", "mailto"],
  allowProtocolRelative: false,
  transformTags: {
    a: sanitizeHtml.simpleTransform("a", {
      rel: "noopener noreferrer nofollow",
      target: "_blank",
    }),
    h1: "h3",
    h2: "h3",
  },
};

/**
 * Job descriptions come from third parties: strip scripts, styles, event
 * handlers, images and iframes, keep basic formatting and http(s) links.
 */
export function sanitizeDescriptionHtml(html: string | null | undefined): string | null {
  if (!html) return null;
  const clean = sanitizeHtml(decodeEntityEscapedHtml(html), SANITIZE_OPTIONS).trim();
  return clean || null;
}

const BLOCK_TAGS = "p,div,li,h1,h2,h3,h4,h5,h6,tr,br,blockquote,pre,hr,ul,ol,table";

/** Plain text with line breaks at block boundaries. */
export function htmlToText(html: string | null | undefined): string | null {
  if (!html) return null;
  const $ = cheerio.load(decodeEntityEscapedHtml(html));
  $("script,style,noscript").remove();
  $(BLOCK_TAGS).each((_, element) => {
    $(element).append("\n");
  });
  const text = $.root()
    .text()
    .replace(/ /g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return text || null;
}

export function contentHash(...parts: Array<string | number | null | undefined>): string {
  return createHash("sha256")
    .update(parts.map((part) => (part === null || part === undefined ? "" : String(part))).join("␟"))
    .digest("hex");
}
