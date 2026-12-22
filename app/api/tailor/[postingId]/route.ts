import { NextResponse } from "next/server";

import { readJsonBody, rejectCrossSite } from "@/lib/http/guard";
import { prisma } from "@/lib/prisma";
import { positiveId, tailorErrorResponse } from "@/lib/resume/tailor/http";
import { getTailorPage, tailorPosting } from "@/lib/resume/tailor/service";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ postingId: string }> };

/** The /tailor page's data: the posting, its requirements, its drafts and the current (or ?draft=) one. */
export async function GET(request: Request, { params }: RouteContext) {
  try {
    const postingId = positiveId((await params).postingId);
    if (!postingId) return NextResponse.json({ error: "Invalid posting ID" }, { status: 400 });
    const draftId = positiveId(new URL(request.url).searchParams.get("draft"));
    return NextResponse.json(await getTailorPage(prisma, postingId, draftId));
  } catch (error) {
    return tailorErrorResponse(error, "Failed to load tailoring");
  }
}

/**
 * Tailors a new draft for the posting with the local Ollama model:
 * `{ track: "swe" | "appsec", reextract?: boolean }`. Slow: up to a few minutes.
 */
export async function POST(request: Request, { params }: RouteContext) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  try {
    const postingId = positiveId((await params).postingId);
    if (!postingId) return NextResponse.json({ error: "Invalid posting ID" }, { status: 400 });
    const parsed = await readJsonBody(request);
    if (!parsed.ok) return parsed.response;
    const body = (parsed.body ?? {}) as { track?: unknown; reextract?: unknown };
    if (body.track !== "swe" && body.track !== "appsec") return NextResponse.json({ error: "track must be swe or appsec" }, { status: 400 });
    const result = await tailorPosting(prisma, postingId, { track: body.track, reextract: body.reextract === true });
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return tailorErrorResponse(error, "Failed to tailor the resume");
  }
}
