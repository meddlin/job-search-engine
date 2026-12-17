/**
 * Long-running scheduler: every minute it checks each source and runs the
 * ones that are due (employer boards every 6 h, Gmail alerts every hour by
 * default; see lib/jobs/sources.ts). State lives in the source_runs table,
 * so restarting the worker — or a laptop waking from sleep — simply catches up.
 *
 *   npm run jobs:worker
 *   docker compose --profile worker up -d worker
 */
import { isSourceDue, runSource, sourceDefinitions } from "@/lib/jobs/sources";
import { SourceAlreadyRunningError } from "@/lib/jobs/runs";

const TICK_MS = Number(process.env.JOB_WORKER_TICK_MS) || 60_000;

let stopping = false;
let wake: (() => void) | null = null;

function stop(signal: string) {
  if (stopping) return;
  stopping = true;
  console.log(`[worker] ${signal} received; finishing the current step and exiting`);
  wake?.();
}
process.on("SIGINT", () => stop("SIGINT"));
process.on("SIGTERM", () => stop("SIGTERM"));

function sleep(ms: number) {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    wake = () => {
      clearTimeout(timer);
      resolve();
    };
  });
}

function timestamp() {
  return new Date().toISOString();
}

async function tick() {
  for (const definition of sourceDefinitions()) {
    if (stopping) return;
    try {
      if (!(await isSourceDue(definition))) continue;
      const summary = await runSource(definition.key, {
        trigger: "schedule",
        log: (message) => console.log(`[${timestamp()}] [${definition.key}] ${message}`),
      });
      if (summary.status === "skipped") continue;
      const { stats } = summary;
      console.log(
        `[${timestamp()}] [${definition.key}] ${summary.status}: ${stats.createdCount} new, ` +
          `${stats.updatedCount} updated, ${stats.closedCount} closed, ${stats.requestCount} requests` +
          (summary.message ? ` (${summary.message})` : ""),
      );
    } catch (error) {
      if (error instanceof SourceAlreadyRunningError) continue;
      console.error("[%s] [%s] error: %s", timestamp(), definition.key, error instanceof Error ? error.message : String(error));
    }
  }
}

async function main() {
  console.log(`[worker] started; checking sources every ${Math.round(TICK_MS / 1000)}s`);
  while (!stopping) {
    await tick();
    if (!stopping) await sleep(TICK_MS);
  }
  console.log("[worker] stopped");
  process.exit(0);
}

void main();
