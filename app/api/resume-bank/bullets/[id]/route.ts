import { NextResponse } from "next/server";

import { prisma } from "@/lib/prisma";
import { parseBulletPatch, updateBullet } from "@/lib/resume/bank";
import { parseIdParam, readJsonBody, rejectCrossSite } from "@/lib/resume/http";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

/** Approve or retire a bullet, set its tracks and metric note, add or remove a skill tag. */
export async function PATCH(request: Request, { params }: RouteContext) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  try {
    const id = await parseIdParam(params);
    if (!id) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
    const parsed = await readJsonBody(request);
    if (!parsed.ok) return parsed.response;
    const patch = parseBulletPatch(parsed.body);
    if ("error" in patch) return NextResponse.json({ error: patch.error }, { status: 400 });
    const bullet = await updateBullet(prisma, id, patch);
    if (!bullet) return NextResponse.json({ error: "Bullet not found" }, { status: 404 });
    return NextResponse.json(bullet);
  } catch (error) {
    console.error("Error updating bullet:", error);
    return NextResponse.json({ error: "Failed to update the bullet" }, { status: 500 });
  }
}
