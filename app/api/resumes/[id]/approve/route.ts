import { NextResponse } from "next/server";

import { prisma } from "@/lib/prisma";
import { ApprovalConflictError, applyApproval, parseApproval } from "@/lib/resume/import/approve";
import { parseIdParam, readJsonBody, rejectCrossSite } from "@/lib/resume/http";
import type { ImportDraft } from "@/lib/resume/types";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

/** Approves a reviewed import: the only path into the experience bank. */
export async function POST(request: Request, { params }: RouteContext) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  try {
    const id = await parseIdParam(params);
    if (!id) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
    const parsed = await readJsonBody(request);
    if (!parsed.ok) return parsed.response;

    const document = await prisma.resumeDocument.findUnique({
      where: { id },
      select: { status: true, draft: true, extractedText: true },
    });
    if (!document) return NextResponse.json({ error: "Resume not found" }, { status: 404 });
    if (document.status !== "review" || !document.draft || !document.extractedText) {
      return NextResponse.json({ error: "This resume isn't awaiting review." }, { status: 409 });
    }

    const approval = parseApproval(parsed.body, document.draft as unknown as ImportDraft, document.extractedText);
    if (!approval.ok) return NextResponse.json({ error: "Fix these before approving", details: approval.errors }, { status: 400 });

    const summary = await applyApproval(prisma, id, approval.value);
    return NextResponse.json(summary);
  } catch (error) {
    if (error instanceof ApprovalConflictError) return NextResponse.json({ error: error.message }, { status: 409 });
    console.error("Error approving resume import:", error);
    return NextResponse.json({ error: "Failed to approve the import" }, { status: 500 });
  }
}
