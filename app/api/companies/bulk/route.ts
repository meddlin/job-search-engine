import { after, NextResponse } from "next/server";

import { readJsonBody, rejectCrossSite } from "@/lib/http/guard";
import { prisma } from "@/lib/prisma";
import { detectBoardFromUrl } from "@/lib/jobs/ats";
import { checkBoard, createAtsFetcher, runAtsIngest } from "@/lib/jobs/ingest/atsBoards";

export const runtime = "nodejs";

/** Links per request; each new board costs one check request, paced per host. */
const MAX_BULK_LINKS = 25;

export type BulkResult =
  | { url: string; status: "added"; companyId: number; name: string; jobCount: number }
  | { url: string; status: "exists"; companyId: number; name: string }
  | { url: string; status: "unrecognized" | "not_found" | "error"; error: string };

/**
 * Adds many companies at once from job-board links (one per line in the UI),
 * e.g. a seed list of security-hiring companies. Each new board is checked
 * with one request before it is saved; all of them are polled afterwards.
 */
export async function POST(request: Request) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  try {
    const parsed = await readJsonBody(request);
    if (!parsed.ok) return parsed.response;
    const body = (parsed.body ?? {}) as Record<string, unknown>;
    if (!Array.isArray(body.urls) || body.urls.some((url) => typeof url !== "string")) {
      return NextResponse.json({ error: "urls must be an array of strings" }, { status: 400 });
    }
    const urls = [...new Set((body.urls as string[]).map((url) => url.trim()).filter(Boolean))];
    if (urls.length === 0) return NextResponse.json({ error: "Paste at least one link" }, { status: 400 });
    if (urls.length > MAX_BULK_LINKS) {
      return NextResponse.json({ error: `Paste at most ${MAX_BULK_LINKS} links at a time` }, { status: 400 });
    }

    const fetcher = createAtsFetcher();
    const results: BulkResult[] = [];
    const seen = new Set<string>();
    for (const url of urls) {
      const board = detectBoardFromUrl(url);
      if (!board) {
        results.push({ url, status: "unrecognized", error: "Not a supported job-board link" });
        continue;
      }
      const key = `${board.vendor}:${board.slug}`;
      const existing = await prisma.company.findUnique({
        where: { atsVendor_atsSlug: { atsVendor: board.vendor, atsSlug: board.slug } },
      });
      if (existing || seen.has(key)) {
        if (existing && !existing.watch) await prisma.company.update({ where: { id: existing.id }, data: { watch: true } });
        if (existing) results.push({ url, status: "exists", companyId: existing.id, name: existing.name });
        continue;
      }
      seen.add(key);

      const check = await checkBoard(board.vendor, board.slug, fetcher);
      if (!check.ok) {
        results.push({
          url,
          status: check.status === 404 ? "not_found" : "error",
          error: check.error ?? "Board not found",
        });
        continue;
      }
      const company = await prisma.company.create({
        data: {
          name: (check.companyName || board.slug).slice(0, 255),
          atsVendor: board.vendor,
          atsSlug: board.slug,
          careersUrl: url.slice(0, 1000),
          watch: true,
          origin: "bulk",
        },
      });
      results.push({ url, status: "added", companyId: company.id, name: company.name, jobCount: check.jobCount });
    }

    const toPoll = results.flatMap((result) => (result.status === "added" ? [result.companyId] : []));
    if (toPoll.length) {
      after(async () => {
        try {
          await runAtsIngest({ trigger: "manual", companyIds: toPoll });
        } catch (error) {
          console.error("Polling bulk-added companies failed:", error);
        }
      });
    }
    return NextResponse.json({ results });
  } catch (error) {
    console.error("Error bulk-adding companies:", error);
    return NextResponse.json({ error: "Failed to add companies" }, { status: 500 });
  }
}
