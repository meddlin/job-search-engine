/**
 * The export gate (appendix 04 §5.4): extract the text back out of the
 * rendered file the way an ATS would (unpdf for PDF, mammoth for DOCX, in
 * the same isolated child process the resume importer uses) and check it:
 * - every word of the snapshot appears, in order;
 * - the candidate's name comes first;
 * - the email and phone number are in the body text, near the top;
 * - no private-use (icon font) or replacement characters;
 * - section headings come through whole;
 * - the file is well under Greenhouse's 2.5 MB parse limit.
 * A file that fails any check is not stored.
 */
import { extractResumeText } from "../../import/extract";
import type { RoundTripCheck, RoundTripReport } from "../types";
import { expectedWords, renderedHeadings, roundTripWords, type RenderModel } from "./model";

export const MAX_EXPORT_BYTES = 2_000_000;
/** The contact details must appear within this many words of the start. */
const CONTACT_WINDOW_WORDS = 60;

const PRIVATE_USE = /[\uE000-\uF8FF\u{F0000}-\u{FFFFD}\u{100000}-\u{10FFFD}\uFFFD]/u;

function digits(value: string): string {
  return value.replace(/\D/g, "");
}

/** Index in `actual` after matching every expected word in order, or the first expected index that is missing. */
export function orderedSubsequence(expected: string[], actual: string[]): { ok: true } | { ok: false; missingIndex: number } {
  let cursor = 0;
  for (let index = 0; index < expected.length; index += 1) {
    while (cursor < actual.length && actual[cursor] !== expected[index]) cursor += 1;
    if (cursor >= actual.length) return { ok: false, missingIndex: index };
    cursor += 1;
  }
  return { ok: true };
}

/** Runs every check on text extracted from a rendered file. Pure. */
export function checkExtractedText(model: RenderModel, text: string, sizeBytes: number): RoundTripCheck[] {
  const checks: RoundTripCheck[] = [];
  const actual = roundTripWords(text);

  const nameWords = roundTripWords(model.name);
  const first = actual.slice(0, nameWords.length);
  checks.push({
    name: "name_first",
    ok: nameWords.length > 0 && first.join(" ") === nameWords.join(" "),
    detail: nameWords.length > 0 && first.join(" ") === nameWords.join(" ") ? "The name is the first text in the file." : `The file starts with "${first.join(" ")}" instead of the name.`,
  });

  const head = actual.slice(0, CONTACT_WINDOW_WORDS);
  const headText = head.join(" ");
  const contactProblems: string[] = [];
  const email = model.contact.find((value) => value.includes("@"));
  if (email && !` ${headText} `.includes(` ${roundTripWords(email).join(" ")} `)) contactProblems.push("the email address");
  const phone = model.contact.find((value) => digits(value).length >= 7 && !value.includes("@") && !/[a-z]{3,}/i.test(value));
  if (phone && !digits(headText).includes(digits(phone))) contactProblems.push("the phone number");
  if (!email && !phone) contactProblems.push("any email address or phone number (none in the profile)");
  checks.push({
    name: "contact_in_body",
    ok: contactProblems.length === 0,
    detail: contactProblems.length === 0 ? "Email and phone are in the body text under the name." : `Missing near the top of the body text: ${contactProblems.join(", ")}.`,
  });

  const expected = expectedWords(model);
  const order = orderedSubsequence(expected, actual);
  checks.push({
    name: "words_in_order",
    ok: order.ok,
    detail: order.ok
      ? `All ${expected.length} words came back in order.`
      : `Word ${order.missingIndex + 1} of ${expected.length} ("${expected[order.missingIndex]}") is missing or out of order, after "${expected.slice(Math.max(0, order.missingIndex - 6), order.missingIndex).join(" ")}".`,
  });

  const glyph = PRIVATE_USE.exec(text);
  checks.push({
    name: "no_private_use",
    ok: !glyph,
    detail: glyph ? `Found U+${glyph[0].codePointAt(0)!.toString(16).toUpperCase()} (an icon or unmappable glyph).` : "No icon, private-use or replacement characters.",
  });

  const lines = text.split("\n").map((line) => roundTripWords(line).join(" "));
  const fragmented = renderedHeadings(model).filter((heading) => !lines.some((line) => line.includes(roundTripWords(heading).join(" "))));
  checks.push({
    name: "headings",
    ok: fragmented.length === 0 && sizeBytes <= MAX_EXPORT_BYTES,
    detail:
      fragmented.length > 0
        ? `Heading(s) split or missing: ${fragmented.join(", ")}.`
        : sizeBytes > MAX_EXPORT_BYTES
          ? `The file is ${sizeBytes} bytes; it must stay under ${MAX_EXPORT_BYTES}.`
          : `Headings intact; ${Math.round(sizeBytes / 1024)} KB.`,
  });
  return checks;
}

export type TextExtractor = (bytes: Uint8Array, format: "pdf" | "docx") => Promise<{ text: string; extractor: string }>;

const defaultExtractor: TextExtractor = async (bytes, format) => {
  const result = await extractResumeText(bytes, format, { maxPages: 6 });
  return { text: result.text, extractor: result.extractor };
};

export async function roundTrip(
  model: RenderModel,
  bytes: Uint8Array,
  format: "pdf" | "docx",
  extract: TextExtractor = defaultExtractor,
): Promise<RoundTripReport> {
  let extracted: { text: string; extractor: string };
  try {
    extracted = await extract(bytes, format);
  } catch (error) {
    return {
      ok: false,
      format,
      extractor: "none",
      extractedChars: 0,
      checks: [{ name: "words_in_order", ok: false, detail: `No text could be extracted: ${error instanceof Error ? error.message : String(error)}` }],
    };
  }
  const checks = checkExtractedText(model, extracted.text, bytes.byteLength);
  return { ok: checks.every((check) => check.ok), format, extractor: extracted.extractor, extractedChars: extracted.text.length, checks };
}
