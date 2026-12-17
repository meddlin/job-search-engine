import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { dirname } from "node:path";

import { GMAIL_SCOPE, getTokenFilePath, type OAuthClientConfig } from "./config";

export const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
export const REVOKE_ENDPOINT = "https://oauth2.googleapis.com/revoke";

type FetchLike = typeof fetch;

/** Thrown when the stored refresh token no longer works and the user must consent again. */
export class GmailReauthRequiredError extends Error {
  constructor(detail?: string) {
    super(
      `Gmail authorization expired or was revoked${detail ? ` (${detail})` : ""}. Re-run: npm run gmail:auth`,
    );
    this.name = "GmailReauthRequiredError";
  }
}

// ---------------------------------------------------------------------------
// Pure helpers (unit-tested)
// ---------------------------------------------------------------------------

function base64url(buffer: Buffer): string {
  return buffer.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export interface PkcePair {
  verifier: string;
  challenge: string;
}

/** RFC 7636 S256 pair: a 43-character verifier and its SHA-256 challenge. */
export function createPkcePair(): PkcePair {
  const verifier = base64url(randomBytes(32));
  return { verifier, challenge: pkceChallenge(verifier) };
}

export function pkceChallenge(verifier: string): string {
  return base64url(createHash("sha256").update(verifier).digest());
}

export function createState(): string {
  return base64url(randomBytes(24));
}

export function buildAuthUrl(params: {
  config: OAuthClientConfig;
  redirectUri: string;
  codeChallenge: string;
  state: string;
}): string {
  const url = new URL(params.config.authUri);
  url.searchParams.set("client_id", params.config.clientId);
  url.searchParams.set("redirect_uri", params.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", GMAIL_SCOPE);
  url.searchParams.set("code_challenge", params.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("state", params.state);
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  return url.toString();
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** Validates the loopback redirect: no error, matching state, and a code. Returns the code. */
export function verifyCallback(callbackUrl: URL, expectedState: string): string {
  const error = callbackUrl.searchParams.get("error");
  if (error) throw new Error(`Google returned an error: ${error}`);
  const state = callbackUrl.searchParams.get("state");
  if (!state || !safeEqual(state, expectedState)) {
    throw new Error("OAuth state mismatch; ignoring this callback");
  }
  const code = callbackUrl.searchParams.get("code");
  if (!code) throw new Error("OAuth callback did not include an authorization code");
  return code;
}

export interface StoredToken {
  refresh_token: string;
  access_token?: string;
  /** Epoch milliseconds when the access token expires. */
  expiry_date?: number;
  scope?: string;
  token_type?: string;
}

interface TokenEndpointResponse {
  access_token?: unknown;
  refresh_token?: unknown;
  expires_in?: unknown;
  scope?: unknown;
  token_type?: unknown;
  error?: unknown;
  error_description?: unknown;
}

/**
 * Turns a token-endpoint response into the stored shape. A refresh token is
 * required unless `previousRefreshToken` is supplied (refresh responses omit it).
 */
export function parseTokenResponse(
  body: unknown,
  now: number,
  previousRefreshToken?: string,
): StoredToken {
  const data = (body ?? {}) as TokenEndpointResponse;
  if (typeof data.error === "string") {
    if (data.error === "invalid_grant") {
      throw new GmailReauthRequiredError(
        typeof data.error_description === "string" ? data.error_description : data.error,
      );
    }
    throw new Error(
      `Token endpoint error: ${data.error}${typeof data.error_description === "string" ? ` (${data.error_description})` : ""}`,
    );
  }
  const refreshToken =
    typeof data.refresh_token === "string" && data.refresh_token ? data.refresh_token : previousRefreshToken;
  if (!refreshToken) {
    throw new Error(
      "Google did not return a refresh token. Remove the app's access at https://myaccount.google.com/permissions and run npm run gmail:auth again.",
    );
  }
  if (typeof data.access_token !== "string" || !data.access_token) {
    throw new Error("Token endpoint response has no access_token");
  }
  if (typeof data.scope === "string" && !data.scope.split(/\s+/).includes(GMAIL_SCOPE)) {
    throw new Error(`Granted scope "${data.scope}" does not include ${GMAIL_SCOPE}`);
  }
  const expiresIn = typeof data.expires_in === "number" ? data.expires_in : 3600;
  return {
    refresh_token: refreshToken,
    access_token: data.access_token,
    expiry_date: now + expiresIn * 1000,
    scope: typeof data.scope === "string" ? data.scope : GMAIL_SCOPE,
    token_type: typeof data.token_type === "string" ? data.token_type : "Bearer",
  };
}

// ---------------------------------------------------------------------------
// Token endpoint calls
// ---------------------------------------------------------------------------

async function postForm(fetchImpl: FetchLike, url: string, form: Record<string, string>) {
  const response = await fetchImpl(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams(form).toString(),
  });
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  if (!response.ok && (body === null || typeof (body as TokenEndpointResponse).error !== "string")) {
    throw new Error(`Token endpoint returned HTTP ${response.status}`);
  }
  return body;
}

export async function exchangeCode(params: {
  config: OAuthClientConfig;
  code: string;
  verifier: string;
  redirectUri: string;
  fetchImpl?: FetchLike;
  now?: number;
}): Promise<StoredToken> {
  const body = await postForm(params.fetchImpl ?? fetch, params.config.tokenUri, {
    code: params.code,
    client_id: params.config.clientId,
    client_secret: params.config.clientSecret,
    redirect_uri: params.redirectUri,
    grant_type: "authorization_code",
    code_verifier: params.verifier,
  });
  return parseTokenResponse(body, params.now ?? Date.now());
}

export async function refreshAccessToken(params: {
  config: OAuthClientConfig;
  refreshToken: string;
  fetchImpl?: FetchLike;
  now?: number;
}): Promise<StoredToken> {
  const body = await postForm(params.fetchImpl ?? fetch, params.config.tokenUri, {
    client_id: params.config.clientId,
    client_secret: params.config.clientSecret,
    refresh_token: params.refreshToken,
    grant_type: "refresh_token",
  });
  return parseTokenResponse(body, params.now ?? Date.now(), params.refreshToken);
}

export async function revokeToken(token: string, fetchImpl: FetchLike = fetch): Promise<void> {
  const response = await fetchImpl(REVOKE_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token }).toString(),
  });
  // 400 means the token was already invalid; that's fine for a revoke.
  if (!response.ok && response.status !== 400) {
    throw new Error(`Revoke endpoint returned HTTP ${response.status}`);
  }
}

// ---------------------------------------------------------------------------
// Token file
// ---------------------------------------------------------------------------

export function loadStoredToken(path = getTokenFilePath()): StoredToken | null {
  if (!existsSync(path)) return null;
  const data = JSON.parse(readFileSync(path, "utf8")) as Partial<StoredToken>;
  if (typeof data.refresh_token !== "string" || !data.refresh_token) return null;
  return data as StoredToken;
}

/** Writes the token with owner-only permissions (directory 0700, file 0600). */
export function saveStoredToken(token: StoredToken, path = getTokenFilePath()): void {
  const directory = dirname(path);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  writeFileSync(path, `${JSON.stringify(token, null, 2)}\n`, { mode: 0o600 });
  chmodSync(path, 0o600);
}

export function deleteStoredToken(path = getTokenFilePath()): void {
  rmSync(path, { force: true });
}

/**
 * Hands out a valid access token, refreshing it (and persisting the result)
 * when it is missing or about to expire.
 */
export class TokenProvider {
  private token: StoredToken;

  constructor(
    private readonly config: OAuthClientConfig,
    token: StoredToken,
    private readonly options: { fetchImpl?: FetchLike; tokenFile?: string; persist?: boolean } = {},
  ) {
    this.token = token;
  }

  async getAccessToken(forceRefresh = false): Promise<string> {
    const stillValid =
      this.token.access_token && this.token.expiry_date && this.token.expiry_date - Date.now() > 60_000;
    if (!forceRefresh && stillValid) return this.token.access_token!;

    this.token = await refreshAccessToken({
      config: this.config,
      refreshToken: this.token.refresh_token,
      fetchImpl: this.options.fetchImpl,
    });
    if (this.options.persist !== false) saveStoredToken(this.token, this.options.tokenFile);
    return this.token.access_token!;
  }
}

// ---------------------------------------------------------------------------
// Loopback consent flow (interactive; used by scripts/jobs/gmail-auth.ts)
// ---------------------------------------------------------------------------

const CALLBACK_PAGE = `<!doctype html><meta charset="utf-8"><title>Gmail authorized</title>
<body style="font-family:system-ui;padding:2rem"><h1>Done</h1>
<p>Gmail read-only access was granted to your local job-search tool. You can close this tab.</p></body>`;

const ERROR_PAGE = `<!doctype html><meta charset="utf-8"><title>Authorization failed</title>
<body style="font-family:system-ui;padding:2rem"><h1>Authorization failed</h1>
<p>Return to the terminal for details.</p></body>`;

function listen(server: Server): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address && typeof address === "object") resolve(address.port);
      else reject(new Error("Could not determine loopback port"));
    });
  });
}

/**
 * Runs the installed-app consent flow: starts a one-shot server on
 * 127.0.0.1, sends the user to Google's consent page, verifies `state`,
 * exchanges the code with the PKCE verifier and returns the token.
 */
export async function runLoopbackConsent(params: {
  config: OAuthClientConfig;
  openUrl?: (url: string) => void;
  log?: (message: string) => void;
  timeoutMs?: number;
  fetchImpl?: FetchLike;
}): Promise<StoredToken> {
  const log = params.log ?? console.log;
  const pkce = createPkcePair();
  const state = createState();
  let settle: { resolve: (code: string) => void; reject: (error: Error) => void } | null = null;
  const codePromise = new Promise<string>((resolve, reject) => {
    settle = { resolve, reject };
  });

  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (url.pathname !== "/") {
      response.writeHead(404).end();
      return;
    }
    try {
      const code = verifyCallback(url, state);
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(CALLBACK_PAGE);
      settle?.resolve(code);
    } catch (error) {
      response.writeHead(400, { "Content-Type": "text/html; charset=utf-8" }).end(ERROR_PAGE);
      // A request with the wrong state is ignored (it may be noise); a Google error ends the flow.
      if (url.searchParams.has("error")) settle?.reject(error as Error);
      else log(`Ignored callback: ${(error as Error).message}`);
    }
  });

  const port = await listen(server);
  const redirectUri = `http://127.0.0.1:${port}`;
  const authUrl = buildAuthUrl({ config: params.config, redirectUri, codeChallenge: pkce.challenge, state });

  log("Open this URL in your browser to grant read-only Gmail access:\n");
  log(`  ${authUrl}\n`);
  params.openUrl?.(authUrl);
  log(`Waiting for Google to redirect to ${redirectUri} ...`);

  const timeout = setTimeout(
    () => settle?.reject(new Error("Timed out waiting for the OAuth redirect")),
    params.timeoutMs ?? 5 * 60_000,
  );

  try {
    const code = await codePromise;
    return await exchangeCode({
      config: params.config,
      code,
      verifier: pkce.verifier,
      redirectUri,
      fetchImpl: params.fetchImpl,
    });
  } finally {
    clearTimeout(timeout);
    server.close();
  }
}
