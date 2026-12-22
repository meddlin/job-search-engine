import { NextResponse } from "next/server";

import { prisma } from "@/lib/prisma";
import { getExportFile, MIME_TYPES } from "@/lib/resume/tailor/export";
import { positiveId, tailorErrorResponse } from "@/lib/resume/tailor/http";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

/** Downloads an exported resume. Always an attachment, never rendered inline. */
export async function GET(_request: Request, { params }: RouteContext) {
  try {
    const id = positiveId((await params).id);
    if (!id) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
    const file = await getExportFile(prisma, id);
    if (!file) return NextResponse.json({ error: "Export not found" }, { status: 404 });
    const ascii = file.filename.replace(/[^\x20-\x7e]|["\\]/g, "_");
    return new Response(Buffer.from(file.bytes), {
      headers: {
        "Content-Type": MIME_TYPES[file.format],
        "Content-Disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return tailorErrorResponse(error, "Failed to download the export");
  }
}
