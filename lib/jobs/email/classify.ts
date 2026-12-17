import type { MessageMetadata } from "./mime";
import {
  APPLICATION_STATUS_SUBJECT,
  domainMatches,
  findSenderRule,
  type SenderRule,
} from "./senders";

export type ClassificationStatus = "job_alert" | "not_job" | "application_update" | "unknown_sender";

export interface Classification {
  status: ClassificationStatus;
  rule: SenderRule | null;
  /** Source key recorded on IngestedEmail ("ignored" for anything that isn't a job alert). */
  sourceKey: string;
  reason: string;
}

/**
 * Decides from headers alone (no body) whether a message is a job alert and
 * which parser reads it. Only "job_alert" messages are fetched in full.
 */
export function classifyMessage(meta: MessageMetadata): Classification {
  const rule = findSenderRule(meta.fromDomain);
  if (!rule) {
    return { status: "unknown_sender", rule: null, sourceKey: "ignored", reason: `sender ${meta.fromAddress ?? "?"} is not a known job board` };
  }
  const subject = meta.subject ?? "";
  if (APPLICATION_STATUS_SUBJECT.test(subject)) {
    return { status: "application_update", rule, sourceKey: "ignored", reason: "about one of your applications" };
  }
  if (rule.alertSender && meta.fromAddress && rule.alertSender.test(meta.fromAddress)) {
    return { status: "job_alert", rule, sourceKey: rule.sourceKey, reason: `${rule.board} job-alert sender` };
  }
  if (rule.alertSubject.test(subject)) {
    return { status: "job_alert", rule, sourceKey: rule.sourceKey, reason: `${rule.board} job subject` };
  }
  return { status: "not_job", rule, sourceKey: "ignored", reason: `${rule.board} email that isn't a job alert` };
}

export interface DmarcCheck {
  pass: boolean;
  reason: string;
}

/** Gmail stamps its own result with this authserv-id. */
const GMAIL_AUTHSERV_ID = "mx.google.com";

/**
 * Trusts only the topmost Authentication-Results header, which Gmail adds on
 * receipt, and requires `dmarc=pass` aligned with one of the board's domains.
 * A spoofed "job alert" therefore never reaches the database.
 */
export function checkDmarc(authenticationResults: string[], ruleDomains: string[]): DmarcCheck {
  const header = authenticationResults[0];
  if (!header) return { pass: false, reason: "no Authentication-Results header" };

  const authservId = header.split(";")[0]?.trim().toLowerCase();
  if (authservId !== GMAIL_AUTHSERV_ID) {
    return { pass: false, reason: `Authentication-Results not from ${GMAIL_AUTHSERV_ID}` };
  }

  const result = /\bdmarc=([a-z]+)/i.exec(header)?.[1]?.toLowerCase();
  if (result !== "pass") return { pass: false, reason: `dmarc=${result ?? "missing"}` };

  const dmarcClause = header.slice(header.toLowerCase().indexOf("dmarc="));
  const fromDomain = /header\.from=([a-z0-9.-]+)/i.exec(dmarcClause)?.[1]?.toLowerCase();
  if (!fromDomain) return { pass: false, reason: "dmarc result has no header.from" };
  if (!ruleDomains.some((domain) => domainMatches(fromDomain, domain))) {
    return { pass: false, reason: `dmarc passed for ${fromDomain}, not the board's domain` };
  }
  return { pass: true, reason: `dmarc=pass header.from=${fromDomain}` };
}

/** `GMAIL_REQUIRE_DMARC=0` disables the gate (only for unusual forwarding setups). */
export function dmarcRequired(env: Record<string, string | undefined> = process.env): boolean {
  return env.GMAIL_REQUIRE_DMARC !== "0";
}
