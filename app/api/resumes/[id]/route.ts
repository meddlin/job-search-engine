import { NextResponse } from "next/server";

import { prisma } from "@/lib/prisma";
import { deleteDocument, getDocumentDetail } from "@/lib/resume/import/pipeline";
import { parseIdParam, rejectCrossSite } from "@/lib/resume/http";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: RouteContext) {
  try {
    const id = await parseIdParam(params);
    if (!id) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
    const detail = await getDocumentDetail(prisma, id);
    if (!detail) return NextResponse.json({ error: "Resume not found" }, { status: 404 });
    return NextResponse.json(detail);
  } catch (error) {
    console.error("Error fetching resume:", error);
    return NextResponse.json({ error: "Failed to fetch the resume" }, { status: 500 });
  }
}

export async function DELETE(request: Request, { params }: RouteContext) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  try {
    const id = await parseIdParam(params);
    if (!id) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
    const result = await deleteDocument(prisma, id);
    if (result.status !== 200) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Error deleting resume:", error);
    return NextResponse.json({ error: "Failed to delete the resume" }, { status: 500 });
  }
}
