/**
 * The verifier's editable word lists (verb inflation, scope phrases) and the
 * similarity threshold. Read from `config/tailor-rules.json`, or the file
 * named by TAILOR_RULES_FILE; built-in defaults apply when it is missing or
 * invalid, so a bad edit can never switch a check off.
 */
import { readFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";

export interface InflationGroup {
  /** Weaker verbs. "*" means the group applies whatever the sources say. */
  from: string[];
  /** Stronger claims that may not appear unless the sources already make them. */
  to: string[];
}

export interface TailorRules {
  minSimilarity: number;
  verbInflation: InflationGroup[];
  scopePhrases: string[];
  /** Where the rules came from, shown on the review page. */
  source: string;
}

export const DEFAULT_RULES: TailorRules = {
  minSimilarity: 0.45,
  verbInflation: [
    {
      from: ["used", "utilized", "leveraged", "worked with", "familiar with", "exposure to", "experience with"],
      to: ["built", "created", "developed", "engineered", "architected", "designed", "authored", "wrote", "implemented", "invented"],
    },
    {
      from: ["contributed", "helped", "assisted", "participated", "supported", "collaborated", "was part of", "worked on", "involved in"],
      to: ["led", "owned", "drove", "spearheaded", "headed", "directed", "managed", "championed", "orchestrated", "oversaw"],
    },
    {
      from: ["maintained", "updated", "fixed", "patched", "operated", "monitored"],
      to: ["architected", "designed", "built", "created", "rebuilt", "re-architected", "launched"],
    },
    {
      from: ["reviewed", "tested", "evaluated", "assessed", "analyzed", "triaged"],
      to: ["designed", "built", "authored", "created", "remediated"],
    },
    {
      from: ["tracked", "monitored", "reviewed", "reported", "flagged", "escalated"],
      to: ["ensured", "guaranteed", "resolved", "eliminated", "remediated", "fixed"],
    },
    {
      from: ["*"],
      to: ["led", "leading", "owned", "spearheaded", "headed", "directed", "managed", "founded", "co-founded", "pioneered", "invented", "mentored", "supervised"],
    },
  ],
  scopePhrases: [
    "team of",
    "teams of",
    "org-wide",
    "organization-wide",
    "organisation-wide",
    "company-wide",
    "enterprise-wide",
    "department-wide",
    "across the company",
    "across the organization",
    "across the org",
    "entire company",
    "entire organization",
    "fortune 500",
    "fortune 100",
    "global",
    "worldwide",
    "industry-leading",
    "world-class",
    "direct reports",
    "c-suite",
    "executive",
    "headcount",
    "millions of users",
    "billions",
  ],
  source: "built-in defaults",
};

const MAX_TERMS = 200;

function terms(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const out = value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.replace(/\s+/g, " ").trim().toLowerCase())
    .filter((item) => item.length > 0 && item.length <= 60);
  return out.length > 0 ? Array.from(new Set(out)).slice(0, MAX_TERMS) : null;
}

/**
 * Validates a parsed rules file. Returns null when anything is malformed, so
 * the caller falls back to the defaults instead of running with a check off.
 */
export function parseRules(raw: unknown, source: string): TailorRules | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const input = raw as Record<string, unknown>;
  const minSimilarity = input.minSimilarity;
  if (typeof minSimilarity !== "number" || !Number.isFinite(minSimilarity) || minSimilarity < 0.2 || minSimilarity > 0.95) return null;
  if (!Array.isArray(input.verbInflation) || input.verbInflation.length === 0) return null;
  const verbInflation: InflationGroup[] = [];
  for (const group of input.verbInflation) {
    const from = terms((group as { from?: unknown })?.from);
    const to = terms((group as { to?: unknown })?.to);
    if (!from || !to) return null;
    verbInflation.push({ from, to });
  }
  const scopePhrases = terms(input.scopePhrases);
  if (!scopePhrases) return null;
  return { minSimilarity, verbInflation, scopePhrases, source };
}

export function rulesPath(env: Record<string, string | undefined> = process.env): string {
  const configured = env.TAILOR_RULES_FILE?.trim();
  // turbopackIgnore: a path from the environment must not make the build trace the whole project.
  if (configured) return isAbsolute(configured) ? configured : join(/*turbopackIgnore: true*/ process.cwd(), configured);
  return join(process.cwd(), "config", "tailor-rules.json");
}

/** Loads the rules file; any problem yields the defaults plus a warning. */
export async function loadRules(path: string = rulesPath()): Promise<{ rules: TailorRules; warning: string | null }> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch {
    return { rules: DEFAULT_RULES, warning: null };
  }
  try {
    const parsed = parseRules(JSON.parse(text), path.replace(process.cwd(), "").replace(/^[\\/]/, "") || path);
    if (parsed) return { rules: parsed, warning: null };
  } catch {
    // fall through
  }
  return { rules: DEFAULT_RULES, warning: `The rules file ${path} is invalid; the built-in defaults were used.` };
}
