import { NextResponse } from "next/server";

import { prisma } from "@/lib/prisma";
import { structureDocument } from "@/lib/resume/import/pipeline";
import { parseIdParam, rejectCrossSite } from "@/lib/resume/http";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

/** Runs the local Ollama model over the resume's text and stores a checked draft for review. Slow: up to a few minutes. */
export async function POST(request: Request, { params }: RouteContext) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  try {
    const id = await parseIdParam(params);
    if (!id) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
    const result = await structureDocument(prisma, id);
    if (result.status !== 200) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json(result.document);
  } catch (error) {
    console.error("Error structuring resume:", error);
    return NextResponse.json({ error: "Failed to structure the resume" }, { status: 500 });
  }
}
