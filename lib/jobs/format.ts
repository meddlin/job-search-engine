/** Display helpers shared by the review inbox and the sources page (client-safe). */

const SOURCE_LABELS: Record<string, string> = {
  greenhouse: "Greenhouse",
  lever: "Lever",
  ashby: "Ashby",
  workable: "Workable",
  recruitee: "Recruitee",
  gem: "Gem",
  pinpoint: "Pinpoint",
  teamtailor: "Teamtailor",
  personio: "Personio",
  linkedin_alert: "LinkedIn alert",
  indeed_alert: "Indeed alert",
  email_alert: "Email alert",
};

export function sourceLabel(source: string): string {
  return SOURCE_LABELS[source] ?? source.replace(/_/g, " ");
}

export function isEmailSource(source: string): boolean {
  return source.endsWith("_alert");
}

function compactMoney(value: number, currency: string | null): string {
  const symbol = !currency || currency.toUpperCase() === "USD" ? "$" : `${currency.toUpperCase()} `;
  if (value >= 1000) {
    const thousands = value / 1000;
    return `${symbol}${Number.isInteger(thousands) ? thousands : thousands.toFixed(1)}k`;
  }
  return `${symbol}${value}`;
}

export function formatSalary(posting: {
  compMin: number | null;
  compMax: number | null;
  compCurrency: string | null;
  compInterval: string | null;
}): string | null {
  const { compMin, compMax, compCurrency, compInterval } = posting;
  if (compMin === null && compMax === null) return null;
  const suffix = compInterval === "hour" ? "/hr" : compInterval === "month" ? "/mo" : "";
  if (compMin !== null && compMax !== null && compMin !== compMax) {
    return `${compactMoney(compMin, compCurrency)}–${compactMoney(compMax, compCurrency)}${suffix}`;
  }
  return `${compactMoney((compMax ?? compMin)!, compCurrency)}${suffix}`;
}

export function formatAge(date: string | Date | null, now: Date = new Date()): string {
  if (!date) return "";
  const then = typeof date === "string" ? new Date(date) : date;
  const minutes = Math.max(0, Math.round((now.getTime() - then.getTime()) / 60_000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours}h`;
  const days = Math.round(hours / 24);
  if (days < 60) return `${days}d`;
  return `${Math.round(days / 30)}mo`;
}

export function formatRemoteType(remoteType: string): string {
  switch (remoteType) {
    case "remote":
      return "Remote";
    case "hybrid":
      return "Hybrid";
    case "onsite":
      return "Onsite";
    default:
      return "Not stated";
  }
}

export interface Groupable {
  id: number;
  companyName: string;
  normTitle: string;
}

export interface PostingGroup<T extends Groupable> {
  key: string;
  primary: T;
  items: T[];
}

/**
 * Collapses postings that are the same role at the same company (typically
 * one per office location) into one review item, keeping list order.
 */
export function groupPostings<T extends Groupable>(postings: T[]): Array<PostingGroup<T>> {
  const groups = new Map<string, PostingGroup<T>>();
  for (const posting of postings) {
    // Postings with no company (some alert emails) are never grouped together.
    const key = posting.companyName.trim()
      ? `${posting.companyName.trim().toLowerCase()}|${posting.normTitle}`
      : `id:${posting.id}`;
    const existing = groups.get(key);
    if (existing) existing.items.push(posting);
    else groups.set(key, { key, primary: posting, items: [posting] });
  }
  return [...groups.values()];
}
