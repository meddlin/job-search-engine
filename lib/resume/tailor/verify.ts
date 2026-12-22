/**
 * The fabrication verifier: deterministic checks every tailored bullet must
 * pass, whoever wrote it (the local model, an imported Claude Code draft, or
 * you). It fails closed: anything it can't prove from the cited bank bullets
 * is a violation. Research doc §5.3 and appendix 04 §4.3.
 *
 * Checks:
 * - citations: 1-2 IDs, each an existing, approved bank bullet of the same role;
 * - operation: a merge cites exactly two bullets, anything else exactly one;
 * - numbers: every number, %, $ amount, multiplier and unit is in the sources;
 * - skills and terms: every alias-table skill, tool-shaped token (AWS, S3,
 *   Node.js, GitHub) and capitalized name is in the sources or their tags;
 * - JD terms: every job-description term the text claims to use is evidenced;
 * - verb inflation: no stronger claim than the sources make (used -> built);
 * - scope: no new scope words ("team of", "org-wide");
 * - drift: enough of the text's trigrams come from the sources.
 */
import { findSkill, matchSkills, type SkillLike } from "../skills";
import { collapseWhitespace, normalizeForMatch, trigramSet } from "../text";
import type { TailorRules } from "./rules";
import type { TailorOperationValue, Violation } from "./types";

export const MAX_BULLET_CHARS = 400;
export const MAX_SOURCES = 2;

export interface BankBulletFact {
  id: number;
  roleId: number;
  text: string;
  status: "draft" | "approved" | "retired";
  /** Canonical names of the skills tagged on the bullet. */
  skills: string[];
}

export interface VerifyContext {
  bullets: Map<number, BankBulletFact>;
  /** The alias table. */
  skills: SkillLike[];
  rules: TailorRules;
  /** When set, `jdTermsUsed` may only name these terms (the ones offered to the model). */
  allowedJdTerms?: string[];
}

export interface CandidateBullet {
  roleId: number;
  text: string;
  sourceBulletIds: number[];
  operation: TailorOperationValue;
  jdTermsUsed?: string[];
}

export interface VerifyResult {
  ok: boolean;
  violations: Violation[];
  similarity: number;
}

// ---------------------------------------------------------------------------
// Word helpers (no regex is ever built from bullet or posting text)
// ---------------------------------------------------------------------------

const WORD = /[\p{L}\p{N}]+/gu;

/** Lowercased words of a string, after NFKC (folds ligatures and full-width forms). */
export function words(value: string): string[] {
  return Array.from(value.normalize("NFKC").toLowerCase().matchAll(WORD), (match) => match[0]);
}

/** True when `phrase`'s words appear consecutively in `haystack` (already split into words). */
export function hasPhrase(haystack: string[], phrase: string): boolean {
  const needle = words(phrase);
  if (needle.length === 0 || needle.length > haystack.length) return false;
  outer: for (let start = 0; start + needle.length <= haystack.length; start += 1) {
    for (let offset = 0; offset < needle.length; offset += 1) {
      if (haystack[start + offset] !== needle[offset]) continue outer;
    }
    return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------

const NUMBER_WORDS: Record<string, string> = {
  one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", ten: "10",
  eleven: "11", twelve: "12", thirteen: "13", fourteen: "14", fifteen: "15", sixteen: "16", seventeen: "17",
  eighteen: "18", nineteen: "19", twenty: "20", thirty: "30", forty: "40", fifty: "50", sixty: "60", seventy: "70",
  eighty: "80", ninety: "90", hundred: "100", thousand: "1000", million: "1000000", billion: "1000000000",
};

/** Quantity words with no digits that still make a numeric claim. */
const QUANTITY_WORDS = new Set([
  "dozen", "dozens", "hundreds", "thousands", "millions", "billions", "double", "doubled", "doubling", "triple", "tripled",
  "tripling", "quadrupled", "half", "halved", "halving", "tenfold", "twofold", "threefold", "fivefold",
]);

const UNIT_ALIASES: Record<string, string> = {
  "%": "%", percent: "%", pct: "%",
  k: "k", thousand: "k", m: "m", mm: "m", million: "m", millions: "m", b: "b", bn: "b", billion: "b", billions: "b",
  x: "x", "×": "x", times: "x",
  ms: "ms", millisecond: "ms", milliseconds: "ms", s: "s", sec: "s", secs: "s", second: "s", seconds: "s",
  min: "min", mins: "min", minute: "min", minutes: "min", h: "h", hr: "h", hrs: "h", hour: "h", hours: "h",
  day: "day", days: "day", week: "wk", weeks: "wk", wk: "wk", wks: "wk", month: "mo", months: "mo", mo: "mo",
  year: "yr", years: "yr", yr: "yr", yrs: "yr",
  kb: "kb", mb: "mb", gb: "gb", tb: "tb", pb: "pb", rps: "rps", qps: "qps", tps: "tps", "+": "+",
};

/**
 * Numeric claims of a text as normalized tokens: "$2.5m", "40%", "3x",
 * "200ms", "1200", or "#dozens" for quantity words. Thousands separators
 * are removed and number words ("three") become digits.
 */
export function quantities(value: string): string[] {
  const text = value.normalize("NFKC").toLowerCase();
  const tokens: string[] = [];

  for (const match of text.matchAll(/[\p{L}]+/gu)) {
    if (QUANTITY_WORDS.has(match[0])) tokens.push(`#${match[0].replace(/s$/, "")}`);
  }

  // Number words become digits so "three services" and "3 services" agree.
  const withDigits = text.replace(/[\p{L}]+/gu, (word) => (NUMBER_WORDS[word] && !QUANTITY_WORDS.has(word) ? NUMBER_WORDS[word] : word));

  const pattern = /([$€£])?\s?(\d+(?:[.,]\d+)*)\s?(%|×|\+|[a-z]+)?/gu;
  for (const match of withDigits.matchAll(pattern)) {
    // Skip digits that are part of a word, e.g. "S3", "EC2", "log4j", "OAuth2".
    const digitsAt = (match.index ?? 0) + match[0].indexOf(match[2]);
    if (!match[1] && digitsAt > 0 && /[\p{L}]/u.test(withDigits[digitsAt - 1])) continue;
    const currency = match[1] ? "$" : "";
    const number = match[2].replace(/,(?=\d{3}\b)/g, "").replace(/,/g, ".");
    const unitWord = match[3] ?? "";
    const unit = UNIT_ALIASES[unitWord] ?? "";
    // A letter suffix that isn't a unit (e.g. "3d", "4th") keeps the number as is.
    tokens.push(`${currency}${number}${unit}`);
  }
  return Array.from(new Set(tokens));
}

/** Numeric claims in `text` that none of the sources make. */
export function novelQuantities(text: string, sources: string): string[] {
  const known = new Set(quantities(sources));
  return quantities(text).filter((token) => !known.has(token));
}

// ---------------------------------------------------------------------------
// Tool-shaped tokens and capitalized names
// ---------------------------------------------------------------------------

const TOKEN_EDGE = /^[^\p{L}\p{N}.#+]+|[^\p{L}\p{N}+#]+$/gu;

/**
 * Words that look like product, tool or company names: internal capitals
 * (GitHub), acronyms (AWS), letters with digits (S3), dotted or symbol names
 * (Node.js, C++, C#), and capitalized words that don't start a sentence.
 */
export function termTokens(value: string): string[] {
  const out: string[] = [];
  const pieces = value.normalize("NFKC").split(/\s+/);
  let sentenceStart = true;
  for (const raw of pieces) {
    if (!raw) continue;
    const endsSentence = /[.!?:;]["')\]]*$/.test(raw);
    for (const part of raw.split(/[-/–—]/)) {
      const token = part.replace(TOKEN_EDGE, "");
      if (!/[\p{L}]/u.test(token)) continue;
      const letters = token.replace(/[^\p{L}]/gu, "");
      const shaped =
        /^\p{Ll}+\p{Lu}/u.test(token) || // macOS, iPhone
        /\p{Ll}\p{Lu}/u.test(token.slice(1)) || // GitHub, PostgreSQL
        (letters.length >= 2 && letters === letters.toUpperCase() && /\p{Lu}/u.test(letters)) || // AWS, SAST
        (/[\p{L}]/u.test(token) && /\d/.test(token)) || // S3, EC2, OAuth2
        /[\p{L}\p{N}][.+#][\p{L}\p{N}+#]|[+#]$/u.test(token); // Node.js, C++, C#
      const capitalized = !sentenceStart && /^\p{Lu}/u.test(token);
      if (shaped || capitalized) out.push(token);
    }
    sentenceStart = endsSentence;
  }
  return Array.from(new Set(out));
}

// ---------------------------------------------------------------------------
// The verifier
// ---------------------------------------------------------------------------

function quoteList(values: string[]): string {
  return values.map((value) => `"${value}"`).join(", ");
}

/** Share of the text's trigrams that also occur in the sources, 0..1. */
export function groundedSimilarity(text: string, sources: string): number {
  const own = trigramSet(text);
  if (own.size === 0) return 0;
  const theirs = trigramSet(sources);
  let shared = 0;
  for (const gram of own) if (theirs.has(gram)) shared += 1;
  return shared / own.size;
}

/** Canonical names (lowercased) of the skills the sources show, through text or tags. */
function evidencedSkills(sources: BankBulletFact[], skills: SkillLike[]): Set<string> {
  const names = new Set<string>();
  for (const source of sources) {
    for (const skill of matchSkills(source.text, skills)) names.add(skill.name.toLowerCase());
    for (const tag of source.skills) names.add((findSkill(tag, skills)?.name ?? tag).toLowerCase());
  }
  return names;
}

/** True when a term is shown by the sources: as words in their text, or as a skill they evidence. */
function termEvidenced(term: string, sourceWords: string[], evidenced: Set<string>, skills: SkillLike[]): boolean {
  if (hasPhrase(sourceWords, term)) return true;
  const skill = findSkill(term, skills);
  return Boolean(skill && evidenced.has(skill.name.toLowerCase()));
}

/** Runs every check on one bullet. Pure: the same input always gives the same result. */
export function verifyBullet(candidate: CandidateBullet, context: VerifyContext): VerifyResult {
  const violations: Violation[] = [];
  const add = (rule: Violation["rule"], message: string, terms: string[] = []) => violations.push({ rule, message, terms });
  const text = typeof candidate.text === "string" ? collapseWhitespace(candidate.text) : "";

  // Format
  if (!text) add("format", "The bullet is empty.");
  if (text.length > MAX_BULLET_CHARS) add("format", `The bullet is ${text.length} characters; the limit is ${MAX_BULLET_CHARS}.`);
  if (typeof candidate.text === "string" && /[\n\r]/.test(candidate.text.trim())) add("format", "A bullet must be one line.");

  // Citations
  const ids = Array.isArray(candidate.sourceBulletIds) ? candidate.sourceBulletIds : [];
  const sources: BankBulletFact[] = [];
  if (ids.length === 0) add("citation", "The bullet cites no bank bullet; every bullet must cite its source.");
  if (ids.length > MAX_SOURCES) add("citation", `The bullet cites ${ids.length} bullets; at most ${MAX_SOURCES} can be merged.`);
  const seen = new Set<number>();
  for (const id of ids) {
    if (!Number.isInteger(id) || id <= 0) {
      add("citation", `${JSON.stringify(id)} is not a bullet ID.`, [String(id)]);
      continue;
    }
    if (seen.has(id)) {
      add("citation", `Bullet #${id} is cited twice.`, [String(id)]);
      continue;
    }
    seen.add(id);
    const source = context.bullets.get(id);
    if (!source) add("citation", `Bullet #${id} doesn't exist in your bank.`, [String(id)]);
    else if (source.status !== "approved") add("citation", `Bullet #${id} isn't approved (it is ${source.status}).`, [String(id)]);
    else if (source.roleId !== candidate.roleId) add("citation", `Bullet #${id} belongs to another role; bullets can't move between roles.`, [String(id)]);
    else sources.push(source);
  }

  // Operation
  if (candidate.operation === "merge" && ids.length !== 2) add("operation", "A merge must combine exactly two bullets of the same role.");
  if (candidate.operation !== "merge" && ids.length > 1) add("operation", `"${candidate.operation}" must cite exactly one bullet; use merge for two.`);
  const sourceText = sources.map((source) => source.text).join(" ");
  if ((candidate.operation === "verbatim" || candidate.operation === "reorder_only") && sources.length === 1) {
    if (normalizeForMatch(text) !== normalizeForMatch(sourceText)) add("operation", `Marked "${candidate.operation}" but the text differs from the source.`);
  }

  // Content checks need at least one valid source to compare against.
  if (sources.length === 0 || sources.length !== ids.length || !text) {
    return { ok: false, violations, similarity: sources.length > 0 && text ? round(groundedSimilarity(text, sourceText)) : 0 };
  }

  const sourceWords = words(sourceText);
  const textWords = words(text);
  const evidenced = evidencedSkills(sources, context.skills);

  // Numbers
  const novel = novelQuantities(text, sourceText);
  if (novel.length > 0) add("novel_number", `${quoteList(novel)} ${novel.length === 1 ? "is" : "are"} not in the source bullet(s).`, novel);

  // Skills from the alias table
  const novelSkills = matchSkills(text, context.skills)
    .map((skill) => skill.name)
    .filter((name) => !evidenced.has(name.toLowerCase()));
  if (novelSkills.length > 0) add("novel_skill", `${quoteList(novelSkills)} ${novelSkills.length === 1 ? "isn't" : "aren't"} shown by the source bullet(s) or their skill tags.`, novelSkills);

  // Tool-shaped tokens and capitalized names
  const novelTerms = termTokens(text).filter(
    (token) => !termEvidenced(token, sourceWords, evidenced, context.skills) && !novelSkills.some((name) => name.toLowerCase() === token.toLowerCase()),
  );
  if (novelTerms.length > 0) add("novel_term", `${quoteList(novelTerms)} ${novelTerms.length === 1 ? "is" : "are"} not in the source bullet(s).`, novelTerms);

  // JD terms the text says it used
  const allowed = context.allowedJdTerms ? new Set(context.allowedJdTerms.map((term) => term.toLowerCase())) : null;
  const badJd: string[] = [];
  for (const term of candidate.jdTermsUsed ?? []) {
    if (typeof term !== "string" || !term.trim()) continue;
    const clean = collapseWhitespace(term);
    if (allowed && !allowed.has(clean.toLowerCase())) badJd.push(clean);
    else if (!termEvidenced(clean, sourceWords, evidenced, context.skills)) badJd.push(clean);
  }
  if (badJd.length > 0) add("jd_term", `Job-description term(s) ${quoteList(badJd)} aren't evidenced by the source bullet(s).`, badJd);

  // Verb inflation
  const inflated: string[] = [];
  const inflationNotes: string[] = [];
  for (const group of context.rules.verbInflation) {
    const weaker = group.from.includes("*") ? null : group.from.find((verb) => hasPhrase(sourceWords, verb));
    if (!group.from.includes("*") && !weaker) continue;
    for (const strong of group.to) {
      if (inflated.includes(strong)) continue;
      if (hasPhrase(textWords, strong) && !hasPhrase(sourceWords, strong)) {
        inflated.push(strong);
        inflationNotes.push(weaker ? `"${strong}" overstates "${weaker}"` : `"${strong}" claims more than the source says`);
      }
    }
  }
  if (inflated.length > 0) add("verb_inflation", `${inflationNotes.join("; ")}.`, inflated);

  // Scope words
  const scope = context.rules.scopePhrases.filter((phrase) => hasPhrase(textWords, phrase) && !hasPhrase(sourceWords, phrase));
  if (scope.length > 0) add("scope_word", `New scope ${quoteList(scope)} isn't in the source bullet(s).`, scope);

  // Drift
  const similarity = groundedSimilarity(text, sourceText);
  if (similarity < context.rules.minSimilarity) {
    add("drift", `Only ${Math.round(similarity * 100)}% of the wording comes from the source bullet(s); at least ${Math.round(context.rules.minSimilarity * 100)}% must.`);
  }

  return { ok: violations.length === 0, violations, similarity: round(similarity) };
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * The operation a bullet really performs, from its text and citations: text
 * identical to its single source is verbatim (or reorder_only if so marked),
 * two sources are a merge, anything else is a reword. Labels from a model or
 * an imported draft are hints only.
 */
export function inferOperation(text: string, sources: BankBulletFact[], claimed: TailorOperationValue | undefined): TailorOperationValue {
  if (sources.length >= 2) return "merge";
  if (sources.length === 1 && normalizeForMatch(text) === normalizeForMatch(sources[0].text)) {
    return claimed === "reorder_only" ? "reorder_only" : "verbatim";
  }
  return "reword";
}

/** One sentence per violation, for the model's retry prompt and the review page. */
export function describeViolations(violations: Violation[]): string {
  return violations.map((violation) => `- ${violation.message}`).join("\n");
}
