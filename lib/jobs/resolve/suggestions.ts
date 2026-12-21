import { prisma } from "@/lib/prisma";

import { getAtsAdapter } from "../ats";

/** A board the alert resolver found for a company you don't watch yet. */
export interface CompanySuggestion {
  id: number;
  displayName: string;
  status: "found" | "ambiguous";
  atsVendor: string;
  atsSlug: string;
  vendorLabel: string;
  boardUrl: string | null;
  companyId: number | null;
  alertCount: number;
  detail: string | null;
  checkedAt: string;
}

export interface MissedCompany {
  id: number;
  displayName: string;
  alertCount: number;
  tried: string[];
  checkedAt: string;
}

export interface SuggestionList {
  suggestions: CompanySuggestion[];
  notFound: MissedCompany[];
  dismissed: number;
}

export async function listCompanySuggestions(): Promise<SuggestionList> {
  const rows = await prisma.companyResolution.findMany({
    include: { company: { select: { id: true, watch: true } } },
    orderBy: [{ alertCount: "desc" }, { displayName: "asc" }],
  });

  const watched = new Set(
    (await prisma.company.findMany({ where: { watch: true }, select: { atsVendor: true, atsSlug: true } })).map(
      (company) => `${company.atsVendor}:${company.atsSlug}`,
    ),
  );

  const suggestions: CompanySuggestion[] = [];
  const notFound: MissedCompany[] = [];
  let dismissed = 0;
  for (const row of rows) {
    if (row.status === "dismissed") {
      dismissed += 1;
    } else if (row.status === "not_found") {
      notFound.push({
        id: row.id,
        displayName: row.displayName,
        alertCount: row.alertCount,
        tried: row.tried,
        checkedAt: row.checkedAt.toISOString(),
      });
    } else if ((row.status === "found" || row.status === "ambiguous") && row.atsVendor && row.atsSlug) {
      // A board you already watch (from here or added by link) is no longer a suggestion.
      if (row.company?.watch || watched.has(`${row.atsVendor}:${row.atsSlug}`)) continue;
      const adapter = getAtsAdapter(row.atsVendor);
      suggestions.push({
        id: row.id,
        displayName: row.displayName,
        status: row.status,
        atsVendor: row.atsVendor,
        atsSlug: row.atsSlug,
        vendorLabel: adapter?.label ?? row.atsVendor,
        boardUrl: adapter?.boardUrl(row.atsSlug) ?? null,
        companyId: row.company?.id ?? null,
        alertCount: row.alertCount,
        detail: row.detail,
        checkedAt: row.checkedAt.toISOString(),
      });
    }
  }
  return { suggestions, notFound, dismissed };
}

export type SuggestionAction = "watch" | "dismiss" | "restore";

export function isSuggestionAction(value: unknown): value is SuggestionAction {
  return value === "watch" || value === "dismiss" || value === "restore";
}

export type SuggestionActionResult =
  | { ok: true; companyId: number | null }
  | { ok: false; status: number; error: string };

/**
 * - watch: start polling the board (creating the company for an unconfirmed board).
 * - dismiss: never probe or suggest this company again.
 * - restore: forget the result, so the next run looks again.
 */
export async function applySuggestionAction(id: number, action: SuggestionAction): Promise<SuggestionActionResult> {
  const row = await prisma.companyResolution.findUnique({ where: { id } });
  if (!row) return { ok: false, status: 404, error: "Suggestion not found" };

  if (action === "dismiss") {
    await prisma.companyResolution.update({ where: { id }, data: { status: "dismissed" } });
    return { ok: true, companyId: row.companyId };
  }
  if (action === "restore") {
    await prisma.companyResolution.delete({ where: { id } });
    return { ok: true, companyId: null };
  }

  if (!row.atsVendor || !row.atsSlug || !getAtsAdapter(row.atsVendor)) {
    return { ok: false, status: 409, error: "No board to watch for this company" };
  }
  const company = await prisma.company.upsert({
    where: { atsVendor_atsSlug: { atsVendor: row.atsVendor, atsSlug: row.atsSlug } },
    create: {
      name: row.displayName,
      atsVendor: row.atsVendor,
      atsSlug: row.atsSlug,
      watch: true,
      origin: "alert_resolution",
    },
    update: { watch: true },
  });
  await prisma.companyResolution.update({
    where: { id },
    data: { status: "found", companyId: company.id },
  });
  return { ok: true, companyId: company.id };
}
