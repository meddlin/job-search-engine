/**
 * Text helpers for the resume library: normalization, pg_trgm-compatible
 * trigram similarity, and locating a bullet inside a resume's extracted text.
 *
 * The trigram rules follow PostgreSQL's pg_trgm: text is lowercased, split
 * into words of letters and digits, each word is padded with two spaces in
 * front and one behind, and similarity is |shared| / |union| of the unique
 * trigrams. So `similarity()` here agrees with the database's `similarity()`.
 */

const WORD = /[\p{L}\p{N}]+/gu;
const BULLET_GLYPHS = /[•●▪◦‣∙·■□➢➤►▶✓✔◆◇○]/g;
const LEADING_MARKER = /^\s*(?:[•●▪◦‣∙·■□➢➤►▶✓✔◆◇○*–—-]+|\d{1,2}[.)])\s+/u;

/** Collapses whitespace and trims. */
export function collapseWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/** Removes a leading bullet glyph, dash or "1." list marker. */
export function stripListMarker(value: string): string {
  return collapseWhitespace(value).replace(LEADING_MARKER, "").trim();
}

/**
 * Lowercased form used for exact "is this a substring" checks: Unicode
 * compatibility forms folded, curly quotes and dashes straightened, bullet
 * glyphs removed and whitespace collapsed.
 */
export function normalizeForMatch(value: string): string {
  return collapseWhitespace(
    value
      .normalize("NFKC")
      .replace(/[‘’‚′]/g, "'")
      .replace(/[“”„″]/g, '"')
      .replace(/[‐-―−]/g, "-")
      .replace(BULLET_GLYPHS, " ")
      .toLowerCase(),
  );
}

/** True when `needle` appears in `haystack` once both are normalized. */
export function containsNormalized(haystack: string, needle: string): boolean {
  const target = normalizeForMatch(needle);
  return target.length > 0 && normalizeForMatch(haystack).includes(target);
}

/** The pg_trgm trigrams of one (already lowercased) word. */
function wordTrigrams(word: string): string[] {
  const chars = Array.from(`  ${word} `);
  const grams: string[] = [];
  for (let index = 0; index + 3 <= chars.length; index += 1) {
    grams.push(chars[index] + chars[index + 1] + chars[index + 2]);
  }
  return grams;
}

/** The unique pg_trgm trigrams of a string. */
export function trigramSet(value: string): Set<string> {
  const set = new Set<string>();
  for (const match of value.toLowerCase().matchAll(WORD)) {
    for (const gram of wordTrigrams(match[0])) set.add(gram);
  }
  return set;
}

/** pg_trgm `similarity(a, b)`: shared trigrams over all trigrams, 0..1. */
export function similarity(a: string, b: string): number {
  const left = trigramSet(a);
  const right = trigramSet(b);
  if (left.size === 0 || right.size === 0) return 0;
  let shared = 0;
  for (const gram of left) if (right.has(gram)) shared += 1;
  return shared / (left.size + right.size - shared);
}

interface WordToken {
  start: number;
  end: number;
  grams: string[];
}

function tokenize(value: string): WordToken[] {
  const tokens: WordToken[] = [];
  for (const match of value.matchAll(WORD)) {
    const start = match.index ?? 0;
    tokens.push({ start, end: start + match[0].length, grams: wordTrigrams(match[0].toLowerCase()) });
  }
  return tokens;
}

export interface WindowMatch {
  /** pg_trgm similarity between the needle and the best run of words, 0..1. */
  score: number;
  /** Character offsets of that run in the haystack, widened to attached punctuation. */
  start: number;
  end: number;
}

/**
 * Finds the run of consecutive words in `haystack` most similar to `needle`
 * (pg_trgm similarity), trying runs a few words shorter and longer than the
 * needle. Linear in the haystack per run length: a sliding window keeps
 * trigram counts as words enter and leave.
 */
export function bestWindowMatch(needle: string, haystack: string): WindowMatch | null {
  const needleGrams = trigramSet(needle);
  const needleWords = Array.from(needle.matchAll(WORD)).length;
  const tokens = tokenize(haystack);
  if (needleGrams.size === 0 || tokens.length === 0) return null;

  const slack = Math.max(3, Math.ceil(needleWords * 0.25));
  const minSize = Math.max(1, needleWords - slack);
  const maxSize = Math.min(tokens.length, needleWords + slack);
  let best: { score: number; first: number; last: number } | null = null;

  for (let size = minSize; size <= maxSize; size += 1) {
    const counts = new Map<string, number>();
    let distinct = 0;
    let shared = 0;
    const add = (gram: string) => {
      const count = counts.get(gram) ?? 0;
      if (count === 0) {
        distinct += 1;
        if (needleGrams.has(gram)) shared += 1;
      }
      counts.set(gram, count + 1);
    };
    const remove = (gram: string) => {
      const count = counts.get(gram) ?? 0;
      if (count <= 1) {
        counts.delete(gram);
        distinct -= 1;
        if (needleGrams.has(gram)) shared -= 1;
      } else {
        counts.set(gram, count - 1);
      }
    };

    for (let index = 0; index < size; index += 1) tokens[index].grams.forEach(add);
    for (let first = 0; first + size <= tokens.length; first += 1) {
      if (first > 0) {
        tokens[first - 1].grams.forEach(remove);
        tokens[first + size - 1].grams.forEach(add);
      }
      const score = shared / (needleGrams.size + distinct - shared);
      if (!best || score > best.score) best = { score, first, last: first + size - 1 };
    }
  }

  if (!best) return null;
  let start = tokens[best.first].start;
  let end = tokens[best.last].end;
  // Keep punctuation that is part of the words, e.g. "$2M", "40%", "(SAST)."
  while (start > 0 && /[^\s\p{L}\p{N}•●▪◦‣∙·■□➢➤►▶✓✔◆◇○]/u.test(haystack[start - 1])) start -= 1;
  while (end < haystack.length && /[^\s\p{L}\p{N}]/u.test(haystack[end])) end += 1;
  return { score: best.score, start, end };
}

/**
 * Widens a match to the whole line when only a few words of the line are
 * outside it, e.g. when the model replaced the bullet's first verb. A leading
 * bullet glyph or "1." stays outside the span.
 */
export function snapToLine(source: string, start: number, end: number, maxWords = 3): { start: number; end: number } {
  let snappedStart = start;
  let snappedEnd = end;
  const lineStart = source.lastIndexOf("\n", start - 1) + 1;
  const head = source.slice(lineStart, start);
  const headWithoutMarker = head.replace(LEADING_MARKER, "").replace(/^\s+/, "");
  const headWords = Array.from(headWithoutMarker.matchAll(WORD)).length;
  if (headWords > 0 && headWords <= maxWords) snappedStart = lineStart + (head.length - headWithoutMarker.length);

  const newline = source.indexOf("\n", end);
  const lineEnd = newline === -1 ? source.length : newline;
  const tail = source.slice(end, lineEnd);
  const tailWords = Array.from(tail.matchAll(WORD)).length;
  if (tailWords > 0 && tailWords <= maxWords) snappedEnd = end + tail.trimEnd().length;
  return { start: snappedStart, end: snappedEnd };
}

/** Numbers in a string, with thousands separators removed ("1,200" -> "1200"). */
export function numbersIn(value: string): string[] {
  return Array.from(value.matchAll(/\d+(?:[.,]\d+)*/g), (match) => match[0].replace(/,(?=\d{3}\b)/g, ""));
}

/** Numbers in `text` that `source` doesn't contain. */
export function novelNumbers(text: string, source: string): string[] {
  const known = new Set(numbersIn(source));
  return Array.from(new Set(numbersIn(text).filter((number) => !known.has(number))));
}
