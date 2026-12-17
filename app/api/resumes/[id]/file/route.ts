import { NextResponse } from "next/server";

import { prisma } from "@/lib/prisma";
import { getDocumentFile } from "@/lib/resume/import/pipeline";
import { parseIdParam } from "@/lib/resume/http";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

/** Downloads the original upload. Always as an attachment, never rendered inline. */
export async function GET(_request: Request, { params }: RouteContext) {
  try {
    const id = await parseIdParam(params);
    if (!id) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
    const file = await getDocumentFile(prisma, id);
    if (!file) return NextResponse.json({ error: "Resume not found" }, { status: 404 });
    const ascii = file.filename.replace(/[^\x20-\x7e]|["\\]/g, "_");
    return new Response(Buffer.from(file.bytes), {
      headers: {
        "Content-Type": file.mimeType,
        "Content-Disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error("Error downloading resume:", error);
    return NextResponse.json({ error: "Failed to download the resume" }, { status: 500 });
  }
}
