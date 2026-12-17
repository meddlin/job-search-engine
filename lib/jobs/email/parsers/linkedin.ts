import type { Element } from "domhandler";

import { detectRemoteType } from "../../normalize";
import type { NormalizedPosting } from "../../types";
import {
  cleanText,
  elementLines,
  findCard,
  isBoilerplate,
  isMetaLine,
  isSalaryLine,
  loadHtml,
  looksLikeLocation,
  parseSalary,
  splitCompanyLocation,
  type ParsedSalary,
} from "./shared";

const JOB_LINK = /linkedin\.com\/(?:comm\/)?jobs\/view\/(\d+)/i;

export function linkedInJobId(href: string): string | null {
  return JOB_LINK.exec(href)?.[1] ?? null;
}

export function linkedInJobUrl(id: string): string {
  return `https://www.linkedin.com/jobs/view/${id}/`;
}

interface Draft {
  id: string;
  title: string | null;
  company: string | null;
  location: string | null;
  salary: ParsedSalary | null;
}

/** Fills company/location/salary from a job card's lines (title already known). */
function readCardLines(draft: Draft, lines: string[]): void {
  const rest = lines.filter((line) => line !== draft.title && !isBoilerplate(line));
  for (const line of rest) {
    if (!draft.salary && isSalaryLine(line)) draft.salary = parseSalary(line);
  }
  const candidates = rest.filter((line) => !isMetaLine(line) && line.length <= 160);

  const split = candidates.map(splitCompanyLocation).find(Boolean);
  if (split) {
    draft.company ??= split.company;
    draft.location ??= split.location;
    return;
  }
  const [first, second] = candidates;
  if (first && !draft.company) draft.company = first;
  if (second && !draft.location && looksLikeLocation(second)) draft.location = second;
}

function parseHtml(html: string, drafts: Map<string, Draft>): void {
  const $ = loadHtml(html);
  const anchorsById = new Map<string, Element[]>();
  $("a[href]").each((_, element) => {
    const id = linkedInJobId($(element).attr("href") ?? "");
    if (!id) return;
    const list = anchorsById.get(id) ?? [];
    list.push(element);
    anchorsById.set(id, list);
  });

  for (const [id, anchors] of anchorsById) {
    const draft: Draft = drafts.get(id) ?? { id, title: null, company: null, location: null, salary: null };
    const titled = anchors
      .map((anchor) => ({ anchor, text: cleanText($(anchor).text()) }))
      .find(({ text }) => text.length >= 2 && text.length <= 200 && !isBoilerplate(text));
    if (!titled) {
      drafts.set(id, draft);
      continue;
    }
    draft.title ??= titled.text;
    const card = findCard($, titled.anchor, linkedInJobId);
    readCardLines(draft, elementLines($, card));
    drafts.set(id, draft);
  }
}

/**
 * Text parts list each job as a few lines followed by a "View job: <url>"
 * line. Lines are read backwards from the link to the previous blank line.
 */
function parseText(text: string, drafts: Map<string, Draft>): void {
  const lines = text.split(/\r?\n/).map((line) => cleanText(line));
  for (let index = 0; index < lines.length; index += 1) {
    const id = linkedInJobId(lines[index]);
    if (!id) continue;

    const block: string[] = [];
    // The link line may itself carry the title: "Senior Engineer: https://..."
    const inline = cleanText(lines[index].replace(/https?:\/\/\S+/g, "").replace(/^(?:view job|apply)\s*:?/i, "").replace(/:$/, ""));
    for (let back = index - 1; back >= 0 && back >= index - 6; back -= 1) {
      const line = lines[back];
      if (!line || linkedInJobId(line) || /^-{3,}$/.test(line)) break;
      block.unshift(line);
    }
    const content = block.filter((line) => !isBoilerplate(line));
    const draft: Draft = drafts.get(id) ?? { id, title: null, company: null, location: null, salary: null };
    const title = inline && !isBoilerplate(inline) ? inline : content.shift();
    if (title) draft.title ??= title;
    readCardLines(draft, content);
    drafts.set(id, draft);
  }
}

/**
 * Deterministic LinkedIn job-alert parser. Job IDs come straight from the
 * link text of the email; no LinkedIn page is ever requested.
 */
export function parseLinkedInAlert(input: { html: string | null; text: string | null }): NormalizedPosting[] {
  const drafts = new Map<string, Draft>();
  try {
    if (input.html) parseHtml(input.html, drafts);
    if (input.text) parseText(input.text, drafts);
  } catch {
    return [];
  }

  const postings: NormalizedPosting[] = [];
  for (const draft of drafts.values()) {
    if (!draft.title) continue;
    postings.push({
      source: "linkedin_alert",
      externalId: draft.id,
      companyName: draft.company ?? "",
      title: draft.title,
      locationText: draft.location,
      country: null,
      remoteType: detectRemoteType(draft.location, draft.title),
      compMin: draft.salary?.min ?? null,
      compMax: draft.salary?.max ?? null,
      compCurrency: draft.salary ? draft.salary.currency : null,
      compInterval: draft.salary ? draft.salary.interval : null,
      descriptionHtml: null,
      url: linkedInJobUrl(draft.id),
      applyUrl: null,
      postedAt: null,
      authoritative: false,
      raw: { board: "linkedin", parser: "deterministic" },
    });
  }
  return postings;
}
