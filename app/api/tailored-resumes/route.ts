import { NextResponse } from "next/server";

import { prisma } from "@/lib/prisma";
import { positiveId, tailorErrorResponse } from "@/lib/resume/tailor/http";
import { listTailoredResumes } from "@/lib/resume/tailor/service";

export const runtime = "nodejs";

/** `?postingIds=1,2,3`: the newest tailored resume per posting (Kanban cards). No query: the most recent ones. */
export async function GET(request: Request) {
  try {
    const raw = new URL(request.url).searchParams.get("postingIds");
    if (raw !== null) {
      const ids = raw.split(",").filter(Boolean).slice(0, 500).map(positiveId);
      if (ids.some((id) => id === null)) return NextResponse.json({ error: "postingIds must be a comma-separated list of IDs" }, { status: 400 });
      const resumes = await listTailoredResumes(prisma, { postingIds: ids as number[] });
      return NextResponse.json({ resumes });
    }
    return NextResponse.json({ resumes: await listTailoredResumes(prisma, { limit: 10 }) });
  } catch (error) {
    return tailorErrorResponse(error, "Failed to list tailored resumes");
  }
}
