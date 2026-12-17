import { detectCountry, detectRemoteType } from "../normalize";
import type { NormalizedPosting, RemoteType } from "../types";
import { isValidSlug, type AtsAdapter } from "./types";

interface AshbyCompensationComponent {
  compensationType?: string | null;
  interval?: string | null;
  currencyCode?: string | null;
  minValue?: number | null;
  maxValue?: number | null;
}

interface AshbyJob {
  id: string;
  title?: string;
  location?: string | null;
  secondaryLocations?: Array<{ location?: string | null }> | null;
  department?: string | null;
  team?: string | null;
  isListed?: boolean;
  isRemote?: boolean | null;
  workplaceType?: string | null;
  descriptionHtml?: string | null;
  publishedAt?: string | null;
  employmentType?: string | null;
  address?: { postalAddress?: { addressCountry?: string | null } | null } | null;
  jobUrl?: string | null;
  applyUrl?: string | null;
  compensation?: {
    compensationTierSummary?: string | null;
    summaryComponents?: AshbyCompensationComponent[] | null;
  } | null;
}

const WORKPLACE_TYPES: Record<string, RemoteType> = {
  remote: "remote",
  hybrid: "hybrid",
  onsite: "onsite",
};

function salaryComponent(job: AshbyJob): AshbyCompensationComponent | null {
  const components = job.compensation?.summaryComponents ?? [];
  return components.find((component) => /salary/i.test(component?.compensationType ?? "")) ?? null;
}

function intervalFromAshby(interval: string | null | undefined): string | null {
  if (!interval) return null;
  if (/hour/i.test(interval)) return "hour";
  if (/month/i.test(interval)) return "month";
  if (/year/i.test(interval)) return "year";
  return interval.toLowerCase();
}

/**
 * Ashby public job posting API: https://developers.ashbyhq.com/docs/public-job-posting-api
 * Only the documented posting-api is used; the board UI's GraphQL is robots-disallowed.
 */
export const ashby: AtsAdapter = {
  vendor: "ashby",
  label: "Ashby",
  hosts: ["api.ashbyhq.com"],
  basisUrl: "https://developers.ashbyhq.com/docs/public-job-posting-api",
  unknownSlugReturns404: true,
  boardUrl: (slug) => `https://jobs.ashbyhq.com/${encodeURIComponent(slug)}`,
  listUrl: (slug) =>
    `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(slug)}?includeCompensation=true`,

  parseList(body, { slug, companyName }) {
    const data = JSON.parse(body) as { jobs?: AshbyJob[] };
    const jobs = Array.isArray(data.jobs) ? data.jobs : [];
    const postings: NormalizedPosting[] = jobs
      // isListed=false jobs "should only be available via direct link".
      .filter((job) => job && job.id && job.title && job.isListed !== false)
      .map((job) => {
        const locations = [job.location, ...(job.secondaryLocations ?? []).map((entry) => entry?.location)].filter(
          (value): value is string => Boolean(value),
        );
        const locationText = [...new Set(locations)].join("; ") || null;
        const structured = WORKPLACE_TYPES[(job.workplaceType ?? "").toLowerCase()];
        const addressCountry = job.address?.postalAddress?.addressCountry ?? null;
        const salary = salaryComponent(job);
        return {
          source: "ashby",
          externalId: `${slug}:${job.id}`,
          companyName,
          title: job.title!.trim(),
          locationText,
          country: detectCountry(addressCountry) === "US" ? "US" : null,
          remoteType: structured ?? (job.isRemote ? "remote" : detectRemoteType(locationText, job.title)),
          compMin: typeof salary?.minValue === "number" ? salary.minValue : null,
          compMax: typeof salary?.maxValue === "number" ? salary.maxValue : null,
          compCurrency: salary?.currencyCode ?? null,
          compInterval: intervalFromAshby(salary?.interval),
          descriptionHtml: job.descriptionHtml ?? null,
          url: job.jobUrl ?? null,
          applyUrl: job.applyUrl ?? job.jobUrl ?? null,
          postedAt: job.publishedAt ? new Date(job.publishedAt) : null,
          authoritative: true,
          raw: {
            id: job.id,
            department: job.department ?? null,
            team: job.team ?? null,
            employmentType: job.employmentType ?? null,
            compensationSummary: job.compensation?.compensationTierSummary ?? null,
          },
        };
      });
    return { postings, reportedTotal: null, rawCount: jobs.length, companyName: null };
  },

  slugFromUrl(url) {
    const host = url.hostname.toLowerCase();
    const segments = url.pathname.split("/").filter(Boolean);
    let slug: string | null = null;
    if (host === "jobs.ashbyhq.com") slug = segments[0] ?? null;
    if (host === "api.ashbyhq.com" && segments[0] === "posting-api" && segments[1] === "job-board") {
      slug = segments[2] ?? null;
    }
    return slug && isValidSlug(slug) ? slug : null;
  },
};
