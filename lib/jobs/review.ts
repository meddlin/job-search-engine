import type { Prisma } from "@prisma/client";

import { ollamaModel } from "@/lib/ollama/client";
import { prisma } from "@/lib/prisma";
import {
  describeFit,
  pickScreen,
  toFitSummary,
  type CurrentScreener,
  type FitDetail,
  type FitSummary,
  type ScreenRow,
} from "@/lib/screening/fit";
import { PROMPT_VERSION } from "@/lib/screening/prompt";

import { sanitizeDescriptionHtml } from "./normalize";
import type { ProfileRule } from "./profiles";
import { DISMISS_REASONS, type DismissReason } from "./types";

/**
 * Review views. "label" is the evaluation labeling queue: untriaged postings
 * with a description and no evaluation label yet, of any age, open or closed.
 */
export const REVIEW_VIEWS = ["new", "shortlisted", "dismissed", "all", "label"] as const;
export type ReviewView = (typeof REVIEW_VIEWS)[number];

export function isReviewView(value: unknown): value is ReviewView {
  return typeof value === "string" && (REVIEW_VIEWS as readonly string[]).includes(value);
}

export function isDismissReason(value: unknown): value is DismissReason {
  return typeof value === "string" && DISMISS_REASONS.some((reason) => reason.key === value);
}

/** Postings that matched the profile (or any profile) and are fresh enough to review. */
export function reviewWhere(
  view: ReviewView,
  profileKey: string | null,
  profiles: ProfileRule[],
  now: Date,
): Prisma.JobPostingWhereInput {
  const enabled = profiles.filter((profile) => profile.enabled);
  const selected = profileKey ? enabled.filter((profile) => profile.key === profileKey) : enabled;
  const maxAgeDays = Math.max(1, ...selected.map((profile) => profile.maxAgeDays));
  const cutoff = new Date(now.getTime() - maxAgeDays * 86_400_000);
  const profileKeys = selected.map((profile) => profile.key);

  const base: Prisma.JobPostingWhereInput = {
    matchedProfiles: { hasSome: profileKeys.length ? profileKeys : ["__none__"] },
  };

  switch (view) {
    case "new":
      return {
        ...base,
        closedAt: null,
        OR: [{ postedAt: { gte: cutoff } }, { postedAt: null, firstSeenAt: { gte: cutoff } }],
        AND: [
          {
            OR: [{ triage: "new" }, { triage: "snoozed", snoozedUntil: { lte: now } }],
          },
        ],
      };
    case "shortlisted":
      return { ...base, triage: "shortlisted" };
    case "dismissed":
      return { ...base, triage: "dismissed" };
    case "all":
      return base;
    case "label":
      return {
        ...base,
        descriptionText: { not: null },
        triage: { in: ["new", "snoozed"] },
        evalLabel: { is: null },
      };
  }
}

/** Below this many characters of description there is too little to screen (matches lib/screening/run.ts). */
const MIN_SCREEN_DESCRIPTION_CHARS = 200;

export function currentScreener(): CurrentScreener {
  return { model: ollamaModel(), promptVersion: PROMPT_VERSION };
}

const screenRowSelect = {
  id: true,
  postingId: true,
  status: true,
  fitScore: true,
  verdict: true,
  contentHash: true,
  model: true,
  promptVersion: true,
  createdAt: true,
  durationMs: true,
  errorMessage: true,
} satisfies Prisma.JobScreenSelect;

/**
 * Each posting's fit, from its screens. Only the chosen screen's result JSON
 * is read, so the list stays light.
 */
export async function fitForPostings(
  postings: Array<{ id: number; contentHash: string | null; descriptionText: string | null }>,
  current: CurrentScreener = currentScreener(),
): Promise<Map<number, FitDetail>> {
  const fits = new Map<number, FitDetail>();
  if (postings.length === 0) return fits;
  const rows = await prisma.jobScreen.findMany({
    where: { postingId: { in: postings.map((posting) => posting.id) }, status: { in: ["ok", "failed"] } },
    select: screenRowSelect,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  const byPosting = new Map<number, ScreenRow[]>();
  for (const row of rows) byPosting.set(row.postingId, [...(byPosting.get(row.postingId) ?? []), row]);

  const picks = new Map(postings.map((posting) => [posting.id, pickScreen(byPosting.get(posting.id) ?? [], posting, current)]));
  const pickedIds = [...picks.values()].flatMap((pick) => (pick ? [pick.row.id] : []));
  const results = new Map(
    (pickedIds.length
      ? await prisma.jobScreen.findMany({ where: { id: { in: pickedIds } }, select: { id: true, result: true } })
      : []
    ).map((row) => [row.id, row.result]),
  );
  for (const posting of postings) {
    const pick = picks.get(posting.id) ?? null;
    const withResult = pick ? { ...pick, row: { ...pick.row, result: results.get(pick.row.id) } } : null;
    const screenable = (posting.descriptionText?.trim().length ?? 0) >= MIN_SCREEN_DESCRIPTION_CHARS;
    fits.set(posting.id, describeFit(withResult, screenable, current));
  }
  return fits;
}

const listSelect = {
  id: true,
  title: true,
  normTitle: true,
  companyName: true,
  locationText: true,
  remoteType: true,
  compMin: true,
  compMax: true,
  compCurrency: true,
  compInterval: true,
  postedAt: true,
  firstSeenAt: true,
  closedAt: true,
  triage: true,
  dismissReason: true,
  snoozedUntil: true,
  matchedProfiles: true,
  url: true,
  contentHash: true,
  descriptionText: true,
  sightings: { select: { source: true, url: true }, orderBy: { firstSeenAt: "asc" } },
  application: { select: { id: true } },
} satisfies Prisma.JobPostingSelect;

type ListRow = Prisma.JobPostingGetPayload<{ select: typeof listSelect }>;

export type ReviewListItem = Omit<ListRow, "descriptionText" | "contentHash"> & { fit: FitSummary };

export async function listReviewPostings(options: {
  view: ReviewView;
  profileKey: string | null;
  profiles: ProfileRule[];
  limit?: number;
  now?: Date;
}) {
  const now = options.now ?? new Date();
  const rows = await prisma.jobPosting.findMany({
    where: reviewWhere(options.view, options.profileKey, options.profiles, now),
    select: listSelect,
    // Shortlisted and dismissed show the latest decisions first; other views keep a stable order.
    orderBy:
      options.view === "shortlisted" || options.view === "dismissed"
        ? [{ reviewedAt: { sort: "desc", nulls: "last" } }, { id: "desc" }]
        : [{ firstSeenAt: "desc" }, { id: "desc" }],
    take: Math.min(Math.max(options.limit ?? 300, 1), 1000),
  });
  const fits = await fitForPostings(rows);
  return rows.map(({ descriptionText: _description, contentHash: _hash, ...row }): ReviewListItem => ({
    ...row,
    fit: toFitSummary(fits.get(row.id)!),
  }));
}

export async function reviewCounts(profileKey: string | null, profiles: ProfileRule[], now = new Date()) {
  const [fresh, shortlisted, dismissed, label, labeled] = await Promise.all([
    prisma.jobPosting.count({ where: reviewWhere("new", profileKey, profiles, now) }),
    prisma.jobPosting.count({ where: reviewWhere("shortlisted", profileKey, profiles, now) }),
    prisma.jobPosting.count({ where: reviewWhere("dismissed", profileKey, profiles, now) }),
    prisma.jobPosting.count({ where: reviewWhere("label", profileKey, profiles, now) }),
    prisma.evalLabel.count(),
  ]);
  return { new: fresh, shortlisted, dismissed, label, labeled };
}

export async function getPostingDetail(id: number) {
  const posting = await prisma.jobPosting.findUnique({
    where: { id },
    include: {
      company: { select: { id: true, name: true, atsVendor: true, atsSlug: true } },
      sightings: {
        select: { source: true, url: true, firstSeenAt: true, lastSeenAt: true, closedAt: true },
        orderBy: { firstSeenAt: "asc" },
      },
      application: { select: { id: true, status: true } },
      evalLabel: { select: { label: true, reason: true } },
    },
  });
  if (!posting) return null;
  const fit = (await fitForPostings([posting])).get(posting.id)!;
  // Sanitized at ingest; sanitized again on the way out as defense in depth.
  return { ...posting, fit, descriptionHtml: sanitizeDescriptionHtml(posting.descriptionHtml) };
}

// ---------------------------------------------------------------------------
// Evaluation labels (the "Label" view; used only by npm run llm:eval)
// ---------------------------------------------------------------------------

export const EVAL_LABELS = ["fit", "not_fit"] as const;
export type EvalLabelValue = (typeof EVAL_LABELS)[number];

export type EvalLabelInput = { label: "fit"; reason: null } | { label: "not_fit"; reason: DismissReason | null };

export function parseEvalLabel(body: unknown): EvalLabelInput | { error: string } {
  if (!body || typeof body !== "object") return { error: "Body must be a JSON object" };
  const { label, reason } = body as Record<string, unknown>;
  if (label === "fit") return { label, reason: null };
  if (label === "not_fit") {
    if (reason === undefined || reason === null) return { label, reason: null };
    return isDismissReason(reason)
      ? { label, reason }
      : { error: `reason must be one of ${DISMISS_REASONS.map((entry) => entry.key).join(", ")}` };
  }
  return { error: "label must be fit or not_fit" };
}

/** Records (or replaces) a posting's evaluation label. Its triage state is left alone. */
export async function setEvalLabel(postingId: number, input: EvalLabelInput) {
  const posting = await prisma.jobPosting.findUnique({ where: { id: postingId }, select: { id: true } });
  if (!posting) return null;
  return prisma.evalLabel.upsert({
    where: { postingId },
    create: { postingId, label: input.label, reason: input.reason },
    update: { label: input.label, reason: input.reason },
  });
}

/** Removes a posting's evaluation label; returns how many were removed (0 or 1). */
export async function clearEvalLabel(postingId: number): Promise<number> {
  const { count } = await prisma.evalLabel.deleteMany({ where: { postingId } });
  return count;
}

/** Maps a posting's remote type onto the Kanban form's yes / hybrid / no values. */
export function toApplicationRemote(remoteType: string): string | null {
  if (remoteType === "remote") return "yes";
  if (remoteType === "hybrid") return "hybrid";
  if (remoteType === "onsite") return "no";
  return null;
}

export type TriageAction =
  | { action: "shortlist" }
  | { action: "dismiss"; reason: DismissReason }
  | { action: "snooze"; days: number }
  | { action: "restore" };

export function parseTriageAction(body: unknown): TriageAction | { error: string } {
  if (!body || typeof body !== "object") return { error: "Body must be a JSON object" };
  const { action, reason, days } = body as Record<string, unknown>;
  switch (action) {
    case "shortlist":
    case "restore":
      return { action };
    case "dismiss":
      return isDismissReason(reason)
        ? { action, reason }
        : { error: `reason must be one of ${DISMISS_REASONS.map((entry) => entry.key).join(", ")}` };
    case "snooze": {
      const value = days === undefined ? 3 : Number(days);
      return Number.isInteger(value) && value >= 1 && value <= 60
        ? { action, days: value }
        : { error: "days must be an integer from 1 to 60" };
    }
    default:
      return { error: "action must be shortlist, dismiss, snooze or restore" };
  }
}

/**
 * Applies a review decision. Shortlisting also creates (once) a card in the
 * Kanban board's Initiation column, linked back to the posting.
 */
export async function applyTriage(id: number, triage: TriageAction, now = new Date()) {
  const posting = await prisma.jobPosting.findUnique({
    where: { id },
    include: { application: { select: { id: true } } },
  });
  if (!posting) return null;

  if (triage.action === "shortlist") {
    let applicationId = posting.application?.id ?? null;
    if (!applicationId) {
      const application = await prisma.jobApplication.create({
        data: {
          companyName: posting.companyName,
          positionTitle: posting.title,
          status: "initiation",
          remote: toApplicationRemote(posting.remoteType),
          applied: false,
          jobUrl: posting.applyUrl ?? posting.url,
          jobDescription: posting.descriptionText,
          notes: "Added from the review inbox.",
          jobPostingId: posting.id,
        },
      });
      applicationId = application.id;
    }
    const updated = await prisma.jobPosting.update({
      where: { id },
      data: { triage: "shortlisted", dismissReason: null, snoozedUntil: null, reviewedAt: now },
    });
    return { posting: updated, applicationId };
  }

  const data: Prisma.JobPostingUpdateInput =
    triage.action === "dismiss"
      ? { triage: "dismissed", dismissReason: triage.reason, snoozedUntil: null, reviewedAt: now }
      : triage.action === "snooze"
        ? {
            triage: "snoozed",
            dismissReason: null,
            snoozedUntil: new Date(now.getTime() + triage.days * 86_400_000),
            reviewedAt: now,
          }
        : { triage: "new", dismissReason: null, snoozedUntil: null, reviewedAt: null };

  const updated = await prisma.jobPosting.update({ where: { id }, data });
  return { posting: updated, applicationId: posting.application?.id ?? null };
}
