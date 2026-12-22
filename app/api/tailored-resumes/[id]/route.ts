import { NextResponse } from "next/server";

import { prisma } from "@/lib/prisma";
import { positiveId, tailorErrorResponse } from "@/lib/resume/tailor/http";
import { getTailoredResume } from "@/lib/resume/tailor/service";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: RouteContext) {
  try {
    const id = positiveId((await params).id);
    if (!id) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
    return NextResponse.json(await getTailoredResume(prisma, id));
  } catch (error) {
    return tailorErrorResponse(error, "Failed to load the tailored resume");
  }
}
