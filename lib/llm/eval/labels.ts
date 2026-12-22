/**
 * Evaluation labels: your own decisions. A shortlisted posting is a positive
 * and a dismissed one a negative (keeping the dismiss reason); labels from the
 * inbox's Label view fill in for postings you haven't triaged. Only postings
 * with enough description to screen count.
 */
import type { PrismaClient } from "@prisma/client";

import { isScreenable } from "@/lib/screening/run";
import type { ScreenablePosting } from "@/lib/screening/screen";

export interface LabeledPosting {
  posting: ScreenablePosting;
  positive: boolean;
  /** A dismiss reason key for negatives, when one was given. */
  reason: string | null;
  source: "triage" | "label";
}

const postingSelect = {
  id: true,
  title: true,
  companyName: true,
  locationText: true,
  remoteType: true,
  compMin: true,
  compMax: true,
  compCurrency: true,
  compInterval: true,
  descriptionHtml: true,
  descriptionText: true,
  matchedProfiles: true,
} as const;

type LabelClient = Pick<PrismaClient, "jobPosting" | "evalLabel">;

/** Every usable label. A triage decision wins over an evaluation label for the same posting. */
export async function loadLabels(client: LabelClient): Promise<LabeledPosting[]> {
  const [triaged, labeled] = await Promise.all([
    client.jobPosting.findMany({
      where: { triage: { in: ["shortlisted", "dismissed"] }, descriptionText: { not: null } },
      select: { ...postingSelect, triage: true, dismissReason: true },
      orderBy: { id: "asc" },
    }),
    client.evalLabel.findMany({
      where: { posting: { descriptionText: { not: null } } },
      select: { label: true, reason: true, posting: { select: postingSelect } },
      orderBy: { postingId: "asc" },
    }),
  ]);
  const labels = new Map<number, LabeledPosting>();
  for (const row of labeled) {
    labels.set(row.posting.id, {
      posting: row.posting,
      positive: row.label === "fit",
      reason: row.label === "fit" ? null : row.reason,
      source: "label",
    });
  }
  for (const { triage, dismissReason, ...posting } of triaged) {
    labels.set(posting.id, {
      posting,
      positive: triage === "shortlisted",
      reason: triage === "shortlisted" ? null : dismissReason,
      source: "triage",
    });
  }
  return [...labels.values()].filter((label) => isScreenable(label.posting)).sort((a, b) => a.posting.id - b.posting.id);
}

/** mulberry32: a small seeded generator, so the same seed draws the same sample. */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled<T>(items: T[], next: () => number): T[] {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(next() * (index + 1));
    [copy[index], copy[swap]] = [copy[swap], copy[index]];
  }
  return copy;
}

/**
 * Draws up to `size` labels, balancing fit and not-fit as far as the labels
 * allow, in a seeded random order (the same seed gives the same sample, so
 * runs can be compared).
 */
export function sampleLabels(labels: LabeledPosting[], size: number, seed = 1): LabeledPosting[] {
  const next = random(seed);
  const positives = shuffled(
    labels.filter((label) => label.positive),
    next,
  );
  const negatives = shuffled(
    labels.filter((label) => !label.positive),
    next,
  );
  const half = Math.ceil(size / 2);
  const takePositives = Math.min(positives.length, Math.max(half, size - negatives.length));
  const takeNegatives = Math.min(negatives.length, size - takePositives);
  return shuffled([...positives.slice(0, takePositives), ...negatives.slice(0, takeNegatives)], next);
}
