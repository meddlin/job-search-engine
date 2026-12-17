// @vitest-environment node
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { GMAIL_SCOPE, type OAuthClientConfig } from "./config";
import {
  buildAuthUrl,
  createPkcePair,
  createState,
  exchangeCode,
  GmailReauthRequiredError,
  loadStoredToken,
  parseTokenResponse,
  pkceChallenge,
  refreshAccessToken,
  saveStoredToken,
  TokenProvider,
  verifyCallback,
} from "./oauth";

const config: OAuthClientConfig = {
  clientId: "client-123.apps.googleusercontent.com",
  clientSecret: "not-really-secret",
  authUri: "https://accounts.google.com/o/oauth2/v2/auth",
  tokenUri: "https://oauth2.googleapis.com/token",
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("PKCE and state", () => {
  it("matches the RFC 7636 appendix B test vector", () => {
    expect(pkceChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
  });

  it("creates 43-character verifiers and unique states", () => {
    const pair = createPkcePair();
    expect(pair.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(pair.challenge).toBe(pkceChallenge(pair.verifier));
    expect(createState()).not.toBe(createState());
  });
});

describe("buildAuthUrl", () => {
  it("requests only gmail.readonly, offline, with S256 PKCE", () => {
    const url = new URL(buildAuthUrl({ config, redirectUri: "http://127.0.0.1:5555", codeChallenge: "chal", state: "st" }));
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: config.clientId,
      redirect_uri: "http://127.0.0.1:5555",
      response_type: "code",
      scope: GMAIL_SCOPE,
      code_challenge: "chal",
      code_challenge_method: "S256",
      state: "st",
      access_type: "offline",
      prompt: "consent",
    });
  });
});

describe("verifyCallback", () => {
  it("returns the code when state matches", () => {
    expect(verifyCallback(new URL("http://127.0.0.1/?state=abc&code=xyz"), "abc")).toBe("xyz");
  });

  it("rejects a mismatched or missing state", () => {
    expect(() => verifyCallback(new URL("http://127.0.0.1/?state=evil&code=xyz"), "abc")).toThrow(/state mismatch/);
    expect(() => verifyCallback(new URL("http://127.0.0.1/?code=xyz"), "abc")).toThrow(/state mismatch/);
  });

  it("surfaces Google errors and missing codes", () => {
    expect(() => verifyCallback(new URL("http://127.0.0.1/?error=access_denied&state=abc"), "abc")).toThrow(/access_denied/);
    expect(() => verifyCallback(new URL("http://127.0.0.1/?state=abc"), "abc")).toThrow(/authorization code/);
  });
});

describe("parseTokenResponse", () => {
  it("stores refresh token and expiry", () => {
    const token = parseTokenResponse(
      { access_token: "at", refresh_token: "rt", expires_in: 3599, scope: GMAIL_SCOPE, token_type: "Bearer" },
      1_000,
    );
    expect(token).toEqual({ refresh_token: "rt", access_token: "at", expiry_date: 1_000 + 3_599_000, scope: GMAIL_SCOPE, token_type: "Bearer" });
  });

  it("keeps the previous refresh token on refresh responses", () => {
    expect(parseTokenResponse({ access_token: "at2", expires_in: 10 }, 0, "rt").refresh_token).toBe("rt");
  });

  it("asks for re-consent on invalid_grant", () => {
    expect(() => parseTokenResponse({ error: "invalid_grant", error_description: "Token has been expired or revoked." }, 0, "rt")).toThrow(
      GmailReauthRequiredError,
    );
    expect(() => parseTokenResponse({ error: "invalid_grant" }, 0)).toThrow(/npm run gmail:auth/);
  });

  it("rejects responses without a refresh token or with the wrong scope", () => {
    expect(() => parseTokenResponse({ access_token: "at" }, 0)).toThrow(/refresh token/);
    expect(() => parseTokenResponse({ access_token: "at", refresh_token: "rt", scope: "https://mail.google.com/" }, 0)).toThrow(/does not include/);
  });
});

describe("token endpoint calls", () => {
  it("exchanges the code with the PKCE verifier", async () => {
    const fetchImpl = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
      jsonResponse({ access_token: "at", refresh_token: "rt", expires_in: 3600, scope: GMAIL_SCOPE }),
    );
    const token = await exchangeCode({ config, code: "c0de", verifier: "v3r", redirectUri: "http://127.0.0.1:9", fetchImpl: fetchImpl as unknown as typeof fetch, now: 0 });

    expect(token.refresh_token).toBe("rt");
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe("https://oauth2.googleapis.com/token");
    expect(Object.fromEntries(new URLSearchParams(String(init?.body)))).toEqual({
      code: "c0de",
      client_id: config.clientId,
      client_secret: config.clientSecret,
      redirect_uri: "http://127.0.0.1:9",
      grant_type: "authorization_code",
      code_verifier: "v3r",
    });
  });

  it("maps a 400 invalid_grant on refresh to a re-auth error", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ error: "invalid_grant" }, 400));
    await expect(refreshAccessToken({ config, refreshToken: "rt", fetchImpl: fetchImpl as unknown as typeof fetch })).rejects.toBeInstanceOf(
      GmailReauthRequiredError,
    );
  });
});

describe("token file", () => {
  it("is written owner-only and read back", () => {
    const dir = mkdtempSync(join(tmpdir(), "gmail-token-"));
    const path = join(dir, "nested", "token.json");
    saveStoredToken({ refresh_token: "rt", access_token: "at", expiry_date: 5 }, path);

    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(statSync(join(dir, "nested")).mode & 0o777).toBe(0o700);
    expect(JSON.parse(readFileSync(path, "utf8")).refresh_token).toBe("rt");
    expect(loadStoredToken(path)?.refresh_token).toBe("rt");
    expect(loadStoredToken(join(dir, "missing.json"))).toBeNull();
  });
});

describe("TokenProvider", () => {
  it("reuses a valid access token and refreshes an expiring one", async () => {
    const dir = mkdtempSync(join(tmpdir(), "gmail-provider-"));
    const tokenFile = join(dir, "token.json");
    const fetchImpl = vi.fn(async () => jsonResponse({ access_token: "fresh", expires_in: 3600, scope: GMAIL_SCOPE }));

    const valid = new TokenProvider(config, { refresh_token: "rt", access_token: "cached", expiry_date: Date.now() + 600_000 }, { fetchImpl: fetchImpl as unknown as typeof fetch, tokenFile });
    expect(await valid.getAccessToken()).toBe("cached");
    expect(fetchImpl).not.toHaveBeenCalled();

    const expiring = new TokenProvider(config, { refresh_token: "rt", access_token: "old", expiry_date: Date.now() + 10_000 }, { fetchImpl: fetchImpl as unknown as typeof fetch, tokenFile });
    expect(await expiring.getAccessToken()).toBe("fresh");
    expect(loadStoredToken(tokenFile)).toMatchObject({ refresh_token: "rt", access_token: "fresh" });
  });
});
