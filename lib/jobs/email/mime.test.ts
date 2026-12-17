// @vitest-environment node
import { describe, expect, it } from "vitest";

import { base64Url, fullMessage, GMAIL_DMARC_PASS } from "./__fixtures__/gmailMessage";
import { decodeBase64Url, extractBodies, headerValue, parseFromAddress, readMetadata } from "./mime";

describe("mime helpers", () => {
  it("decodes base64url with and without padding", () => {
    expect(decodeBase64Url(base64Url("hello?>")).toString()).toBe("hello?>");
    expect(decodeBase64Url("aGk").toString()).toBe("hi");
  });

  it("finds text and html bodies in nested multipart payloads", () => {
    const message = fullMessage({
      id: "m1",
      from: "a@b.com",
      subject: "s",
      text: "plain body",
      html: "<p>html body</p>",
    });
    expect(extractBodies(message.payload)).toEqual({ text: "plain body", html: "<p>html body</p>" });
  });

  it("decodes non-UTF-8 charsets and skips attachments", () => {
    const latin1 = Buffer.from("Caf\xe9", "latin1");
    const payload = {
      mimeType: "multipart/mixed",
      parts: [
        { mimeType: "text/plain", filename: "notes.txt", body: { data: base64Url("attachment") } },
        {
          mimeType: "text/plain",
          headers: [{ name: "Content-Type", value: "text/plain; charset=ISO-8859-1" }],
          body: { data: base64Url(latin1) },
        },
      ],
    };
    expect(extractBodies(payload).text).toBe("Café");
  });

  it("parses From headers", () => {
    expect(parseFromAddress('"LinkedIn Job Alerts" <JobAlerts-NoReply@LinkedIn.com>')).toEqual({
      address: "jobalerts-noreply@linkedin.com",
      domain: "linkedin.com",
    });
    expect(parseFromAddress("alert@jobalert.indeed.com")).toEqual({
      address: "alert@jobalert.indeed.com",
      domain: "jobalert.indeed.com",
    });
    expect(parseFromAddress("no address here")).toBeNull();
  });

  it("reads metadata, including every Authentication-Results header", () => {
    const message = fullMessage({
      id: "m2",
      from: "LinkedIn <jobalerts-noreply@linkedin.com>",
      subject: "New jobs",
      authenticationResults: GMAIL_DMARC_PASS("linkedin.com"),
    });
    const meta = readMetadata(message);
    expect(meta).toMatchObject({
      id: "m2",
      fromAddress: "jobalerts-noreply@linkedin.com",
      fromDomain: "linkedin.com",
      subject: "New jobs",
    });
    expect(meta.authenticationResults).toHaveLength(1);
    expect(meta.date?.toISOString()).toBe("2026-12-16T14:00:00.000Z");
    expect(headerValue(message.payload?.headers, "subject")).toBe("New jobs");
  });
});
