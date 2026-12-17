import { detectRemoteType } from "../normalize";
import type { NormalizedPosting } from "../types";
import { isValidSlug, type AtsAdapter } from "./types";

interface GreenhouseJob {
  id: number;
  internal_job_id?: number | null;
  requisition_id?: string | null;
  title?: string;
  updated_at?: string | null;
  first_published?: string | null;
  location?: { name?: string | null } | null;
  absolute_url?: string | null;
  content?: string | null;
  company_name?: string | null;
  offices?: Array<{ name?: string | null; location?: string | null }> | null;
}

interface GreenhouseList {
  jobs?: GreenhouseJob[];
  meta?: { total?: number };
}

function parseDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Greenhouse Job Board API: https://docs.greenhouse.io/job-board.html
 * Public, keyless GET; robots.txt only disallows /embed/.
 */
export const greenhouse: AtsAdapter = {
  vendor: "greenhouse",
  label: "Greenhouse",
  hosts: ["boards-api.greenhouse.io"],
  basisUrl: "https://docs.greenhouse.io/job-board.html",
  unknownSlugReturns404: true,
  boardUrl: (slug) => `https://job-boards.greenhouse.io/${encodeURIComponent(slug)}`,
  listUrl: (slug) =>
    `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(slug)}/jobs?content=true`,

  parseList(body, { slug, companyName }) {
    const data = JSON.parse(body) as GreenhouseList;
    const jobs = Array.isArray(data.jobs) ? data.jobs : [];
    const postings: NormalizedPosting[] = jobs
      .filter((job) => job && job.id !== undefined && job.title)
      .map((job) => {
        const locationText = job.location?.name?.trim() || null;
        const officeText = (job.offices ?? [])
          .map((office) => office?.name ?? office?.location ?? "")
          .filter(Boolean)
          .join("; ");
        return {
          source: "greenhouse",
          externalId: `${slug}:${job.id}`,
          companyName: job.company_name?.trim() || companyName,
          title: job.title!.trim(),
          locationText,
          country: null,
          remoteType: detectRemoteType(locationText, officeText, job.title),
          compMin: null,
          compMax: null,
          compCurrency: null,
          compInterval: null,
          descriptionHtml: job.content ?? null,
          url: job.absolute_url ?? null,
          applyUrl: job.absolute_url ?? null,
          postedAt: parseDate(job.first_published) ?? parseDate(job.updated_at),
          authoritative: true,
          raw: {
            id: job.id,
            internalJobId: job.internal_job_id ?? null,
            requisitionId: job.requisition_id ?? null,
            updatedAt: job.updated_at ?? null,
          },
        };
      });
    return {
      postings,
      reportedTotal: typeof data.meta?.total === "number" ? data.meta.total : null,
      rawCount: jobs.length,
      companyName: jobs.find((job) => job.company_name)?.company_name ?? null,
    };
  },

  slugFromUrl(url) {
    const host = url.hostname.toLowerCase();
    const segments = url.pathname.split("/").filter(Boolean);
    let slug: string | null = null;
    if (host === "boards-api.greenhouse.io") {
      slug = segments[0] === "v1" && segments[1] === "boards" ? (segments[2] ?? null) : null;
    } else if (host === "boards.greenhouse.io" || host === "job-boards.greenhouse.io") {
      slug = segments[0] === "embed" ? url.searchParams.get("for") : (segments[0] ?? null);
    }
    return slug && isValidSlug(slug) ? slug.toLowerCase() : null;
  },
};
