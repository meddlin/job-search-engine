// @vitest-environment node
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { getGmailStatus, parseClientConfig } from "./config";

const CLIENT_JSON = { installed: { client_id: "id.apps.googleusercontent.com", client_secret: "secret" } };

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("parseClientConfig", () => {
  it("reads a Desktop app client", () => {
    expect(parseClientConfig(CLIENT_JSON)).toMatchObject({ clientId: "id.apps.googleusercontent.com", clientSecret: "secret" });
  });

  it("rejects other shapes", () => {
    expect(() => parseClientConfig({})).toThrow(/installed/);
    expect(() => parseClientConfig({ installed: { client_id: "id" } })).toThrow(/client_secret/);
  });
});

describe("getGmailStatus", () => {
  function setup(files: { client?: unknown; token?: unknown }) {
    const dir = mkdtempSync(join(tmpdir(), "gmail-status-"));
    const clientFile = join(dir, "client.json");
    const tokenFile = join(dir, "token.json");
    if (files.client !== undefined) writeFileSync(clientFile, JSON.stringify(files.client));
    if (files.token !== undefined) writeFileSync(tokenFile, JSON.stringify(files.token));
    vi.stubEnv("GMAIL_OAUTH_CLIENT_FILE", clientFile);
    vi.stubEnv("GMAIL_TOKEN_FILE", tokenFile);
    return { clientFile, tokenFile };
  }

  it("reports a missing client file", () => {
    setup({});
    expect(getGmailStatus()).toMatchObject({ configured: false, reason: expect.stringMatching(/client file not found/) });
  });

  it("reports a missing token", () => {
    setup({ client: CLIENT_JSON });
    expect(getGmailStatus()).toMatchObject({ configured: false, reason: expect.stringMatching(/gmail:auth/) });
  });

  it("reports a token without a refresh token", () => {
    setup({ client: CLIENT_JSON, token: { access_token: "x" } });
    expect(getGmailStatus().configured).toBe(false);
  });

  it("is configured with a client and refresh token", () => {
    const { clientFile, tokenFile } = setup({ client: CLIENT_JSON, token: { refresh_token: "rt" } });
    expect(getGmailStatus()).toEqual({ configured: true, clientFile, tokenFile });
  });
});
