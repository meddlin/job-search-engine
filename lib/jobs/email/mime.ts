import type { GmailHeader, GmailMessage, GmailMessagePart } from "../gmail/client";

/** Decodes Gmail's base64url body data. */
export function decodeBase64Url(data: string): Buffer {
  const normalized = data.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  return Buffer.from(padded, "base64");
}

export function headerValue(headers: GmailHeader[] | undefined, name: string): string | null {
  const lower = name.toLowerCase();
  return headers?.find((header) => header.name.toLowerCase() === lower)?.value ?? null;
}

/** All values of a header (Authentication-Results can appear more than once). */
export function headerValues(headers: GmailHeader[] | undefined, name: string): string[] {
  const lower = name.toLowerCase();
  return (headers ?? []).filter((header) => header.name.toLowerCase() === lower).map((header) => header.value);
}

function charsetOf(part: GmailMessagePart): string {
  const contentType = headerValue(part.headers, "Content-Type") ?? "";
  const match = /charset\s*=\s*"?([^";\s]+)"?/i.exec(contentType);
  return (match?.[1] ?? "utf-8").toLowerCase();
}

/** Best-effort charset decoding; unknown charsets fall back to UTF-8. */
export function decodeText(buffer: Buffer, charset: string): string {
  try {
    return new TextDecoder(charset === "us-ascii" ? "utf-8" : charset, { fatal: false }).decode(buffer);
  } catch {
    return new TextDecoder("utf-8", { fatal: false }).decode(buffer);
  }
}

export interface ExtractedBodies {
  text: string | null;
  html: string | null;
}

/** Walks nested multipart parts and returns the first text/plain and text/html bodies. */
export function extractBodies(payload: GmailMessagePart | undefined): ExtractedBodies {
  const result: ExtractedBodies = { text: null, html: null };
  if (!payload) return result;

  const stack: GmailMessagePart[] = [payload];
  while (stack.length > 0) {
    const part = stack.shift()!;
    const mimeType = (part.mimeType ?? "").toLowerCase();
    if (part.parts?.length) {
      stack.unshift(...part.parts);
      continue;
    }
    if (part.filename) continue; // attachments
    const data = part.body?.data;
    if (!data) continue;
    if (mimeType === "text/plain" && result.text === null) {
      result.text = decodeText(decodeBase64Url(data), charsetOf(part));
    } else if (mimeType === "text/html" && result.html === null) {
      result.html = decodeText(decodeBase64Url(data), charsetOf(part));
    }
    if (result.text !== null && result.html !== null) break;
  }
  return result;
}

/** Parses `"Name" <addr@example.com>` or `addr@example.com` into a lowercased address. */
export function parseFromAddress(from: string | null): { address: string; domain: string } | null {
  if (!from) return null;
  const angle = /<([^<>\s]+@[^<>\s]+)>/.exec(from);
  const bare = /([^\s<>"']+@[^\s<>"']+)/.exec(from);
  const address = (angle?.[1] ?? bare?.[1] ?? "").toLowerCase().replace(/[>;,]+$/, "");
  const at = address.lastIndexOf("@");
  if (at <= 0 || at === address.length - 1) return null;
  return { address, domain: address.slice(at + 1) };
}

export interface MessageMetadata {
  id: string;
  from: string | null;
  fromAddress: string | null;
  fromDomain: string | null;
  subject: string | null;
  date: Date | null;
  authenticationResults: string[];
}

export function readMetadata(message: GmailMessage): MessageMetadata {
  const headers = message.payload?.headers;
  const from = headerValue(headers, "From");
  const parsed = parseFromAddress(from);
  const internal = message.internalDate ? Number(message.internalDate) : NaN;
  const headerDate = headerValue(headers, "Date");
  const date = Number.isFinite(internal)
    ? new Date(internal)
    : headerDate && !Number.isNaN(Date.parse(headerDate))
      ? new Date(headerDate)
      : null;
  return {
    id: message.id,
    from,
    fromAddress: parsed?.address ?? null,
    fromDomain: parsed?.domain ?? null,
    subject: headerValue(headers, "Subject"),
    date,
    authenticationResults: headerValues(headers, "Authentication-Results"),
  };
}
