import { after, NextResponse } from "next/server";

import { readJsonBody, rejectCrossSite } from "@/lib/http/guard";
import { getSourceStatuses, isSourceKey, runSource, SOURCE_KEYS } from "@/lib/jobs/sources";

export const runtime = "nodejs";

export async function GET() {
  try {
    return NextResponse.json({ sources: await getSourceStatuses() });
  } catch (error) {
    console.error("Error reading ingestion status:", error);
    return NextResponse.json({ error: "Failed to read ingestion status" }, { status: 500 });
  }
}

/** Starts a source now ("Run now"). The run continues after the response is sent. */
export async function POST(request: Request) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  try {
    const parsed = await readJsonBody(request);
    if (!parsed.ok) return parsed.response;
    const body = parsed.body as Record<string, unknown>;
    const source = body.source;
    if (!isSourceKey(source)) {
      return NextResponse.json({ error: `source must be one of ${SOURCE_KEYS.join(", ")}` }, { status: 400 });
    }

    const status = (await getSourceStatuses()).find((entry) => entry.key === source);
    if (!status?.configured) {
      return NextResponse.json({ error: status?.configurationHint ?? "Source is not configured" }, { status: 409 });
    }
    if (status.running) {
      return NextResponse.json({ error: `${status.label} is already running` }, { status: 409 });
    }

    after(async () => {
      try {
        await runSource(source, { trigger: "manual" });
      } catch (error) {
        console.error("Manual %s run failed:", source, error);
      }
    });
    return NextResponse.json({ started: true, source }, { status: 202 });
  } catch (error) {
    console.error("Error starting ingestion:", error);
    return NextResponse.json({ error: "Failed to start ingestion" }, { status: 500 });
  }
}
