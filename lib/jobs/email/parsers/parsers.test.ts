// @vitest-environment node
import { describe, expect, it } from "vitest";

import { fixture } from "../__fixtures__/gmailMessage";
import { SENDER_RULES } from "../senders";
import { idFromJobUrl, parseGenericAlert } from "./generic";
import { parseJobEmail } from "./index";
import { indeedJobKey, parseIndeedAlert } from "./indeed";
import { linkedInJobId, parseLinkedInAlert } from "./linkedin";
import { parseSalary, splitCompanyLocation } from "./shared";

const rule = (board: string) => SENDER_RULES.find((entry) => entry.board === board)!;

describe("LinkedIn alert parser", () => {
  it("reads every job card from the HTML part", () => {
    const postings = parseLinkedInAlert({ html: fixture("linkedin-alert.html"), text: null });

    expect(postings.map((posting) => posting.externalId)).toEqual(["4012345678", "4012345679", "4012345680"]);
    expect(postings[0]).toMatchObject({
      source: "linkedin_alert",
      title: "Senior Application Security Engineer",
      companyName: "Northwind Security",
      locationText: "United States (Remote)",
      remoteType: "remote",
      compMin: 170000,
      compMax: 210000,
      compInterval: "year",
      url: "https://www.linkedin.com/jobs/view/4012345678/",
      authoritative: false,
    });
    expect(postings[1]).toMatchObject({
      title: "Staff Software Engineer, Platform",
      companyName: "Contoso Labs",
      locationText: "New York, NY (Hybrid)",
      remoteType: "hybrid",
    });
    expect(postings[2]).toMatchObject({
      title: "Product Security Engineer",
      companyName: "Fabrikam",
      locationText: "Austin, TX",
      remoteType: "unknown",
    });
  });

  it("reads the text part on its own", () => {
    const postings = parseLinkedInAlert({ html: null, text: fixture("linkedin-alert.txt") });

    expect(postings).toHaveLength(3);
    expect(postings[0]).toMatchObject({
      externalId: "4012345678",
      title: "Senior Application Security Engineer",
      companyName: "Northwind Security",
      locationText: "United States (Remote)",
    });
  });

  it("merges HTML and text parts without duplicates", () => {
    const postings = parseLinkedInAlert({ html: fixture("linkedin-alert.html"), text: fixture("linkedin-alert.txt") });
    expect(postings).toHaveLength(3);
  });

  it("never builds URLs from anything but the numeric job id", () => {
    expect(linkedInJobId("https://www.linkedin.com/comm/jobs/view/123456/?trackingId=x")).toBe("123456");
    expect(linkedInJobId("https://evil.example/jobs/view/123")).toBeNull();
  });

  it("returns [] for HTML without job links", () => {
    expect(parseLinkedInAlert({ html: "<p>Hello <b>there</p>", text: "nothing here" })).toEqual([]);
  });
});

describe("Indeed alert parser", () => {
  it("extracts job keys, companies, locations and pay", () => {
    const postings = parseIndeedAlert({ html: fixture("indeed-alert.html"), text: null });
    const byTitle = Object.fromEntries(postings.map((posting) => [posting.title, posting]));

    expect(Object.keys(byTitle).sort()).toEqual([
      "Application Security Engineer",
      "Lead DevSecOps Engineer",
      "Senior Software Engineer - Backend",
    ]);
    expect(byTitle["Senior Software Engineer - Backend"]).toMatchObject({
      source: "indeed_alert",
      externalId: "1a2b3c4d5e6f7a8b",
      companyName: "Tailspin Toys",
      locationText: "Remote",
      remoteType: "remote",
      compMin: 160000,
      compMax: 190000,
      url: "https://www.indeed.com/viewjob?jk=1a2b3c4d5e6f7a8b",
    });
    expect(byTitle["Lead DevSecOps Engineer"]).toMatchObject({
      externalId: "9f8e7d6c5b4a3210",
      companyName: "Litware Inc",
      locationText: "Hybrid work in Denver, CO 80202",
      remoteType: "hybrid",
      compMin: 75,
      compMax: 90,
      compInterval: "hour",
    });
  });

  it("keeps sponsored links (no job key) as raw links with a hashed id", () => {
    const sponsored = parseIndeedAlert({ html: fixture("indeed-alert.html"), text: null }).find(
      (posting) => posting.title === "Application Security Engineer",
    )!;
    expect(sponsored.externalId).toMatch(/^[0-9a-f]{32}$/);
    expect(sponsored.url).toContain("indeed.com/pagead/clk");
    expect(sponsored).toMatchObject({ companyName: "Wide World Importers", locationText: "Seattle, WA" });
  });

  it("reads jk from organic links only", () => {
    expect(indeedJobKey("https://www.indeed.com/rc/clk?jk=abcdef0123456789&from=ja")).toBe("abcdef0123456789");
    expect(indeedJobKey("https://www.indeed.com/pagead/clk?mo=r")).toBeNull();
  });
});

describe("generic alert parser", () => {
  it("parses a Dice-like alert", () => {
    const postings = parseGenericAlert({ html: fixture("dice-alert.html"), text: null, rule: rule("dice") });

    expect(postings).toHaveLength(2);
    expect(postings[0]).toMatchObject({
      source: "email_alert",
      externalId: "dice:7c1e2f3a-1111-4a2b-9c3d-123456789abc",
      title: "Senior Application Security Engineer",
      companyName: "Adventure Works",
      locationText: "Remote",
    });
    expect(postings[1]).toMatchObject({
      title: "Sr. Software Engineer (Java)",
      companyName: "Proseware",
      locationText: "Charlotte, NC",
    });
  });

  it("finds nothing in an email whose links don't match the board's job links", () => {
    expect(parseGenericAlert({ html: fixture("builtin-unusual.html"), text: null, rule: rule("builtin") })).toEqual([]);
  });

  it("uses the sender name as the company for Workday employer alerts", () => {
    const html = `<p><a href="https://contoso.wd5.myworkdayjobs.com/External/job/Austin-TX/Senior-Security-Engineer_R12345">Senior Security Engineer</a></p><p>Austin, TX</p>`;
    const [posting] = parseGenericAlert({ html, text: null, rule: rule("workday"), senderName: "Contoso Careers" });
    expect(posting).toMatchObject({ companyName: "Contoso Careers", externalId: "workday:Senior-Security-Engineer_R12345" });
  });

  it("derives ids from common URL shapes", () => {
    expect(idFromJobUrl("https://www.glassdoor.com/partner/jobListing.htm?jobListingId=1009876543")).toBe("1009876543");
    expect(idFromJobUrl("https://builtin.com/job/senior-engineer/4567890")).toBe("4567890");
    expect(idFromJobUrl("not a url")).toBeNull();
  });
});

describe("shared helpers", () => {
  it("splits company and location", () => {
    expect(splitCompanyLocation("Acme · Remote (US)")).toEqual({ company: "Acme", location: "Remote (US)" });
    expect(splitCompanyLocation("Acme")).toBeNull();
  });

  it("parses salary ranges", () => {
    expect(parseSalary("$150K - $200K")).toEqual({ min: 150000, max: 200000, currency: "USD", interval: "year" });
    expect(parseSalary("$150,000 - $200,000 a year")).toMatchObject({ min: 150000, max: 200000, interval: "year" });
    expect(parseSalary("$75 - $90 an hour")).toMatchObject({ min: 75, max: 90, interval: "hour" });
    expect(parseSalary("no pay listed")).toBeNull();
  });

  it("dispatches by the sender rule and never throws", () => {
    expect(parseJobEmail({ html: "<<<>>>", text: null, rule: rule("linkedin") })).toEqual([]);
    expect(parseJobEmail({ html: fixture("dice-alert.html"), text: null, rule: rule("dice") })).toHaveLength(2);
  });
});
