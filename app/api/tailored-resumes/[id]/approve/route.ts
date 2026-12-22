import { NextResponse } from "next/server";

import { readJsonBody, rejectCrossSite } from "@/lib/http/guard";
import { prisma } from "@/lib/prisma";
import { positiveId, tailorErrorResponse } from "@/lib/resume/tailor/http";
import { approveTailoredResume } from "@/lib/resume/tailor/service";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

/** Approves a fully reviewed draft and freezes its snapshot. Send `{}`. */
export async function POST(request: Request, { params }: RouteContext) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  try {
    const id = positiveId((await params).id);
    if (!id) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
    const parsed = await readJsonBody(request);
    if (!parsed.ok) return parsed.response;
    return NextResponse.json(await approveTailoredResume(prisma, id));
  } catch (error) {
    return tailorErrorResponse(error, "Failed to approve the resume");
  }
}
