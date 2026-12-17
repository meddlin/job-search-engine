// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { pinpoint } from "./pinpoint";

const body = readFileSync(new URL("./__fixtures__/pinpoint.json", import.meta.url), "utf8");

describe("pinpoint", () => {
  const result = pinpoint.parseList(body, { slug: "acme", companyName: "Acme" });

  it("maps compensation, workplace type and location; there is no posted date", () => {
    expect(result.postings[0]).toMatchObject({
      source: "pinpoint",
      externalId: "acme:7001",
      locationText: "Boston HQ, Boston, Massachusetts",
      remoteType: "hybrid",
      compMin: 140000,
      compMax: 175000,
      compCurrency: "USD",
      compInterval: "year",
      postedAt: null,
      url: "https://acme.pinpointhq.com/en/postings/6f2b0c8e-0000-4000-8000-000000000001",
      raw: { jobId: "6001", requisitionId: "ACME-42", department: "Platform" },
    });
  });

  it("appends the extra sections under escaped headings", () => {
    const html = result.postings[0].descriptionHtml!;
    expect(html).toContain("<h3>What you&#39;ll do</h3>\n<ul><li>Harden CI</li></ul>");
    expect(html).toContain("<h3>Skills, knowledge and expertise</h3>");
    expect(html).toContain("<h3>Perks &amp; &lt;benefits&gt;</h3>");
  });

  it("drops compensation the employer chose to hide", () => {
    expect(result.postings[1]).toMatchObject({
      remoteType: "onsite",
      compMin: null,
      compMax: null,
      compCurrency: null,
      compInterval: null,
      locationText: "London",
    });
  });

  it("builds the documented URL on the tenant host", () => {
    expect(pinpoint.listUrl("acme")).toBe("https://acme.pinpointhq.com/postings.json");
    expect(pinpoint.slugFromUrl(new URL("https://developers.pinpointhq.com/docs"))).toBeNull();
  });
});
