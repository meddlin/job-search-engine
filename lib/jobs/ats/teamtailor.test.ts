// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { TEAMTAILOR_PAGE_SIZE, teamtailor } from "./teamtailor";

const body = readFileSync(new URL("./__fixtures__/teamtailor.rss", import.meta.url), "utf8");

describe("teamtailor", () => {
  const result = teamtailor.parseList(body, { slug: "acme", companyName: "Acme" });

  it("parses RSS items, skipping ones without a title", () => {
    expect(result.rawCount).toBe(4);
    expect(result.companyName).toBe("Acme AB");
    expect(result.complete).toBe(true);
    expect(result.postings.map((posting) => posting.externalId)).toEqual([
      "acme:00000000-0000-4000-8000-00000000a001",
      "acme:00000000-0000-4000-8000-00000000a002",
      "acme:00000000-0000-4000-8000-00000000a003",
    ]);
  });

  it("reads namespaced locations, remoteStatus, pubDate and the entity-escaped description", () => {
    expect(result.postings[0]).toMatchObject({
      source: "teamtailor",
      title: "Senior Security Engineer",
      locationText: "Chicago, United States; HQ, Stockholm, Sweden",
      remoteType: "hybrid",
      descriptionHtml: "<p>Guard the &amp; gate.</p>",
      url: "https://acme.teamtailor.com/jobs/1001-senior-security-engineer",
      raw: { department: "Security", role: "Security Engineer" },
    });
    expect(result.postings[0].postedAt?.toISOString()).toBe("2026-12-04T21:43:09.000Z");
  });

  it('treats remoteStatus "none" as unset and reads CDATA descriptions', () => {
    expect(result.postings[1]).toMatchObject({
      remoteType: "remote",
      locationText: null,
      descriptionHtml: "<p>Run the <strong>platform</strong>.</p>",
    });
    expect(result.postings[2]).toMatchObject({ remoteType: "onsite", locationText: "Stockholm, Sweden" });
  });

  it("marks a full page as incomplete so unseen jobs aren't closed", () => {
    const items = Array.from(
      { length: TEAMTAILOR_PAGE_SIZE },
      (_, index) => `<item><title>Job ${index}</title><guid>g-${index}</guid><link>https://acme.teamtailor.com/jobs/${index}</link></item>`,
    ).join("");
    const full = teamtailor.parseList(`<rss><channel>${items}</channel></rss>`, { slug: "acme", companyName: "Acme" });
    expect(full.postings).toHaveLength(TEAMTAILOR_PAGE_SIZE);
    expect(full.complete).toBe(false);
  });

  it("asks for RSS on the tenant host", () => {
    expect(teamtailor.listUrl("acme")).toBe("https://acme.teamtailor.com/jobs.rss");
    expect(teamtailor.accept).toMatch(/rss\+xml/);
  });
});
