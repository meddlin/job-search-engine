import { detectRemoteType } from "../normalize";
import type { NormalizedPosting } from "../types";
import { escapeHtml, joinLocations, loadXml, parseDate, subdomainSlug, VENDOR_LABELS } from "./shared";
import type { AtsAdapter } from "./types";

/** Personio writes "2016-05-31T12:14:07+0200"; add the colon ISO 8601 parsers expect. */
function personioDate(value: string | null): Date | null {
  return parseDate(value?.replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
}

function slugFrom(url: URL): string | null {
  return subdomainSlug(url, "jobs.personio.de", VENDOR_LABELS) ?? subdomainSlug(url, "jobs.personio.com", VENDOR_LABELS);
}

/**
 * Personio XML feed: https://developer.personio.de/docs/retrieving-open-job-positions
 * Documented, keyless, on each employer's {account}.jobs.personio.de host
 * (also served on .jobs.personio.com). The feed has no remote flag and no
 * salary; ETag revalidation works and it is cached for an hour.
 */
export const personio: AtsAdapter = {
  vendor: "personio",
  label: "Personio",
  hosts: ["*.jobs.personio.de", "*.jobs.personio.com"],
  basisUrl: "https://developer.personio.de/docs/retrieving-open-job-positions",
  unknownSlugReturns404: false,
  accept: "application/xml, text/xml;q=0.9",
  boardUrl: (slug) => `https://${slug.toLowerCase()}.jobs.personio.de/`,
  listUrl: (slug) => `https://${slug.toLowerCase()}.jobs.personio.de/xml`,

  parseList(body, { slug, companyName }) {
    const $ = loadXml(body);
    const positions = $("workzag-jobs > position").toArray();
    const postings: NormalizedPosting[] = [];
    for (const element of positions) {
      const position = $(element);
      const field = (name: string) => position.children(name).first().text().trim() || null;
      const id = field("id");
      const title = field("name");
      if (!id || !title) continue;

      const offices = [
        field("office"),
        ...position
          .children("additionalOffices")
          .children("office")
          .toArray()
          .map((office) => $(office).text()),
      ];
      const locationText = joinLocations(offices);
      const description = position
        .children("jobDescriptions")
        .children("jobDescription")
        .toArray()
        .map((node) => {
          const section = $(node);
          const heading = section.children("name").first().text().trim();
          const value = section.children("value").first().text().trim();
          if (!value) return "";
          return heading ? `<h3>${escapeHtml(heading)}</h3>\n${value}` : value;
        })
        .filter(Boolean)
        .join("\n");
      // Older feeds lack <applyUrl>; fall back to the job-page format the live feed uses.
      const applyUrl = field("applyUrl") ?? `https://${slug.toLowerCase()}.jobs.personio.de/job/${encodeURIComponent(id)}`;
      postings.push({
        source: "personio",
        externalId: `${slug}:${id}`,
        companyName,
        title,
        locationText,
        country: null,
        remoteType: detectRemoteType(locationText, title, field("schedule")),
        compMin: null,
        compMax: null,
        compCurrency: null,
        compInterval: null,
        descriptionHtml: description || null,
        url: applyUrl,
        applyUrl,
        postedAt: personioDate(field("createdAt")),
        authoritative: true,
        raw: {
          id,
          subcompany: field("subcompany"),
          department: field("department"),
          employmentType: field("employmentType"),
          seniority: field("seniority"),
          schedule: field("schedule"),
        },
      });
    }
    return { postings, reportedTotal: null, rawCount: positions.length, companyName: null };
  },

  slugFromUrl: slugFrom,
};
