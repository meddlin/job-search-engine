// @vitest-environment node
import { NextRequest } from "next/server";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import * as proxyModule from "./proxy";
import { proxy } from "./proxy";

const requestTo = (host: string, path = "/") =>
  new NextRequest(new URL(path, "http://localhost:3000"), { headers: { host } });

/** True when Proxy let the request continue to the route (`NextResponse.next()`). */
const passedThrough = (response: Response) => response.headers.get("x-middleware-next") === "1";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("proxy", () => {
  it("runs for every route: pages, API routes and static assets", () => {
    // No matcher is exported, so Next.js runs Proxy everywhere. (16.2 still names
    // this helper after middleware; the bundled docs call it unstable_doesProxyMatch.)
    expect("config" in proxyModule).toBe(false);
    for (const url of ["/", "/review", "/api/people", "/api/jobs/1", "/_next/static/chunks/main.js", "/favicon.ico"]) {
      expect(unstable_doesMiddlewareMatch({ config: {}, nextConfig: {}, url })).toBe(true);
    }
  });

  it("passes localhost, 127.0.0.1 and [::1] through to pages and API routes", () => {
    for (const host of ["localhost:3000", "127.0.0.1:3000", "[::1]:3000"]) {
      expect(passedThrough(proxy(requestTo(host, "/api/people")))).toBe(true);
      expect(passedThrough(proxy(requestTo(host, "/review")))).toBe(true);
    }
  });

  it("refuses evil.example:3000 with 421 on pages, API routes and assets", () => {
    for (const path of ["/", "/api/people", "/api/postings", "/_next/static/chunks/main.js"]) {
      const response = proxy(requestTo("evil.example:3000", path));
      expect(response.status).toBe(421);
      expect(passedThrough(response)).toBe(false);
    }
  });

  it("allows names added through ALLOWED_HOSTS", () => {
    expect(proxy(requestTo("mybox.lan:3000")).status).toBe(421);
    vi.stubEnv("ALLOWED_HOSTS", "mybox.lan, other.lan:8443");
    expect(passedThrough(proxy(requestTo("mybox.lan:3000")))).toBe(true);
    expect(passedThrough(proxy(requestTo("other.lan:8443")))).toBe(true);
    expect(proxy(requestTo("other.lan:3000")).status).toBe(421);
    expect(proxy(requestTo("evil.example:3000")).status).toBe(421);
  });
});
