// @vitest-environment node
import { describe, expect, it } from "vitest";

import { isAllowedHost, parseAllowedHosts, parseHost, rejectUnknownHost } from "./host";

const request = (headers: Record<string, string>) =>
  new Request("http://localhost:3000/api/people", { headers });

describe("parseHost", () => {
  it("splits names, IPv4 and bracketed IPv6 from their port", () => {
    expect(parseHost("LocalHost:3000")).toEqual({ hostname: "localhost", port: "3000" });
    expect(parseHost("127.0.0.1")).toEqual({ hostname: "127.0.0.1", port: null });
    expect(parseHost("[::1]:3000")).toEqual({ hostname: "[::1]", port: "3000" });
  });

  it("rejects values that aren't a bare host and port", () => {
    for (const value of ["", "::1", "localhost:", "localhost:abc", "evil.example/x", "user@localhost", "local host"]) {
      expect(parseHost(value)).toBeNull();
    }
  });
});

describe("isAllowedHost", () => {
  it("allows localhost, 127.0.0.1 and [::1] on any port, or none", () => {
    for (const host of ["localhost:3000", "localhost", "127.0.0.1:3000", "127.0.0.1:8080", "[::1]:3000", "[::1]"]) {
      expect(isAllowedHost(host)).toBe(true);
    }
  });

  it("refuses other names, including ones that only start or end like localhost", () => {
    for (const host of ["evil.example:3000", "evil.example", "localhost.evil.example:3000", "evil-localhost:3000", "0.0.0.0:3000"]) {
      expect(isAllowedHost(host)).toBe(false);
    }
  });

  it("refuses a missing or malformed Host", () => {
    expect(isAllowedHost(null)).toBe(false);
    expect(isAllowedHost("")).toBe(false);
    expect(isAllowedHost("localhost:3000/evil")).toBe(false);
  });

  it("allows extra names, on any port or only the port given", () => {
    const extra = parseAllowedHosts(" MyBox.lan , devbox:8443,, not a host ");
    expect(extra).toEqual([
      { hostname: "mybox.lan", port: null },
      { hostname: "devbox", port: "8443" },
    ]);
    expect(isAllowedHost("mybox.lan:3000", extra)).toBe(true);
    expect(isAllowedHost("devbox:8443", extra)).toBe(true);
    expect(isAllowedHost("devbox:3000", extra)).toBe(false);
    expect(isAllowedHost("evil.example:3000", extra)).toBe(false);
  });
});

describe("rejectUnknownHost", () => {
  it("lets the app's own hosts through", () => {
    expect(rejectUnknownHost(request({ host: "localhost:3000" }), undefined)).toBeNull();
    expect(rejectUnknownHost(request({ host: "127.0.0.1:3000" }), undefined)).toBeNull();
    expect(rejectUnknownHost(request({ host: "[::1]:3000" }), undefined)).toBeNull();
  });

  it("refuses a rebound name with 421", async () => {
    const response = rejectUnknownHost(request({ host: "evil.example:3000" }), undefined);
    expect(response?.status).toBe(421);
    await expect(response?.json()).resolves.toEqual({
      error: "Unknown Host. To reach this app under another name, add it to ALLOWED_HOSTS.",
    });
  });

  it("refuses a request with no Host header", () => {
    expect(rejectUnknownHost(new Request("http://localhost:3000/"), undefined)?.status).toBe(421);
  });

  it("allows names listed in ALLOWED_HOSTS", () => {
    expect(rejectUnknownHost(request({ host: "mybox.lan:3000" }), "mybox.lan")).toBeNull();
    expect(rejectUnknownHost(request({ host: "evil.example:3000" }), "mybox.lan")?.status).toBe(421);
  });

  it("checks every X-Forwarded-Host value as well", () => {
    expect(
      rejectUnknownHost(request({ host: "localhost:3000", "x-forwarded-host": "localhost:3000" }), undefined),
    ).toBeNull();
    expect(
      rejectUnknownHost(request({ host: "localhost:3000", "x-forwarded-host": "evil.example" }), undefined)?.status,
    ).toBe(421);
    expect(
      rejectUnknownHost(
        request({ host: "localhost:3000", "x-forwarded-host": "localhost:3000, evil.example" }),
        undefined,
      )?.status,
    ).toBe(421);
  });
});
