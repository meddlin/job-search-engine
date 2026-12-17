import { NextResponse } from "next/server";

import { prisma } from "@/lib/prisma";
import { getBank } from "@/lib/resume/bank";

export const runtime = "nodejs";

export async function GET() {
  try {
    return NextResponse.json(await getBank(prisma));
  } catch (error) {
    console.error("Error loading the experience bank:", error);
    return NextResponse.json({ error: "Failed to load the experience bank" }, { status: 500 });
  }
}
