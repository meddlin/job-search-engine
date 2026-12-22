/**
 * One-off job ingestion.
 *
 *   npm run jobs:ingest                         # every configured source
 *   npm run jobs:ingest -- --source ats         # employer job boards only
 *   npm run jobs:ingest -- --source gmail --dry-run   # parse alerts, write nothing
 *   npm run jobs:ingest -- --source gmail --lookback-days 30
 *   npm run jobs:ingest -- --source resolve     # find employer boards for alert-only jobs
 *   npm run jobs:ingest -- --source screen      # score inbox postings with the local model
 *   npm run jobs:ingest -- --refilter           # re-apply search profiles to stored postings
 */
import { parseArgs } from "node:util";

import { ATS_SOURCE_KEY } from "@/lib/jobs/ingest/atsBoards";
import { RESOLVER_SOURCE_KEY } from "@/lib/jobs/resolve/alertResolver";
import { GMAIL_SOURCE_KEY, runSource, type SourceKey } from "@/lib/jobs/sources";
import { refilterPostings } from "@/lib/jobs/store";
import { SCREEN_SOURCE_KEY } from "@/lib/screening/run";
import type { RunSummary } from "@/lib/jobs/types";

// "all" means every ingestion source; fit scoring runs with --source screen or in the worker.
const SOURCE_ALIASES: Record<string, SourceKey[]> = {
  all: [ATS_SOURCE_KEY, GMAIL_SOURCE_KEY, RESOLVER_SOURCE_KEY],
  ats: [ATS_SOURCE_KEY],
  [ATS_SOURCE_KEY]: [ATS_SOURCE_KEY],
  gmail: [GMAIL_SOURCE_KEY],
  [GMAIL_SOURCE_KEY]: [GMAIL_SOURCE_KEY],
  resolve: [RESOLVER_SOURCE_KEY],
  [RESOLVER_SOURCE_KEY]: [RESOLVER_SOURCE_KEY],
  screen: [SCREEN_SOURCE_KEY],
  [SCREEN_SOURCE_KEY]: [SCREEN_SOURCE_KEY],
};

function printSummary(summary: RunSummary) {
  const { stats } = summary;
  console.log(
    `[${summary.sourceKey}] ${summary.status}` +
      (summary.runId ? ` (run #${summary.runId})` : "") +
      ` · ${stats.createdCount} new, ${stats.updatedCount} updated, ${stats.closedCount} closed,` +
      ` ${stats.fetchedCount} fetched, ${stats.requestCount} requests` +
      (summary.message ? ` · ${summary.message}` : ""),
  );
}

async function main() {
  const { values } = parseArgs({
    options: {
      source: { type: "string", default: "all" },
      "dry-run": { type: "boolean", default: false },
      "lookback-days": { type: "string" },
      company: { type: "string", multiple: true },
      refilter: { type: "boolean", default: false },
      quiet: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });

  if (values.help) {
    console.log(
      "Usage: npm run jobs:ingest -- [--source all|ats|gmail|resolve|screen] [--dry-run] [--lookback-days N] [--company ID ...] [--refilter]",
    );
    return;
  }

  if (values.refilter) {
    const updated = await refilterPostings();
    console.log(`Re-applied search profiles: ${updated} postings changed.`);
    return;
  }

  const sources = SOURCE_ALIASES[values.source ?? "all"];
  if (!sources) throw new Error(`Unknown --source "${values.source}". Use all, ats, gmail, resolve or screen.`);

  const lookbackDays = values["lookback-days"] ? Number(values["lookback-days"]) : undefined;
  if (lookbackDays !== undefined && !(lookbackDays > 0)) throw new Error("--lookback-days must be a positive number");
  const companyIds = values.company?.map(Number).filter((id) => Number.isInteger(id) && id > 0);
  const log = values.quiet ? undefined : (message: string) => console.log(`  ${message}`);

  let failed = false;
  for (const source of sources) {
    const summary = await runSource(source, {
      trigger: "cli",
      dryRun: values["dry-run"],
      lookbackDays,
      companyIds: companyIds?.length ? companyIds : undefined,
      log,
    });
    printSummary(summary);
    if (summary.status === "failed") failed = true;
  }
  process.exitCode = failed ? 1 : 0;
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => {
    // The Prisma pool keeps the event loop alive; exit once work is done.
    setTimeout(() => process.exit(), 50).unref();
  });
