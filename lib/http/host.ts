import { NextResponse } from "next/server";

// Host-header allowlist against DNS rebinding. An attacker's page can make its
// own domain resolve to 127.0.0.1; the browser then treats requests from that
// page to this app as same-origin, so `rejectCrossSite` in `./guard.ts` lets
// them through and GET routes answer them. The browser still sends the
// attacker's name in `Host`, and a page can't change that header, so refusing
// unknown Host values closes the hole. `proxy.ts` runs this on every request.

/** Names allowed on any port without configuration. */
const DEFAULT_HOSTNAMES = ["localhost", "127.0.0.1", "[::1]"];

/** The env var that adds names, comma-separated: `myhost.lan` (any port) or `myhost.lan:3000` (that port). */
export const ALLOWED_HOSTS_ENV = "ALLOWED_HOSTS";

export interface HostPattern {
  hostname: string;
  /** null matches any port. */
  port: string | null;
}

// A bracketed IPv6 literal or a DNS-style name, then an optional port. Anything
// else (paths, userinfo, spaces, empty) is not a Host value this app answers.
const HOST_PATTERN = /^(\[[0-9a-f:.]+\]|[a-z0-9_.-]+)(?::(\d{1,5}))?$/;

/** Splits a Host header value into a lowercase hostname and port; null if malformed. */
export function parseHost(value: string): HostPattern | null {
  const match = HOST_PATTERN.exec(value.trim().toLowerCase());
  if (!match) return null;
  return { hostname: match[1], port: match[2] ?? null };
}

/** Parses the `ALLOWED_HOSTS` value. Malformed entries are skipped, so they never match. */
export function parseAllowedHosts(value: string | undefined): HostPattern[] {
  if (!value) return [];
  return value
    .split(",")
    .map((entry) => parseHost(entry))
    .filter((pattern): pattern is HostPattern => pattern !== null);
}

/** True when `hostHeader` names localhost, 127.0.0.1 or [::1] on any port, or matches an `extra` entry. */
export function isAllowedHost(hostHeader: string | null, extra: readonly HostPattern[] = []): boolean {
  if (!hostHeader) return false;
  const host = parseHost(hostHeader);
  if (!host) return false;
  if (DEFAULT_HOSTNAMES.includes(host.hostname)) return true;
  return extra.some(
    (pattern) => pattern.hostname === host.hostname && (pattern.port === null || pattern.port === host.port),
  );
}

let cachedEnvValue: string | undefined;
let cachedPatterns: HostPattern[] = [];

function allowedHostsFromEnv(value: string | undefined): HostPattern[] {
  if (value !== cachedEnvValue) {
    cachedEnvValue = value;
    cachedPatterns = parseAllowedHosts(value);
  }
  return cachedPatterns;
}

/**
 * Returns a 421 (Misdirected Request) response when the request's `Host` is
 * missing or not on the allowlist, or when an `X-Forwarded-Host` it carries
 * isn't (same-origin pages may set that header, and Next.js reads it);
 * returns null when the request may go ahead.
 */
export function rejectUnknownHost(
  request: Request,
  allowedHostsEnv: string | undefined = process.env[ALLOWED_HOSTS_ENV],
): NextResponse | null {
  const extra = allowedHostsFromEnv(allowedHostsEnv);
  const forwarded = request.headers.get("x-forwarded-host");
  const hosts = [request.headers.get("host"), ...(forwarded === null ? [] : forwarded.split(","))];
  if (hosts.every((host) => isAllowedHost(host, extra))) return null;
  return NextResponse.json(
    { error: `Unknown Host. To reach this app under another name, add it to ${ALLOWED_HOSTS_ENV}.` },
    { status: 421 },
  );
}
