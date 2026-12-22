import { createHash } from "node:crypto";
import * as cheerio from "cheerio";
import type { Element } from "domhandler";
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

// ---------------------------------------------------------------------------
// Hidden content (part of the posting guard, lib/llm/postingGuard.ts and
// docs/research §7.2). Applied at ingest so hidden text is never stored.
// ---------------------------------------------------------------------------

/** Elements that never show as text on a page. */
const NON_VISIBLE_TAGS = new Set([
  "script", "style", "noscript", "template", "iframe", "object", "embed", "svg", "canvas",
  "head", "title", "meta", "link",
]);

/** Utility classes that hide content in common CSS frameworks. */
const HIDDEN_CLASSES = new Set([
  "hidden", "sr-only", "visually-hidden", "visuallyhidden", "screen-reader-text", "d-none", "invisible",
]);

const WHITE_COLORS = new Set(["#fff", "#ffffff", "white", "rgb(255,255,255)", "rgba(255,255,255,1)"]);

function cssNumber(value: string): { amount: number; unit: string } | null {
  const match = /^(-?\d*\.?\d+)([a-z%]*)$/.exec(value);
  return match ? { amount: Number(match[1]), unit: match[2] } : null;
}

function isZeroLength(value: string): boolean {
  const parsed = cssNumber(value);
  return parsed !== null && parsed.amount === 0;
}

function isTinyFont(value: string): boolean {
  const parsed = cssNumber(value);
  if (!parsed) return false;
  if (parsed.unit === "em" || parsed.unit === "rem") return parsed.amount < 0.2;
  if (parsed.unit === "%") return parsed.amount < 20;
  return parsed.amount < 2;
}

function isFarOffscreen(value: string): boolean {
  const parsed = cssNumber(value);
  return parsed !== null && parsed.amount <= -500;
}

/**
 * True when an inline style makes the element invisible to a person reading
 * the page: display/visibility/opacity, a zero or near-zero font size,
 * transparent or white-on-nothing text, a collapsed box, a clip, or a large
 * negative offset.
 */
export function isHiddenStyle(style: string): boolean {
  const declarations = new Map<string, string>();
  for (const part of style.split(";")) {
    const index = part.indexOf(":");
    if (index < 0) continue;
    const name = part.slice(0, index).trim().toLowerCase();
    const value = part
      .slice(index + 1)
      .toLowerCase()
      .replace("!important", "")
      .replace(/\s+/g, "");
    if (name) declarations.set(name, value);
  }
  const get = (name: string) => declarations.get(name) ?? "";

  if (get("display") === "none") return true;
  if (get("visibility") === "hidden" || get("visibility") === "collapse") return true;
  if (get("opacity") !== "" && isZeroLength(get("opacity"))) return true;
  if (get("font-size") !== "" && isTinyFont(get("font-size"))) return true;
  const color = get("color");
  if (color === "transparent" || /^rgba\([^)]*,0(?:\.0*)?\)$/.test(color) || /^hsla\([^)]*,0(?:\.0*)?\)$/.test(color)) return true;
  if (WHITE_COLORS.has(color) && !declarations.has("background") && !declarations.has("background-color")) return true;
  const collapsed = ["height", "max-height", "width", "max-width"].some((name) => get(name) !== "" && isZeroLength(get(name)));
  if (collapsed && get("overflow") === "hidden") return true;
  if (get("clip").startsWith("rect(0") || get("clip").startsWith("rect(1px") || get("clip-path").startsWith("inset(50%")) return true;
  if (get("text-indent") !== "" && isFarOffscreen(get("text-indent"))) return true;
  const positioned = get("position") === "absolute" || get("position") === "fixed";
  return positioned && ["left", "top", "right", "bottom"].some((name) => get(name) !== "" && isFarOffscreen(get(name)));
}

function isHiddenElement(element: Element): boolean {
  const tag = element.name.toLowerCase();
  if (NON_VISIBLE_TAGS.has(tag)) return true;
  const attribs = element.attribs ?? {};
  if ("hidden" in attribs) return true;
  if ((attribs["aria-hidden"] ?? "").toLowerCase() === "true") return true;
  if (tag === "input" && (attribs.type ?? "").toLowerCase() === "hidden") return true;
  if ((attribs.class ?? "").split(/\s+/).some((name) => HIDDEN_CLASSES.has(name.toLowerCase()))) return true;
  return attribs.style ? isHiddenStyle(attribs.style) : false;
}

const HIDDEN_SAMPLE_CHARS = 80;
const MAX_HIDDEN_SAMPLES = 10;

function sample(text: string): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > HIDDEN_SAMPLE_CHARS ? `${clean.slice(0, HIDDEN_SAMPLE_CHARS - 1)}…` : clean;
}

/**
 * Removes everything a person would not see on the employer's page (hidden
 * elements and HTML comments), so that text planted for machines never
 * reaches the stored description or a local model. Returns how many
 * elements and comments were removed, with the text of the first few.
 */
export function removeHiddenElements(html: string): { html: string; removed: number; samples: string[] } {
  if (!/style|hidden|class|<!--|<(?:template|input|script|noscript|iframe|object|embed|svg|canvas|head|title|meta|link)\b/i.test(html)) {
    return { html, removed: 0, samples: [] };
  }
  const $ = cheerio.load(html, null, false);
  let removed = 0;
  const samples: string[] = [];
  const note = (text: string) => {
    removed += 1;
    const value = sample(text);
    if (value && samples.length < MAX_HIDDEN_SAMPLES) samples.push(value);
  };
  const visit = (parent: { children: unknown[] }) => {
    for (const child of [...parent.children] as Array<{ type: string; data?: string }>) {
      if (child.type === "comment") {
        note(child.data ?? "");
        $(child as never).remove();
      } else if (child.type === "tag" || child.type === "script" || child.type === "style") {
        const element = child as unknown as Element;
        if (isHiddenElement(element)) {
          note($(element).text());
          $(element).remove();
        } else {
          visit(element);
        }
      }
    }
  };
  visit($.root()[0] as unknown as { children: unknown[] });
  return { html: removed > 0 ? $.html() : html, removed, samples };
}

/**
 * Job descriptions come from third parties: drop content hidden from human
 * readers, then strip scripts, styles, event handlers, images and iframes,
 * keeping basic formatting and http(s) links.
 */
export function sanitizeDescriptionHtml(html: string | null | undefined): string | null {
  if (!html) return null;
  const visible = removeHiddenElements(decodeEntityEscapedHtml(html)).html;
  const clean = sanitizeHtml(visible, SANITIZE_OPTIONS).trim();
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
