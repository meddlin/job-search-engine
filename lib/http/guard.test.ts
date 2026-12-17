// @vitest-environment node
import { describe, expect, it } from "vitest";

import { readJsonBody, rejectCrossSite } from "./guard";

const request = (headers: Record<string, string>, body?: string) =>
  new Request("http://localhost:3000/api/jobs", { method: "POST", headers, body });

describe("rejectCrossSite", () => {
  it("allows requests that carry no browser origin headers (curl, scripts)", () => {
    expect(rejectCrossSite(request({ host: "localhost:3000" }))).toBeNull();
  });

  it("allows the app's own same-origin requests", () => {
    expect(
      rejectCrossSite(
        request({ host: "localhost:3000", origin: "http://localhost:3000", "sec-fetch-site": "same-origin" }),
      ),
    ).toBeNull();
    expect(rejectCrossSite(request({ host: "127.0.0.1:3000", origin: "http://127.0.0.1:3000" }))).toBeNull();
  });

  it("refuses requests the browser marks cross-site, even without an Origin header", async () => {
    const response = rejectCrossSite(request({ host: "localhost:3000", "sec-fetch-site": "cross-site" }));
    expect(response?.status).toBe(403);
    await expect(response?.json()).resolves.toEqual({ error: "Cross-site requests are not allowed" });
  });

  it("refuses an Origin from another host", () => {
    expect(rejectCrossSite(request({ host: "localhost:3000", origin: "https://evil.example" }))?.status).toBe(403);
  });

  it("refuses another port on the same host (same-site, but another origin)", () => {
    const response = rejectCrossSite(
      request({ host: "localhost:3000", origin: "http://localhost:8080", "sec-fetch-site": "same-site" }),
    );
    expect(response?.status).toBe(403);
  });

  it("refuses an opaque or malformed Origin", async () => {
    const opaque = rejectCrossSite(request({ host: "localhost:3000", origin: "null" }));
    expect(opaque?.status).toBe(403);
    await expect(opaque?.json()).resolves.toEqual({ error: "Bad Origin header" });
  });
});

describe("readJsonBody", () => {
  it("reads a JSON body sent as application/json, with or without parameters", async () => {
    await expect(readJsonBody(request({ "content-type": "application/json" }, '{"a":1}'))).resolves.toEqual({
      ok: true,
      body: { a: 1 },
    });
    await expect(
      readJsonBody(request({ "content-type": "Application/JSON; charset=utf-8" }, "[1]")),
    ).resolves.toEqual({ ok: true, body: [1] });
  });

  it.each([
    ["text/plain", "text/plain;charset=UTF-8"],
    ["a form post", "application/x-www-form-urlencoded"],
    ["a multipart form", "multipart/form-data; boundary=x"],
  ])("refuses %s with 415", async (_label, contentType) => {
    const result = await readJsonBody(request({ "content-type": contentType }, '{"a":1}'));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(415);
  });

  it("refuses a body with no content type", async () => {
    const result = await readJsonBody(new Request("http://localhost:3000/api/jobs", { method: "POST" }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(415);
  });

  it("answers malformed JSON with 400", async () => {
    const result = await readJsonBody(request({ "content-type": "application/json" }, "{not json"));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(400);
      await expect(result.response.json()).resolves.toEqual({ error: "Body must be JSON" });
    }
  });
});
