import { NextResponse } from "next/server";

import { readJsonBody, rejectCrossSite } from "@/lib/http/guard";
import { prisma } from "@/lib/prisma";
import { positiveId, tailorErrorResponse } from "@/lib/resume/tailor/http";
import { decideBullet, parseDecision, removeBullet } from "@/lib/resume/tailor/service";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string; bulletId: string }> };

/**
 * `{ decision: "accept" }`, `{ decision: "reject" }` (back to the source text)
 * or `{ decision: "edit", text }` (re-verified; refused with 422 if it fails).
 */
export async function PATCH(request: Request, { params }: RouteContext) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  try {
    const { id: rawId, bulletId: rawBulletId } = await params;
    const id = positiveId(rawId);
    const bulletId = positiveId(rawBulletId);
    if (!id || !bulletId) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
    const parsed = await readJsonBody(request);
    if (!parsed.ok) return parsed.response;
    const decision = parseDecision(parsed.body);
    if ("error" in decision) return NextResponse.json({ error: decision.error }, { status: 400 });
    return NextResponse.json(await decideBullet(prisma, id, bulletId, decision));
  } catch (error) {
    return tailorErrorResponse(error, "Failed to update the bullet");
  }
}

/** Removes the bullet from this draft. The bank bullet is not touched. */
export async function DELETE(request: Request, { params }: RouteContext) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  try {
    const { id: rawId, bulletId: rawBulletId } = await params;
    const id = positiveId(rawId);
    const bulletId = positiveId(rawBulletId);
    if (!id || !bulletId) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
    return NextResponse.json(await removeBullet(prisma, id, bulletId));
  } catch (error) {
    return tailorErrorResponse(error, "Failed to remove the bullet");
  }
}
