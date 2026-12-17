// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import { buildUserAgent, FetchPolicyError, HostAllowlist, PoliteFetcher, type FetchAuditEntry } from "./fetcher";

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

describe("HostAllowlist", () => {
  const allowlist = new HostAllowlist(["api.lever.co", "*.recruitee.com", "*.jobs.personio.de"]);

  it.each([
    ["api.lever.co", "api.lever.co"],
    ["API.Lever.co", "api.lever.co"],
    ["acme.recruitee.com", "*.recruitee.com"],
    ["acme-inc.recruitee.com", "*.recruitee.com"],
    ["acme.jobs.personio.de", "*.jobs.personio.de"],
  ])("allows %s by %s", (host, rule) => {
    expect(allowlist.match(host)).toBe(rule);
  });

  it.each([
    "recruitee.com",
    "evilrecruitee.com",
    "recruitee.com.evil.test",
    "acme.recruitee.com.evil.test",
    "a.b.recruitee.com",
    "acme.recruitee.com.",
    "-acme.recruitee.com",
    "acme-.recruitee.com",
    "acme_inc.recruitee.com",
    ".recruitee.com",
    "jobs.personio.de",
    "acme.personio.de",
    "x.api.lever.co",
    "lever.co",
  ])("rejects %s", (host) => {
    expect(allowlist.match(host)).toBeNull();
  });

  it.each(["*.com", "*", "*.*.example.com", "exa mple.com", "*.example..com", ""])(
    "refuses the over-broad or malformed entry %j",
    (entry) => {
      expect(() => new HostAllowlist([entry])).toThrow(/Invalid allowlist entry/);
    },
  );
});

describe("PoliteFetcher with wildcard hosts", () => {
  const options = { allowedHosts: ["*.recruitee.com", "www.workable.com", "apply.workable.com"] };

  it("refuses look-alike hosts before sending anything", async () => {
    const { fetcher, fetchImpl } = setup(robotsAllowAll, options);
    for (const url of [
      "https://recruitee.com/api/offers/",
      "https://evilrecruitee.com/api/offers/",
      "https://recruitee.com.evil.test/api/offers/",
      "https://a.b.recruitee.com/api/offers/",
    ]) {
      await expect(fetcher.get(url)).rejects.toThrow(/allowlist/);
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("reads each tenant's own robots.txt but paces all tenants of a vendor together", async () => {
    const { fetcher, fetchImpl, sleeps } = setup(
      (url) => {
        if (url === "https://beta.recruitee.com/robots.txt") return new Response("User-agent: *\nCrawl-delay: 4\n");
        if (url.endsWith("/robots.txt")) return robotsAllowAll();
        return new Response('{"offers":[]}');
      },
      { ...options, minDelayMs: 1000 },
    );
    await fetcher.get("https://alpha.recruitee.com/api/offers/");
    await fetcher.get("https://beta.recruitee.com/api/offers/");
    await fetcher.get("https://alpha.recruitee.com/api/offers/");
    expect(fetchImpl.mock.calls.map(([url]) => String(url))).toEqual([
      "https://alpha.recruitee.com/robots.txt",
      "https://alpha.recruitee.com/api/offers/",
      "https://beta.recruitee.com/robots.txt",
      "https://beta.recruitee.com/api/offers/",
      "https://alpha.recruitee.com/api/offers/",
    ]);
    // One shared gap across tenants; once beta's robots.txt asks for 4 s, every tenant waits 4 s.
    expect(sleeps).toEqual([1000, 1000, 4000, 4000]);
  });

  it("blocks one tenant on a plain 403, but the whole vendor on a bot challenge", async () => {
    const { fetcher } = setup((url) => {
      if (url.endsWith("/robots.txt")) return new Response("", { status: 404 });
      if (url.startsWith("https://closed.")) return new Response("", { status: 403 });
      if (url.startsWith("https://walled.")) return new Response("", { status: 403, headers: { "cf-mitigated": "challenge" } });
      return new Response("ok");
    }, options);
    await expect(fetcher.get("https://closed.recruitee.com/api/offers/")).rejects.toThrow(/HTTP 403/);
    await expect(fetcher.get("https://open.recruitee.com/api/offers/")).resolves.toMatchObject({ status: 200 });
    await expect(fetcher.get("https://walled.recruitee.com/api/offers/")).rejects.toThrow(/bot challenge/);
    await expect(fetcher.get("https://open.recruitee.com/api/offers/")).rejects.toThrow(/blocked for this run/);
    expect(fetcher.blockedReason("other.recruitee.com")).toMatch(/challenge/);
  });

  it("follows a redirect to another allowed host and checks that host's robots.txt", async () => {
    const { fetcher, fetchImpl } = setup((url) => {
      if (url.endsWith("/robots.txt")) return robotsAllowAll();
      if (url.startsWith("https://www.workable.com/")) {
        return new Response(null, {
          status: 302,
          headers: { Location: "https://apply.workable.com/api/v1/widget/accounts/acme?details=true" },
        });
      }
      return new Response('{"jobs":[]}');
    }, options);
    await expect(fetcher.get("https://www.workable.com/api/accounts/acme?details=true")).resolves.toMatchObject({
      url: "https://apply.workable.com/api/v1/widget/accounts/acme?details=true",
      status: 200,
    });
    expect(fetchImpl.mock.calls.map(([url]) => new URL(String(url)).host + new URL(String(url)).pathname)).toEqual([
      "www.workable.com/robots.txt",
      "www.workable.com/api/accounts/acme",
      "apply.workable.com/robots.txt",
      "apply.workable.com/api/v1/widget/accounts/acme",
    ]);
  });
});
