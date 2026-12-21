import { after, NextResponse } from "next/server";

import { readJsonBody, rejectCrossSite } from "@/lib/http/guard";
import { prisma } from "@/lib/prisma";
import { runAtsIngest } from "@/lib/jobs/ingest/atsBoards";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

async function parseId(params: RouteContext["params"]): Promise<number | null> {
  const { id } = await params;
  const value = Number(id);
  return Number.isInteger(value) && value > 0 ? value : null;
}

export async function PATCH(request: Request, { params }: RouteContext) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  try {
    const id = await parseId(params);
    if (!id) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
    const parsed = await readJsonBody(request);
    if (!parsed.ok) return parsed.response;
    const body = parsed.body as Record<string, unknown>;

    const data: { watch?: boolean; name?: string } = {};
    if (body.watch !== undefined) {
      if (typeof body.watch !== "boolean") return NextResponse.json({ error: "watch must be a boolean" }, { status: 400 });
      data.watch = body.watch;
    }
    if (body.name !== undefined) {
      if (typeof body.name !== "string" || !body.name.trim()) {
        return NextResponse.json({ error: "name must be a non-empty string" }, { status: 400 });
      }
      data.name = body.name.trim().slice(0, 255);
    }

    const existing = await prisma.company.findUnique({ where: { id } });
    if (!existing) return NextResponse.json({ error: "Company not found" }, { status: 404 });
    const company = await prisma.company.update({ where: { id }, data });
    // A company you start watching may hold only the jobs from your alerts: read its whole board now.
    if (data.watch === true && !existing.watch) {
      after(async () => {
        try {
          await runAtsIngest({ trigger: "manual", companyIds: [id] });
        } catch (error) {
          console.error("Polling newly watched company %s failed:", id, error);
        }
      });
    }
    return NextResponse.json(company);
  } catch (error) {
    console.error("Error updating company:", error);
    return NextResponse.json({ error: "Failed to update company" }, { status: 500 });
  }
}

/** Removes a company from the watch list. Its postings stay, unlinked. */
export async function DELETE(request: Request, { params }: RouteContext) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  try {
    const id = await parseId(params);
    if (!id) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
    const existing = await prisma.company.findUnique({ where: { id } });
    if (!existing) return NextResponse.json({ error: "Company not found" }, { status: 404 });
    await prisma.company.delete({ where: { id } });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Error deleting company:", error);
    return NextResponse.json({ error: "Failed to delete company" }, { status: 500 });
  }
}
