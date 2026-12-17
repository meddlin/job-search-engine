// @vitest-environment node
import { describe, expect, it } from "vitest";

import { buildGmailQuery, domainMatches, findSenderRule, senderDomains } from "./senders";

describe("sender rules", () => {
  it("matches domains and their subdomains only", () => {
    expect(domainMatches("jobalert.indeed.com", "indeed.com")).toBe(true);
    expect(domainMatches("indeed.com", "indeed.com")).toBe(true);
    expect(domainMatches("notindeed.com", "indeed.com")).toBe(false);
    expect(domainMatches("indeed.com.evil.example", "indeed.com")).toBe(false);
  });

  it("finds the rule for a sender domain", () => {
    expect(findSenderRule("linkedin.com")?.board).toBe("linkedin");
    expect(findSenderRule("match.indeed.com")?.board).toBe("indeed");
    expect(findSenderRule("acme.myworkday.com")?.board).toBe("workday");
    expect(findSenderRule("example.com")).toBeNull();
    expect(findSenderRule(null)).toBeNull();
  });

  it("builds the default Gmail query from sender domains", () => {
    const query = buildGmailQuery(3, "");
    expect(query).toMatch(/^from:\(linkedin\.com OR indeed\.com OR /);
    expect(query.endsWith(" newer_than:3d")).toBe(true);
    for (const domain of senderDomains()) expect(query).toContain(domain);
  });

  it("lets GMAIL_QUERY replace the sender part", () => {
    expect(buildGmailQuery(14, "label:job-alerts")).toBe("label:job-alerts newer_than:14d");
    expect(buildGmailQuery(0.4, "label:x")).toBe("label:x newer_than:1d");
  });
});
