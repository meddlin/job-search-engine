import robotsParser from "robots-parser";

/**
 * The one HTTP client every job source goes through. It enforces the
 * "respectful automated access" policy from docs/research/automated-job-search.md §2.5:
 * an allowlist of hosts, robots.txt, an honest User-Agent, per-host pacing,
 * conditional requests, and stopping (never retrying around) blocks.
 */

export const USER_AGENT_TOKEN = "job-search-engine";

export function buildUserAgent(contact?: string | null): string {
  const trimmed = contact?.trim();
  return `${USER_AGENT_TOKEN}/0.1 (personal job search, read-only${trimmed ? `; +${trimmed}` : ""})`;
}

export class FetchPolicyError extends Error {
  constructor(
    message: string,
    readonly url: string,
    readonly status: number | null,
    /** True when the server or robots.txt said no: stop, don't retry. */
    readonly blocked: boolean,
  ) {
    super(message);
    this.name = "FetchPolicyError";
  }
}

export interface FetchAuditEntry {
  at: string;
  host: string;
  path: string;
  status: number | null;
  bytes: number;
  note?: string;
}

export interface PoliteFetchResult {
  url: string;
  status: number;
  notModified: boolean;
  etag: string | null;
  body: string | null;
}

export interface PoliteFetcherOptions {
  /**
   * Hosts this fetcher may contact; everything else is refused. Each entry is
   * an exact hostname ("api.lever.co") or a one-label wildcard
   * ("*.recruitee.com"): see {@link HostAllowlist}.
   */
  allowedHosts: string[];
  userAgent?: string;
  /** Minimum gap between requests under one allowlist entry. robots.txt Crawl-delay can raise it. */
  minDelayMs?: number;
  maxJitterMs?: number;
  /** Per-run cap per allowlist entry (one exact host, or every tenant under one wildcard). */
  maxRequestsPerHost?: number;
  /** Retries for 429/503 (honoring Retry-After) and other 5xx. */
  maxRetries?: number;
  maxRetryAfterMs?: number;
  maxBodyBytes?: number;
  timeoutMs?: number;
  respectRobots?: boolean;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  random?: () => number;
  onRequest?: (entry: FetchAuditEntry) => void;
}

interface RobotsRules {
  allowAll: boolean;
  disallowAll: boolean;
  robot?: ReturnType<typeof robotsParser>;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** One DNS label: letters, digits and inner hyphens, at most 63 characters. */
const DNS_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * The fetcher's host allowlist. Exact entries match one hostname. A wildcard
 * entry "*.recruitee.com" matches exactly one extra label in front of the
 * suffix ("acme.recruitee.com"), never the bare suffix, deeper names
 * ("a.b.recruitee.com"), look-alikes ("evilrecruitee.com") or names that only
 * contain it ("recruitee.com.evil.test"). Vendors that give each employer a
 * subdomain need this; custom domains are never matched.
 */
export class HostAllowlist {
  private readonly exact = new Set<string>();
  /** Suffixes with their leading dot (".recruitee.com"), mapped to the rule that allowed them. */
  private readonly suffixes = new Map<string, string>();

  constructor(entries: string[]) {
    for (const raw of entries) {
      const entry = raw.trim().toLowerCase();
      const labels = (entry.startsWith("*.") ? entry.slice(2) : entry).split(".");
      // A wildcard needs at least two labels after it, so "*.com" can't allow a whole TLD.
      const minLabels = entry.startsWith("*.") ? 2 : 1;
      if (labels.length < minLabels || !labels.every((label) => DNS_LABEL.test(label))) {
        throw new Error(`Invalid allowlist entry: ${raw}`);
      }
      if (entry.startsWith("*.")) this.suffixes.set(entry.slice(1), entry);
      else this.exact.add(entry);
    }
  }

  /**
   * The rule that allows `host` ("api.lever.co" or "*.recruitee.com"), or null.
   * Requests are paced per rule, so every tenant of one vendor shares a budget.
   */
  match(host: string): string | null {
    const name = host.toLowerCase();
    if (this.exact.has(name)) return name;
    for (const [suffix, rule] of this.suffixes) {
      if (name.endsWith(suffix) && DNS_LABEL.test(name.slice(0, -suffix.length))) return rule;
    }
    return null;
  }
}

function parseRetryAfter(value: string | null, now: number): number | null {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, date - now);
}

export class PoliteFetcher {
  readonly userAgent: string;
  private readonly allowlist: HostAllowlist;
  private readonly options: Required<
    Omit<PoliteFetcherOptions, "allowedHosts" | "userAgent" | "onRequest">
  > & { onRequest?: (entry: FetchAuditEntry) => void };
  // Pacing state is keyed by allowlist rule (see HostAllowlist.match), so
  // "*.recruitee.com" tenants share one delay, Crawl-delay and request cap.
  private readonly lastRequestAt = new Map<string, number>();
  private readonly ruleDelayMs = new Map<string, number>();
  private readonly requestsPerRule = new Map<string, number>();
  /** Blocked hostnames, plus whole rules after a bot challenge. */
  private readonly blockedHosts = new Map<string, string>();
  private readonly robotsCache = new Map<string, RobotsRules>();
  requestCount = 0;

  constructor(options: PoliteFetcherOptions) {
    this.allowlist = new HostAllowlist(options.allowedHosts);
    this.userAgent = options.userAgent ?? buildUserAgent();
    this.options = {
      minDelayMs: options.minDelayMs ?? 1000,
      maxJitterMs: options.maxJitterMs ?? 250,
      maxRequestsPerHost: options.maxRequestsPerHost ?? 1000,
      maxRetries: options.maxRetries ?? 2,
      maxRetryAfterMs: options.maxRetryAfterMs ?? 120_000,
      maxBodyBytes: options.maxBodyBytes ?? 20 * 1024 * 1024,
      timeoutMs: options.timeoutMs ?? 30_000,
      respectRobots: options.respectRobots ?? true,
      fetchImpl: options.fetchImpl ?? fetch,
      sleep: options.sleep ?? defaultSleep,
      now: options.now ?? Date.now,
      random: options.random ?? Math.random,
      onRequest: options.onRequest,
    };
  }

  /** Why a host was blocked during this run, if it was. */
  blockedReason(host: string): string | undefined {
    const name = host.toLowerCase();
    const rule = this.allowlist.match(name);
    return this.blockedHosts.get(name) ?? (rule ? this.blockedHosts.get(rule) : undefined);
  }

  /** The allowlist rule for a host already accepted by checkUrl. */
  private ruleFor(host: string): string {
    return this.allowlist.match(host) ?? host.toLowerCase();
  }

  private checkUrl(rawUrl: string): URL {
    let url: URL;
    try {
      url = new URL(rawUrl);
    } catch {
      throw new FetchPolicyError(`Invalid URL: ${rawUrl}`, rawUrl, null, true);
    }
    if (url.protocol !== "https:") {
      throw new FetchPolicyError(`Only https is allowed: ${rawUrl}`, rawUrl, null, true);
    }
    if (url.username || url.password || url.port) {
      throw new FetchPolicyError(`Credentials and custom ports are not allowed: ${rawUrl}`, rawUrl, null, true);
    }
    const host = url.hostname.toLowerCase();
    if (!this.allowlist.match(host)) {
      throw new FetchPolicyError(`Host not on the allowlist: ${host}`, rawUrl, null, true);
    }
    const blocked = this.blockedReason(host);
    if (blocked) {
      throw new FetchPolicyError(`Host ${host} is blocked for this run: ${blocked}`, rawUrl, null, true);
    }
    return url;
  }

  private async pace(host: string): Promise<void> {
    const rule = this.ruleFor(host);
    const count = this.requestsPerRule.get(rule) ?? 0;
    if (count >= this.options.maxRequestsPerHost) {
      throw new FetchPolicyError(
        `Per-run request cap (${this.options.maxRequestsPerHost}) reached for ${rule}`,
        `https://${host}/`,
        null,
        true,
      );
    }
    const last = this.lastRequestAt.get(rule);
    if (last !== undefined) {
      const delay = Math.max(this.options.minDelayMs, this.ruleDelayMs.get(rule) ?? 0);
      const jitter = Math.floor(this.options.random() * this.options.maxJitterMs);
      const waitMs = last + delay + jitter - this.options.now();
      if (waitMs > 0) await this.options.sleep(waitMs);
    }
    this.lastRequestAt.set(rule, this.options.now());
    this.requestsPerRule.set(rule, count + 1);
    this.requestCount += 1;
  }

  private audit(url: URL, status: number | null, bytes: number, note?: string) {
    this.options.onRequest?.({
      at: new Date(this.options.now()).toISOString(),
      host: url.hostname,
      path: url.pathname,
      status,
      bytes,
      note,
    });
  }

  private async rawRequest(url: URL, headers: Record<string, string>): Promise<Response> {
    await this.pace(url.hostname.toLowerCase());
    try {
      return await this.options.fetchImpl(url.toString(), {
        method: "GET",
        headers: { "User-Agent": this.userAgent, ...headers },
        redirect: "manual",
        signal: AbortSignal.timeout(this.options.timeoutMs),
      });
    } catch (error) {
      this.audit(url, null, 0, error instanceof Error ? error.message : "network error");
      throw new FetchPolicyError(
        `Network error for ${url.hostname}: ${error instanceof Error ? error.message : String(error)}`,
        url.toString(),
        null,
        false,
      );
    }
  }

  private async readBody(response: Response, url: URL): Promise<string> {
    if (!response.body) return "";
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > this.options.maxBodyBytes) {
        await reader.cancel();
        throw new FetchPolicyError(
          `Response from ${url.hostname} exceeded ${this.options.maxBodyBytes} bytes`,
          url.toString(),
          response.status,
          false,
        );
      }
      chunks.push(value);
    }
    const buffer = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      buffer.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return new TextDecoder().decode(buffer);
  }

  /** RFC 9309: 4xx means no rules; 5xx or unreachable means assume disallow-all. */
  private async robotsFor(url: URL): Promise<RobotsRules> {
    const origin = url.origin;
    const cached = this.robotsCache.get(origin);
    if (cached) return cached;

    const robotsUrl = new URL("/robots.txt", origin);
    let rules: RobotsRules;
    try {
      const response = await this.rawRequest(robotsUrl, { Accept: "text/plain" });
      if (response.status >= 200 && response.status < 300) {
        const text = await this.readBody(response, robotsUrl);
        this.audit(robotsUrl, response.status, text.length, "robots.txt");
        const robot = robotsParser(robotsUrl.toString(), text);
        const crawlDelay = robot.getCrawlDelay(USER_AGENT_TOKEN);
        if (crawlDelay && crawlDelay > 0) {
          // Applied to the whole rule: the largest Crawl-delay any tenant asks for wins.
          const rule = this.ruleFor(url.hostname);
          const delayMs = Math.min(crawlDelay, 60) * 1000;
          this.ruleDelayMs.set(rule, Math.max(this.ruleDelayMs.get(rule) ?? 0, delayMs));
        }
        rules = { allowAll: false, disallowAll: false, robot };
      } else if (response.status >= 300 && response.status < 500) {
        // RFC 9309 §2.3.1.3: "unavailable" robots.txt; a crawler may access any resource.
        // Redirects aren't followed here: the target may be off the allowlist (a custom domain).
        const location = response.headers.get("location");
        this.audit(
          robotsUrl,
          response.status,
          0,
          `robots.txt unavailable: no rules${location ? ` (redirects to ${location})` : ""}`,
        );
        rules = { allowAll: true, disallowAll: false };
      } else {
        this.audit(robotsUrl, response.status, 0, "robots.txt unreachable: disallow all");
        rules = { allowAll: false, disallowAll: true };
      }
    } catch {
      rules = { allowAll: false, disallowAll: true };
    }
    this.robotsCache.set(origin, rules);
    return rules;
  }

  private async assertRobotsAllow(url: URL): Promise<void> {
    if (!this.options.respectRobots) return;
    const rules = await this.robotsFor(url);
    if (rules.allowAll) return;
    const allowed = rules.disallowAll ? false : rules.robot?.isAllowed(url.toString(), USER_AGENT_TOKEN) !== false;
    if (!allowed) {
      throw new FetchPolicyError(
        rules.disallowAll
          ? `robots.txt for ${url.hostname} could not be read; treating it as disallow-all`
          : `robots.txt for ${url.hostname} disallows ${url.pathname}`,
        url.toString(),
        null,
        true,
      );
    }
  }

  /**
   * GET a URL under the access policy. Returns 304 as `notModified`, and 404
   * as a normal result (callers decide). 401/403/451 block the host for the
   * rest of the run; 429/503 honor Retry-After a limited number of times.
   */
  async get(
    rawUrl: string,
    options: { etag?: string | null; accept?: string; maxRedirects?: number } = {},
  ): Promise<PoliteFetchResult> {
    let url = this.checkUrl(rawUrl);
    await this.assertRobotsAllow(url);

    let redirects = 0;
    let attempt = 0;
    for (;;) {
      const headers: Record<string, string> = { Accept: options.accept ?? "application/json" };
      if (options.etag) headers["If-None-Match"] = options.etag;
      const response = await this.rawRequest(url, headers);
      const status = response.status;

      if (status >= 300 && status < 400 && status !== 304) {
        const location = response.headers.get("location");
        this.audit(url, status, 0, location ? `redirect to ${location}` : "redirect");
        if (!location || redirects >= (options.maxRedirects ?? 3)) {
          throw new FetchPolicyError(`Too many or invalid redirects from ${url}`, url.toString(), status, false);
        }
        redirects += 1;
        url = this.checkUrl(new URL(location, url).toString());
        await this.assertRobotsAllow(url);
        continue;
      }

      if (status === 304) {
        this.audit(url, status, 0, "not modified");
        return { url: url.toString(), status, notModified: true, etag: options.etag ?? null, body: null };
      }

      if (status === 401 || status === 403 || status === 451) {
        const challenge = response.headers.get("cf-mitigated");
        const reason = challenge ? `bot challenge (${challenge})` : `HTTP ${status}`;
        this.audit(url, status, 0, `blocked: ${reason}`);
        this.blockedHosts.set(url.hostname.toLowerCase(), reason);
        // A bot challenge is the vendor's defense, not one tenant's setting: stop the whole rule.
        if (challenge) this.blockedHosts.set(this.ruleFor(url.hostname), reason);
        throw new FetchPolicyError(`${url.hostname} refused the request (${reason}); stopping`, url.toString(), status, true);
      }

      if ((status === 429 || status === 503 || status >= 500) && attempt < this.options.maxRetries) {
        const retryAfter = parseRetryAfter(response.headers.get("retry-after"), this.options.now());
        const backoff = retryAfter ?? 2000 * 2 ** attempt;
        this.audit(url, status, 0, `retrying in ${backoff}ms`);
        if (backoff > this.options.maxRetryAfterMs) {
          throw new FetchPolicyError(`${url.hostname} asked to wait ${backoff}ms; giving up for this run`, url.toString(), status, false);
        }
        attempt += 1;
        await this.options.sleep(backoff);
        continue;
      }

      if (status >= 400 && status !== 404) {
        this.audit(url, status, 0, "error");
        throw new FetchPolicyError(`HTTP ${status} from ${url.hostname}`, url.toString(), status, false);
      }

      const body = await this.readBody(response, url);
      this.audit(url, status, body.length);
      return {
        url: url.toString(),
        status,
        notModified: false,
        etag: response.headers.get("etag"),
        body,
      };
    }
  }
}
