// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { workable } from "./workable";

const body = readFileSync(new URL("./__fixtures__/workable.json", import.meta.url), "utf8");

describe("workable", () => {
  const result = workable.parseList(body, { slug: "acme", companyName: "ACME (typed)" });

  it("uses the account name and skips jobs without a shortcode", () => {
    expect(result.companyName).toBe("Acme Robotics");
    expect(result.rawCount).toBe(3);
    expect(result.postings.map((posting) => posting.externalId)).toEqual(["acme:A1B2C3D4E5", "acme:F6G7H8J9K0"]);
  });

  it("prefers workplace_type, lists visible locations and picks US among several countries", () => {
    expect(result.postings[0]).toMatchObject({
      source: "workable",
      companyName: "Acme Robotics",
      title: "Senior Application Security Engineer",
      locationText: "Austin, Texas, United States; Toronto, Ontario, Canada",
      country: "US",
      remoteType: "hybrid",
      compMin: null,
      url: "https://apply.workable.com/j/A1B2C3D4E5",
      applyUrl: "https://apply.workable.com/j/A1B2C3D4E5/apply",
      authoritative: true,
    });
    expect(result.postings[0].postedAt?.toISOString()).toBe("2026-12-08T00:00:00.000Z");
    expect(result.postings[0].descriptionHtml).toContain("Threat modeling");
  });

  it("falls back to telecommuting and the flat location when the only location is hidden", () => {
    expect(result.postings[1]).toMatchObject({ remoteType: "remote", locationText: "France", country: "FR" });
  });

  it("builds the documented URL and recognizes board links", () => {
    expect(workable.listUrl("acme")).toBe("https://www.workable.com/api/accounts/acme?details=true");
    expect(workable.hosts).toEqual(["www.workable.com", "apply.workable.com"]);
    expect(workable.slugFromUrl(new URL("https://apply.workable.com/acme/j/A1B2C3D4E5/"))).toBe("acme");
    expect(workable.slugFromUrl(new URL("https://apply.workable.com/j/A1B2C3D4E5"))).toBeNull();
  });
});
