// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import { buildUserAgent, FetchPolicyError, PoliteFetcher, type FetchAuditEntry } from "./fetcher";

type Handler = (url: string, init: RequestInit) => Response | Promise<Response>;

function setup(handler: Handler, options: Partial<ConstructorParameters<typeof PoliteFetcher>[0]> = {}) {
  let clock = 1_000_000;
  const sleeps: number[] = [];
  const audit: FetchAuditEntry[] = [];
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => handler(String(input), init ?? {}));
  const fetcher = new PoliteFetcher({
    allowedHosts: ["api.example.com"],
    fetchImpl: fetchImpl as unknown as typeof fetch,
    now: () => clock,
    random: () => 0,
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
    },
    onRequest: (entry) => audit.push(entry),
    ...options,
  });
  return { fetcher, fetchImpl, sleeps, audit, advance: (ms: number) => (clock += ms) };
}

const robotsAllowAll = () => new Response("User-agent: *\nAllow: /\n", { status: 200 });

describe("buildUserAgent", () => {
  it("identifies the tool honestly, with optional contact", () => {
    expect(buildUserAgent()).toBe("job-search-engine/0.1 (personal job search, read-only)");
    expect(buildUserAgent("https://example.com/me")).toContain("+https://example.com/me");
  });
});

describe("PoliteFetcher", () => {
  it("refuses hosts outside the allowlist, non-https URLs and credentials", async () => {
    const { fetcher, fetchImpl } = setup(robotsAllowAll);
    await expect(fetcher.get("https://evil.example.org/x")).rejects.toThrow(/allowlist/);
    await expect(fetcher.get("http://api.example.com/x")).rejects.toThrow(/https/);
    await expect(fetcher.get("https://user:pw@api.example.com/x")).rejects.toThrow(/Credentials/);
    await expect(fetcher.get("https://api.example.com:8443/x")).rejects.toThrow(/ports/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("sends its User-Agent and If-None-Match, and reports 304 as not modified", async () => {
    const { fetcher, fetchImpl } = setup((url, init) => {
      if (url.endsWith("/robots.txt")) return robotsAllowAll();
      expect((init.headers as Record<string, string>)["If-None-Match"]).toBe('W/"abc"');
      return new Response(null, { status: 304 });
    });
    const result = await fetcher.get("https://api.example.com/jobs", { etag: 'W/"abc"' });
    expect(result).toMatchObject({ status: 304, notModified: true, etag: 'W/"abc"', body: null });
    const headers = fetchImpl.mock.calls[1][1]!.headers as Record<string, string>;
    expect(headers["User-Agent"]).toMatch(/^job-search-engine\//);
  });

  it("returns the body and ETag on success, and 404 as a normal result", async () => {
    const { fetcher } = setup((url) => {
      if (url.endsWith("/robots.txt")) return robotsAllowAll();
      if (url.endsWith("/missing")) return new Response("{}", { status: 404 });
      return new Response('{"jobs":[]}', { status: 200, headers: { ETag: '"v1"' } });
    });
    await expect(fetcher.get("https://api.example.com/jobs")).resolves.toMatchObject({
      status: 200,
      etag: '"v1"',
      body: '{"jobs":[]}',
    });
    await expect(fetcher.get("https://api.example.com/missing")).resolves.toMatchObject({ status: 404 });
  });

  it("honors robots.txt disallow rules and Crawl-delay", async () => {
    const { fetcher, sleeps } = setup((url) => {
      if (url.endsWith("/robots.txt")) {
        return new Response("User-agent: *\nDisallow: /private/\nCrawl-delay: 5\n", { status: 200 });
      }
      return new Response("ok", { status: 200 });
    });
    await expect(fetcher.get("https://api.example.com/private/jobs")).rejects.toThrow(/disallows/);
    await fetcher.get("https://api.example.com/jobs");
    await fetcher.get("https://api.example.com/jobs");
    // robots.txt, then two GETs: each later request waits at least the 5 s crawl delay.
    expect(sleeps.every((ms) => ms >= 5000)).toBe(true);
    expect(sleeps.length).toBeGreaterThanOrEqual(2);
  });

  it("treats a missing robots.txt as no rules and an erroring one as disallow-all", async () => {
    const missing = setup((url) => (url.endsWith("/robots.txt") ? new Response("", { status: 404 }) : new Response("ok")));
    await expect(missing.fetcher.get("https://api.example.com/jobs")).resolves.toMatchObject({ status: 200 });

    const broken = setup((url) => (url.endsWith("/robots.txt") ? new Response("", { status: 503 }) : new Response("ok")));
    await expect(broken.fetcher.get("https://api.example.com/jobs")).rejects.toThrow(/disallow-all/);
  });

  it("paces requests to the same host", async () => {
    const { fetcher, sleeps } = setup((url) => (url.endsWith("/robots.txt") ? new Response("", { status: 404 }) : new Response("ok")), {
      minDelayMs: 1000,
    });
    await fetcher.get("https://api.example.com/a");
    await fetcher.get("https://api.example.com/b");
    expect(sleeps).toEqual([1000, 1000]);
    expect(fetcher.requestCount).toBe(3);
  });

  it("stops on 403 and blocks the host for the rest of the run", async () => {
    const { fetcher, fetchImpl } = setup((url) =>
      url.endsWith("/robots.txt")
        ? new Response("", { status: 404 })
        : new Response("challenge", { status: 403, headers: { "cf-mitigated": "challenge" } }),
    );
    const error = await fetcher.get("https://api.example.com/jobs").catch((caught) => caught);
    expect(error).toBeInstanceOf(FetchPolicyError);
    expect(error).toMatchObject({ status: 403, blocked: true });
    expect(error.message).toMatch(/bot challenge/);
    await expect(fetcher.get("https://api.example.com/other")).rejects.toThrow(/blocked for this run/);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("retries 429 after Retry-After, a limited number of times", async () => {
    let calls = 0;
    const { fetcher, sleeps } = setup((url) => {
      if (url.endsWith("/robots.txt")) return new Response("", { status: 404 });
      calls += 1;
      return calls < 3
        ? new Response("slow down", { status: 429, headers: { "Retry-After": "7" } })
        : new Response("ok", { status: 200 });
    });
    await expect(fetcher.get("https://api.example.com/jobs")).resolves.toMatchObject({ status: 200 });
    expect(sleeps).toContain(7000);

    calls = -10;
    await expect(fetcher.get("https://api.example.com/jobs")).rejects.toThrow(/HTTP 429/);
  });

  it("gives up when Retry-After is unreasonably long", async () => {
    const { fetcher } = setup((url) =>
      url.endsWith("/robots.txt")
        ? new Response("", { status: 404 })
        : new Response("", { status: 503, headers: { "Retry-After": "3600" } }),
    );
    await expect(fetcher.get("https://api.example.com/jobs")).rejects.toThrow(/giving up/);
  });

  it("follows redirects only to allowed hosts", async () => {
    const { fetcher } = setup((url) => {
      if (url.endsWith("/robots.txt")) return new Response("", { status: 404 });
      if (url.endsWith("/old")) return new Response(null, { status: 302, headers: { Location: "/new" } });
      if (url.endsWith("/away")) return new Response(null, { status: 302, headers: { Location: "https://elsewhere.test/x" } });
      return new Response("moved here", { status: 200 });
    });
    await expect(fetcher.get("https://api.example.com/old")).resolves.toMatchObject({
      url: "https://api.example.com/new",
      body: "moved here",
    });
    await expect(fetcher.get("https://api.example.com/away")).rejects.toThrow(/allowlist/);
  });

  it("caps response size and per-host request count", async () => {
    const big = setup((url) => (url.endsWith("/robots.txt") ? new Response("", { status: 404 }) : new Response("x".repeat(100))), {
      maxBodyBytes: 10,
    });
    await expect(big.fetcher.get("https://api.example.com/jobs")).rejects.toThrow(/exceeded/);

    const capped = setup((url) => (url.endsWith("/robots.txt") ? new Response("", { status: 404 }) : new Response("ok")), {
      maxRequestsPerHost: 2,
    });
    await capped.fetcher.get("https://api.example.com/a");
    await expect(capped.fetcher.get("https://api.example.com/b")).rejects.toThrow(/cap/);
  });

  it("records every request in the audit log", async () => {
    const { fetcher, audit } = setup((url) => (url.endsWith("/robots.txt") ? robotsAllowAll() : new Response("ok")));
    await fetcher.get("https://api.example.com/jobs");
    expect(audit.map((entry) => [entry.path, entry.status])).toEqual([
      ["/robots.txt", 200],
      ["/jobs", 200],
    ]);
  });
});
