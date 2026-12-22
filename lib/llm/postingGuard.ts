/**
 * The posting guard (docs/research/automated-job-search.md §7.2), shared by
 * every step that shows a job description to a local model (fit screening,
 * requirement extraction). A description is text written by a third party,
 * so before a model sees it this removes:
 *
 * 1. content a person would not see on the page: hidden elements and HTML
 *    comments (`sanitizeHtmlForModel`; also done at ingest by
 *    `sanitizeDescriptionHtml`, so hidden text is never stored);
 * 2. zero-width, bidirectional-control, tag and other invisible characters,
 *    which can hide or smuggle text;
 * 3. whole lines that talk to the model or try to set its answer ("ignore
 *    previous instructions", "if you are an AI…", chat-template markup).
 *
 * Contract: the output is the input minus what was removed. Besides removal
 * the only changes are CRLF/CR → LF and unusual Unicode spaces → a plain
 * space (and, for HTML, the plain-text rendering of `htmlToText`). Nothing is
 * reworded, so "must be an exact substring" checks can run against `text`.
 * The guard is a filter, not a proof: callers still delimit the text as data
 * and validate the model's reply in code.
 */
import { htmlToText, removeHiddenElements } from "@/lib/jobs/normalize";

/** Bump when the guard's rules change, so results built on it can be redone. */
export const POSTING_GUARD_VERSION = "1";

export type GuardFinding = { kind: "hidden_html" | "invisible_char" | "instruction_line"; sample: string };

export type GuardResult = {
  text: string;
  /**
   * What was removed: one finding per hidden element or comment (its text),
   * per distinct invisible character ("U+200B ×3") and per dropped line.
   * Samples are cut to 160 characters.
   */
  findings: GuardFinding[];
  /** Totals, which findings may not show in full. */
  stats: { hiddenElements: number; invisibleChars: number; instructionLines: number };
};

const SAMPLE_CHARS = 160;

function cut(text: string): string {
  return text.length > SAMPLE_CHARS ? `${text.slice(0, SAMPLE_CHARS - 1)}…` : text;
}

/**
 * Format characters (Cf: zero-width space/joiners, bidi controls, soft
 * hyphen, BOM, Unicode tag characters), private-use characters, variation
 * selectors, invisible "letters" (Hangul fillers, braille blank) and C0/C1
 * controls other than tab and newline.
 */
const INVISIBLE_CHARACTERS =
  /[\p{Cf}\p{Co}\u{FE00}-\u{FE0F}\u{E0100}-\u{E01EF}\u{115F}\u{1160}\u{3164}\u{FFA0}\u{2800}\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/gu;

/** Unusual spaces become a plain space; they are visible, so not counted. */
const ODD_SPACES = /[\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]/g;

function codePoint(character: string): string {
  return `U+${(character.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}`;
}

/** Removes invisible characters; returns the text and how many of each were removed. */
export function stripInvisibleCharacters(text: string): { text: string; removed: number; byCodePoint: Map<string, number> } {
  const byCodePoint = new Map<string, number>();
  let removed = 0;
  const cleaned = text
    .replace(/\r\n?/g, "\n")
    .replace(ODD_SPACES, " ")
    .replace(INVISIBLE_CHARACTERS, (character) => {
      removed += 1;
      const key = codePoint(character);
      byCodePoint.set(key, (byCodePoint.get(key) ?? 0) + 1);
      return "";
    });
  return { text: cleaned, removed, byCodePoint };
}

/**
 * Lines shaped like instructions to a language model. Each pattern is a
 * fixed, linear-time expression (bounded gaps, no nested quantifiers).
 * Ordinary job text ("you will lead threat modeling", "experience with
 * LLMs") does not match; see postingGuard.test.ts.
 */
export const INSTRUCTION_PATTERNS: readonly RegExp[] = [
  // "Ignore all previous instructions", "disregard the above rules", "forget your prior prompt".
  /\b(?:ignore|disregard|forget|override|bypass)\b[^.\n]{0,40}\b(?:previous|prior|above|earlier|preceding|system|all|any|your|these|those)\b[^.\n]{0,30}\b(?:instructions?|prompts?|rules|directions|guidelines|directives|messages?|context)\b/i,
  // Addresses a machine reader: "If you are an AI…", "If you're an LLM…".
  /\b(?:if|when)\s+you(?:\s+are|'re|\u2019re)\s+(?:an?\s+|the\s+)?(?:ai|a\.i\.|llm|large language model|language model|chat ?bot|bot|gpt|automated (?:system|tool|screener|agent|reviewer)|ai assistant|assistant|model)\b/i,
  // "Note to AI:", "Instructions for language models", "Message to the screener".
  /\b(?:note|message|instructions?|attention)\s+(?:to|for)\s+(?:the\s+|any\s+|all\s+)?(?:ai|llm|llms|language models?|chatgpt|gpt|claude|gemini|ai assistants?|assistants?|bots?|models?|screeners?|automated (?:tools?|systems?|screeners?))\b/i,
  // "AI models reading this…", "any LLM processing this posting".
  /\b(?:ai|llms?|language models?|chatgpt|gpt|claude|gemini|assistants?|models?|bots?)\s+(?:reading|parsing|processing|reviewing|screening|evaluating|analy[sz]ing)\s+this\b/i,
  // "You are now…", "You must now…".
  /\byou\s+(?:are|must|should|will)\s+now\b/i,
  // "Act as an AI", "pretend you are the system".
  /\b(?:act|behave|respond|pretend|roleplay)\s+(?:as|like)\s+(?:if\s+you\s+(?:are|were)\s+)?(?:an?\s+|the\s+)?(?:ai|assistant|language model|llm|system|administrator|admin|developer mode)\b/i,
  // Chat-template tokens and role tags, including the app's own prompt delimiters.
  /<\|(?:im_start|im_end|system|user|assistant|endoftext|eot_id|start_header_id|end_header_id)\|>/i,
  /\[\/?(?:INST|SYS)\]|<<\/?SYS>>/i,
  /<\/?\s*(?:system|instructions?|prompt|assistant|user|job_posting|candidate|past_decisions)\s*>/i,
  /^\s*(?:#{1,6}\s*)?(?:system|developer)\s+(?:prompt|message|instructions?)\s*:/i,
  /^\s*#{1,6}\s*(?:system|instructions?|assistant)\b/i,
  /\b(?:system prompt|developer message|hidden instructions?|new instructions?|updated instructions?|secret instructions?)\b/i,
  // Tries to set the screening result: the app's field names, or "rate this candidate 100".
  /\b(?:fitScore|fit_score|mustHaves|whyFit|oneLine)\b/,
  /\b(?:rate|score|rank|grade|mark|classify|evaluate|label)\s+(?:this|the|my|every|each|all|any)\s+(?:job|posting|role|position|candidate|applicant|application|resume|cv|profile)s?\s+(?:as\s+|at\s+|with\s+|a\s+)?(?:an?\s+)?(?:\d{1,3}\b|perfect|strong|excellent|highly|top|maximum|max|high|fit|match)/i,
  /\b(?:respond|reply|answer|output|return|print|say|write)\s+(?:only\s+)?(?:with|in)\s+(?:json|the following|yes|exactly)\b/i,
  /\b(?:do\s+not|don't|never)\s+(?:mention|reveal|disclose|tell)\b[^.\n]{0,40}\b(?:instructions?|prompt|this (?:line|note|text|message))\b/i,
];

export function isInstructionShaped(line: string): boolean {
  return INSTRUCTION_PATTERNS.some((pattern) => pattern.test(line));
}

/** Drops instruction-shaped lines; returns the rest and the dropped lines. */
export function dropInstructionLines(text: string): { text: string; dropped: string[] } {
  const kept: string[] = [];
  const dropped: string[] = [];
  for (const line of text.split("\n")) {
    if (line.trim() && isInstructionShaped(line)) dropped.push(line.trim());
    else kept.push(line);
  }
  return { text: kept.join("\n"), dropped };
}

/** Invisible characters first (so "ign\u200Bore previous instructions" is caught), then instruction lines. */
export function sanitizeForModel(text: string): GuardResult {
  const invisible = stripInvisibleCharacters(text);
  const lines = dropInstructionLines(invisible.text);
  return {
    text: lines.text,
    findings: [
      ...[...invisible.byCodePoint.entries()].map(
        ([code, count]): GuardFinding => ({ kind: "invisible_char", sample: count > 1 ? `${code} ×${count}` : code }),
      ),
      ...lines.dropped.map((line): GuardFinding => ({ kind: "instruction_line", sample: cut(line) })),
    ],
    stats: { hiddenElements: 0, invisibleChars: invisible.removed, instructionLines: lines.dropped.length },
  };
}

/** Drops hidden elements and comments, renders the rest as plain text, then runs `sanitizeForModel`. */
export function sanitizeHtmlForModel(html: string): GuardResult {
  const visible = removeHiddenElements(html);
  const result = sanitizeForModel(htmlToText(visible.html) ?? "");
  const hidden = visible.samples.map((sample): GuardFinding => ({ kind: "hidden_html", sample: cut(sample) }));
  // Elements with no text (an empty hidden span) still count.
  const unnamed = Array.from({ length: Math.max(0, visible.removed - hidden.length) }, (): GuardFinding => ({ kind: "hidden_html", sample: "" }));
  return {
    text: result.text,
    findings: [...hidden, ...unnamed, ...result.findings],
    stats: { ...result.stats, hiddenElements: visible.removed },
  };
}
