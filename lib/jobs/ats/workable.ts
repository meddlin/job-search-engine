import { detectCountry, detectRemoteType } from "../normalize";
import type { NormalizedPosting, RemoteType } from "../types";
import { countryFromCodes, formatPlace, joinLocations, parseDate } from "./shared";
import { isValidSlug, type AtsAdapter } from "./types";

interface WorkableLocation {
  country?: string | null;
  countryCode?: string | null;
  city?: string | null;
  region?: string | null;
  hidden?: boolean | null;
}

interface WorkableJob {
  title?: string;
  shortcode?: string;
  code?: string | null;
  employment_type?: string | null;
  telecommuting?: boolean | null;
  workplace_type?: string | null;
  department?: string | null;
  url?: string | null;
  shortlink?: string | null;
  application_url?: string | null;
  published_on?: string | null;
  created_at?: string | null;
  country?: string | null;
  city?: string | null;
  state?: string | null;
  locations?: WorkableLocation[] | null;
  description?: string | null;
}

interface WorkableAccount {
  name?: string | null;
  jobs?: WorkableJob[];
}

const WORKPLACE_TYPES: Record<string, RemoteType> = { remote: "remote", hybrid: "hybrid", on_site: "onsite" };

/** Path segments on apply.workable.com that are not account names. */
const RESERVED_PATHS = ["api", "j"];

/**
 * Visible locations give the text; a `hidden` location only hides its detail
 * (the flat country is still published), so every location's code counts.
 */
function locationsOf(job: WorkableJob): { text: string | null; country: string | null } {
  const locations = (job.locations ?? []).filter(Boolean);
  const visible = locations.filter((location) => !location.hidden);
  const text =
    joinLocations(visible.map((location) => formatPlace([location.city, location.region, location.country]))) ??
    formatPlace([job.city, job.state, job.country]);
  const country =
    countryFromCodes(locations.map((location) => location.countryCode)) ??
    (detectCountry(job.country) === "US" ? "US" : null);
  return { text, country };
}

/**
 * Workable public jobs endpoint: https://workable.readme.io/reference/jobs-1
 * Documented with no auth; www.workable.com answers with a 302 to
 * apply.workable.com, so both hosts are allowed. Both robots.txt files permit
 * the API paths.
 */
export const workable: AtsAdapter = {
  vendor: "workable",
  label: "Workable",
  hosts: ["www.workable.com", "apply.workable.com"],
  basisUrl: "https://workable.readme.io/reference/jobs-1",
  unknownSlugReturns404: true,
  boardUrl: (slug) => `https://apply.workable.com/${encodeURIComponent(slug)}/`,
  listUrl: (slug) => `https://www.workable.com/api/accounts/${encodeURIComponent(slug)}?details=true`,

  parseList(body, { slug, companyName }) {
    const data = JSON.parse(body) as WorkableAccount;
    const jobs = Array.isArray(data.jobs) ? data.jobs : [];
    const accountName = data.name?.trim() || null;
    const postings: NormalizedPosting[] = jobs
      .filter((job) => job && job.shortcode && job.title)
      .map((job) => {
        const { text: locationText, country } = locationsOf(job);
        const structured = WORKPLACE_TYPES[(job.workplace_type ?? "").toLowerCase()];
        return {
          source: "workable",
          externalId: `${slug}:${job.shortcode}`,
          companyName: accountName ?? companyName,
          title: job.title!.trim(),
          locationText,
          country,
          remoteType: structured ?? (job.telecommuting ? "remote" : detectRemoteType(locationText, job.title)),
          compMin: null,
          compMax: null,
          compCurrency: null,
          compInterval: null,
          descriptionHtml: job.description ?? null,
          url: job.url ?? job.shortlink ?? null,
          applyUrl: job.application_url ?? job.url ?? job.shortlink ?? null,
          postedAt: parseDate(job.published_on) ?? parseDate(job.created_at),
          authoritative: true,
          raw: {
            shortcode: job.shortcode,
            code: job.code ?? null,
            department: job.department ?? null,
            employmentType: job.employment_type ?? null,
            workplaceType: job.workplace_type ?? null,
            telecommuting: job.telecommuting ?? null,
          },
        };
      });
    return { postings, reportedTotal: null, rawCount: jobs.length, companyName: accountName };
  },

  slugFromUrl(url) {
    const host = url.hostname.toLowerCase();
    const segments = url.pathname.split("/").filter(Boolean);
    let slug: string | null = null;
    if (host === "apply.workable.com") {
      if (segments[0] === "api" && segments[1] === "v1" && segments[2] === "widget" && segments[3] === "accounts") {
        slug = segments[4] ?? null;
      } else if (segments[0] && !RESERVED_PATHS.includes(segments[0].toLowerCase())) {
        slug = segments[0];
      }
    } else if (host === "www.workable.com" && segments[0] === "api" && segments[1] === "accounts") {
      slug = segments[2] ?? null;
    }
    return slug && isValidSlug(slug) ? slug.toLowerCase() : null;
  },
};
