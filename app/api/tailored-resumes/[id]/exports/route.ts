import { NextResponse } from "next/server";

import { readJsonBody, rejectCrossSite } from "@/lib/http/guard";
import { prisma } from "@/lib/prisma";
import { createExport, parseExportFormat } from "@/lib/resume/tailor/export";
import { positiveId, tailorErrorResponse } from "@/lib/resume/tailor/http";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

/**
 * Renders the approved snapshot as `{ format: "pdf" | "docx" }`, runs the
 * round-trip check, and stores the file only if it passes. Nothing is sent anywhere.
 */
export async function POST(request: Request, { params }: RouteContext) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  try {
    const id = positiveId((await params).id);
    if (!id) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
    const parsed = await readJsonBody(request);
    if (!parsed.ok) return parsed.response;
    const format = parseExportFormat(parsed.body);
    if (!format) return NextResponse.json({ error: "format must be pdf or docx" }, { status: 400 });
    return NextResponse.json(await createExport(prisma, id, format), { status: 201 });
  } catch (error) {
    return tailorErrorResponse(error, "Failed to export the resume");
  }
}
