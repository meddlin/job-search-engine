import { detectRemoteType } from "../normalize";
import type { NormalizedPosting, RemoteType } from "../types";
import { escapeHtml, formatPlace, payInterval, subdomainSlug, toNumber, VENDOR_LABELS } from "./shared";
import type { AtsAdapter } from "./types";

interface PinpointNamed {
  id?: string | number | null;
  name?: string | null;
}

interface PinpointPosting {
  id: string | number;
  title?: string;
  url?: string | null;
  description?: string | null;
  key_responsibilities?: string | null;
  key_responsibilities_header?: string | null;
  skills_knowledge_expertise?: string | null;
  skills_knowledge_expertise_header?: string | null;
  benefits?: string | null;
  benefits_header?: string | null;
  compensation_visible?: boolean | null;
  compensation_minimum?: number | string | null;
  compensation_maximum?: number | string | null;
  compensation_currency?: string | null;
  compensation_frequency?: string | null;
  employment_type?: string | null;
  workplace_type?: string | null;
  deadline_at?: string | null;
  location?: (PinpointNamed & { city?: string | null; province?: string | null }) | null;
  department?: PinpointNamed | null;
  job?: { id?: string | number | null; requisition_id?: string | null; department?: PinpointNamed | null } | null;
}

const WORKPLACE_TYPES: Record<string, RemoteType> = {
  remote: "remote",
  fullyremote: "remote",
  hybrid: "hybrid",
  onsite: "onsite",
  inoffice: "onsite",
  office: "onsite",
};

function workplaceType(value: string | null | undefined): RemoteType | undefined {
  return WORKPLACE_TYPES[(value ?? "").toLowerCase().replace(/[\s_-]+/g, "")];
}

const SECTIONS = [
  ["key_responsibilities", "key_responsibilities_header", "Key responsibilities"],
  ["skills_knowledge_expertise", "skills_knowledge_expertise_header", "Skills, knowledge and expertise"],
  ["benefits", "benefits_header", "Benefits"],
] as const;

function fullDescription(posting: PinpointPosting): string | null {
  const parts = [posting.description ?? ""];
  for (const [field, headerField, fallback] of SECTIONS) {
    const content = posting[field];
    if (!content) continue;
    parts.push(`<h3>${escapeHtml(posting[headerField] || fallback)}</h3>`, content);
  }
  const html = parts.join("\n").trim();
  return html || null;
}

/**
 * Pinpoint jobs JSON endpoint: https://developers.pinpointhq.com/docs/jobs-json-endpoint
 * Documented, keyless, on each employer's {subdomain}.pinpointhq.com host.
 * There is no posted date; first-seen time stands in for it.
 */
export const pinpoint: AtsAdapter = {
  vendor: "pinpoint",
  label: "Pinpoint",
  hosts: ["*.pinpointhq.com"],
  basisUrl: "https://developers.pinpointhq.com/docs/jobs-json-endpoint",
  unknownSlugReturns404: false,
  boardUrl: (slug) => `https://${slug.toLowerCase()}.pinpointhq.com/`,
  listUrl: (slug) => `https://${slug.toLowerCase()}.pinpointhq.com/postings.json`,

  parseList(body, { slug, companyName }) {
    const data = JSON.parse(body) as { data?: PinpointPosting[] };
    const items = Array.isArray(data.data) ? data.data : [];
    const postings: NormalizedPosting[] = items
      .filter((item) => item && item.id !== undefined && item.title)
      .map((item) => {
        const location = item.location;
        // `name` is the employer's label ("Remote"); city and province are the address. No country field.
        const locationText = location ? formatPlace([location.name, location.city, location.province]) : null;
        // compensation_visible=false means the employer hid it; the docs say the fields are then null.
        const visible = item.compensation_visible !== false;
        const compMin = visible ? toNumber(item.compensation_minimum) : null;
        const compMax = visible ? toNumber(item.compensation_maximum) : null;
        const hasComp = compMin !== null || compMax !== null;
        const department = item.job?.department ?? item.department;
        return {
          source: "pinpoint",
          externalId: `${slug}:${item.id}`,
          companyName,
          title: item.title!.trim(),
          locationText,
          country: null,
          remoteType: workplaceType(item.workplace_type) ?? detectRemoteType(locationText, item.title),
          compMin,
          compMax,
          compCurrency: hasComp ? (item.compensation_currency?.trim().toUpperCase() ?? null) : null,
          compInterval: hasComp ? payInterval(item.compensation_frequency) : null,
          descriptionHtml: fullDescription(item),
          url: item.url ?? null,
          applyUrl: item.url ?? null,
          postedAt: null,
          authoritative: true,
          raw: {
            id: item.id,
            jobId: item.job?.id ?? null,
            requisitionId: item.job?.requisition_id ?? null,
            department: department?.name ?? null,
            employmentType: item.employment_type ?? null,
            workplaceType: item.workplace_type ?? null,
            deadlineAt: item.deadline_at ?? null,
          },
        };
      });
    return { postings, reportedTotal: null, rawCount: items.length, companyName: null };
  },

  slugFromUrl: (url) => subdomainSlug(url, "pinpointhq.com", VENDOR_LABELS),
};
