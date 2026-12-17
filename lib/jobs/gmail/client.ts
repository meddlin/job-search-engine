import { getTokenFilePath, loadClientConfig } from "./config";
import { GmailReauthRequiredError, loadStoredToken, TokenProvider } from "./oauth";

const GMAIL_API = "https://gmail.googleapis.com/gmail/v1/users/me";

type FetchLike = typeof fetch;

export interface GmailHeader {
  name: string;
  value: string;
}

export interface GmailMessagePart {
  partId?: string;
  mimeType?: string;
  filename?: string;
  headers?: GmailHeader[];
  body?: { size?: number; data?: string; attachmentId?: string };
  parts?: GmailMessagePart[];
}

export interface GmailMessage {
  id: string;
  threadId?: string;
  labelIds?: string[];
  snippet?: string;
  internalDate?: string;
  payload?: GmailMessagePart;
}

/** Headers requested for classification; the body is never fetched at this stage. */
export const METADATA_HEADERS = ["From", "Subject", "Date", "Authentication-Results"];

/**
 * Minimal read-only Gmail REST client. It only ever talks to
 * gmail.googleapis.com (and oauth2.googleapis.com through the TokenProvider).
 */
export class GmailClient {
  /** Number of Gmail API HTTP requests made (for run stats). */
  requestCount = 0;

  constructor(
    private readonly tokens: Pick<TokenProvider, "getAccessToken">,
    private readonly fetchImpl: FetchLike = fetch,
  ) {}

  private async get<T>(path: string, params: URLSearchParams): Promise<T> {
    const url = `${GMAIL_API}${path}?${params.toString()}`;
    let accessToken = await this.tokens.getAccessToken();

    for (let attempt = 0; attempt < 2; attempt += 1) {
      this.requestCount += 1;
      const response = await this.fetchImpl(url, {
        headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
      });
      if (response.status === 401 && attempt === 0) {
        accessToken = await this.tokens.getAccessToken(true);
        continue;
      }
      if (response.status === 401) throw new GmailReauthRequiredError("HTTP 401 from Gmail API");
      if (!response.ok) {
        throw new Error(`Gmail API ${path} returned HTTP ${response.status}`);
      }
      return (await response.json()) as T;
    }
    throw new Error("unreachable");
  }

  /** Message IDs matching a Gmail search query, newest first. */
  async listMessageIds(
    query: string,
    options: { maxPages?: number; maxResults?: number } = {},
  ): Promise<string[]> {
    const ids: string[] = [];
    let pageToken: string | undefined;
    const maxPages = options.maxPages ?? 10;

    for (let page = 0; page < maxPages; page += 1) {
      const params = new URLSearchParams({ q: query, maxResults: String(options.maxResults ?? 100) });
      if (pageToken) params.set("pageToken", pageToken);
      const data = await this.get<{ messages?: Array<{ id: string }>; nextPageToken?: string }>(
        "/messages",
        params,
      );
      for (const message of data.messages ?? []) ids.push(message.id);
      pageToken = data.nextPageToken;
      if (!pageToken) break;
    }
    return ids;
  }

  async getMessageMetadata(id: string): Promise<GmailMessage> {
    const params = new URLSearchParams({ format: "metadata" });
    for (const header of METADATA_HEADERS) params.append("metadataHeaders", header);
    return this.get<GmailMessage>(`/messages/${encodeURIComponent(id)}`, params);
  }

  async getMessageFull(id: string): Promise<GmailMessage> {
    return this.get<GmailMessage>(`/messages/${encodeURIComponent(id)}`, new URLSearchParams({ format: "full" }));
  }
}

/** Builds a client from the files on disk (see getGmailStatus for the checks). */
export function createGmailClientFromDisk(fetchImpl: FetchLike = fetch): GmailClient {
  const config = loadClientConfig();
  const tokenFile = getTokenFilePath();
  const token = loadStoredToken(tokenFile);
  if (!token) throw new GmailReauthRequiredError("no stored refresh token");
  return new GmailClient(new TokenProvider(config, token, { fetchImpl, tokenFile }), fetchImpl);
}
