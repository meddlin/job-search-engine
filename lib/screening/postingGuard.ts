/**
 * The screening prompt's use of the shared posting guard
 * (lib/llm/postingGuard.ts): guard, then escape the prompt delimiters,
 * tidy whitespace and cap the length. The result is exactly what the model
 * sees, so requirement quotes are checked against it.
 */
import { sanitizeForModel, sanitizeHtmlForModel, stripInvisibleCharacters } from "@/lib/llm/postingGuard";

import type { GuardReport } from "./types";

const MAX_LISTED_LINES = 10;

/** Replaces `<` and `>` with look-alike angle quotes so posting text can't open or close `</job_posting>`. */
export function escapeDelimiters(text: string): string {
  return text.replace(/</g, "\u2039").replace(/>/g, "\u203A");
}

export interface GuardedDescription {
  /** Exactly what the model sees, and what requirement quotes are checked against. */
  text: string;
  report: GuardReport;
}

/** Guards a posting's description (the stored HTML, else its text) and caps its length. */
export function guardDescription(
  posting: { descriptionHtml: string | null; descriptionText: string | null },
  maxChars: number,
): GuardedDescription {
  const guarded = posting.descriptionHtml
    ? sanitizeHtmlForModel(posting.descriptionHtml)
    : sanitizeForModel(posting.descriptionText ?? "");
  let text = escapeDelimiters(guarded.text)
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const truncated = text.length > maxChars;
  if (truncated) {
    const cut = text.slice(0, maxChars);
    const lastBreak = cut.lastIndexOf("\n");
    text = lastBreak > maxChars * 0.8 ? cut.slice(0, lastBreak) : cut;
  }
  return {
    text,
    report: {
      hiddenElements: guarded.stats.hiddenElements,
      invisibleChars: guarded.stats.invisibleChars,
      droppedLines: guarded.findings
        .filter((finding) => finding.kind === "instruction_line")
        .slice(0, MAX_LISTED_LINES)
        .map((finding) => finding.sample),
      truncated,
    },
  };
}

/**
 * Cleans a short untrusted field (title, company, location, a past
 * decision's title) for the prompt: invisible characters removed, angle
 * brackets replaced, one line, capped.
 */
export function untrustedField(value: string | null | undefined, maxChars = 200): string {
  if (!value) return "";
  const cleaned = escapeDelimiters(stripInvisibleCharacters(value).text).replace(/\s+/g, " ").trim();
  return cleaned.length > maxChars ? `${cleaned.slice(0, maxChars - 1)}…` : cleaned;
}
