import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { isOllamaAvailable } from "@/lib/ollama/client";
import { prisma } from "@/lib/prisma";

import { checkDmarc, classifyMessage, dmarcRequired } from "../email/classify";
import { extractBodies, readMetadata } from "../email/mime";
import { extractJobsWithOllama } from "../email/ollamaFallback";
import { parseJobEmail } from "../email/parsers";
import { buildGmailQuery } from "../email/senders";
import { createGmailClientFromDisk, type GmailClient } from "../gmail/client";
import { getGmailStatus } from "../gmail/config";
import { GmailReauthRequiredError } from "../gmail/oauth";
import { completeSourceRun, failSourceRun, heartbeatSourceRun, startSourceRun } from "../runs";
import { loadProfiles, upsertPosting } from "../store";
import { emptyRunStats, type NormalizedPosting, type RunSummary, type RunTrigger } from "../types";

export const GMAIL_SOURCE_KEY = "gmail_alerts";

/** First run looks back further; later runs only need the last few days. */
export const FIRST_RUN_LOOKBACK_DAYS = 14;
export const DEFAULT_LOOKBACK_DAYS = 3;
export const DEFAULT_MAX_MESSAGES = 300;

export interface GmailAlertIngestOptions {
  trigger: RunTrigger;
  dryRun?: boolean;
  lookbackDays?: number;
  maxMessages?: number;
  log?: (message: string) => void;
}

/** Injection points for tests. */
export interface GmailAlertIngestDeps {
  client?: Pick<GmailClient, "listMessageIds" | "getMessageMetadata" | "getMessageFull" | "requestCount">;
  ollamaAvailable?: () => Promise<boolean>;
  extractWithOllama?: typeof extractJobsWithOllama;
  isConfigured?: () => { configured: boolean; reason?: string };
}

type EmailStatus = "parsed" | "no_jobs" | "rejected_auth" | "not_job" | "application_update" | "unknown_sender" | "error";

interface EmailRecord {
  gmailMessageId: string;
  fromAddress: string;
  subject: string | null;
  receivedAt: Date | null;
  sourceKey: string;
  status: EmailStatus;
  parser: string | null;
  jobsFound: number;
  errorMessage: string | null;
}

function saveUnparsedHtml(messageId: string, html: string | null, log: (message: string) => void): void {
  if (process.env.GMAIL_SAVE_UNPARSED !== "1" || !html) return;
  const directory = resolve(process.cwd(), ".secrets", "unparsed");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const path = join(directory, `${messageId.replace(/[^a-z0-9]/gi, "")}.html`);
  writeFileSync(path, html, { mode: 0o600 });
  chmodSync(path, 0o600);
  log(`  saved unparsed email to ${path}`);
}

function describe(posting: NormalizedPosting): string {
  const company = posting.companyName || "unknown company";
  const location = posting.locationText ? ` (${posting.locationText})` : "";
  return `${posting.title} at ${company}${location}`;
}

/**
 * Reads job-alert emails from Gmail (read-only), parses them
 * deterministically (local Ollama only as a validated fallback), and upserts
 * the jobs. Email bodies are never stored; one audit row per message is.
 */
export async function runGmailAlertIngest(
  options: GmailAlertIngestOptions,
  deps: GmailAlertIngestDeps = {},
): Promise<RunSummary> {
  const log = options.log ?? (() => {});
  const dryRun = options.dryRun === true;
  const stats = emptyRunStats();
  const details = {
    query: "",
    dryRun,
    messagesListed: 0,
    alreadyProcessed: 0,
    processed: 0,
    jobEmails: 0,
    ignored: 0,
    rejectedAuth: 0,
    noJobs: 0,
    ollamaUsed: 0,
    ollamaUnavailable: false,
    errors: 0,
  };

  const status = (deps.isConfigured ?? getGmailStatus)();
  if (!status.configured) {
    return { runId: null, sourceKey: GMAIL_SOURCE_KEY, status: "skipped", stats, message: status.reason };
  }

  const runId = dryRun ? null : await startSourceRun(GMAIL_SOURCE_KEY, options.trigger);
  let client: GmailAlertIngestDeps["client"] | undefined;

  try {
    client = deps.client ?? createGmailClientFromDisk();

    let isFirstRun = true;
    try {
      isFirstRun = (await prisma.ingestedEmail.count()) === 0;
    } catch (error) {
      if (!dryRun) throw error;
    }
    const lookbackDays = options.lookbackDays ?? (isFirstRun ? FIRST_RUN_LOOKBACK_DAYS : DEFAULT_LOOKBACK_DAYS);
    details.query = buildGmailQuery(lookbackDays);
    log(`Gmail query: ${details.query}`);

    const listed = await client.listMessageIds(details.query, { maxPages: 10 });
    details.messagesListed = listed.length;

    // Messages already handled are skipped; ones that errored are retried.
    let known = new Set<string>();
    try {
      const rows = await prisma.ingestedEmail.findMany({
        where: { gmailMessageId: { in: listed }, NOT: { status: "error" } },
        select: { gmailMessageId: true },
      });
      known = new Set(rows.map((row) => row.gmailMessageId));
    } catch (error) {
      if (!dryRun) throw error;
    }
    const pending = listed
      .filter((id) => !known.has(id))
      .slice(0, options.maxMessages ?? DEFAULT_MAX_MESSAGES)
      .reverse(); // oldest first
    details.alreadyProcessed = listed.length - listed.filter((id) => !known.has(id)).length;
    log(`${listed.length} matching messages, ${pending.length} new to process`);

    const profiles = dryRun ? [] : await loadProfiles();
    let ollamaReady: boolean | null = null;

    for (const [index, messageId] of pending.entries()) {
      const record: EmailRecord = {
        gmailMessageId: messageId,
        fromAddress: "",
        subject: null,
        receivedAt: null,
        sourceKey: "ignored",
        status: "error",
        parser: null,
        jobsFound: 0,
        errorMessage: null,
      };

      try {
        const meta = readMetadata(await client.getMessageMetadata(messageId));
        record.fromAddress = (meta.fromAddress ?? meta.from ?? "").slice(0, 500);
        record.receivedAt = meta.date;
        const classification = classifyMessage(meta);
        record.sourceKey = classification.sourceKey;

        if (classification.status !== "job_alert" || !classification.rule) {
          // Not a job alert: keep no subject (it may be a personal message notification).
          record.status = classification.status === "job_alert" ? "unknown_sender" : classification.status;
          details.ignored += 1;
        } else {
          const rule = classification.rule;
          record.subject = meta.subject?.slice(0, 1000) ?? null;
          details.jobEmails += 1;

          const dmarc = checkDmarc(meta.authenticationResults, rule.domains);
          if (dmarcRequired() && !dmarc.pass) {
            record.status = "rejected_auth";
            record.errorMessage = dmarc.reason;
            details.rejectedAuth += 1;
            log(`  rejected ${messageId} from ${record.fromAddress}: ${dmarc.reason}`);
          } else {
            const full = await client.getMessageFull(messageId);
            const bodies = extractBodies(full.payload);
            const senderName = meta.from?.replace(/<[^>]*>/g, "").replace(/"/g, "").trim() || null;

            let postings = parseJobEmail({ html: bodies.html, text: bodies.text, rule, senderName });
            record.parser = "deterministic";

            if (postings.length === 0) {
              ollamaReady ??= await (deps.ollamaAvailable ?? (() => isOllamaAvailable()))();
              if (ollamaReady) {
                try {
                  postings = await (deps.extractWithOllama ?? extractJobsWithOllama)({
                    html: bodies.html,
                    text: bodies.text,
                    subject: meta.subject,
                    rule,
                  });
                  record.parser = "ollama";
                  details.ollamaUsed += 1;
                } catch (error) {
                  record.errorMessage = `Ollama fallback failed: ${error instanceof Error ? error.message : String(error)}`;
                }
              } else {
                details.ollamaUnavailable = true;
              }
            }

            if (postings.length === 0) {
              record.status = "no_jobs";
              details.noJobs += 1;
              log(`  no jobs found in "${meta.subject ?? ""}" (${rule.board})`);
              saveUnparsedHtml(messageId, bodies.html, log);
            } else {
              record.status = "parsed";
              record.jobsFound = postings.length;
              stats.fetchedCount += postings.length;
              for (const posting of postings) {
                posting.raw = { ...(posting.raw as object), gmailMessageId: messageId };
                if (dryRun) {
                  log(`  [dry-run] ${posting.source}: ${describe(posting)} ${posting.url ?? ""}`);
                  continue;
                }
                const result = await upsertPosting(posting, { profiles });
                if (result.outcome === "created") stats.createdCount += 1;
                else if (result.outcome === "updated" || result.outcome === "merged") stats.updatedCount += 1;
              }
              log(`  ${postings.length} job(s) from "${meta.subject ?? ""}" via ${record.parser} parser`);
            }
          }
        }
      } catch (error) {
        if (error instanceof GmailReauthRequiredError) throw error;
        record.status = "error";
        record.errorMessage = (error instanceof Error ? error.message : String(error)).slice(0, 2000);
        details.errors += 1;
        log(`  error on message ${messageId}: ${record.errorMessage}`);
      }

      details.processed += 1;
      if (!dryRun) {
        const { gmailMessageId, ...rest } = record;
        await prisma.ingestedEmail.upsert({
          where: { gmailMessageId },
          create: record,
          update: rest,
        });
        if (runId !== null && index % 10 === 9) {
          await heartbeatSourceRun(runId, { ...stats, requestCount: client.requestCount });
        }
      }
    }

    stats.requestCount = client.requestCount;
    if (runId !== null) await completeSourceRun(runId, stats, details);
    log(
      `Done: ${details.jobEmails} job email(s), ${stats.fetchedCount} job(s) parsed, ${stats.createdCount} new, ${stats.updatedCount} updated${dryRun ? " (dry run, nothing saved)" : ""}`,
    );
    return { runId, sourceKey: GMAIL_SOURCE_KEY, status: "completed", stats, details };
  } catch (error) {
    stats.requestCount = client?.requestCount ?? stats.requestCount;
    if (runId !== null) await failSourceRun(runId, error, stats, details);
    const message = error instanceof Error ? error.message : String(error);
    log(`Gmail ingest failed: ${message}`);
    return { runId, sourceKey: GMAIL_SOURCE_KEY, status: "failed", stats, message, details };
  }
}
