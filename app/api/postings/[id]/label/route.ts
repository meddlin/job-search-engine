import { NextResponse } from "next/server";

import { readJsonBody, rejectCrossSite } from "@/lib/http/guard";
import { clearEvalLabel, parseEvalLabel, setEvalLabel } from "@/lib/jobs/review";

export const runtime = "nodejs";

// Evaluation labels from the review inbox's Label view. They feed only the
// model evaluation (npm run llm:eval) and never change the posting's triage.

type RouteContext = { params: Promise<{ id: string }> };

async function parseId(params: RouteContext["params"]): Promise<number | null> {
  const { id } = await params;
  const value = Number(id);
  return Number.isInteger(value) && value > 0 ? value : null;
}

/** Sets the label: `{ "label": "fit" }` or `{ "label": "not_fit", "reason": "location" }`. */
export async function PUT(request: Request, { params }: RouteContext) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  try {
    const id = await parseId(params);
    if (!id) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
    const parsed = await readJsonBody(request);
    if (!parsed.ok) return parsed.response;
    const input = parseEvalLabel(parsed.body);
    if ("error" in input) return NextResponse.json({ error: input.error }, { status: 400 });

    const saved = await setEvalLabel(id, input);
    if (!saved) return NextResponse.json({ error: "Posting not found" }, { status: 404 });
    return NextResponse.json({ postingId: saved.postingId, label: saved.label, reason: saved.reason });
  } catch (error) {
    console.error("Error saving evaluation label:", error);
    return NextResponse.json({ error: "Failed to save the label" }, { status: 500 });
  }
}

/** Removes the label (the inbox's undo). */
export async function DELETE(request: Request, { params }: RouteContext) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  try {
    const id = await parseId(params);
    if (!id) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
    const removed = await clearEvalLabel(id);
    return NextResponse.json({ postingId: id, removed });
  } catch (error) {
    console.error("Error removing evaluation label:", error);
    return NextResponse.json({ error: "Failed to remove the label" }, { status: 500 });
  }
}
