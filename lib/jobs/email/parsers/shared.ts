import { createHash } from "node:crypto";
import * as cheerio from "cheerio";
import type { AnyNode, Element } from "domhandler";


export type CheerioRoot = cheerio.CheerioAPI;

export function loadHtml(html: string): CheerioRoot {
  return cheerio.load(html);
}

export function cleanText(value: string | null | undefined): string {
  return (value ?? "").replace(/ /g, " ").replace(/\s+/g, " ").trim();
}

const BOILERPLATE =
  /^(?:view (?:job|jobs|all|details|more)|see (?:all|more|jobs)|apply(?: now)?|easy apply|save|saved|learn more|search(?: jobs)?|manage (?:alerts?|job alerts?)|job alert settings|edit (?:alert|search)|unsubscribe|help|privacy|privacy policy|user agreement|terms|settings|update preferences|view in browser|linkedin|indeed|glassdoor|dice|ziprecruiter|wellfound|built in|promoted|actively recruiting|be an early applicant|new|just posted|today|\d+\s+(?:applicants?|connections?|alumni|days? ago|hours? ago)|.*\b(?:school alumni|connections? work here)\b.*)$/i;

export function isBoilerplate(text: string): boolean {
  const value = cleanText(text);
  return value.length === 0 || BOILERPLATE.test(value);
}

const ROLE_WORDS =
  /\b(?:engineer|engineering|developer|architect|manager|analyst|scientist|designer|lead|specialist|consultant|administrator|director|head|principal|staff|security|devops|devsecops|sre|programmer|technician|researcher|tester|pentester|swe|sde|appsec|founding|intern|associate|officer|coordinator|product|platform|infrastructure|software|backend|frontend|full[- ]?stack)\b/i;

/** Heuristic used by the generic parser: short, not boilerplate, contains a role word. */
export function looksLikeJobTitle(text: string): boolean {
  const value = cleanText(text);
  if (value.length < 3 || value.length > 150) return false;
  if (isBoilerplate(value)) return false;
  if (/https?:\/\//i.test(value)) return false;
  return ROLE_WORDS.test(value);
}

const LINE_BREAKING = "p,div,li,td,th,tr,table,h1,h2,h3,h4,h5,h6,blockquote,pre,ul,ol,a";

/**
 * Text lines of an element: a break before and after every block element,
 * table cell and link (alert cards put title, company and location on
 * separate visual lines, but not always in separate block elements).
 */
export function elementLines($: CheerioRoot, element: AnyNode): string[] {
  const copy = cheerio.load($.html(element), null, false);
  copy("script,style,noscript,img").remove();
  copy("br").replaceWith("\n");
  copy(LINE_BREAKING).each((_, node) => {
    copy(node).prepend("\n").append("\n");
  });
  return copy
    .root()
    .text()
    .split("\n")
    .map((line) => cleanText(line))
    .filter(Boolean);
}


/**
 * Walks up from a job link to the largest ancestor that still contains only
 * this job (identified by `keyOf`), i.e. the job's "card".
 */
export function findCard(
  $: CheerioRoot,
  anchor: Element,
  keyOf: (href: string) => string | null,
  maxDepth = 8,
): Element {
  const ownKey = keyOf($(anchor).attr("href") ?? "");
  let best: Element = anchor;
  let current: Element | null = anchor.parent && anchor.parent.type === "tag" ? (anchor.parent as Element) : null;

  for (let depth = 0; current && depth < maxDepth; depth += 1) {
    if (current.name === "body" || current.name === "html") break;
    const keys = new Set<string>();
    $(current)
      .find("a[href]")
      .each((_, link) => {
        const key = keyOf($(link).attr("href") ?? "");
        if (key) keys.add(key);
      });
    if (keys.size > 1 || (ownKey && !keys.has(ownKey))) break;
    if (cleanText($(current).text()).length > 1500) break;
    best = current;
    current = current.parent && current.parent.type === "tag" ? (current.parent as Element) : null;
  }
  return best;
}

const SEPARATOR = /\s+[·•|]\s+|\s+[-–—]\s+/;

/** "Acme · San Francisco, CA (Remote)" -> { company, location }. */
export function splitCompanyLocation(line: string): { company: string; location: string | null } | null {
  const value = cleanText(line);
  const parts = value.split(SEPARATOR).map(cleanText).filter(Boolean);
  if (parts.length < 2) return null;
  return { company: parts[0], location: parts.slice(1).join(" · ") };
}

const LOCATION_HINT =
  /\b(?:remote|hybrid|on-?site|united states|usa|\bus\b)\b|,\s*[A-Z]{2}\b|\b(?:area|metropolitan|county)\b/i;

export function looksLikeLocation(line: string): boolean {
  const value = cleanText(line);
  return value.length > 1 && value.length <= 120 && LOCATION_HINT.test(value);
}

export interface ParsedSalary {
  min: number | null;
  max: number | null;
  currency: string;
  interval: string;
}

function salaryNumber(raw: string): number {
  const value = raw.replace(/[$,\s]/g, "");
  const kMatch = /^([\d.]+)[kK]$/.exec(value);
  if (kMatch) return Math.round(Number(kMatch[1]) * 1000);
  return Math.round(Number(value));
}

/** "$150K - $200K/yr", "$150,000 - $200,000 a year", "$75 - $90 an hour". */
export function parseSalary(line: string): ParsedSalary | null {
  const match =
    /\$\s?([\d,.]+\s?[kK]?)(?:\s*(?:\/\s*(?:yr|year|hr|hour))?)\s*(?:[-–—]|to)\s*\$?\s?([\d,.]+\s?[kK]?)/.exec(line) ??
    /\$\s?([\d,.]+\s?[kK]?)/.exec(line);
  if (!match) return null;
  const min = salaryNumber(match[1]);
  const max = match[2] ? salaryNumber(match[2]) : null;
  if (!Number.isFinite(min) || (max !== null && !Number.isFinite(max))) return null;
  const hourly = /\b(?:hr|hour|hourly)\b/i.test(line) || (min < 500 && (max ?? min) < 500);
  return { min, max, currency: "USD", interval: hourly ? "hour" : "year" };
}

export function isSalaryLine(line: string): boolean {
  return /\$\s?\d/.test(line);
}

export function shortHash(...parts: Array<string | null | undefined>): string {
  return createHash("sha256")
    .update(parts.map((part) => (part ?? "").toLowerCase().trim()).join("|"))
    .digest("hex")
    .slice(0, 32);
}

/** Lines that are metadata rather than company or location. */
export function isMetaLine(line: string): boolean {
  const value = cleanText(line);
  return (
    isBoilerplate(value) ||
    isSalaryLine(value) ||
    /\b(?:ago|applicants?|connections?|alumni|promoted|easy apply|actively recruiting|responses? managed|reviewing applicants|apply with resume|urgently hiring|be an early applicant)\b/i.test(value)
  );
}
