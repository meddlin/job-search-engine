import { prisma } from "@/lib/prisma";

import { ATS_ADAPTERS, atsHosts, getAtsAdapter, type AtsVendor } from "../ats";
import { buildUserAgent, FetchPolicyError, PoliteFetcher, type FetchAuditEntry } from "../fetcher";
import { completeSourceRun, failSourceRun, heartbeatSourceRun, startSourceRun } from "../runs";
import { loadProfiles, upsertPosting } from "../store";
import { emptyRunStats, type RunSummary, type RunTrigger } from "../types";

export const ATS_SOURCE_KEY = "ats_boards";

/** A sighting is closed after it is missing from this many consecutive complete fetches. */
export const MISSING_RUNS_TO_CLOSE = 2;

export function createAtsFetcher(onRequest?: (entry: FetchAuditEntry) => void): PoliteFetcher {
  return new PoliteFetcher({
    allowedHosts: atsHosts(),
    userAgent: buildUserAgent(process.env.JOB_FETCH_CONTACT),
    onRequest,
  });
}

export interface BoardCheck {
  ok: boolean;
  status: number | null;
  jobCount: number;
  companyName: string | null;
  sampleTitles: string[];
  error?: string;
}

/** One GET to confirm a board exists before it is added to the watch list. */
export async function checkBoard(
  vendor: AtsVendor,
  slug: string,
  fetcher: PoliteFetcher = createAtsFetcher(),
): Promise<BoardCheck> {
  const adapter = ATS_ADAPTERS[vendor];
  try {
    const response = await fetcher.get(adapter.listUrl(slug), { accept: adapter.accept });
    if (response.status === 404 || !response.body) {
      return { ok: false, status: response.status, jobCount: 0, companyName: null, sampleTitles: [], error: "Board not found" };
    }
    const parsed = adapter.parseList(response.body, { slug, companyName: slug });
    return {
      ok: true,
      status: response.status,
      jobCount: parsed.postings.length,
      companyName: parsed.companyName,
      sampleTitles: parsed.postings.slice(0, 5).map((posting) => posting.title),
    };
  } catch (error) {
    return {
      ok: false,
      status: error instanceof FetchPolicyError ? error.status : null,
      jobCount: 0,
      companyName: null,
      sampleTitles: [],
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/** Closes sightings missing from a complete fetch, then postings left with no open sightings. */
async function markMissing(companyId: number, source: string, seen: Set<string>, now: Date): Promise<number> {
  const open = await prisma.jobSighting.findMany({
    where: { source, closedAt: null, posting: { companyId } },
    select: { id: true, externalId: true, missingRuns: true, postingId: true },
  });
  let closed = 0;
  const touchedPostings = new Set<number>();
  for (const sighting of open) {
    if (seen.has(sighting.externalId)) continue;
    const missingRuns = sighting.missingRuns + 1;
    const shouldClose = missingRuns >= MISSING_RUNS_TO_CLOSE;
    await prisma.jobSighting.update({
      where: { id: sighting.id },
      data: { missingRuns, ...(shouldClose ? { closedAt: now } : {}) },
    });
    if (shouldClose) touchedPostings.add(sighting.postingId);
  }
  for (const postingId of touchedPostings) {
    const stillOpen = await prisma.jobSighting.count({ where: { postingId, closedAt: null } });
    if (stillOpen === 0) {
      await prisma.jobPosting.update({ where: { id: postingId }, data: { closedAt: now } });
      closed += 1;
    }
  }
  return closed;
}

export interface AtsIngestOptions {
  trigger: RunTrigger;
  /** Poll only these companies (default: every watched company). */
  companyIds?: number[];
  log?: (message: string) => void;
}

/** Polls every watched company's public ATS board once. */
export async function runAtsIngest(options: AtsIngestOptions): Promise<RunSummary> {
  const log = options.log ?? (() => {});
  const stats = emptyRunStats();
  const companies = await prisma.company.findMany({
    where: options.companyIds ? { id: { in: options.companyIds } } : { watch: true },
    orderBy: { lastPolledAt: { sort: "asc", nulls: "first" } },
  });
  if (companies.length === 0) {
    return { runId: null, sourceKey: ATS_SOURCE_KEY, status: "skipped", stats, message: "No watched companies" };
  }

  const runId = await startSourceRun(ATS_SOURCE_KEY, options.trigger);
  const requestsByHost: Record<string, number> = {};
  const fetcher = createAtsFetcher((entry) => {
    requestsByHost[entry.host] = (requestsByHost[entry.host] ?? 0) + 1;
  });
  const errors: Array<{ company: string; error: string }> = [];
  let notModified = 0;

  try {
    const profiles = await loadProfiles();
    for (const company of companies) {
      const adapter = getAtsAdapter(company.atsVendor);
      if (!adapter) {
        errors.push({ company: company.name, error: `Unsupported ATS: ${company.atsVendor}` });
        continue;
      }
      const now = new Date();
      try {
        const response = await fetcher.get(adapter.listUrl(company.atsSlug), { etag: company.etag, accept: adapter.accept });

        if (response.notModified) {
          notModified += 1;
          await prisma.jobSighting.updateMany({
            where: { source: adapter.vendor, closedAt: null, posting: { companyId: company.id } },
            data: { lastSeenAt: now },
          });
          await prisma.company.update({
            where: { id: company.id },
            data: { lastPolledAt: now, lastStatus: 304, lastError: null, consecutiveFailures: 0 },
          });
          log(`${company.name}: not modified`);
          continue;
        }

        if (response.status === 404 || !response.body) {
          throw new FetchPolicyError("Board not found (404). Check the slug.", response.url, response.status, false);
        }

        const parsed = adapter.parseList(response.body, { slug: company.atsSlug, companyName: company.name });
        stats.fetchedCount += parsed.postings.length;
        const seen = new Set<string>();
        for (const posting of parsed.postings) {
          const result = await upsertPosting(posting, { profiles, companyId: company.id, now });
          seen.add(posting.externalId);
          if (result.outcome === "created") stats.createdCount += 1;
          if (result.outcome === "updated" || result.outcome === "merged") stats.updatedCount += 1;
        }

        const complete =
          parsed.complete !== false && (parsed.reportedTotal === null || parsed.rawCount >= parsed.reportedTotal);
        if (complete) {
          stats.closedCount += await markMissing(company.id, adapter.vendor, seen, now);
        }

        const openPostingCount = await prisma.jobPosting.count({
          where: { companyId: company.id, closedAt: null },
        });
        await prisma.company.update({
          where: { id: company.id },
          data: {
            etag: response.etag,
            lastPolledAt: now,
            lastStatus: response.status,
            lastError: null,
            consecutiveFailures: 0,
            openPostingCount,
          },
        });
        log(`${company.name}: ${parsed.postings.length} open postings`);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        errors.push({ company: company.name, error: message });
        await prisma.company.update({
          where: { id: company.id },
          data: {
            lastPolledAt: now,
            lastStatus: error instanceof FetchPolicyError ? error.status : null,
            lastError: message.slice(0, 2000),
            consecutiveFailures: { increment: 1 },
          },
        });
        log(`${company.name}: ${message}`);
      }

      stats.requestCount = fetcher.requestCount;
      await heartbeatSourceRun(runId, stats);
    }

    stats.requestCount = fetcher.requestCount;
    const details = { companies: companies.length, notModified, errors, requestsByHost };
    await completeSourceRun(runId, stats, details);
    return {
      runId,
      sourceKey: ATS_SOURCE_KEY,
      status: "completed",
      stats,
      message: errors.length ? `${errors.length} of ${companies.length} boards had errors` : undefined,
      details,
    };
  } catch (error) {
    stats.requestCount = fetcher.requestCount;
    await failSourceRun(runId, error, stats, { errors, requestsByHost });
    return {
      runId,
      sourceKey: ATS_SOURCE_KEY,
      status: "failed",
      stats,
      message: error instanceof Error ? error.message : String(error),
    };
  }
}
