const STOP_WORDS = new Set(["and", "the", "of", "a", "an", "for", "to", "in", "at", "with", "remote", "hybrid", "onsite"]);

/** Similarity needed for two different normalized titles to count as the same job. */
export const TITLE_MATCH_THRESHOLD = 0.8;

export function titleTokens(normTitle: string): Set<string> {
  return new Set(normTitle.split(" ").filter((token) => token && !STOP_WORDS.has(token)));
}

/** Jaccard similarity of the meaningful words in two normalized titles. */
export function titleSimilarity(a: string, b: string): number {
  if (a === b) return 1;
  const left = titleTokens(a);
  const right = titleTokens(b);
  if (left.size === 0 || right.size === 0) return 0;
  let shared = 0;
  for (const token of left) if (right.has(token)) shared += 1;
  return shared / (left.size + right.size - shared);
}

function locationWords(location: string | null): Set<string> {
  return new Set(
    (location ?? "")
      .toLowerCase()
      .split(/[^a-z]+/)
      .filter((word) => word.length > 2 && !["remote", "hybrid", "united", "states"].includes(word)),
  );
}

function locationOverlap(a: string | null, b: string | null): number {
  const left = locationWords(a);
  if (left.size === 0) return 0;
  let shared = 0;
  for (const word of locationWords(b)) if (left.has(word)) shared += 1;
  return shared;
}

export interface TitleCandidate {
  normTitle: string;
  locationText: string | null;
}

/**
 * Index of the candidate that is the same job as `target`, or -1.
 * Exact title matches win (ties broken by shared location words); otherwise
 * the most similar title at or above the threshold.
 */
export function bestTitleMatch(target: TitleCandidate, candidates: TitleCandidate[]): number {
  let best = -1;
  let bestScore = 0;
  let bestLocation = -1;
  candidates.forEach((candidate, index) => {
    const score = titleSimilarity(target.normTitle, candidate.normTitle);
    if (score < TITLE_MATCH_THRESHOLD) return;
    const location = locationOverlap(target.locationText, candidate.locationText);
    if (score > bestScore || (score === bestScore && location > bestLocation)) {
      best = index;
      bestScore = score;
      bestLocation = location;
    }
  });
  return best;
}
