// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { recruitee } from "./recruitee";

const body = readFileSync(new URL("./__fixtures__/recruitee.json", import.meta.url), "utf8");

describe("recruitee", () => {
  const result = recruitee.parseList(body, { slug: "acme", companyName: "ACME (typed)" });

  it("keeps published offers only and reports the company name", () => {
    expect(result.rawCount).toBe(3);
    expect(result.companyName).toBe("Acme B.V.");
    expect(result.postings.map((posting) => posting.externalId)).toEqual(["acme:4101", "acme:4102"]);
  });

  it("maps salary strings, work mode, country and Recruitee's UTC dates", () => {
    const [posting] = result.postings;
    expect(posting).toMatchObject({
      source: "recruitee",
      companyName: "Acme B.V.",
      locationText: "New York, United States",
      country: "US",
      remoteType: "hybrid",
      compMin: 150000,
      compMax: 190000,
      compCurrency: "USD",
      compInterval: "year",
      url: "https://acme.recruitee.com/o/senior-software-engineer",
      applyUrl: "https://acme.recruitee.com/o/senior-software-engineer/c/new",
    });
    expect(posting.postedAt?.toISOString()).toBe("2026-12-01T09:30:00.000Z");
    expect(posting.descriptionHtml).toBe("<p>Build the payments core.</p>\n<p>Five years of Elixir.</p>");
  });

  it("counts any remote option as remote, and leaves mixed countries and empty salary unset", () => {
    expect(result.postings[1]).toMatchObject({
      remoteType: "remote",
      country: null,
      locationText: "Amsterdam, Noord-Holland, Netherlands; Sofia, Bulgaria",
      compMin: null,
      compMax: null,
      compCurrency: null,
      compInterval: null,
      applyUrl: "https://acme.recruitee.com/o/security-engineer",
    });
  });

  it("puts the slug in the tenant hostname", () => {
    expect(recruitee.hosts).toEqual(["*.recruitee.com"]);
    expect(recruitee.listUrl("Acme")).toBe("https://acme.recruitee.com/api/offers/");
    expect(recruitee.unknownSlugReturns404).toBe(false);
  });
});
