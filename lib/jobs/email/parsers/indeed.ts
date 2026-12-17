import type { Element } from "domhandler";

import { detectRemoteType, safeHttpUrl } from "../../normalize";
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
  shortHash,
  splitCompanyLocation,
  type ParsedSalary,
} from "./shared";

const JOB_LINK = /indeed\.com\/(?:rc\/clk|viewjob|m\/viewjob|pagead\/clk|applystart)|[?&](?:jk|vjk)=[0-9a-f]{8,}/i;

/** The Indeed job key (`jk`) carried in the link itself, if any. */
export function indeedJobKey(href: string): string | null {
  try {
    const url = new URL(href);
    const jk = url.searchParams.get("jk") ?? url.searchParams.get("vjk");
    return jk && /^[0-9a-f]{8,32}$/i.test(jk) ? jk.toLowerCase() : null;
  } catch {
    return /[?&](?:jk|vjk)=([0-9a-f]{8,32})/i.exec(href)?.[1]?.toLowerCase() ?? null;
  }
}

function isIndeedJobLink(href: string): boolean {
  return /indeed\.com/i.test(href) && JOB_LINK.test(href);
}

interface Draft {
  key: string;
  jk: string | null;
  link: string;
  title: string | null;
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
  if (split && looksLikeLocation(split.location ?? "")) {
    draft.company ??= split.company;
    draft.location ??= split.location;
    return;
  }
  const [first, second] = candidates;
  if (first && !draft.company) draft.company = first;
  if (second && !draft.location && looksLikeLocation(second)) draft.location = second;
}

/**
 * Deterministic Indeed job-alert parser. The job key is read from the link
 * string; sponsored links without a key are kept as-is for a person to click.
 */
export function parseIndeedAlert(input: { html: string | null; text: string | null }): NormalizedPosting[] {
  const drafts = new Map<string, Draft>();
  try {
    if (input.html) {
      const $ = loadHtml(input.html);
      const keyOf = (href: string) => (isIndeedJobLink(href) ? (indeedJobKey(href) ?? href) : null);
      const anchors: Element[] = [];
      $("a[href]").each((_, element) => {
        if (isIndeedJobLink($(element).attr("href") ?? "")) anchors.push(element);
      });

      for (const anchor of anchors) {
        const href = $(anchor).attr("href") ?? "";
        const text = cleanText($(anchor).text());
        const jk = indeedJobKey(href);
        const key = jk ?? href;
        const draft: Draft = drafts.get(key) ?? {
          key,
          jk,
          link: href,
          title: null,
          company: null,
          location: null,
          salary: null,
        };
        if (!draft.title && text.length >= 2 && text.length <= 200 && !isBoilerplate(text)) {
          draft.title = text;
          readCardLines(draft, elementLines($, findCard($, anchor, keyOf)));
        }
        drafts.set(key, draft);
      }
    }

    if (input.text) {
      const lines = input.text.split(/\r?\n/).map((line) => cleanText(line));
      lines.forEach((line, index) => {
        const url = /https?:\/\/\S+/.exec(line)?.[0];
        if (!url || !isIndeedJobLink(url)) return;
        const jk = indeedJobKey(url);
        const key = jk ?? url;
        const block: string[] = [];
        for (let back = index - 1; back >= 0 && back >= index - 6; back -= 1) {
          if (!lines[back] || /https?:\/\//.test(lines[back])) break;
          block.unshift(lines[back]);
        }
        const content = block.filter((entry) => !isBoilerplate(entry));
        const draft: Draft = drafts.get(key) ?? {
          key,
          jk,
          link: url,
          title: null,
          company: null,
          location: null,
          salary: null,
        };
        const title = content.shift();
        if (title) draft.title ??= title;
        readCardLines(draft, content);
        drafts.set(key, draft);
      });
    }
  } catch {
    return [];
  }

  const postings: NormalizedPosting[] = [];
  for (const draft of drafts.values()) {
    if (!draft.title) continue;
    const externalId = draft.jk ?? shortHash(draft.title, draft.company, draft.location);
    const url = draft.jk ? `https://www.indeed.com/viewjob?jk=${draft.jk}` : safeHttpUrl(draft.link);
    postings.push({
      source: "indeed_alert",
      externalId,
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
      url,
      applyUrl: null,
      postedAt: null,
      authoritative: false,
      raw: { board: "indeed", parser: "deterministic", sponsored: draft.jk === null },
    });
  }

  // Sponsored and organic links for the same job: keep the one with a job key.
  const byIdentity = new Map<string, NormalizedPosting>();
  for (const posting of postings) {
    const identity = `${posting.title}|${posting.companyName}|${posting.locationText}`.toLowerCase();
    const existing = byIdentity.get(identity);
    if (!existing || (existing.raw as { sponsored?: boolean }).sponsored) byIdentity.set(identity, posting);
  }
  return [...byIdentity.values()];
}
