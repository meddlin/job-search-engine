// @vitest-environment node
import { describe, expect, it } from "vitest";

import { GMAIL_DMARC_FAIL, GMAIL_DMARC_PASS, metadataMessage } from "./__fixtures__/gmailMessage";
import { checkDmarc, classifyMessage, dmarcRequired } from "./classify";
import { readMetadata } from "./mime";

const meta = (from: string, subject: string, authenticationResults?: string) =>
  readMetadata(metadataMessage({ id: "x", from, subject, authenticationResults }));

describe("classifyMessage", () => {
  it("recognizes LinkedIn job-alert senders regardless of subject", () => {
    const result = classifyMessage(meta("LinkedIn Job Alerts <jobalerts-noreply@linkedin.com>", "application security engineer: Northwind"));
    expect(result).toMatchObject({ status: "job_alert", sourceKey: "linkedin_alert" });
    expect(result.rule?.board).toBe("linkedin");
  });

  it("ignores LinkedIn emails that aren't job alerts", () => {
    expect(classifyMessage(meta("LinkedIn <messages-noreply@linkedin.com>", "Pat sent you a message")).status).toBe("not_job");
    expect(classifyMessage(meta("LinkedIn <notifications-noreply@linkedin.com>", "You appeared in 9 searches")).status).toBe("not_job");
  });

  it("never treats updates about your own applications as new leads", () => {
    const result = classifyMessage(meta("LinkedIn <jobs-noreply@linkedin.com>", "Your application was viewed by Contoso"));
    expect(result).toMatchObject({ status: "application_update", sourceKey: "ignored" });
  });

  it("recognizes Indeed alert subdomains and generic boards by subject", () => {
    expect(classifyMessage(meta("Indeed <donotreply@jobalert.indeed.com>", "Top picks")).sourceKey).toBe("indeed_alert");
    expect(classifyMessage(meta("Dice <alerts@dice.com>", "5 new jobs for application security")).status).toBe("job_alert");
    expect(classifyMessage(meta("Dice <news@dice.com>", "Our quarterly newsletter")).status).toBe("not_job");
  });

  it("ignores unknown senders", () => {
    expect(classifyMessage(meta("Friend <friend@example.com>", "jobs!")).status).toBe("unknown_sender");
  });
});

describe("checkDmarc", () => {
  it("passes Gmail's own dmarc=pass for the board's domain", () => {
    expect(checkDmarc([GMAIL_DMARC_PASS("linkedin.com")], ["linkedin.com"]).pass).toBe(true);
  });

  it("accepts a subdomain of the board's domain", () => {
    expect(checkDmarc([GMAIL_DMARC_PASS("jobalert.indeed.com")], ["indeed.com"]).pass).toBe(true);
  });

  it("rejects spoofed mail", () => {
    const result = checkDmarc([GMAIL_DMARC_FAIL("linkedin.com")], ["linkedin.com"]);
    expect(result).toEqual({ pass: false, reason: "dmarc=fail" });
  });

  it("rejects a pass for some other domain", () => {
    expect(checkDmarc([GMAIL_DMARC_PASS("linkedin.com.evil.example")], ["linkedin.com"]).pass).toBe(false);
  });

  it("only trusts the topmost header and only from mx.google.com", () => {
    expect(checkDmarc([], ["linkedin.com"]).pass).toBe(false);
    const forged = GMAIL_DMARC_PASS("linkedin.com").replace("mx.google.com", "mx.attacker.example");
    expect(checkDmarc([forged], ["linkedin.com"]).pass).toBe(false);
    expect(checkDmarc([GMAIL_DMARC_FAIL("linkedin.com"), GMAIL_DMARC_PASS("linkedin.com")], ["linkedin.com"]).pass).toBe(false);
  });

  it("is required unless explicitly disabled", () => {
    expect(dmarcRequired({})).toBe(true);
    expect(dmarcRequired({ GMAIL_REQUIRE_DMARC: "0" })).toBe(false);
  });
});
