import { ollamaEnabled, ollamaModel } from "@/lib/ollama/client";
import { prisma } from "@/lib/prisma";
import { DEFAULT_MAX_MINUTES, DEFAULT_MAX_PER_RUN, runFitScreening, SCREEN_SOURCE_KEY } from "@/lib/screening/run";

import { ATS_ADAPTERS } from "./ats";
import { getGmailStatus } from "./gmail/config";
import { ATS_SOURCE_KEY, runAtsIngest } from "./ingest/atsBoards";
import { runGmailAlertIngest } from "./ingest/gmailAlerts";
import { probeVendors, RESOLVER_SOURCE_KEY, runAlertResolution } from "./resolve/alertResolver";
import { lastCompletedRun } from "./runs";
import type { RunSummary, RunTrigger } from "./types";

export const GMAIL_SOURCE_KEY = "gmail_alerts";

export type SourceKey =
  | typeof ATS_SOURCE_KEY
  | typeof GMAIL_SOURCE_KEY
  | typeof RESOLVER_SOURCE_KEY
  | typeof SCREEN_SOURCE_KEY;

export const SOURCE_KEYS: SourceKey[] = [ATS_SOURCE_KEY, GMAIL_SOURCE_KEY, RESOLVER_SOURCE_KEY, SCREEN_SOURCE_KEY];

/**
 * The source registry from the research doc (§2.5): each source records the
 * documentation its access rests on. Only "allowed" sources exist here; gray
 * and off-limits sources are deliberately not implemented.
 */
export interface SourceDefinition {
  key: SourceKey;
  /** ingest: fetches postings from outside; local: works on stored postings with the local model. */
  kind: "ingest" | "local";
  label: string;
  description: string;
  tosClass: "allowed";
  /** The documentation each ingest source's access rests on; empty for local steps. */
  basisUrls: string[];
  intervalMinutes: number;
}

function intervalFromEnv(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value >= 15 ? value : fallback;
}

export function sourceDefinitions(): SourceDefinition[] {
  return [
    {
      key: ATS_SOURCE_KEY,
      kind: "ingest",
      label: "Employer job boards",
      description: `Public job-board APIs and feeds (${Object.values(ATS_ADAPTERS)
        .map((adapter) => adapter.label)
        .join(", ")}) for the companies you watch.`,
      tosClass: "allowed",
      basisUrls: Object.values(ATS_ADAPTERS).map((adapter) => adapter.basisUrl),
      intervalMinutes: intervalFromEnv("JOB_ATS_INTERVAL_MINUTES", 360),
    },
    {
      key: GMAIL_SOURCE_KEY,
      kind: "ingest",
      label: "Gmail job alerts",
      description:
        "Job-alert emails (LinkedIn, Indeed and others) read from your own Gmail with a read-only token. No job board is contacted.",
      tosClass: "allowed",
      basisUrls: ["https://developers.google.com/workspace/gmail/api/auth/scopes"],
      intervalMinutes: intervalFromEnv("JOB_GMAIL_INTERVAL_MINUTES", 60),
    },
    {
      // Listed after Gmail so the worker resolves new alerts right after reading them.
      key: RESOLVER_SOURCE_KEY,
      kind: "ingest",
      label: "Alert job details",
      description: `Finds the employer's own job board for companies seen only in alert emails, by checking likely board names on ${probeVendors()
        .map((adapter) => adapter.label)
        .join(", ")}. A board is used only if it lists an alerted title; the full description, salary and apply link then replace the alert summary.`,
      tosClass: "allowed",
      basisUrls: probeVendors().map((adapter) => adapter.basisUrl),
      intervalMinutes: intervalFromEnv("JOB_RESOLVER_INTERVAL_MINUTES", 60),
    },
    {
      // Last, so a worker tick scores what the sources above just brought in.
      key: SCREEN_SOURCE_KEY,
      kind: "local",
      label: "Fit scoring",
      description: `Scores new inbox postings against your approved experience-bank bullets with your local Ollama model (${ollamaModel()}), newest first, at most ${process.env.JOB_SCREEN_MAX_PER_RUN || DEFAULT_MAX_PER_RUN} postings or ${process.env.JOB_SCREEN_MAX_MINUTES || DEFAULT_MAX_MINUTES} minutes per run. Nothing leaves your machine; scores are advisory.`,
      tosClass: "allowed",
      basisUrls: [],
      intervalMinutes: intervalFromEnv("JOB_SCREEN_INTERVAL_MINUTES", 60),
    },
  ];
}

export function isSourceKey(value: unknown): value is SourceKey {
  return (SOURCE_KEYS as unknown[]).includes(value);
}

export interface SourceStatus extends SourceDefinition {
  configured: boolean;
  configurationHint: string | null;
  running: boolean;
  lastRun: {
    id: number;
    status: string;
    trigger: string;
    startedAt: string;
    finishedAt: string | null;
    createdCount: number;
    updatedCount: number;
    closedCount: number;
    requestCount: number;
    errorMessage: string | null;
  } | null;
  lastSuccessAt: string | null;
  nextDueAt: string | null;
}

async function configuration(key: SourceKey): Promise<{ configured: boolean; hint: string | null }> {
  if (key === GMAIL_SOURCE_KEY) {
    const status = getGmailStatus();
    return { configured: status.configured, hint: status.configured ? null : (status.reason ?? "Run npm run gmail:auth") };
  }
  if (key === RESOLVER_SOURCE_KEY) {
    // Always ready: a run with no alert-only postings ends at once without a request.
    return { configured: true, hint: null };
  }
  if (key === SCREEN_SOURCE_KEY) {
    return ollamaEnabled()
      ? { configured: true, hint: null }
      : { configured: false, hint: "Turn Ollama on (OLLAMA_ENABLED=1) to score postings" };
  }
  const watched = await prisma.company.count({ where: { watch: true } });
  return { configured: watched > 0, hint: watched > 0 ? null : "Add a company to watch" };
}

export async function getSourceStatuses(): Promise<SourceStatus[]> {
  const statuses: SourceStatus[] = [];
  for (const definition of sourceDefinitions()) {
    const [config, lastRun, lastSuccess] = await Promise.all([
      configuration(definition.key),
      prisma.sourceRun.findFirst({ where: { sourceKey: definition.key }, orderBy: { startedAt: "desc" } }),
      lastCompletedRun(definition.key),
    ]);
    const nextDue = lastSuccess
      ? new Date(lastSuccess.startedAt.getTime() + definition.intervalMinutes * 60_000)
      : null;
    statuses.push({
      ...definition,
      configured: config.configured,
      configurationHint: config.hint,
      running: lastRun?.status === "running",
      lastRun: lastRun
        ? {
            id: lastRun.id,
            status: lastRun.status,
            trigger: lastRun.trigger,
            startedAt: lastRun.startedAt.toISOString(),
            finishedAt: lastRun.finishedAt?.toISOString() ?? null,
            createdCount: lastRun.createdCount,
            updatedCount: lastRun.updatedCount,
            closedCount: lastRun.closedCount,
            requestCount: lastRun.requestCount,
            errorMessage: lastRun.errorMessage,
          }
        : null,
      lastSuccessAt: lastSuccess?.startedAt.toISOString() ?? null,
      nextDueAt: nextDue?.toISOString() ?? null,
    });
  }
  return statuses;
}

export interface RunSourceOptions {
  trigger: RunTrigger;
  dryRun?: boolean;
  lookbackDays?: number;
  companyIds?: number[];
  log?: (message: string) => void;
}

export async function runSource(key: SourceKey, options: RunSourceOptions): Promise<RunSummary> {
  if (key === ATS_SOURCE_KEY) {
    return runAtsIngest({ trigger: options.trigger, companyIds: options.companyIds, log: options.log });
  }
  if (key === RESOLVER_SOURCE_KEY) {
    return runAlertResolution({ trigger: options.trigger, log: options.log });
  }
  if (key === SCREEN_SOURCE_KEY) {
    return runFitScreening({ trigger: options.trigger, log: options.log });
  }
  return runGmailAlertIngest({
    trigger: options.trigger,
    dryRun: options.dryRun,
    lookbackDays: options.lookbackDays,
    log: options.log,
  });
}

/** Failed runs are retried sooner than the normal interval, but never in a tight loop. */
export const FAILED_RUN_RETRY_MINUTES = 30;

/**
 * True when the source has never run, or its interval has elapsed since the
 * last run started. A failed last run is retried after at most 30 minutes.
 */
export async function isSourceDue(definition: SourceDefinition, now = new Date()): Promise<boolean> {
  const last = await prisma.sourceRun.findFirst({
    where: { sourceKey: definition.key },
    orderBy: { startedAt: "desc" },
  });
  if (!last) return true;
  if (last.status === "running") return false;
  const waitMinutes =
    last.status === "failed"
      ? Math.min(definition.intervalMinutes, FAILED_RUN_RETRY_MINUTES)
      : definition.intervalMinutes;
  return now.getTime() - last.startedAt.getTime() >= waitMinutes * 60_000;
}
