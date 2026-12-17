/**
 * Which senders produce job-alert emails, which parser reads them, and what
 * their job links look like. Edit this list to add a board; nothing here
 * fetches anything from the boards themselves.
 */

export type ParserKind = "linkedin" | "indeed" | "generic";
export type EmailSourceKey = "linkedin_alert" | "indeed_alert" | "email_alert";

export interface SenderRule {
  board: string;
  sourceKey: EmailSourceKey;
  parser: ParserKind;
  /** Sender domains; a subdomain of one of these also matches (jobalert.indeed.com). */
  domains: string[];
  /** A sender address matching this is a job alert regardless of the subject. */
  alertSender?: RegExp;
  /** Otherwise the subject must match this to count as a job email. */
  alertSubject: RegExp;
  /** Links that point at a single job on this board. */
  jobLink: RegExp;
}

const GENERIC_JOB_SUBJECT = /\b(?:jobs?|hiring|openings?|positions?|roles?|opportunit(?:y|ies)|careers?)\b/i;

export const SENDER_RULES: SenderRule[] = [
  {
    board: "linkedin",
    sourceKey: "linkedin_alert",
    parser: "linkedin",
    domains: ["linkedin.com"],
    alertSender: /^(?:jobalerts?|job-alerts?|jobs?)(?:[-_.][a-z0-9]+)*@linkedin\.com$/i,
    alertSubject: /\b(?:job alert|jobs? (?:for|you may|matching|similar|near)|is hiring|are hiring|new jobs?|recommended jobs?|apply now)\b/i,
    jobLink: /linkedin\.com\/(?:comm\/)?jobs\/view\/(\d+)/i,
  },
  {
    board: "indeed",
    sourceKey: "indeed_alert",
    parser: "indeed",
    domains: ["indeed.com"],
    alertSender: /@(?:jobalert|match|alert)\.indeed\.com$|^(?:alert|alerts|jobalert|jobalerts)@indeed\.com$/i,
    alertSubject: /\b(?:jobs?|hiring|new jobs?)\b/i,
    jobLink: /indeed\.com\/(?:rc\/clk|viewjob|m\/viewjob|pagead\/clk|applystart)|[?&]jk=[0-9a-f]{8,}/i,
  },
  {
    board: "glassdoor",
    sourceKey: "email_alert",
    parser: "generic",
    domains: ["glassdoor.com"],
    alertSubject: GENERIC_JOB_SUBJECT,
    jobLink: /glassdoor\.com\/(?:job-listing|partner\/joblisting|job\/|jobs\/)/i,
  },
  {
    board: "ziprecruiter",
    sourceKey: "email_alert",
    parser: "generic",
    domains: ["ziprecruiter.com"],
    alertSubject: GENERIC_JOB_SUBJECT,
    jobLink: /ziprecruiter\.com\/(?:jobs?\/|c\/|k\/|ek[a-z]*\/|job-redirect)/i,
  },
  {
    board: "dice",
    sourceKey: "email_alert",
    parser: "generic",
    domains: ["dice.com"],
    alertSubject: GENERIC_JOB_SUBJECT,
    jobLink: /dice\.com\/(?:job-detail|jobs\/detail)\//i,
  },
  {
    board: "builtin",
    sourceKey: "email_alert",
    parser: "generic",
    domains: ["builtin.com"],
    alertSubject: GENERIC_JOB_SUBJECT,
    jobLink: /builtin\.com\/job\//i,
  },
  {
    board: "wellfound",
    sourceKey: "email_alert",
    parser: "generic",
    domains: ["wellfound.com"],
    alertSubject: GENERIC_JOB_SUBJECT,
    jobLink: /wellfound\.com\/(?:jobs\/|l\/)/i,
  },
  {
    board: "clearancejobs",
    sourceKey: "email_alert",
    parser: "generic",
    domains: ["clearancejobs.com"],
    alertSubject: GENERIC_JOB_SUBJECT,
    jobLink: /clearancejobs\.com\/jobs\//i,
  },
  {
    board: "workday",
    sourceKey: "email_alert",
    parser: "generic",
    domains: ["myworkday.com", "myworkdayjobs.com"],
    alertSubject: GENERIC_JOB_SUBJECT,
    jobLink: /myworkdayjobs\.com\/.*\/job\//i,
  },
];

/** Subjects about your own applications: never treated as new job leads. */
export const APPLICATION_STATUS_SUBJECT =
  /\b(?:your application|application (?:was |has been )?(?:sent|viewed|received|submitted)|you applied|thank you for applying|thanks for applying|interview)\b/i;

export function domainMatches(domain: string, ruleDomain: string): boolean {
  const d = domain.toLowerCase();
  const r = ruleDomain.toLowerCase();
  return d === r || d.endsWith(`.${r}`);
}

export function findSenderRule(fromDomain: string | null): SenderRule | null {
  if (!fromDomain) return null;
  return SENDER_RULES.find((rule) => rule.domains.some((domain) => domainMatches(fromDomain, domain))) ?? null;
}

export function senderDomains(): string[] {
  return [...new Set(SENDER_RULES.flatMap((rule) => rule.domains))];
}

/**
 * The Gmail search that selects candidate messages. `GMAIL_QUERY` (e.g.
 * `label:job-alerts`) replaces the sender part; the lookback is always added.
 */
export function buildGmailQuery(lookbackDays: number, override = process.env.GMAIL_QUERY): string {
  const days = Math.max(1, Math.floor(lookbackDays));
  const base = override?.trim() || `from:(${senderDomains().join(" OR ")})`;
  return `${base} newer_than:${days}d`;
}
