/**
 * The screen's output schema and the deterministic checks every reply must
 * pass. Nothing the model says reaches the inbox without going through
 * `validateScreen`; a reply that fails is stored as a failed screen and never
 * shown as a score.
 */
import {
  REQUIREMENT_MET,
  SCREEN_TRACKS,
  VERDICTS,
  type FitScreen,
  type MustHave,
  type RequirementMet,
  type ScreenTrack,
  type Verdict,
} from "./types";

export const SCREEN_LIMITS = {
  mustHaves: 6,
  whyFit: 3,
  concerns: 3,
  dealbreakers: 3,
  itemChars: 240,
  requirementChars: 300,
  oneLineChars: 240,
  /** One- and two-character quotes ("C", "5+") match almost anywhere, so they don't count as a requirement. */
  minRequirementChars: 3,
} as const;

/**
 * Passed to Ollama as `format`, which constrains decoding to this shape.
 * Properties are generated in order, so the evidence (requirements, reasons,
 * concerns) comes before the score and verdict that summarize it. Bounds are
 * also enforced in code: a schema is a hint, not a guarantee.
 */
export const SCREEN_SCHEMA = {
  type: "object",
  properties: {
    track: { type: "string", enum: [...SCREEN_TRACKS] },
    mustHaves: {
      type: "array",
      maxItems: SCREEN_LIMITS.mustHaves,
      items: {
        type: "object",
        properties: {
          requirement: { type: "string" },
          met: { type: "string", enum: [...REQUIREMENT_MET] },
        },
        required: ["requirement", "met"],
      },
    },
    whyFit: { type: "array", maxItems: SCREEN_LIMITS.whyFit, items: { type: "string" } },
    concerns: { type: "array", maxItems: SCREEN_LIMITS.concerns, items: { type: "string" } },
    dealbreakers: { type: "array", maxItems: SCREEN_LIMITS.dealbreakers, items: { type: "string" } },
    oneLine: { type: "string" },
    fitScore: { type: "integer", minimum: 0, maximum: 100 },
    verdict: { type: "string", enum: [...VERDICTS] },
  },
  required: ["track", "mustHaves", "whyFit", "concerns", "dealbreakers", "oneLine", "fitScore", "verdict"],
} as const;

/** The verdict band a score falls in (the rubric in the prompt). */
export function verdictForScore(score: number): Verdict {
  if (score >= 85) return "strong";
  if (score >= 60) return "possible";
  if (score >= 30) return "weak";
  return "no";
}

export function clampScore(value: number): number {
  return Math.min(100, Math.max(0, Math.round(value)));
}

/** Collapses whitespace so a quote that spans a line break still matches. */
export function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function cut(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function isOneOf<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === "string" && (values as readonly string[]).includes(value);
}

/** Keeps non-empty strings, trimmed, cut to length, de-duplicated and capped. */
function stringList(value: unknown, max: number): string[] | null {
  if (!Array.isArray(value)) return null;
  const seen = new Set<string>();
  const items: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") continue;
    const text = cut(collapseWhitespace(entry), SCREEN_LIMITS.itemChars);
    if (!text || seen.has(text.toLowerCase())) continue;
    seen.add(text.toLowerCase());
    items.push(text);
    if (items.length >= max) break;
  }
  return items;
}

export type ParsedReply = { ok: true; value: unknown } | { ok: false; errors: string[] };

export function parseReply(content: string): ParsedReply {
  try {
    return { ok: true, value: JSON.parse(content) };
  } catch {
    return { ok: false, errors: ["The reply is not valid JSON"] };
  }
}

export type ScreenValidation =
  | { ok: true; screen: FitScreen; droppedRequirements: string[] }
  | { ok: false; errors: string[] };

/**
 * Checks a parsed reply against the schema and the posting:
 * - every field present with the right type and an allowed value;
 * - `fitScore` rounded and clamped to 0-100;
 * - `verdict` no more than one band away from the score's band;
 * - each `mustHaves[].requirement` an exact substring of the description the
 *   model saw (whitespace collapsed on both sides); others are dropped;
 * - lists trimmed, de-duplicated, cut to length and capped.
 */
export function validateScreen(value: unknown, description: string): ScreenValidation {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, errors: ["The reply is not a JSON object"] };
  }
  const reply = value as Record<string, unknown>;
  const errors: string[] = [];

  let fitScore = 0;
  if (typeof reply.fitScore === "number" && Number.isFinite(reply.fitScore)) fitScore = clampScore(reply.fitScore);
  else errors.push("fitScore is missing or not a number");

  const verdict: Verdict | null = isOneOf(VERDICTS, reply.verdict) ? reply.verdict : null;
  if (!verdict) errors.push(`verdict must be one of ${VERDICTS.join(", ")}`);
  const track: ScreenTrack | null = isOneOf(SCREEN_TRACKS, reply.track) ? reply.track : null;
  if (!track) errors.push(`track must be one of ${SCREEN_TRACKS.join(", ")}`);

  const whyFit = stringList(reply.whyFit, SCREEN_LIMITS.whyFit);
  if (!whyFit) errors.push("whyFit must be a list");
  const concerns = stringList(reply.concerns, SCREEN_LIMITS.concerns);
  if (!concerns) errors.push("concerns must be a list");
  const dealbreakers = stringList(reply.dealbreakers, SCREEN_LIMITS.dealbreakers);
  if (!dealbreakers) errors.push("dealbreakers must be a list");
  if (typeof reply.oneLine !== "string") errors.push("oneLine must be a string");

  const mustHaves: MustHave[] = [];
  const droppedRequirements: string[] = [];
  if (!Array.isArray(reply.mustHaves)) {
    errors.push("mustHaves must be a list");
  } else {
    const haystack = collapseWhitespace(description);
    const seen = new Set<string>();
    for (const entry of reply.mustHaves) {
      if (!entry || typeof entry !== "object") continue;
      const { requirement, met } = entry as Record<string, unknown>;
      if (typeof requirement !== "string" || !isOneOf<RequirementMet>(REQUIREMENT_MET, met)) continue;
      const quote = collapseWhitespace(requirement);
      if (!quote || seen.has(quote)) continue;
      seen.add(quote);
      if (
        quote.length < SCREEN_LIMITS.minRequirementChars ||
        quote.length > SCREEN_LIMITS.requirementChars ||
        !haystack.includes(quote)
      ) {
        droppedRequirements.push(cut(quote, SCREEN_LIMITS.itemChars));
        continue;
      }
      if (mustHaves.length < SCREEN_LIMITS.mustHaves) mustHaves.push({ requirement: quote, met });
    }
  }

  if (verdict && errors.length === 0) {
    const bands = [...VERDICTS];
    if (Math.abs(bands.indexOf(verdict) - bands.indexOf(verdictForScore(fitScore))) > 1) {
      errors.push(`verdict "${verdict}" contradicts fitScore ${fitScore}`);
    }
  }

  if (errors.length > 0 || !verdict || !track || !whyFit || !concerns || !dealbreakers) {
    return { ok: false, errors };
  }
  return {
    ok: true,
    screen: {
      fitScore,
      verdict,
      track,
      mustHaves,
      whyFit,
      concerns,
      dealbreakers,
      oneLine: cut(collapseWhitespace(reply.oneLine as string), SCREEN_LIMITS.oneLineChars),
    },
    droppedRequirements,
  };
}
