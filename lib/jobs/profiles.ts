import { detectCountry } from "./normalize";
import type { RemoteType } from "./types";

/** The deterministic filter set for one search track. Mirrors the SearchProfile model. */
export interface ProfileRule {
  key: string;
  name: string;
  /** Regexes tested against the normalized title; at least one must match. */
  titleInclude: string[];
  /** Regexes tested against the normalized title; none may match. */
  titleExclude: string[];
  /** Regexes tested against title + description; none may match (dealbreakers). */
  textExclude: string[];
  /** Allowed remote types. Include "unknown" to keep postings that don't say. */
  remoteTypes: string[];
  /** Allowed countries ("US"). Postings whose country can't be detected are kept. */
  countries: string[];
  maxAgeDays: number;
  /** Drops a posting only when its stated maximum salary is below this floor. */
  minSalary: number | null;
  enabled: boolean;
}

export type DefaultProfile = Omit<ProfileRule, "enabled">;

const LEVEL_EXCLUDE = String.raw`\b(?:intern|internship|junior|associate|intermediate|new grad|graduate|apprentice|entry level|director|vp|vice president|head of|chief|cto|ciso|recruiter|recruiting|sales|account executive|account manager)\b`;

export const DEFAULT_SEARCH_PROFILES: DefaultProfile[] = [
  {
    key: "swe",
    name: "Senior Software Engineer",
    titleInclude: [
      String.raw`\b(?:senior|staff|principal|lead)\b.*\b(?:software|back end|platform|full stack|infrastructure|systems|product|web|cloud)\b.*\b(?:engineer|developer)\b`,
      String.raw`\b(?:software|back end|platform|full stack|infrastructure)\b.*\b(?:engineer|developer)\b.*\b(?:senior|staff|principal|lead|iii|iv)\b`,
      String.raw`\b(?:senior|staff|principal)\s+(?:engineer|developer)\b`,
    ],
    titleExclude: [
      LEVEL_EXCLUDE,
      String.raw`\bmanager\b`,
      String.raw`\b(?:support|sales|solutions|field)\s+engineer\b`,
      String.raw`\b(?:advocate|evangelist|relations)\b`,
      String.raw`\bbusiness systems\b`,
    ],
    textExclude: [],
    remoteTypes: ["remote", "hybrid", "unknown"],
    countries: ["US"],
    maxAgeDays: 21,
    minSalary: null,
  },
  {
    key: "appsec",
    name: "Application Security Engineer",
    titleInclude: [
      String.raw`\b(?:application|product|software|offensive|cloud|platform|infrastructure)\s+security\b`,
      String.raw`\bsecurity\b.*\b(?:engineer|architect|researcher|developer)\b`,
      String.raw`\b(?:devsecops|penetration tester|pentester|red team)\b`,
    ],
    titleExclude: [
      LEVEL_EXCLUDE,
      String.raw`\bmanager\b`,
      // Security specialties that aren't application security; edit to taste.
      String.raw`\b(?:soc|physical|guard|officer|insider risk|grc|governance|compliance|incident|identity|iam|it security|systems|network|endpoint|detection|threat intelligence)\b`,
    ],
    textExclude: [],
    remoteTypes: ["remote", "hybrid", "unknown"],
    countries: ["US"],
    maxAgeDays: 21,
    minSalary: null,
  },
];

/** The posting fields the filters look at. */
export interface FilterablePosting {
  normTitle: string;
  title: string;
  remoteType: RemoteType | string;
  locationText: string | null;
  country: string | null;
  descriptionText: string | null;
  compMin: number | null;
  compMax: number | null;
  compInterval: string | null;
}

export interface ProfileEvaluation {
  matched: boolean;
  reasons: string[];
}

const MAX_PATTERN_LENGTH = 500;
/** Descriptions can be long; dealbreaker patterns only see this much of them. */
export const MAX_MATCH_TEXT_LENGTH = 20_000;
const regexCache = new Map<string, RegExp | null>();

/**
 * A quantified group that itself contains a quantifier, e.g. `(a+)+` or
 * `(\w*x)*`: the shape behind catastrophic backtracking (ReDoS).
 */
export function hasNestedQuantifier(pattern: string): boolean {
  return /\((?:[^()\\]|\\.)*(?:[+*]|\{\d+,?\d*\})(?:[^()\\]|\\.)*\)(?:[+*]|\{\d+,?\d*\})/.test(pattern);
}

/**
 * Compiles a user-editable pattern. Invalid, oversized and nested-quantifier
 * patterns are refused, so a filter typed into the Sources page can't stall the worker.
 */
export function compilePattern(pattern: string): RegExp | null {
  if (regexCache.has(pattern)) return regexCache.get(pattern)!;
  let compiled: RegExp | null = null;
  if (pattern.trim() && pattern.length <= MAX_PATTERN_LENGTH && !hasNestedQuantifier(pattern)) {
    try {
      // Patterns come from the single local user's own search profiles, are length-capped,
      // screened for nested quantifiers above, and only run against capped text.
      // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp
      compiled = new RegExp(pattern, "i");
    } catch {
      compiled = null;
    }
  }
  regexCache.set(pattern, compiled);
  return compiled;
}

export function invalidPatterns(patterns: string[]): string[] {
  return patterns.filter((pattern) => pattern.trim() && compilePattern(pattern) === null);
}

function anyMatch(patterns: string[], text: string): string | null {
  for (const pattern of patterns) {
    const regex = compilePattern(pattern);
    if (regex?.test(text)) return pattern;
  }
  return null;
}

function annualMax(posting: FilterablePosting): number | null {
  if (posting.compMax === null) return null;
  const interval = (posting.compInterval ?? "year").toLowerCase();
  if (interval.includes("hour")) return posting.compMax * 2080;
  if (interval.includes("month")) return posting.compMax * 12;
  if (interval.includes("year") || interval.includes("annual") || interval.includes("salary")) {
    return posting.compMax;
  }
  return null;
}

/** Age is checked at query time, not here, so stored matches don't go stale. */
export function evaluateProfile(posting: FilterablePosting, profile: ProfileRule): ProfileEvaluation {
  const reasons: string[] = [];

  if (!profile.enabled) reasons.push("profile disabled");

  const includeHit = anyMatch(profile.titleInclude, posting.normTitle);
  if (!includeHit) reasons.push("title does not match an include pattern");

  const excludeHit = anyMatch(profile.titleExclude, posting.normTitle);
  if (excludeHit) reasons.push(`title matches exclude pattern: ${excludeHit}`);

  const fullText = `${posting.title}\n${posting.descriptionText ?? ""}`.slice(0, MAX_MATCH_TEXT_LENGTH);
  const dealbreaker = anyMatch(profile.textExclude, fullText);
  if (dealbreaker) reasons.push(`text matches dealbreaker: ${dealbreaker}`);

  if (profile.remoteTypes.length > 0 && !profile.remoteTypes.includes(posting.remoteType)) {
    reasons.push(`remote type "${posting.remoteType}" not allowed`);
  }

  if (profile.countries.length > 0) {
    const country =
      posting.country?.toUpperCase() === "US"
        ? "US"
        : posting.country
          ? "NON_US"
          : detectCountry(posting.locationText);
    if (country === "NON_US" && !profile.countries.includes("NON_US")) {
      reasons.push(`location "${posting.locationText ?? posting.country}" is outside ${profile.countries.join(", ")}`);
    }
  }

  if (profile.minSalary !== null) {
    const max = annualMax(posting);
    if (max !== null && max < profile.minSalary) {
      reasons.push(`maximum salary ${max} is below ${profile.minSalary}`);
    }
  }

  return { matched: reasons.length === 0, reasons };
}

export function matchProfiles(posting: FilterablePosting, profiles: ProfileRule[]): string[] {
  return profiles.filter((profile) => evaluateProfile(posting, profile).matched).map((profile) => profile.key);
}
