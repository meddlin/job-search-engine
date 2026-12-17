import type { NormalizedPosting } from "../../types";
import type { SenderRule } from "../senders";
import { parseGenericAlert } from "./generic";
import { parseIndeedAlert } from "./indeed";
import { parseLinkedInAlert } from "./linkedin";

export interface EmailParseInput {
  html: string | null;
  text: string | null;
  rule: SenderRule;
  senderName?: string | null;
}

/** Runs the deterministic parser for the sender's board. Never throws. */
export function parseJobEmail(input: EmailParseInput): NormalizedPosting[] {
  try {
    switch (input.rule.parser) {
      case "linkedin":
        return parseLinkedInAlert(input);
      case "indeed":
        return parseIndeedAlert(input);
      default:
        return parseGenericAlert(input);
    }
  } catch {
    return [];
  }
}
