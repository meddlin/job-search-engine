import { NextResponse } from "next/server";

import { prisma } from "@/lib/prisma";
import { findBulletClusters, MergeError, mergeBullets, parseMergeInput, parseThreshold } from "@/lib/resume/clusters";
import { readJsonBody, rejectCrossSite } from "@/lib/resume/http";

export const runtime = "nodejs";

/** Clusters of near-duplicate bullets (pg_trgm similarity >= threshold) within each role. */
export async function GET(request: Request) {
  try {
    const threshold = parseThreshold(new URL(request.url).searchParams.get("threshold"));
    return NextResponse.json({ threshold, clusters: await findBulletClusters(prisma, threshold) });
  } catch (error) {
    console.error("Error clustering bullets:", error);
    const missingExtension = error instanceof Error && /similarity\(.*\) does not exist/i.test(error.message);
    return NextResponse.json(
      {
        error: missingExtension
          ? "The pg_trgm extension is missing; apply prisma/migrations/20261217213000_add_resume_library."
          : "Failed to find duplicate bullets",
      },
      { status: 500 },
    );
  }
}

/** Merge bullets into one, keeping every source. Body: { keepId, mergeIds, text? }. */
export async function POST(request: Request) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  try {
    const parsed = await readJsonBody(request);
    if (!parsed.ok) return parsed.response;
    const input = parseMergeInput(parsed.body);
    if ("error" in input) return NextResponse.json({ error: input.error }, { status: 400 });
    return NextResponse.json(await mergeBullets(prisma, input));
  } catch (error) {
    if (error instanceof MergeError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error("Error merging bullets:", error);
    return NextResponse.json({ error: "Failed to merge the bullets" }, { status: 500 });
  }
}
