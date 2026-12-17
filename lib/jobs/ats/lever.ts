import { detectRemoteType } from "../normalize";
import type { NormalizedPosting, RemoteType } from "../types";
import { isValidSlug, type AtsAdapter } from "./types";

interface LeverPosting {
  id: string;
  text?: string;
  categories?: {
    location?: string | null;
    allLocations?: string[] | null;
    commitment?: string | null;
    team?: string | null;
    department?: string | null;
  } | null;
  country?: string | null;
  workplaceType?: string | null;
  description?: string | null;
  lists?: Array<{ text?: string | null; content?: string | null }> | null;
  additional?: string | null;
  hostedUrl?: string | null;
  applyUrl?: string | null;
  salaryRange?: { min?: number | null; max?: number | null; currency?: string | null; interval?: string | null } | null;
  createdAt?: number | null;
}

const WORKPLACE_TYPES: Record<string, RemoteType> = {
  remote: "remote",
  hybrid: "hybrid",
  "on-site": "onsite",
  onsite: "onsite",
};

function intervalFromLever(interval: string | null | undefined): string | null {
  if (!interval) return null;
  if (interval.includes("hour")) return "hour";
  if (interval.includes("month")) return "month";
  if (interval.includes("year")) return "year";
  return interval;
}

function fullDescription(posting: LeverPosting): string | null {
  const parts = [posting.description ?? ""];
  for (const list of posting.lists ?? []) {
    if (!list) continue;
    if (list.text) parts.push(`<h3>${list.text}</h3>`);
    if (list.content) parts.push(`<ul>${list.content}</ul>`);
  }
  if (posting.additional) parts.push(posting.additional);
  const html = parts.join("\n").trim();
  return html || null;
}

/**
 * Lever Postings API: https://github.com/lever/postings-api
 * "These jobs may be scraped by third parties"; robots.txt sets Crawl-delay: 1.
 */
export const lever: AtsAdapter = {
  vendor: "lever",
  label: "Lever",
  hosts: ["api.lever.co"],
  basisUrl: "https://github.com/lever/postings-api",
  unknownSlugReturns404: true,
  boardUrl: (slug) => `https://jobs.lever.co/${encodeURIComponent(slug)}`,
  listUrl: (slug) => `https://api.lever.co/v0/postings/${encodeURIComponent(slug)}?mode=json`,

  parseList(body, { slug, companyName }) {
    const data = JSON.parse(body) as LeverPosting[] | { ok?: boolean };
    const items = Array.isArray(data) ? data : [];
    const postings: NormalizedPosting[] = items
      .filter((item) => item && item.id && item.text)
      .map((item) => {
        const locations = [item.categories?.location, ...(item.categories?.allLocations ?? [])].filter(
          (value): value is string => Boolean(value),
        );
        const locationText = [...new Set(locations)].join("; ") || null;
        const structured = WORKPLACE_TYPES[(item.workplaceType ?? "").toLowerCase()];
        const salary = item.salaryRange;
        return {
          source: "lever",
          externalId: `${slug}:${item.id}`,
          companyName,
          title: item.text!.trim(),
          locationText,
          country: item.country?.trim().toUpperCase() || null,
          remoteType: structured ?? detectRemoteType(locationText, item.text, item.categories?.commitment),
          compMin: typeof salary?.min === "number" ? salary.min : null,
          compMax: typeof salary?.max === "number" ? salary.max : null,
          compCurrency: salary?.currency ?? null,
          compInterval: intervalFromLever(salary?.interval),
          descriptionHtml: fullDescription(item),
          url: item.hostedUrl ?? null,
          applyUrl: item.applyUrl ?? item.hostedUrl ?? null,
          postedAt: typeof item.createdAt === "number" ? new Date(item.createdAt) : null,
          authoritative: true,
          raw: {
            id: item.id,
            team: item.categories?.team ?? null,
            department: item.categories?.department ?? null,
            commitment: item.categories?.commitment ?? null,
            workplaceType: item.workplaceType ?? null,
          },
        };
      });
    return { postings, reportedTotal: null, rawCount: items.length, companyName: null };
  },

  slugFromUrl(url) {
    const host = url.hostname.toLowerCase();
    const segments = url.pathname.split("/").filter(Boolean);
    let slug: string | null = null;
    if (host === "jobs.lever.co") slug = segments[0] ?? null;
    if (host === "api.lever.co" && segments[0] === "v0" && segments[1] === "postings") slug = segments[2] ?? null;
    return slug && isValidSlug(slug) ? slug.toLowerCase() : null;
  },
};
