import { NextResponse } from "next/server";

import { readJsonBody, rejectCrossSite } from "@/lib/http/guard";
import { prisma } from "@/lib/prisma";
import { positiveId, tailorErrorResponse } from "@/lib/resume/tailor/http";
import { addBankBullet } from "@/lib/resume/tailor/service";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

/** Adds an approved bank bullet (`{ bulletId }`) to the draft, verbatim; e.g. an "injectable" one from the coverage report. */
export async function POST(request: Request, { params }: RouteContext) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  try {
    const id = positiveId((await params).id);
    if (!id) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
    const parsed = await readJsonBody(request);
    if (!parsed.ok) return parsed.response;
    const bulletId = (parsed.body as { bulletId?: unknown } | null)?.bulletId;
    if (typeof bulletId !== "number" || !Number.isInteger(bulletId) || bulletId <= 0) {
      return NextResponse.json({ error: "bulletId must be a bank bullet ID" }, { status: 400 });
    }
    return NextResponse.json(await addBankBullet(prisma, id, bulletId), { status: 201 });
  } catch (error) {
    return tailorErrorResponse(error, "Failed to add the bullet");
  }
}
