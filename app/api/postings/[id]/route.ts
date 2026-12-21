import { NextResponse } from "next/server";

import { readJsonBody, rejectCrossSite } from "@/lib/http/guard";
import { applyTriage, getPostingDetail, parseTriageAction } from "@/lib/jobs/review";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

async function parseId(params: RouteContext["params"]): Promise<number | null> {
  const { id } = await params;
  const value = Number(id);
  return Number.isInteger(value) && value > 0 ? value : null;
}

export async function GET(_request: Request, { params }: RouteContext) {
  try {
    const id = await parseId(params);
    if (!id) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
    const posting = await getPostingDetail(id);
    if (!posting) return NextResponse.json({ error: "Posting not found" }, { status: 404 });
    return NextResponse.json(posting);
  } catch (error) {
    console.error("Error fetching posting:", error);
    return NextResponse.json({ error: "Failed to fetch posting" }, { status: 500 });
  }
}

export async function PATCH(request: Request, { params }: RouteContext) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  try {
    const id = await parseId(params);
    if (!id) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });

    const parsed = await readJsonBody(request);
    if (!parsed.ok) return parsed.response;
    const triage = parseTriageAction(parsed.body);
    if ("error" in triage) return NextResponse.json({ error: triage.error }, { status: 400 });

    const result = await applyTriage(id, triage);
    if (!result) return NextResponse.json({ error: "Posting not found" }, { status: 404 });
    return NextResponse.json({
      id: result.posting.id,
      triage: result.posting.triage,
      dismissReason: result.posting.dismissReason,
      snoozedUntil: result.posting.snoozedUntil,
      applicationId: result.applicationId,
    });
  } catch (error) {
    console.error("Error updating posting:", error);
    return NextResponse.json({ error: "Failed to update posting" }, { status: 500 });
  }
}
