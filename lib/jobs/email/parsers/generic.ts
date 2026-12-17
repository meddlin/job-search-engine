import type { Element } from "domhandler";

import { detectRemoteType, safeHttpUrl } from "../../normalize";
import type { NormalizedPosting } from "../../types";
import type { SenderRule } from "../senders";
import {
  cleanText,
  elementLines,
  findCard,
  isBoilerplate,
  isMetaLine,
  isSalaryLine,
  loadHtml,
  looksLikeJobTitle,
  looksLikeLocation,
  parseSalary,
  shortHash,
  splitCompanyLocation,
  type ParsedSalary,
} from "./shared";

/** A stable ID from the link itself: a numeric/uuid path segment or an id-like query parameter. */
export function idFromJobUrl(href: string): string | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  for (const key of ["jobListingId", "jobId", "job_id", "jid", "jl", "id", "jobid"]) {
    const value = url.searchParams.get(key);
    if (value && /^[\w-]{4,80}$/.test(value)) return value;
  }
  const segments = url.pathname.split("/").filter(Boolean).reverse();
  for (const segment of segments) {
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(segment)) return segment.toLowerCase();
    const digits = /(?:^|[_-])(\d{5,})$/.exec(segment) ?? /^(\d{5,})(?:[_-]|$)/.exec(segment);
    if (digits) return digits[1];
    if (/_[A-Z]{1,3}\d{3,}$/i.test(segment)) return segment; // Workday "Title_R12345"
  }
  return null;
}

interface Draft {
  key: string;
  link: string;
  title: string;
  company: string | null;
  location: string | null;
  salary: ParsedSalary | null;
}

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
  if (first && !draft.company) draft.company = looksLikeLocation(first) ? null : first;
  const locationLine = [first, second].find((line) => line && looksLikeLocation(line));
  if (locationLine && !draft.location) draft.location = locationLine;
}

/**
 * Best-effort parser for boards whose alert layout isn't documented (Dice,
 * Glassdoor, ZipRecruiter, Built In, Wellfound, ClearanceJobs, Workday).
 * Anchors pointing at the board's job pages whose text looks like a job title.
 */
export function parseGenericAlert(input: {
  html: string | null;
  text: string | null;
  rule: SenderRule;
  senderName?: string | null;
}): NormalizedPosting[] {
  const { rule } = input;
  const drafts = new Map<string, Draft>();
  const keyOf = (href: string) => {
    if (!rule.jobLink.test(href)) return null;
    try {
      const url = new URL(href);
      return idFromJobUrl(href) ?? `${url.host}${url.pathname}`;
    } catch {
      return href;
    }
  };

  try {
    if (input.html) {
      const $ = loadHtml(input.html);
      const anchors: Element[] = [];
      $("a[href]").each((_, element) => {
        if (keyOf($(element).attr("href") ?? "")) anchors.push(element);
      });
      for (const anchor of anchors) {
        const href = $(anchor).attr("href") ?? "";
        const key = keyOf(href)!;
        const text = cleanText($(anchor).text());
        if (drafts.has(key) || !looksLikeJobTitle(text)) continue;
        const draft: Draft = { key, link: href, title: text, company: null, location: null, salary: null };
        readCardLines(draft, elementLines($, findCard($, anchor, keyOf)));
        drafts.set(key, draft);
      }
    }

    if (input.text) {
      const lines = input.text.split(/\r?\n/).map((line) => cleanText(line));
      lines.forEach((line, index) => {
        const url = /https?:\/\/\S+/.exec(line)?.[0];
        if (!url) return;
        const key = keyOf(url);
        if (!key || drafts.has(key)) return;
        const block: string[] = [];
        for (let back = index - 1; back >= 0 && back >= index - 6; back -= 1) {
          if (!lines[back] || /https?:\/\//.test(lines[back])) break;
          block.unshift(lines[back]);
        }
        const content = block.filter((entry) => !isBoilerplate(entry));
        const title = content.shift();
        if (!title || !looksLikeJobTitle(title)) return;
        const draft: Draft = { key, link: url, title, company: null, location: null, salary: null };
        readCardLines(draft, content);
        drafts.set(key, draft);
      });
    }
  } catch {
    return [];
  }

  // Workday alerts come from "<Employer> <tenant@myworkday.com>": the sender is the company.
  const senderCompany = rule.board === "workday" ? cleanText(input.senderName ?? "") || null : null;

  return [...drafts.values()].map((draft) => {
    const company = draft.company ?? senderCompany ?? "";
    const linkId = idFromJobUrl(draft.link);
    return {
      source: rule.sourceKey,
      externalId: `${rule.board}:${linkId ?? shortHash(rule.board, draft.title, company, draft.location)}`,
      companyName: company,
      title: draft.title,
      locationText: draft.location,
      country: null,
      remoteType: detectRemoteType(draft.location, draft.title),
      compMin: draft.salary?.min ?? null,
      compMax: draft.salary?.max ?? null,
      compCurrency: draft.salary ? draft.salary.currency : null,
      compInterval: draft.salary ? draft.salary.interval : null,
      descriptionHtml: null,
      url: safeHttpUrl(draft.link),
      applyUrl: null,
      postedAt: null,
      authoritative: false,
      raw: { board: rule.board, parser: "deterministic" },
    } satisfies NormalizedPosting;
  });
}
