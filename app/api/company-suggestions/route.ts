import { NextResponse } from "next/server";

import { listCompanySuggestions } from "@/lib/jobs/resolve/suggestions";

export const runtime = "nodejs";

export async function GET() {
  try {
    return NextResponse.json(await listCompanySuggestions());
  } catch (error) {
    console.error("Error listing company suggestions:", error);
    return NextResponse.json({ error: "Failed to list company suggestions" }, { status: 500 });
  }
}
