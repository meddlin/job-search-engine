// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { gem } from "./gem";

const body = readFileSync(new URL("./__fixtures__/gem.json", import.meta.url), "utf8");

describe("gem", () => {
  const result = gem.parseList(body, { slug: "acme", companyName: "Acme" });

  it("reads the bare array and skips posts without a title", () => {
    expect(result.rawCount).toBe(3);
    expect(result.postings).toHaveLength(2);
  });

  it("maps location_type, offices and dates", () => {
    expect(result.postings[0]).toMatchObject({
      source: "gem",
      externalId: "acme:am9icG9zdDphY21lMQ",
      companyName: "Acme",
      locationText: "San Francisco, United States; Seattle, United States",
      remoteType: "onsite",
      url: "https://jobs.gem.com/acme/am9icG9zdDphY21lMQ",
      raw: { requisitionId: "R-1001", departments: ["Engineering"], employmentType: "full_time" },
    });
    expect(result.postings[0].postedAt?.toISOString()).toBe("2026-12-02T16:00:00.000Z");
  });

  it("keeps the undocumented pay_ranges raw instead of guessing its shape", () => {
    expect(result.postings[1]).toMatchObject({ remoteType: "remote", compMin: null, compMax: null });
    expect(result.postings[1].postedAt?.toISOString()).toBe("2026-12-06T10:00:00.000Z");
    expect((result.postings[1].raw as { payRanges: unknown }).payRanges).toEqual([{ note: "shape not documented; kept raw" }]);
  });

  it("treats an error object as an empty board", () => {
    expect(gem.parseList('{"error":"not found"}', { slug: "x", companyName: "X" }).postings).toEqual([]);
  });

  it("builds the documented URL", () => {
    expect(gem.listUrl("acme")).toBe("https://api.gem.com/job_board/v0/acme/job_posts/");
  });
});
