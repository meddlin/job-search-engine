import { after, NextResponse } from "next/server";

import { readJsonBody, rejectCrossSite } from "@/lib/http/guard";
import { prisma } from "@/lib/prisma";
import { invalidPatterns } from "@/lib/jobs/profiles";
import { loadProfiles, refilterPostings } from "@/lib/jobs/store";
import { REMOTE_TYPES } from "@/lib/jobs/types";

export const runtime = "nodejs";

export async function GET() {
  try {
    return NextResponse.json(await loadProfiles());
  } catch (error) {
    console.error("Error loading search profiles:", error);
    return NextResponse.json({ error: "Failed to load search profiles" }, { status: 500 });
  }
}

function stringList(value: unknown, field: string, maxItems = 50): string[] | { error: string } {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    return { error: `${field} must be an array of strings` };
  }
  const items = (value as string[]).map((item) => item.trim()).filter(Boolean);
  if (items.length > maxItems) return { error: `${field} has more than ${maxItems} entries` };
  return items;
}

/** Updates one profile's filters, then re-applies all profiles to stored postings. */
export async function PUT(request: Request) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  try {
    const parsed = await readJsonBody(request);
    if (!parsed.ok) return parsed.response;
    const body = parsed.body as Record<string, unknown>;
    if (typeof body.key !== "string") return NextResponse.json({ error: "key is required" }, { status: 400 });
    const existing = await prisma.searchProfile.findUnique({ where: { key: body.key } });
    if (!existing) return NextResponse.json({ error: "Profile not found" }, { status: 404 });

    const data: Record<string, unknown> = {};
    for (const field of ["titleInclude", "titleExclude", "textExclude"] as const) {
      if (body[field] === undefined) continue;
      const list = stringList(body[field], field);
      if ("error" in list) return NextResponse.json(list, { status: 400 });
      const invalid = invalidPatterns(list);
      if (invalid.length) {
        return NextResponse.json({ error: `Invalid pattern in ${field}: ${invalid[0]}` }, { status: 400 });
      }
      data[field] = list;
    }
    if (body.remoteTypes !== undefined) {
      const list = stringList(body.remoteTypes, "remoteTypes");
      if ("error" in list) return NextResponse.json(list, { status: 400 });
      if (list.some((item) => !(REMOTE_TYPES as readonly string[]).includes(item))) {
        return NextResponse.json({ error: `remoteTypes may only contain ${REMOTE_TYPES.join(", ")}` }, { status: 400 });
      }
      data.remoteTypes = list;
    }
    if (body.countries !== undefined) {
      const list = stringList(body.countries, "countries");
      if ("error" in list) return NextResponse.json(list, { status: 400 });
      data.countries = list.map((item) => item.toUpperCase());
    }
    if (body.maxAgeDays !== undefined) {
      const days = Number(body.maxAgeDays);
      if (!Number.isInteger(days) || days < 1 || days > 365) {
        return NextResponse.json({ error: "maxAgeDays must be an integer from 1 to 365" }, { status: 400 });
      }
      data.maxAgeDays = days;
    }
    if (body.minSalary !== undefined) {
      const salary = body.minSalary === null || body.minSalary === "" ? null : Number(body.minSalary);
      if (salary !== null && (!Number.isInteger(salary) || salary < 0)) {
        return NextResponse.json({ error: "minSalary must be a whole number or null" }, { status: 400 });
      }
      data.minSalary = salary;
    }
    if (body.enabled !== undefined) {
      if (typeof body.enabled !== "boolean") return NextResponse.json({ error: "enabled must be a boolean" }, { status: 400 });
      data.enabled = body.enabled;
    }
    if (body.name !== undefined) {
      if (typeof body.name !== "string" || !body.name.trim()) {
        return NextResponse.json({ error: "name must be a non-empty string" }, { status: 400 });
      }
      data.name = body.name.trim().slice(0, 255);
    }

    const profile = await prisma.searchProfile.update({ where: { key: body.key }, data });
    after(async () => {
      try {
        await refilterPostings();
      } catch (error) {
        console.error("Re-filtering postings failed:", error);
      }
    });
    return NextResponse.json(profile);
  } catch (error) {
    console.error("Error updating search profile:", error);
    return NextResponse.json({ error: "Failed to update search profile" }, { status: 500 });
  }
}
