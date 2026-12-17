import { detectRemoteType } from "../normalize";
import type { NormalizedPosting, RemoteType } from "../types";
import { formatPlace, joinLocations, loadXml, parseDate, subdomainSlug, VENDOR_LABELS } from "./shared";
import type { AtsAdapter } from "./types";

/** The feed returns the first 100 jobs unless `per_page` asks for more. */
export const TEAMTAILOR_PAGE_SIZE = 100;

/**
 * Live feeds carry `onsite`, `hybrid` and `none` ("not set", since `onsite` is
 * its own value); Teamtailor's job attribute also has `fully` and `temporary`.
 * Anything unmapped falls back to text detection.
 */
const REMOTE_STATUS: Record<string, RemoteType> = {
  fully: "remote",
  remote: "remote",
  hybrid: "hybrid",
  onsite: "onsite",
};

/**
 * Teamtailor jobs RSS feed: https://support.teamtailor.com/en/articles/11171756-rss-feed-how-to-guide
 * Documented "for sharing with other systems"; robots.txt allows /jobs. Only
 * {company}.teamtailor.com career sites are supported: a custom domain can't
 * be allowlisted. Teamtailor's API needs a key the employer issues and is
 * not used.
 */
export const teamtailor: AtsAdapter = {
  vendor: "teamtailor",
  label: "Teamtailor",
  hosts: ["*.teamtailor.com"],
  basisUrl: "https://support.teamtailor.com/en/articles/11171756-rss-feed-how-to-guide",
  unknownSlugReturns404: false,
  accept: "application/rss+xml, application/xml;q=0.9, text/xml;q=0.8",
  boardUrl: (slug) => `https://${slug.toLowerCase()}.teamtailor.com/jobs`,
  listUrl: (slug) => `https://${slug.toLowerCase()}.teamtailor.com/jobs.rss`,

  parseList(body, { slug, companyName }) {
    const $ = loadXml(body);
    const items = $("channel > item").toArray();
    const postings: NormalizedPosting[] = [];
    for (const element of items) {
      const item = $(element);
      const field = (name: string) => item.children(name).first().text().trim() || null;
      const title = field("title");
      const link = field("link");
      const guid = field("guid") ?? link;
      if (!title || !guid) continue;

      const locations = item
        .find("tt\\:location")
        .toArray()
        .map((node) => {
          const location = $(node);
          const part = (name: string) => location.children(`tt\\:${name}`).first().text();
          // name is the employer's label, often the city; country makes US detection work.
          return formatPlace([part("name"), part("city"), part("country")]);
        });
      const locationText = joinLocations(locations);
      const remoteStatus = field("remoteStatus")?.toLowerCase() ?? null;
      postings.push({
        source: "teamtailor",
        externalId: `${slug}:${guid}`,
        companyName,
        title,
        locationText,
        country: null,
        remoteType: (remoteStatus ? REMOTE_STATUS[remoteStatus] : undefined) ?? detectRemoteType(locationText, title),
        compMin: null,
        compMax: null,
        compCurrency: null,
        compInterval: null,
        descriptionHtml: field("description"),
        url: link,
        applyUrl: link,
        postedAt: parseDate(field("pubDate")),
        authoritative: true,
        raw: {
          guid,
          remoteStatus,
          department: item.find("tt\\:department").first().text().trim() || null,
          role: item.find("tt\\:role").first().text().trim() || null,
        },
      });
    }
    return {
      postings,
      reportedTotal: null,
      rawCount: items.length,
      // The channel title is the career site's name, normally the company.
      companyName: $("channel").first().children("title").first().text().trim() || null,
      // A full page may hide more jobs on the next one: don't close what we didn't see.
      complete: items.length < TEAMTAILOR_PAGE_SIZE,
    };
  },

  slugFromUrl: (url) => subdomainSlug(url, "teamtailor.com", VENDOR_LABELS),
};
