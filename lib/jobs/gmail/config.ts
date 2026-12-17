import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";

/** The only scope the tool ever requests: read-only access to Gmail. */
export const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";

export const DEFAULT_CLIENT_FILE = ".secrets/gmail-oauth-client.json";
export const DEFAULT_TOKEN_FILE = ".secrets/gmail-token.json";

function resolvePath(path: string): string {
  return isAbsolute(path) ? path : resolve(process.cwd(), path);
}

export function getClientFilePath(): string {
  return resolvePath(process.env.GMAIL_OAUTH_CLIENT_FILE?.trim() || DEFAULT_CLIENT_FILE);
}

export function getTokenFilePath(): string {
  return resolvePath(process.env.GMAIL_TOKEN_FILE?.trim() || DEFAULT_TOKEN_FILE);
}

export interface OAuthClientConfig {
  clientId: string;
  clientSecret: string;
  authUri: string;
  tokenUri: string;
}

/**
 * Parses the JSON Google Cloud Console downloads for a "Desktop app" OAuth
 * client (`{ "installed": { client_id, client_secret, ... } }`).
 */
export function parseClientConfig(json: unknown): OAuthClientConfig {
  const root = (json ?? {}) as Record<string, unknown>;
  const installed = (root.installed ?? root.web) as Record<string, unknown> | undefined;
  if (!installed || typeof installed !== "object") {
    throw new Error(
      'OAuth client file must be a Google "Desktop app" client JSON with an "installed" key',
    );
  }
  const clientId = installed.client_id;
  const clientSecret = installed.client_secret;
  if (typeof clientId !== "string" || !clientId) {
    throw new Error("OAuth client file is missing installed.client_id");
  }
  if (typeof clientSecret !== "string" || !clientSecret) {
    throw new Error("OAuth client file is missing installed.client_secret");
  }
  return {
    clientId,
    clientSecret,
    authUri: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUri: "https://oauth2.googleapis.com/token",
  };
}

export function loadClientConfig(path = getClientFilePath()): OAuthClientConfig {
  if (!existsSync(path)) {
    throw new Error(`Gmail OAuth client file not found at ${path}. See docs/gmail-setup.md.`);
  }
  return parseClientConfig(JSON.parse(readFileSync(path, "utf8")));
}

export interface GmailStatus {
  configured: boolean;
  clientFile: string;
  tokenFile: string;
  reason?: string;
}

/** Synchronous, no network: whether the client file and a refresh token are present. */
export function getGmailStatus(): GmailStatus {
  const clientFile = getClientFilePath();
  const tokenFile = getTokenFilePath();
  const base = { clientFile, tokenFile };

  if (!existsSync(clientFile)) {
    return { ...base, configured: false, reason: "OAuth client file not found (see docs/gmail-setup.md)" };
  }
  try {
    parseClientConfig(JSON.parse(readFileSync(clientFile, "utf8")));
  } catch (error) {
    return {
      ...base,
      configured: false,
      reason: `OAuth client file is invalid: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
  if (!existsSync(tokenFile)) {
    return { ...base, configured: false, reason: "Not authorized yet: run npm run gmail:auth" };
  }
  try {
    const token = JSON.parse(readFileSync(tokenFile, "utf8")) as { refresh_token?: unknown };
    if (typeof token.refresh_token !== "string" || !token.refresh_token) {
      return { ...base, configured: false, reason: "Token file has no refresh token: run npm run gmail:auth" };
    }
  } catch {
    return { ...base, configured: false, reason: "Token file is unreadable: run npm run gmail:auth" };
  }
  return { ...base, configured: true };
}
