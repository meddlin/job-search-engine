import { after, NextResponse } from "next/server";

import { readJsonBody, rejectCrossSite } from "@/lib/http/guard";
import { runAtsIngest } from "@/lib/jobs/ingest/atsBoards";
import { runAlertResolution } from "@/lib/jobs/resolve/alertResolver";
import { applySuggestionAction, isSuggestionAction } from "@/lib/jobs/resolve/suggestions";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

/** Body: { action: "watch" | "dismiss" | "restore" }. */
export async function PATCH(request: Request, { params }: RouteContext) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  try {
    const { id: rawId } = await params;
    const id = Number(rawId);
    if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });

    const parsed = await readJsonBody(request);
    if (!parsed.ok) return parsed.response;
    const body = (parsed.body ?? {}) as Record<string, unknown>;
    if (!isSuggestionAction(body.action)) {
      return NextResponse.json({ error: "action must be watch, dismiss or restore" }, { status: 400 });
    }

    const result = await applySuggestionAction(id, body.action);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });

    if (body.action === "watch" && result.companyId) {
      const companyId = result.companyId;
      // Read the whole board now, then fold the company's alert jobs into it.
      after(async () => {
        try {
          await runAtsIngest({ trigger: "manual", companyIds: [companyId] });
          await runAlertResolution({ trigger: "manual" });
        } catch (error) {
          console.error("Polling newly watched company %s failed:", companyId, error);
        }
      });
    }
    return NextResponse.json(result);
  } catch (error) {
    console.error("Error updating company suggestion:", error);
    return NextResponse.json({ error: "Failed to update company suggestion" }, { status: 500 });
  }
}
