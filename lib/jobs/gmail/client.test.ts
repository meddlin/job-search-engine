// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import { GmailClient } from "./client";
import { GmailReauthRequiredError } from "./oauth";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function tokens() {
  return { getAccessToken: vi.fn(async (force?: boolean) => (force ? "refreshed" : "cached")) };
}

describe("GmailClient", () => {
  it("lists message ids across pages and counts requests", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ messages: [{ id: "a" }, { id: "b" }], nextPageToken: "p2" }))
      .mockResolvedValueOnce(jsonResponse({ messages: [{ id: "c" }] }));
    const client = new GmailClient(tokens(), fetchImpl as unknown as typeof fetch);

    await expect(client.listMessageIds("from:(linkedin.com) newer_than:3d")).resolves.toEqual(["a", "b", "c"]);
    expect(client.requestCount).toBe(2);
    const first = new URL(fetchImpl.mock.calls[0][0]);
    expect(first.origin).toBe("https://gmail.googleapis.com");
    expect(first.pathname).toBe("/gmail/v1/users/me/messages");
    expect(first.searchParams.get("q")).toBe("from:(linkedin.com) newer_than:3d");
    expect(new URL(fetchImpl.mock.calls[1][0]).searchParams.get("pageToken")).toBe("p2");
    expect(fetchImpl.mock.calls[0][1].headers.Authorization).toBe("Bearer cached");
  });

  it("asks only for metadata headers when classifying", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse({ id: "a" }));
    await new GmailClient(tokens(), fetchImpl as unknown as typeof fetch).getMessageMetadata("a");
    const url = new URL(fetchImpl.mock.calls[0][0]);
    expect(url.searchParams.get("format")).toBe("metadata");
    expect(url.searchParams.getAll("metadataHeaders")).toEqual(["From", "Subject", "Date", "Authentication-Results"]);
  });

  it("refreshes the token once on 401 and retries", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(new Response("", { status: 401 }))
      .mockResolvedValueOnce(jsonResponse({ id: "a", payload: {} }));
    const provider = tokens();
    const message = await new GmailClient(provider, fetchImpl as unknown as typeof fetch).getMessageFull("a");

    expect(message.id).toBe("a");
    expect(provider.getAccessToken).toHaveBeenLastCalledWith(true);
    expect(fetchImpl.mock.calls[1][1].headers.Authorization).toBe("Bearer refreshed");
  });

  it("gives up with a re-auth error on a second 401", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response("", { status: 401 }));
    await expect(new GmailClient(tokens(), fetchImpl as unknown as typeof fetch).getMessageFull("a")).rejects.toBeInstanceOf(
      GmailReauthRequiredError,
    );
  });

  it("reports other HTTP errors without the response body", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response("secret details", { status: 500 }));
    await expect(new GmailClient(tokens(), fetchImpl as unknown as typeof fetch).listMessageIds("q")).rejects.toThrow(
      "Gmail API /messages returned HTTP 500",
    );
  });
});
