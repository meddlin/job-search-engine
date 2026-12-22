/** Formats an evaluation report as a console table and as Markdown. */
import type { EvalReport } from "./run";
import type { ModelResult } from "./recommend";

const COLUMNS = ["Model", "Params", "Valid", "Agree", "Kappa", "ROC AUC", "P@k", "Repeat", "s/posting", "Load s"] as const;

function percent(value: number | null): string {
  return value === null ? "–" : `${Math.round(value * 100)}%`;
}

function fixed(value: number | null, digits = 2): string {
  return value === null ? "–" : value.toFixed(digits);
}

export function resultRow(result: ModelResult): string[] {
  if (result.error) return [result.model, result.parameterSize ?? "?", "–", "–", "–", "–", "–", "–", "–", "–"];
  const repeat = result.consistency;
  return [
    result.model,
    result.parameterSize ?? "?",
    `${result.valid}/${result.attempted}${result.stoppedByBudget ? "*" : ""}`,
    percent(result.agreement.accuracy),
    fixed(result.agreement.kappa),
    result.auc === null ? "–" : `${result.auc.toFixed(2)} ±${fixed(result.aucStandardError)}`,
    result.precisionAtK === null ? "–" : `${fixed(result.precisionAtK)} @${result.k}`,
    repeat.pairs === 0
      ? "–"
      : `${Math.round((repeat.sameVerdict ?? 0) * repeat.pairs)}/${repeat.pairs} ±${fixed(repeat.meanAbsScoreDiff, 1)}`,
    fixed(result.secondsPerPosting, 1),
    fixed(result.loadSeconds, 1),
  ];
}

/** A plain fixed-width table for the terminal. */
export function formatTable(results: ModelResult[]): string {
  const rows = [COLUMNS as readonly string[], ...results.map(resultRow)];
  const widths = COLUMNS.map((_, column) => Math.max(...rows.map((row) => row[column].length)));
  return rows
    .map((row, index) => {
      const line = row.map((cell, column) => cell.padEnd(widths[column])).join("  ").trimEnd();
      return index === 0 ? `${line}\n${widths.map((width) => "-".repeat(width)).join("  ")}` : line;
    })
    .join("\n");
}

export const COLUMN_NOTES = [
  "Valid: replies that passed validation / postings screened (* = the time budget ran out first).",
  "Agree: the model's call (verdict strong or possible) matches your label. Kappa: agreement beyond chance (0 = chance, 1 = perfect).",
  "ROC AUC: chance a fit posting scores above a not-fit one (0.5 = chance), ± one standard error (Hanley-McNeil).",
  "P@k: share of the k best-scored postings you labeled fit.",
  "Repeat: same verdict on a second run of the same posting / repeated postings, ± mean score difference.",
  "s/posting: mean seconds per screen with the model loaded. Load s: time to load the model.",
];

export function formatSummary(report: EvalReport): string {
  const { recommendation } = report;
  const lines = [
    formatTable(report.results),
    "",
    ...COLUMN_NOTES.map((note) => `  ${note}`),
    "",
    recommendation.model
      ? `Recommended: OLLAMA_MODEL=${recommendation.model}`
      : "Recommended: none of the installed models (see below)",
    `  ${recommendation.reason}`,
    `Larger model: ${recommendation.larger.text}`,
    ...recommendation.notes.map((note) => `Note: ${note}`),
  ];
  return lines.join("\n");
}

export function formatMarkdown(report: EvalReport): string {
  const header = `| ${COLUMNS.join(" | ")} |`;
  const divider = `|${COLUMNS.map(() => "---").join("|")}|`;
  const rows = report.results.map((result) => `| ${resultRow(result).join(" | ")} |`);
  const { recommendation } = report;
  return [
    `# Local model evaluation, ${report.startedAt}`,
    "",
    `Prompt version \`${report.promptVersion}\` · sample ${report.sample.size} postings (${report.sample.positives} fit, ${report.sample.negatives} not fit) of ${report.labels.total} labels (${report.labels.fromTriage} from triage, ${report.labels.fromLabelView} from the Label view) · seed ${report.settings.seed} · ${report.settings.repeat} repeats · budget ${report.settings.budgetMinutes} min · ${report.machine.totalMemoryGb} GB memory`,
    "",
    header,
    divider,
    ...rows,
    "",
    ...COLUMN_NOTES.map((note) => `- ${note}`),
    "",
    "## Recommendation",
    "",
    recommendation.model ? `**OLLAMA_MODEL=${recommendation.model}**. ${recommendation.reason}` : recommendation.reason,
    "",
    `**Larger model:** ${recommendation.larger.text}`,
    ...(recommendation.notes.length ? ["", ...recommendation.notes.map((note) => `- ${note}`)] : []),
    ...(report.skippedModels.length
      ? ["", "## Skipped models", "", ...report.skippedModels.map((entry) => `- ${entry.name}: ${entry.reason}`)]
      : []),
    "",
    `Per-posting results are in the JSON report next to this file. Finished ${report.finishedAt}.`,
    "",
  ].join("\n");
}
