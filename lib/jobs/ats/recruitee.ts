import { detectRemoteType } from "../normalize";
import type { NormalizedPosting, RemoteType } from "../types";
import { countryFromCodes, formatPlace, joinLocations, parseDate, payInterval, subdomainSlug, toNumber, VENDOR_LABELS } from "./shared";
import type { AtsAdapter } from "./types";

interface RecruiteeLocation {
  name?: string | null;
  city?: string | null;
  state?: string | null;
  country?: string | null;
  country_code?: string | null;
}

interface RecruiteeOffer {
  id: number | string;
  guid?: string | null;
  slug?: string | null;
  title?: string;
  status?: string | null;
  company_name?: string | null;
  description?: string | null;
  requirements?: string | null;
  department?: string | null;
  careers_url?: string | null;
  careers_apply_url?: string | null;
  created_at?: string | null;
  published_at?: string | null;
  updated_at?: string | null;
  remote?: boolean | null;
  hybrid?: boolean | null;
  on_site?: boolean | null;
  location?: string | null;
  country_code?: string | null;
  locations?: RecruiteeLocation[] | null;
  employment_type_code?: string | null;
  salary?: { min?: string | number | null; max?: string | number | null; period?: string | null; currency?: string | null } | null;
}

/** Recruitee writes "2026-09-26 10:45:33 UTC"; make it ISO 8601. */
function recruiteeDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const match = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\.\d+)? ?UTC$/.exec(value.trim());
  return parseDate(match ? `${match[1]}T${match[2]}Z` : value);
}

/** An offer can tick several work modes; any remote option counts as remote. */
function remoteTypeOf(offer: RecruiteeOffer, locationText: string | null): RemoteType {
  if (offer.remote) return "remote";
  if (offer.hybrid) return "hybrid";
  if (offer.on_site) return "onsite";
  return detectRemoteType(locationText, offer.title);
}

function locationOf(location: RecruiteeLocation): string | null {
  return formatPlace([location.city, location.state, location.country]) ?? (location.name?.trim() || null);
}

/**
 * Recruitee Careers Site API: https://docs.recruitee.com/reference/offers
 * Documented with no auth on each employer's {company}.recruitee.com host,
 * whose robots.txt is "Allow: /". Custom careers domains aren't supported.
 */
export const recruitee: AtsAdapter = {
  vendor: "recruitee",
  label: "Recruitee",
  hosts: ["*.recruitee.com"],
  basisUrl: "https://docs.recruitee.com/reference/offers",
  unknownSlugReturns404: false,
  boardUrl: (slug) => `https://${slug.toLowerCase()}.recruitee.com/`,
  listUrl: (slug) => `https://${slug.toLowerCase()}.recruitee.com/api/offers/`,

  parseList(body, { slug, companyName }) {
    const data = JSON.parse(body) as { offers?: RecruiteeOffer[] };
    const offers = Array.isArray(data.offers) ? data.offers : [];
    const postings: NormalizedPosting[] = offers
      .filter((offer) => offer && offer.id !== undefined && offer.title)
      .filter((offer) => !offer.status || offer.status === "published")
      .map((offer) => {
        const locations = offer.locations ?? [];
        const locationText =
          joinLocations(locations.map((location) => (location ? locationOf(location) : null))) ?? offer.location?.trim() ?? null;
        const salary = offer.salary;
        const compMin = toNumber(salary?.min);
        const compMax = toNumber(salary?.max);
        const hasComp = compMin !== null || compMax !== null;
        const description = [offer.description, offer.requirements].filter(Boolean).join("\n").trim();
        return {
          source: "recruitee",
          externalId: `${slug}:${offer.id}`,
          companyName: offer.company_name?.trim() || companyName,
          title: offer.title!.trim(),
          locationText,
          country: countryFromCodes([...locations.map((location) => location?.country_code), offer.country_code]),
          remoteType: remoteTypeOf(offer, locationText),
          compMin,
          compMax,
          compCurrency: hasComp ? (salary?.currency?.trim().toUpperCase() ?? null) : null,
          compInterval: hasComp ? payInterval(salary?.period) : null,
          descriptionHtml: description || null,
          url: offer.careers_url ?? null,
          applyUrl: offer.careers_apply_url ?? offer.careers_url ?? null,
          postedAt: recruiteeDate(offer.published_at) ?? recruiteeDate(offer.created_at),
          authoritative: true,
          raw: {
            id: offer.id,
            guid: offer.guid ?? null,
            slug: offer.slug ?? null,
            department: offer.department ?? null,
            employmentType: offer.employment_type_code ?? null,
            updatedAt: offer.updated_at ?? null,
          },
        };
      });
    return {
      postings,
      reportedTotal: null,
      rawCount: offers.length,
      companyName: offers.find((offer) => offer?.company_name)?.company_name?.trim() ?? null,
    };
  },

  slugFromUrl: (url) => subdomainSlug(url, "recruitee.com", VENDOR_LABELS),
};
