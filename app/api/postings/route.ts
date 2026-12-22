import { NextResponse } from "next/server";

import { isReviewView, listReviewPostings, reviewCounts } from "@/lib/jobs/review";
import { loadProfiles } from "@/lib/jobs/store";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const view = searchParams.get("view") ?? "new";
    if (!isReviewView(view)) {
      return NextResponse.json({ error: "view must be new, shortlisted, dismissed, all or label" }, { status: 400 });
    }

    const profiles = await loadProfiles();
    const profileParam = searchParams.get("profile");
    const profileKey = profileParam && profileParam !== "all" ? profileParam : null;
    if (profileKey && !profiles.some((profile) => profile.key === profileKey)) {
      return NextResponse.json({ error: `Unknown profile: ${profileKey}` }, { status: 400 });
    }

    const limit = Number(searchParams.get("limit") ?? 300);
    const [postings, counts] = await Promise.all([
      listReviewPostings({ view, profileKey, profiles, limit: Number.isFinite(limit) ? limit : 300 }),
      reviewCounts(profileKey, profiles),
    ]);

    return NextResponse.json({
      postings,
      counts,
      profiles: profiles.map(({ key, name, enabled }) => ({ key, name, enabled })),
    });
  } catch (error) {
    console.error("Error listing postings:", error);
    return NextResponse.json({ error: "Failed to list postings" }, { status: 500 });
  }
}
