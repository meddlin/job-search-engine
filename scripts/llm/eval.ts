/**
 * Measures the installed local models on your own labels and recommends a
 * default OLLAMA_MODEL. Read-only: it writes nothing to the database. The
 * report goes to reports/llm-eval/ (gitignored).
 *
 *   npm run llm:eval
 *   npm run llm:eval -- --models qwen3:8b,qwen2.5-coder:7b --sample 30 --budget-minutes 15
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { totalmem } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { formatMarkdown, formatSummary } from "@/lib/llm/eval/report";
import { EVAL_DEFAULTS, EVAL_LIMITS, EvalError, runModelEval } from "@/lib/llm/eval/run";

const REPORT_DIR = join(process.cwd(), "reports", "llm-eval");

function intOption(value: string | undefined, name: string): number | undefined {
  if (value === undefined) return undefined;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) throw new EvalError(`--${name} must be a whole number`);
  return parsed;
}

async function main() {
  const { values } = parseArgs({
    options: {
      models: { type: "string" },
      sample: { type: "string" },
      repeat: { type: "string" },
      "budget-minutes": { type: "string" },
      seed: { type: "string" },
      k: { type: "string" },
      quiet: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  if (values.help) {
    console.log(
      [
        "Usage: npm run llm:eval -- [--models a,b] [--sample N] [--repeat N] [--budget-minutes N] [--seed N] [--k N]",
        `  --models          installed models to compare (default: every installed chat model)`,
        `  --sample          labeled postings per model (default ${EVAL_DEFAULTS.sampleSize}, at most ${EVAL_LIMITS.sampleSize})`,
        `  --repeat          postings screened twice to measure consistency (default ${EVAL_DEFAULTS.repeat})`,
        `  --budget-minutes  total time for the whole run (default ${EVAL_DEFAULTS.budgetMinutes}, at most ${EVAL_LIMITS.budgetMinutes})`,
        `  --seed            sample seed; the same seed draws the same postings (default ${EVAL_DEFAULTS.seed})`,
        `  --k               k for precision@k (default ${EVAL_DEFAULTS.k})`,
      ].join("\n"),
    );
    return;
  }

  const report = await runModelEval({
    models: values.models?.split(",").map((name) => name.trim()).filter(Boolean),
    sampleSize: intOption(values.sample, "sample"),
    repeat: intOption(values.repeat, "repeat"),
    budgetMinutes: intOption(values["budget-minutes"], "budget-minutes"),
    seed: intOption(values.seed, "seed"),
    k: intOption(values.k, "k"),
    totalMemoryBytes: totalmem(),
    log: values.quiet ? undefined : (message) => console.log(`  ${message}`),
  });

  console.log("");
  console.log(formatSummary(report));

  const stamp = report.startedAt.replace(/[:.]/g, "-");
  mkdirSync(REPORT_DIR, { recursive: true });
  const markdownPath = join(REPORT_DIR, `${stamp}.md`);
  writeFileSync(markdownPath, formatMarkdown(report));
  writeFileSync(join(REPORT_DIR, `${stamp}.json`), `${JSON.stringify(report, null, 2)}\n`);
  console.log(`\nReport: ${markdownPath} (and .json with every posting)`);
}

main()
  .catch((error) => {
    console.error(error instanceof EvalError ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => {
    // The Prisma pool keeps the event loop alive; exit once work is done.
    setTimeout(() => process.exit(), 50).unref();
  });
