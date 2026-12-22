/**
 * Shapes of a fit screen (docs/research/automated-job-search.md §4.2). No
 * server-only imports: the review inbox imports this file.
 */

export const VERDICTS = ["strong", "possible", "weak", "no"] as const;
export type Verdict = (typeof VERDICTS)[number];

export const SCREEN_TRACKS = ["swe", "appsec", "both", "neither"] as const;
export type ScreenTrack = (typeof SCREEN_TRACKS)[number];

export const REQUIREMENT_MET = ["yes", "partial", "no"] as const;
export type RequirementMet = (typeof REQUIREMENT_MET)[number];

export interface MustHave {
  /** Copied from the posting; checked in code to be an exact substring of it. */
  requirement: string;
  met: RequirementMet;
}

/** A validated screen: what the inbox shows. */
export interface FitScreen {
  /** 0-100, clamped in code. */
  fitScore: number;
  verdict: Verdict;
  track: ScreenTrack;
  mustHaves: MustHave[];
  whyFit: string[];
  concerns: string[];
  dealbreakers: string[];
  oneLine: string;
}

/** What the posting guard removed before the model saw the description. */
export interface GuardReport {
  /** Hidden HTML elements and comments. */
  hiddenElements: number;
  /** Zero-width, bidirectional-control and other invisible characters. */
  invisibleChars: number;
  /** Lines that addressed the model or tried to set the result (each cut to 160 characters). */
  droppedLines: string[];
  /** The description was longer than the model's share of the prompt and was cut. */
  truncated: boolean;
}

/** Where the candidate summary in the prompt came from, best first. */
export type CandidateSource = "track_bullets" | "all_bullets" | "roles" | "profiles";

/** Timings and token counts Ollama reported for the call. */
export interface ScreenStats {
  totalMs: number | null;
  loadMs: number | null;
  promptTokens: number | null;
  outputTokens: number | null;
}

/** The `result` JSON stored with every screen. */
export interface ScreenResultJson {
  /** Present when the screen is valid (status ok). */
  screen?: FitScreen;
  /** mustHaves the model gave that are not in the posting, removed by the substring check. */
  droppedRequirements?: string[];
  /** Why the reply failed validation (status failed). */
  errors?: string[];
  /** The model's reply, cut to 4,000 characters, kept when it failed validation. */
  reply?: string;
  guard: GuardReport;
  candidate: { source: CandidateSource; bullets: number };
  examples: number;
  stats?: ScreenStats;
}

export type ScreenStatus = "ok" | "failed" | "error";
