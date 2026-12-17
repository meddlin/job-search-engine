import { detectRemoteType } from "../normalize";
import type { NormalizedPosting, RemoteType } from "../types";
import { joinLocations, parseDate } from "./shared";
import { isValidSlug, type AtsAdapter } from "./types";

interface GemJobPost {
  id: string | number;
  title?: string;
  internal_job_id?: string | number | null;
  requisition_id?: string | null;
  content?: string | null;
  absolute_url?: string | null;
  first_published_at?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  location?: { name?: string | null } | null;
  location_type?: string | null;
  employment_type?: string | null;
  departments?: Array<{ name?: string | null }> | null;
  offices?: Array<{ name?: string | null; location?: { name?: string | null } | null }> | null;
  /** Seen in a research probe, absent from the OpenAPI spec and from the 2026-12-17 live check. */
  pay_ranges?: unknown;
}

const LOCATION_TYPES: Record<string, RemoteType> = { remote: "remote", hybrid: "hybrid", in_office: "onsite" };

/**
 * Gem Job Board API: https://api.gem.com/job_board/v0/reference
 * "Most endpoints in the Job Board API are public and do not require
 * authentication"; only POSTing an application needs a key. No pagination:
 * one GET returns the whole board.
 */
export const gem: AtsAdapter = {
  vendor: "gem",
  label: "Gem",
  hosts: ["api.gem.com"],
  basisUrl: "https://api.gem.com/job_board/v0/reference",
  unknownSlugReturns404: true,
  boardUrl: (slug) => `https://jobs.gem.com/${encodeURIComponent(slug)}`,
  listUrl: (slug) => `https://api.gem.com/job_board/v0/${encodeURIComponent(slug)}/job_posts/`,

  parseList(body, { slug, companyName }) {
    const data = JSON.parse(body) as GemJobPost[] | Record<string, unknown>;
    const posts = Array.isArray(data) ? data : [];
    const postings: NormalizedPosting[] = posts
      .filter((post) => post && post.id !== undefined && post.title)
      .map((post) => {
        const locationText = joinLocations([
          post.location?.name,
          ...(post.offices ?? []).map((office) => office?.location?.name ?? office?.name),
        ]);
        const structured = LOCATION_TYPES[(post.location_type ?? "").toLowerCase()];
        return {
          source: "gem",
          externalId: `${slug}:${post.id}`,
          companyName,
          title: post.title!.trim(),
          locationText,
          country: null,
          remoteType: structured ?? detectRemoteType(locationText, post.title),
          // No documented pay field: `pay_ranges` is kept raw until its shape is
          // confirmed; salary text in the description is still picked up on upsert.
          compMin: null,
          compMax: null,
          compCurrency: null,
          compInterval: null,
          descriptionHtml: post.content ?? null,
          url: post.absolute_url ?? null,
          applyUrl: post.absolute_url ?? null,
          postedAt: parseDate(post.first_published_at) ?? parseDate(post.created_at),
          authoritative: true,
          raw: {
            id: post.id,
            internalJobId: post.internal_job_id ?? null,
            requisitionId: post.requisition_id ?? null,
            departments: (post.departments ?? []).map((department) => department?.name).filter(Boolean),
            employmentType: post.employment_type ?? null,
            updatedAt: post.updated_at ?? null,
            payRanges: post.pay_ranges ?? null,
          },
        };
      });
    return { postings, reportedTotal: null, rawCount: posts.length, companyName: null };
  },

  slugFromUrl(url) {
    const host = url.hostname.toLowerCase();
    const segments = url.pathname.split("/").filter(Boolean);
    let slug: string | null = null;
    if (host === "jobs.gem.com") slug = segments[0] ?? null;
    if (host === "api.gem.com" && segments[0] === "job_board" && segments[1] === "v0") slug = segments[2] ?? null;
    return slug && isValidSlug(slug) ? slug : null;
  },
};
