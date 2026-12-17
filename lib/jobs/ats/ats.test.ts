// @vitest-environment node
import { describe, expect, it } from "vitest";

import { ashby } from "./ashby";
import { greenhouse } from "./greenhouse";
import { atsHosts, detectBoardFromUrl, isValidSlug } from "./index";
import { lever } from "./lever";

describe("detectBoardFromUrl", () => {
  it.each([
    ["https://job-boards.greenhouse.io/gitlab", { vendor: "greenhouse", slug: "gitlab" }],
    ["https://boards.greenhouse.io/stripe/jobs/123456", { vendor: "greenhouse", slug: "stripe" }],
    ["https://boards.greenhouse.io/embed/job_board?for=figma", { vendor: "greenhouse", slug: "figma" }],
    ["https://boards-api.greenhouse.io/v1/boards/acme/jobs", { vendor: "greenhouse", slug: "acme" }],
    ["https://jobs.lever.co/palantir/0b0bfc4f-0000", { vendor: "lever", slug: "palantir" }],
    ["https://api.lever.co/v0/postings/spotify?mode=json", { vendor: "lever", slug: "spotify" }],
    ["https://jobs.ashbyhq.com/ramp", { vendor: "ashby", slug: "ramp" }],
    ["https://jobs.ashbyhq.com/openai/1234-abcd", { vendor: "ashby", slug: "openai" }],
  ])("%s", (url, expected) => {
    expect(detectBoardFromUrl(url)).toEqual(expected);
  });

  it.each([
    "https://www.linkedin.com/jobs/view/123",
    "https://acme.com/careers?gh_jid=42",
    "https://boards.greenhouse.io/",
    "https://jobs.lever.co/..%2Fetc",
    "javascript:alert(1)",
    "not a url",
  ])("rejects %s", (url) => {
    expect(detectBoardFromUrl(url)).toBeNull();
  });
});

describe("isValidSlug", () => {
  it("only allows simple path segments", () => {
    expect(isValidSlug("acme-inc")).toBe(true);
    expect(isValidSlug("../acme")).toBe(false);
    expect(isValidSlug("acme/other")).toBe(false);
    expect(isValidSlug("")).toBe(false);
  });
});

describe("atsHosts", () => {
  it("lists only the documented API hosts", () => {
    expect(atsHosts().sort()).toEqual(["api.ashbyhq.com", "api.lever.co", "boards-api.greenhouse.io"]);
  });
});

describe("greenhouse.parseList", () => {
  const body = JSON.stringify({
    jobs: [
      {
        id: 7001,
        internal_job_id: 55,
        requisition_id: "REQ-1",
        title: "Senior Application Security Engineer",
        updated_at: "2026-12-10T10:00:00-05:00",
        first_published: "2026-12-01T09:00:00-05:00",
        location: { name: "Remote, United States" },
        absolute_url: "https://job-boards.greenhouse.io/acme/jobs/7001",
        content: "&lt;p&gt;Salary $180,000 - $220,000&lt;/p&gt;",
        company_name: "Acme",
        offices: [{ name: "Remote - US" }],
      },
      { id: 7002, title: "" },
    ],
    meta: { total: 2 },
  });

  it("maps fields and keeps the raw count for completeness checks", () => {
    const result = greenhouse.parseList(body, { slug: "acme", companyName: "ACME (typed)" });
    expect(result.reportedTotal).toBe(2);
    expect(result.rawCount).toBe(2);
    expect(result.companyName).toBe("Acme");
    expect(result.postings).toHaveLength(1);
    expect(result.postings[0]).toMatchObject({
      source: "greenhouse",
      externalId: "acme:7001",
      companyName: "Acme",
      title: "Senior Application Security Engineer",
      locationText: "Remote, United States",
      remoteType: "remote",
      url: "https://job-boards.greenhouse.io/acme/jobs/7001",
      authoritative: true,
    });
    expect(result.postings[0].postedAt?.toISOString()).toBe("2026-12-01T14:00:00.000Z");
  });

  it("builds the documented list URL", () => {
    expect(greenhouse.listUrl("acme")).toBe("https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true");
  });
});

describe("lever.parseList", () => {
  const body = JSON.stringify([
    {
      id: "abc-123",
      text: "Senior Software Engineer",
      categories: { location: "New York, NY", allLocations: ["New York, NY", "Remote"], team: "Platform" },
      country: "us",
      workplaceType: "hybrid",
      description: "<p>Intro</p>",
      lists: [{ text: "Requirements", content: "<li>Go</li>" }],
      additional: "<p>Benefits</p>",
      hostedUrl: "https://jobs.lever.co/acme/abc-123",
      applyUrl: "https://jobs.lever.co/acme/abc-123/apply",
      salaryRange: { min: 150000, max: 200000, currency: "USD", interval: "per-year-salary" },
      createdAt: 1765000000000,
    },
  ]);

  it("maps structured workplace, country, salary and the full description", () => {
    const [posting] = lever.parseList(body, { slug: "acme", companyName: "Acme" }).postings;
    expect(posting).toMatchObject({
      source: "lever",
      externalId: "acme:abc-123",
      companyName: "Acme",
      locationText: "New York, NY; Remote",
      country: "US",
      remoteType: "hybrid",
      compMin: 150000,
      compMax: 200000,
      compCurrency: "USD",
      compInterval: "year",
      applyUrl: "https://jobs.lever.co/acme/abc-123/apply",
    });
    expect(posting.descriptionHtml).toContain("<h3>Requirements</h3>");
    expect(posting.descriptionHtml).toContain("<ul><li>Go</li></ul>");
    expect(posting.descriptionHtml).toContain("Benefits");
  });

  it("treats an error object as an empty board", () => {
    expect(lever.parseList('{"ok":false,"error":"Document not found"}', { slug: "x", companyName: "X" }).postings).toEqual([]);
  });
});

describe("ashby.parseList", () => {
  const body = JSON.stringify({
    jobs: [
      {
        id: "u-1",
        title: "Software Engineer, Security",
        location: "San Francisco, CA",
        secondaryLocations: [{ location: "Remote (US)" }],
        isListed: true,
        isRemote: true,
        workplaceType: "Hybrid",
        descriptionHtml: "<p>Do security</p>",
        publishedAt: "2026-12-05T00:00:00.000Z",
        address: { postalAddress: { addressCountry: "United States" } },
        jobUrl: "https://jobs.ashbyhq.com/ramp/u-1",
        applyUrl: "https://jobs.ashbyhq.com/ramp/u-1/application",
        compensation: {
          compensationTierSummary: "$211K – $291K",
          summaryComponents: [
            { compensationType: "Salary", interval: "1 YEAR", currencyCode: "USD", minValue: 211400, maxValue: 290600 },
            { compensationType: "EquityPercentage", minValue: 0.01, maxValue: 0.02 },
          ],
        },
      },
      { id: "u-2", title: "Hidden role", isListed: false },
    ],
  });

  it("skips unlisted jobs and maps compensation", () => {
    const result = ashby.parseList(body, { slug: "ramp", companyName: "Ramp" });
    expect(result.rawCount).toBe(2);
    expect(result.postings).toHaveLength(1);
    expect(result.postings[0]).toMatchObject({
      externalId: "ramp:u-1",
      remoteType: "hybrid",
      country: "US",
      locationText: "San Francisco, CA; Remote (US)",
      compMin: 211400,
      compMax: 290600,
      compCurrency: "USD",
      compInterval: "year",
    });
  });
});
