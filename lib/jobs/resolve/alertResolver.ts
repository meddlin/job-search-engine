import type { Company } from "@prisma/client";

import { prisma } from "@/lib/prisma";

import { ATS_ADAPTERS, getAtsAdapter, type AtsAdapter } from "../ats";
import { FetchPolicyError, type PoliteFetcher } from "../fetcher";
import { applyBoardResponse, createAtsFetcher } from "../ingest/atsBoards";
import { normalizeCompany, normalizeTitle } from "../normalize";
import { completeSourceRun, failSourceRun, heartbeatSourceRun, startSourceRun } from "../runs";
import { absorbPosting, loadProfiles } from "../store";
import { emptyRunStats, type RunSummary, type RunTrigger } from "../types";
import { bestTitleMatch, type TitleCandidate } from "./match";
import { slugCandidates } from "./slugs";

/**
 * The alert resolver: job-alert emails name a company and a title but carry
 * no description. For each company seen only in alerts, it looks for the
 * employer's public ATS board (by guessing board names on vendors that answer
 * unknown names with a clean 404), and accepts a board only when it lists one
 * of the alerted titles. The board's postings are stored like any other poll,
 * and each alert posting is folded into the matching board posting, which
 * brings the full description, salary and apply link.
 */
export const RESOLVER_SOURCE_KEY = "alert_resolver";

/** A company with no board found is tried again after this long. */
export const RETRY_AFTER_DAYS = 30;
/** An already-found board is re-read for new alerts when its last poll is older than this. */
export const REFRESH_FOUND_BOARD_HOURS = 6;
/** Alert postings older than this are left alone. */
export const ALERT_LOOKBACK_DAYS = 60;
/** Board names guessed per company (each tried on every probe-safe vendor). */
export const SLUGS_PER_COMPANY = 3;
/** HTTP requests per run, robots.txt included. */
export const DEFAULT_MAX_REQUESTS = 60;

export type ResolutionStatus = "found" | "not_found" | "ambiguous" | "dismissed";

export interface AlertPostingRef {
  id: number;
  companyName: string;
  normCompany: string;
  normTitle: string;
  locationText: string | null;
}

export interface AlertGroup {
  normCompany: string;
  /** The spelling most alerts used, e.g. "GitLab Inc.". */
  displayName: string;
  postings: AlertPostingRef[];
}

/** Groups alert-only postings by company, most alerted companies first. */
export function groupAlertPostings(postings: AlertPostingRef[]): AlertGroup[] {
  const groups = new Map<string, { postings: AlertPostingRef[]; names: Map<string, number> }>();
  for (const posting of postings) {
    if (!posting.normCompany) continue;
    const group = groups.get(posting.normCompany) ?? { postings: [] as AlertPostingRef[], names: new Map<string, number>() };
    group.postings.push(posting);
    const name = posting.companyName.trim();
    if (name) group.names.set(name, (group.names.get(name) ?? 0) + 1);
    groups.set(posting.normCompany, group);
  }
  return [...groups.entries()]
    .map(([normCompany, group]) => ({
      normCompany,
      displayName: [...group.names.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? normCompany,
      postings: group.postings,
    }))
    .sort((a, b) => b.postings.length - a.postings.length || a.normCompany.localeCompare(b.normCompany));
}

/** Whether a company should be probed now, given its cached resolution. */
export function needsProbe(
  resolution: { status: string; checkedAt: Date } | null | undefined,
  now: Date,
): boolean {
  if (!resolution) return true;
  if (resolution.status === "found" || resolution.status === "dismissed") return false;
  return now.getTime() - resolution.checkedAt.getTime() >= RETRY_AFTER_DAYS * 86_400_000;
}

/** Vendors safe to probe with a guessed name: a fixed API host that 404s unknown boards. */
export function probeVendors(): AtsAdapter[] {
  return Object.values(ATS_ADAPTERS).filter((adapter) => adapter.unknownSlugReturns404);
}

export interface BoardCandidate extends TitleCandidate {
  key: string | number;
}

export interface AlertMatch {
  alertPostingId: number;
  boardKey: string | number;
}

/** Pairs each alert posting with the board posting that is the same job, where there is one. */
export function matchAlertPostings(alerts: AlertPostingRef[], board: BoardCandidate[]): AlertMatch[] {
  const matches: AlertMatch[] = [];
  for (const alert of alerts) {
    const index = bestTitleMatch(alert, board);
    if (index >= 0) matches.push({ alertPostingId: alert.id, boardKey: board[index].key });
  }
  return matches;
}

/** A parsed board's postings in the shape the title matcher takes. */
export function boardCandidates(parsed: { postings: Array<{ externalId: string; title: string; locationText: string | null }> }): BoardCandidate[] {
  return parsed.postings.map((posting) => ({
    key: posting.externalId,
    normTitle: normalizeTitle(posting.title),
    locationText: posting.locationText,
  }));
}

type ProbeFetcher = Pick<PoliteFetcher, "get" | "requestCount">;

export interface AlertResolutionOptions {
  trigger: RunTrigger;
  log?: (message: string) => void;
  maxRequests?: number;
  now?: Date;
  /** For tests. */
  fetcher?: ProbeFetcher;
}

interface FoundBoard {
  vendor: string;
  slug: string;
  jobs: number;
  matches: number;
}

function maxRequestsFromEnv(): number {
  const value = Number(process.env.JOB_RESOLVER_MAX_REQUESTS);
  return Number.isInteger(value) && value > 0 ? value : DEFAULT_MAX_REQUESTS;
}

async function saveResolution(
  group: AlertGroup,
  data: {
    status: ResolutionStatus;
    atsVendor?: string | null;
    atsSlug?: string | null;
    companyId?: number | null;
    tried?: string[];
    detail?: string | null;
  },
  now: Date,
) {
  const fields = {
    displayName: group.displayName.slice(0, 255),
    status: data.status,
    atsVendor: data.atsVendor ?? null,
    atsSlug: data.atsSlug ?? null,
    companyId: data.companyId ?? null,
    alertCount: group.postings.length,
    tried: data.tried ?? [],
    detail: data.detail ?? null,
    checkedAt: now,
  };
  await prisma.companyResolution.upsert({
    where: { normCompany: group.normCompany },
    create: { normCompany: group.normCompany, ...fields },
    update: fields,
  });
}

/** Folds each matched alert posting into its board posting; returns how many moved. */
async function absorbMatches(matches: AlertMatch[], targetFor: (key: string | number) => number | undefined) {
  let merged = 0;
  for (const match of matches) {
    const target = targetFor(match.boardKey);
    if (target === undefined) continue;
    if (target !== match.alertPostingId) await absorbPosting(target, match.alertPostingId);
    merged += 1;
  }
  return merged;
}

export async function runAlertResolution(options: AlertResolutionOptions): Promise<RunSummary> {
  const log = options.log ?? (() => {});
  const now = options.now ?? new Date();
  const maxRequests = options.maxRequests ?? maxRequestsFromEnv();
  const stats = emptyRunStats();

  const alertPostings = await prisma.jobPosting.findMany({
    where: {
      closedAt: null,
      companyId: null,
      normCompany: { not: "" },
      lastSeenAt: { gte: new Date(now.getTime() - ALERT_LOOKBACK_DAYS * 86_400_000) },
      sightings: { every: { source: { endsWith: "_alert" } } },
    },
    select: { id: true, companyName: true, normCompany: true, normTitle: true, locationText: true },
  });
  const groups = groupAlertPostings(alertPostings);
  if (groups.length === 0) {
    return { runId: null, sourceKey: RESOLVER_SOURCE_KEY, status: "skipped", stats, message: "No alert-only postings" };
  }

  const runId = await startSourceRun(RESOLVER_SOURCE_KEY, options.trigger);
  const requestsByHost: Record<string, number> = {};
  const fetcher: ProbeFetcher =
    options.fetcher ??
    createAtsFetcher((entry) => {
      requestsByHost[entry.host] = (requestsByHost[entry.host] ?? 0) + 1;
    });
  const details = {
    companies: groups.length,
    alertPostings: alertPostings.length,
    probed: 0,
    found: 0,
    ambiguous: 0,
    notFound: 0,
    refreshed: 0,
    merged: 0,
    deferred: 0,
    errors: [] as Array<{ company: string; error: string }>,
    requestsByHost,
  };
  const budgetLeft = () => maxRequests - fetcher.requestCount;

  try {
    const profiles = await loadProfiles();
    const resolutions = new Map(
      (
        await prisma.companyResolution.findMany({
          where: { normCompany: { in: groups.map((group) => group.normCompany) } },
        })
      ).map((row) => [row.normCompany, row]),
    );
    // Companies already on the list (watched or not), by normalized name.
    const knownCompanies = new Map<string, Company>();
    for (const company of await prisma.company.findMany({ orderBy: [{ watch: "desc" }, { id: "asc" }] })) {
      const key = normalizeCompany(company.name);
      if (key && !knownCompanies.has(key)) knownCompanies.set(key, company);
    }

    for (const group of groups) {
      const resolution = resolutions.get(group.normCompany);
      if (resolution?.status === "dismissed") continue;

      const linkedCompany =
        (resolution?.companyId ? await prisma.company.findUnique({ where: { id: resolution.companyId } }) : null) ??
        knownCompanies.get(group.normCompany) ??
        null;

      // A board is already known for this company: match against what is stored,
      // and re-read the board once if alerts name jobs it doesn't have yet.
      if (linkedCompany) {
        const adapter = getAtsAdapter(linkedCompany.atsVendor);
        const stored = (
          await prisma.jobPosting.findMany({
            where: { companyId: linkedCompany.id, closedAt: null },
            select: { id: true, normTitle: true, locationText: true },
          })
        ).map((posting) => ({ ...posting, key: posting.id }));
        const storedMatches = matchAlertPostings(group.postings, stored);
        details.merged += await absorbMatches(storedMatches, (key) => key as number);
        const matched = new Set(storedMatches.map((match) => match.alertPostingId));
        const pending = group.postings.filter((posting) => !matched.has(posting.id));

        const stale =
          !linkedCompany.lastPolledAt ||
          now.getTime() - linkedCompany.lastPolledAt.getTime() >= REFRESH_FOUND_BOARD_HOURS * 3_600_000;
        if (pending.length > 0 && stale && adapter && budgetLeft() > 1) {
          try {
            const response = await fetcher.get(adapter.listUrl(linkedCompany.atsSlug), {
              // An unwatched board was stored only in part, so its ETag isn't trusted.
              etag: linkedCompany.watch ? linkedCompany.etag : null,
              accept: adapter.accept,
            });
            if (!response.notModified && response.status !== 404 && response.body) {
              const parsed = adapter.parseList(response.body, {
                slug: linkedCompany.atsSlug,
                companyName: linkedCompany.name,
              });
              const boardMatches = matchAlertPostings(pending, boardCandidates(parsed));
              const applied = await applyBoardResponse(linkedCompany, adapter, parsed, response, {
                profiles,
                now,
                only: linkedCompany.watch ? undefined : new Set(boardMatches.map((match) => String(match.boardKey))),
              });
              stats.fetchedCount += parsed.postings.length;
              stats.createdCount += applied.created;
              stats.updatedCount += applied.updated;
              stats.closedCount += applied.closed;
              details.refreshed += 1;
              details.merged += await absorbMatches(boardMatches, (key) => applied.postingIds.get(String(key)));
            }
          } catch (error) {
            details.errors.push({ company: group.displayName, error: error instanceof Error ? error.message : String(error) });
          }
        }

        await saveResolution(
          group,
          { status: "found", atsVendor: linkedCompany.atsVendor, atsSlug: linkedCompany.atsSlug, companyId: linkedCompany.id },
          now,
        );
        continue;
      }

      // Fresh not-found/unconfirmed results wait for the retry window. A "found"
      // company the user has since removed from the list stays removed.
      if (!needsProbe(resolution, now)) continue;

      // Guess board names: the most likely name on every vendor first.
      const slugs = slugCandidates(group.displayName, SLUGS_PER_COMPANY);
      const vendors = probeVendors();
      if (budgetLeft() < slugs.length * vendors.length) {
        details.deferred += 1;
        continue;
      }
      details.probed += 1;

      const tried: string[] = [];
      const boards: FoundBoard[] = [];
      let accepted: {
        adapter: AtsAdapter;
        slug: string;
        parsed: ReturnType<AtsAdapter["parseList"]>;
        response: { status: number; etag: string | null };
        matches: AlertMatch[];
      } | null = null;

      probe: for (const slug of slugs) {
        for (const adapter of vendors) {
          tried.push(`${adapter.vendor}:${slug}`);
          let response;
          try {
            response = await fetcher.get(adapter.listUrl(slug), { accept: adapter.accept });
          } catch (error) {
            // A blocked host stays blocked for the rest of the run (the fetcher refuses it).
            if (!(error instanceof FetchPolicyError)) throw error;
            continue;
          }
          if (response.status === 404 || !response.body) continue;
          let parsed;
          try {
            parsed = adapter.parseList(response.body, { slug, companyName: group.displayName });
          } catch {
            continue;
          }
          const matches = matchAlertPostings(group.postings, boardCandidates(parsed));
          boards.push({ vendor: adapter.vendor, slug, jobs: parsed.postings.length, matches: matches.length });
          if (matches.length > 0) {
            accepted = { adapter, slug, parsed, response, matches };
            break probe;
          }
        }
      }

      if (accepted) {
        const { adapter, slug, parsed, response, matches } = accepted;
        const company =
          (await prisma.company.findUnique({
            where: { atsVendor_atsSlug: { atsVendor: adapter.vendor, atsSlug: slug } },
          })) ??
          (await prisma.company.create({
            data: {
              name: group.displayName.slice(0, 255),
              atsVendor: adapter.vendor,
              atsSlug: slug,
              watch: false,
              origin: "alert_resolution",
            },
          }));
        // Store only the alerted jobs unless you already watch this company.
        const applied = await applyBoardResponse(company, adapter, parsed, response, {
          profiles,
          now,
          only: company.watch ? undefined : new Set(matches.map((match) => String(match.boardKey))),
        });
        stats.fetchedCount += parsed.postings.length;
        stats.createdCount += applied.created;
        stats.updatedCount += applied.updated;
        stats.closedCount += applied.closed;
        details.merged += await absorbMatches(matches, (key) => applied.postingIds.get(String(key)));
        details.found += 1;
        await saveResolution(
          group,
          {
            status: "found",
            atsVendor: adapter.vendor,
            atsSlug: slug,
            companyId: company.id,
            tried,
            detail: `${matches.length} of ${group.postings.length} alerted titles listed on the board`,
          },
          now,
        );
        log(`${group.displayName}: found on ${adapter.label} (${slug}), ${matches.length} alert job(s) matched`);
      } else if (boards.length > 0) {
        const best = [...boards].sort((a, b) => b.jobs - a.jobs)[0];
        details.ambiguous += 1;
        await saveResolution(
          group,
          {
            status: "ambiguous",
            atsVendor: best.vendor,
            atsSlug: best.slug,
            tried,
            detail: `Board(s) found (${boards.map((board) => `${board.vendor}:${board.slug}`).join(", ")}) but none lists an alerted title`,
          },
          now,
        );
        log(`${group.displayName}: board found but no alerted title on it (${best.vendor}:${best.slug})`);
      } else {
        details.notFound += 1;
        await saveResolution(group, { status: "not_found", tried }, now);
        log(`${group.displayName}: no board found (${tried.length} names tried)`);
      }

      stats.requestCount = fetcher.requestCount;
      await heartbeatSourceRun(runId, stats);
    }

    stats.requestCount = fetcher.requestCount;
    stats.updatedCount += details.merged;
    await completeSourceRun(runId, stats, details);
    return {
      runId,
      sourceKey: RESOLVER_SOURCE_KEY,
      status: "completed",
      stats,
      message:
        `${details.found} found, ${details.ambiguous} unconfirmed, ${details.notFound} not found, ${details.merged} alert job(s) merged` +
        (details.deferred ? `, ${details.deferred} deferred to the next run` : ""),
      details,
    };
  } catch (error) {
    stats.requestCount = fetcher.requestCount;
    await failSourceRun(runId, error, stats, details);
    return {
      runId,
      sourceKey: RESOLVER_SOURCE_KEY,
      status: "failed",
      stats,
      message: error instanceof Error ? error.message : String(error),
    };
  }
}
