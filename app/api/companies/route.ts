import { after, NextResponse } from "next/server";

import { readJsonBody, rejectCrossSite } from "@/lib/http/guard";
import { prisma } from "@/lib/prisma";
import { detectBoardFromUrl, getAtsAdapter, isAtsVendor, isValidSlug } from "@/lib/jobs/ats";
import { checkBoard, runAtsIngest } from "@/lib/jobs/ingest/atsBoards";

export const runtime = "nodejs";

export async function GET() {
  try {
    const companies = await prisma.company.findMany({ orderBy: [{ watch: "desc" }, { name: "asc" }] });
    return NextResponse.json(
      companies.map((company) => ({
        ...company,
        boardUrl: getAtsAdapter(company.atsVendor)?.boardUrl(company.atsSlug) ?? null,
      })),
    );
  } catch (error) {
    console.error("Error listing companies:", error);
    return NextResponse.json({ error: "Failed to list companies" }, { status: 500 });
  }
}

/**
 * Adds a company to watch. Accepts { url } (a board or job link on one of
 * the ATSs in lib/jobs/ats) or { vendor, slug }, plus an optional { name }.
 * The board is checked with one request before it is saved.
 */
export async function POST(request: Request) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  try {
    const parsed = await readJsonBody(request);
    if (!parsed.ok) return parsed.response;
    const body = parsed.body as Record<string, unknown>;

    let vendor: string | null = null;
    let slug: string | null = null;
    if (typeof body.url === "string" && body.url.trim()) {
      const detected = detectBoardFromUrl(body.url);
      if (!detected) {
        return NextResponse.json(
          {
            error:
              "That link isn't a supported job board (Greenhouse, Lever, Ashby, Workable, Recruitee, Gem, Pinpoint, Teamtailor or Personio). Open the company's careers page, click a job, and paste the job-board link (e.g. jobs.lever.co/acme, apply.workable.com/acme, acme.recruitee.com). Careers sites on the company's own domain can't be added, including Recruitee and Teamtailor custom domains: use the acme.recruitee.com or acme.teamtailor.com address instead.",
          },
          { status: 400 },
        );
      }
      vendor = detected.vendor;
      slug = detected.slug;
    } else if (isAtsVendor(body.vendor) && typeof body.slug === "string" && isValidSlug(body.slug.trim())) {
      vendor = body.vendor;
      slug = body.slug.trim();
    } else {
      return NextResponse.json({ error: "Provide a board url, or vendor and slug" }, { status: 400 });
    }
    if (!isAtsVendor(vendor) || !slug) {
      return NextResponse.json({ error: "Unsupported board" }, { status: 400 });
    }

    const existing = await prisma.company.findUnique({ where: { atsVendor_atsSlug: { atsVendor: vendor, atsSlug: slug } } });
    if (existing) {
      return NextResponse.json({ error: `${existing.name} is already on your list`, company: existing }, { status: 409 });
    }

    const check = await checkBoard(vendor, slug);
    if (!check.ok) {
      return NextResponse.json(
        { error: check.error ?? "Board not found", status: check.status },
        { status: check.status === 404 ? 404 : 502 },
      );
    }

    const requestedName = typeof body.name === "string" ? body.name.trim().slice(0, 255) : "";
    const company = await prisma.company.create({
      data: {
        name: requestedName || check.companyName || slug,
        atsVendor: vendor,
        atsSlug: slug,
        careersUrl: typeof body.url === "string" ? body.url.trim().slice(0, 1000) : null,
        watch: true,
        origin: "manual",
      },
    });

    // Pull the new board right away so its postings show up without waiting for the schedule.
    after(async () => {
      try {
        await runAtsIngest({ trigger: "manual", companyIds: [company.id] });
      } catch (error) {
        console.error("Initial poll of %s failed:", company.name, error);
      }
    });

    return NextResponse.json({ company, check }, { status: 201 });
  } catch (error) {
    console.error("Error adding company:", error);
    return NextResponse.json({ error: "Failed to add company" }, { status: 500 });
  }
}
