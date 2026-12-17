import { readFileSync } from "node:fs";

import type { GmailMessage, GmailMessagePart } from "../../gmail/client";

export function fixture(name: string): string {
  return readFileSync(new URL(name, import.meta.url), "utf8");
}

export function base64Url(value: string | Buffer): string {
  return Buffer.from(value).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export const GMAIL_DMARC_PASS = (domain: string) =>
  `mx.google.com; dkim=pass header.i=@${domain} header.s=s1 header.b=AbCdEf; spf=pass (google.com: domain of bounce@${domain} designates 192.0.2.10 as permitted sender) smtp.mailfrom=bounce@${domain}; dmarc=pass (p=REJECT sp=REJECT dis=NONE) header.from=${domain}`;

export const GMAIL_DMARC_FAIL = (domain: string) =>
  `mx.google.com; dkim=fail header.i=@${domain}; spf=softfail (google.com: domain of transitioning spoof@${domain} does not designate 198.51.100.7 as permitted sender) smtp.mailfrom=spoof@${domain}; dmarc=fail (p=REJECT sp=REJECT dis=QUARANTINE) header.from=${domain}`;

export interface SyntheticMessage {
  id: string;
  from: string;
  subject: string;
  authenticationResults?: string;
  html?: string;
  text?: string;
  internalDate?: number;
}

function headers(message: SyntheticMessage) {
  return [
    { name: "From", value: message.from },
    { name: "Subject", value: message.subject },
    { name: "Date", value: "Wed, 16 Dec 2026 14:00:00 +0000" },
    ...(message.authenticationResults
      ? [{ name: "Authentication-Results", value: message.authenticationResults }]
      : []),
  ];
}

/** What `format=metadata` returns: headers only, no body. */
export function metadataMessage(message: SyntheticMessage): GmailMessage {
  return {
    id: message.id,
    threadId: message.id,
    internalDate: String(message.internalDate ?? Date.UTC(2026, 11, 16, 14)),
    payload: { mimeType: "multipart/alternative", headers: headers(message) },
  };
}

/** What `format=full` returns: nested multipart with base64url bodies. */
export function fullMessage(message: SyntheticMessage): GmailMessage {
  const parts: GmailMessagePart[] = [];
  if (message.text) {
    parts.push({
      partId: "0",
      mimeType: "text/plain",
      headers: [{ name: "Content-Type", value: 'text/plain; charset="UTF-8"' }],
      body: { size: message.text.length, data: base64Url(message.text) },
    });
  }
  if (message.html) {
    parts.push({
      partId: "1",
      mimeType: "text/html",
      headers: [{ name: "Content-Type", value: 'text/html; charset="UTF-8"' }],
      body: { size: message.html.length, data: base64Url(message.html) },
    });
  }
  return {
    ...metadataMessage(message),
    payload: {
      mimeType: "multipart/mixed",
      headers: headers(message),
      parts: [{ mimeType: "multipart/alternative", parts }],
    },
  };
}
