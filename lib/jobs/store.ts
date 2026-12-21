import type { Prisma } from "@prisma/client";

import { prisma } from "@/lib/prisma";

import {
  contentHash,
  detectCountry,
  htmlToText,
  normalizeCompany,
  normalizeTitle,
  safeHttpUrl,
  sanitizeDescriptionHtml,
  stripTrackingParams,
} from "./normalize";
import { DEFAULT_SEARCH_PROFILES, matchProfiles, type ProfileRule } from "./profiles";
import { extractSalaryFromText } from "./salary";
import type { NormalizedPosting } from "./types";

// ---------------------------------------------------------------------------
// Search profiles
// ---------------------------------------------------------------------------

/** Seeds the default SWE and AppSec profiles the first time, then loads all profiles. */
export async function loadProfiles(): Promise<ProfileRule[]> {
  const count = await prisma.searchProfile.count();
  if (count === 0) {
    await prisma.searchProfile.createMany({
      data: DEFAULT_SEARCH_PROFILES.map((profile) => ({ ...profile, enabled: true })),
      skipDuplicates: true,
    });
  }
  const rows = await prisma.searchProfile.findMany({ orderBy: { id: "asc" } });
  return rows.map((row) => ({
    key: row.key,
    name: row.name,
    titleInclude: row.titleInclude,
    titleExclude: row.titleExclude,
    textExclude: row.textExclude,
    remoteTypes: row.remoteTypes,
    countries: row.countries,
    maxAgeDays: row.maxAgeDays,
    minSalary: row.minSalary,
    enabled: row.enabled,
  }));
}

// ---------------------------------------------------------------------------
// Posting upsert and cross-source dedup
// ---------------------------------------------------------------------------

/** The columns of job_postings that come from a source. */
export interface PostingFields {
  companyName: string;
  normCompany: string;
  title: string;
  normTitle: string;
  locationText: string | null;
  country: string | null;
  remoteType: string;
  compMin: number | null;
  compMax: number | null;
  compCurrency: string | null;
  compInterval: string | null;
  descriptionHtml: string | null;
  descriptionText: string | null;
  url: string | null;
  applyUrl: string | null;
  postedAt: Date | null;
}

const MERGEABLE_FIELDS: Array<keyof PostingFields> = [
  "companyName",
  "normCompany",
  "title",
  "normTitle",
  "locationText",
  "country",
  "remoteType",
  "compMin",
  "compMax",
  "compCurrency",
  "compInterval",
  "descriptionHtml",
  "descriptionText",
  "url",
  "applyUrl",
  "postedAt",
];

function cleanUrl(url: string | null): string | null {
  const safe = safeHttpUrl(url);
  return safe ? stripTrackingParams(safe) : null;
}

/** Converts adapter output into database columns: sanitized HTML, normalized keys, clean URLs. */
export function toPostingFields(posting: NormalizedPosting): PostingFields {
  const descriptionHtml = sanitizeDescriptionHtml(posting.descriptionHtml);
  const descriptionText = htmlToText(descriptionHtml);
  const statedSalary =
    posting.compMin === null && posting.compMax === null ? extractSalaryFromText(descriptionText) : null;
  const country =
    posting.country?.toUpperCase() ??
    (detectCountry(posting.locationText) === "US" ? "US" : null);
  return {
    companyName: posting.companyName.trim().slice(0, 255),
    normCompany: normalizeCompany(posting.companyName).slice(0, 255),
    title: posting.title.trim().slice(0, 500),
    normTitle: normalizeTitle(posting.title).slice(0, 500),
    locationText: posting.locationText?.trim().slice(0, 1000) || null,
    country: country?.slice(0, 10) ?? null,
    remoteType: posting.remoteType,
    compMin: posting.compMin === null ? (statedSalary?.min ?? null) : Math.round(posting.compMin),
    compMax: posting.compMax === null ? (statedSalary?.max ?? null) : Math.round(posting.compMax),
    compCurrency: posting.compCurrency ?? statedSalary?.currency ?? null,
    compInterval: posting.compInterval ?? statedSalary?.interval ?? null,
    descriptionHtml,
    descriptionText,
    url: cleanUrl(posting.url),
    applyUrl: cleanUrl(posting.applyUrl),
    postedAt: posting.postedAt,
  };
}

function isEmpty(field: keyof PostingFields, value: unknown): boolean {
  if (value === null || value === undefined || value === "") return true;
  return field === "remoteType" && value === "unknown";
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  return a === b;
}

/**
 * Decides which fields an incoming sighting may change. Authoritative sources
 * (employer ATS) overwrite; job-alert emails only fill empty fields.
 */
export function mergePostingFields(
  existing: PostingFields,
  incoming: PostingFields,
  authoritative: boolean,
): Partial<PostingFields> {
  const changes: Partial<PostingFields> = {};
  for (const field of MERGEABLE_FIELDS) {
    const next = incoming[field];
    if (isEmpty(field, next)) continue;
    const current = existing[field];
    if (!authoritative && !isEmpty(field, current)) continue;
    if (!sameValue(current, next)) {
      (changes as Record<string, unknown>)[field] = next;
    }
  }
  return changes;
}

export function postingContentHash(fields: PostingFields): string {
  return contentHash(
    fields.title,
    fields.locationText,
    fields.remoteType,
    fields.compMin,
    fields.compMax,
    fields.descriptionText,
  );
}

export type UpsertOutcome = "created" | "merged" | "updated" | "unchanged";

export interface UpsertResult {
  postingId: number;
  outcome: UpsertOutcome;
}

export interface UpsertContext {
  profiles: ProfileRule[];
  companyId?: number | null;
  now?: Date;
}

const MERGE_WINDOW_DAYS = 90;

/**
 * Finds the posting an incoming sighting from a *different* source should
 * merge into: same normalized company and title, seen recently, and not
 * already carrying a sighting from this source. Ambiguous matches (several
 * open roles with the same title) are only merged when the location agrees.
 */
async function findMergeCandidate(fields: PostingFields, source: string, now: Date) {
  if (!fields.normCompany || !fields.normTitle) return null;
  const since = new Date(now.getTime() - MERGE_WINDOW_DAYS * 86_400_000);
  const candidates = await prisma.jobPosting.findMany({
    where: {
      normCompany: fields.normCompany,
      normTitle: fields.normTitle,
      lastSeenAt: { gte: since },
      sightings: { none: { source } },
    },
    orderBy: { lastSeenAt: "desc" },
    take: 10,
  });
  if (candidates.length === 1) return candidates[0];
  if (candidates.length > 1 && fields.locationText) {
    const location = fields.locationText.toLowerCase();
    const sameLocation = candidates.filter(
      (candidate) => candidate.locationText?.toLowerCase() === location,
    );
    if (sameLocation.length === 1) return sameLocation[0];
  }
  return null;
}

function rawJson(raw: unknown): Prisma.InputJsonValue | undefined {
  if (raw === undefined) return undefined;
  return JSON.parse(JSON.stringify(raw)) as Prisma.InputJsonValue;
}

/**
 * Records one sighting and keeps the canonical posting up to date:
 * 1. a known sighting updates its posting;
 * 2. otherwise a matching posting from another source absorbs it (dedup);
 * 3. otherwise a new posting is created.
 */
export async function upsertPosting(
  posting: NormalizedPosting,
  context: UpsertContext,
): Promise<UpsertResult> {
  const now = context.now ?? new Date();
  const fields = toPostingFields(posting);
  const externalId = posting.externalId.slice(0, 255);
  const sightingUrl = cleanUrl(posting.url);

  const existingSighting = await prisma.jobSighting.findUnique({
    where: { source_externalId: { source: posting.source, externalId } },
    include: { posting: true },
  });

  const target = existingSighting?.posting ?? (await findMergeCandidate(fields, posting.source, now));

  if (!target) {
    const created = await prisma.jobPosting.create({
      data: {
        ...fields,
        companyId: context.companyId ?? null,
        contentHash: postingContentHash(fields),
        matchedProfiles: matchProfiles(fields, context.profiles),
        firstSeenAt: now,
        lastSeenAt: now,
        sightings: {
          create: {
            source: posting.source,
            externalId,
            url: sightingUrl,
            raw: rawJson(posting.raw),
            firstSeenAt: now,
            lastSeenAt: now,
          },
        },
      },
    });
    return { postingId: created.id, outcome: "created" };
  }

  const changes = mergePostingFields(target, fields, posting.authoritative);
  const merged: PostingFields = { ...target, ...changes };
  const hash = postingContentHash(merged);
  const contentChanged = Object.keys(changes).length > 0 && hash !== target.contentHash;

  await prisma.jobPosting.update({
    where: { id: target.id },
    data: {
      ...changes,
      contentHash: hash,
      matchedProfiles: matchProfiles(merged, context.profiles),
      lastSeenAt: now,
      closedAt: null,
      ...(context.companyId && !target.companyId ? { companyId: context.companyId } : {}),
    },
  });

  if (existingSighting) {
    await prisma.jobSighting.update({
      where: { id: existingSighting.id },
      data: {
        lastSeenAt: now,
        missingRuns: 0,
        closedAt: null,
        url: sightingUrl ?? existingSighting.url,
        raw: rawJson(posting.raw),
      },
    });
    return { postingId: target.id, outcome: contentChanged ? "updated" : "unchanged" };
  }

  await prisma.jobSighting.create({
    data: {
      postingId: target.id,
      source: posting.source,
      externalId,
      url: sightingUrl,
      raw: rawJson(posting.raw),
      firstSeenAt: now,
      lastSeenAt: now,
    },
  });
  return { postingId: target.id, outcome: "merged" };
}

const TRIAGE_FIELDS = ["triage", "dismissReason", "snoozedUntil", "reviewedAt"] as const;

/**
 * Folds one posting into another that turned out to be the same job: its
 * sightings move over, a review decision is kept when the target has none,
 * a linked Kanban card follows, and the duplicate is deleted.
 */
export async function absorbPosting(targetId: number, duplicateId: number): Promise<void> {
  if (targetId === duplicateId) return;
  await prisma.$transaction(async (tx) => {
    const [target, duplicate] = await Promise.all([
      tx.jobPosting.findUnique({ where: { id: targetId }, include: { application: { select: { id: true } } } }),
      tx.jobPosting.findUnique({ where: { id: duplicateId }, include: { application: { select: { id: true } } } }),
    ]);
    if (!target || !duplicate) return;

    await tx.jobSighting.updateMany({ where: { postingId: duplicateId }, data: { postingId: targetId } });

    const data: Record<string, unknown> = {
      firstSeenAt: duplicate.firstSeenAt < target.firstSeenAt ? duplicate.firstSeenAt : target.firstSeenAt,
      lastSeenAt: duplicate.lastSeenAt > target.lastSeenAt ? duplicate.lastSeenAt : target.lastSeenAt,
      closedAt: null,
    };
    if (target.triage === "new" && duplicate.triage !== "new") {
      for (const field of TRIAGE_FIELDS) data[field] = duplicate[field];
    }
    if (!target.companyId && duplicate.companyId) data.companyId = duplicate.companyId;

    if (duplicate.application && !target.application) {
      // job_posting_id is unique: unlink first, then point the card at the target.
      await tx.jobApplication.update({ where: { id: duplicate.application.id }, data: { jobPostingId: null } });
      await tx.jobApplication.update({ where: { id: duplicate.application.id }, data: { jobPostingId: targetId } });
    }

    await tx.jobPosting.update({ where: { id: targetId }, data });
    await tx.jobPosting.delete({ where: { id: duplicateId } });
  });
}

/** Re-applies the current search profiles to every open posting (after profiles change). */
export async function refilterPostings(profiles?: ProfileRule[]): Promise<number> {
  const rules = profiles ?? (await loadProfiles());
  let updated = 0;
  let cursor: number | undefined;
  for (;;) {
    const batch = await prisma.jobPosting.findMany({
      where: { closedAt: null },
      orderBy: { id: "asc" },
      take: 500,
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
    });
    if (batch.length === 0) break;
    for (const posting of batch) {
      const matched = matchProfiles(posting, rules);
      if (matched.join(",") !== posting.matchedProfiles.join(",")) {
        await prisma.jobPosting.update({ where: { id: posting.id }, data: { matchedProfiles: matched } });
        updated += 1;
      }
    }
    cursor = batch[batch.length - 1].id;
  }
  return updated;
}
