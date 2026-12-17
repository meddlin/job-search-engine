// @vitest-environment node
import { describe, expect, it } from "vitest";

import { mergePostingFields, postingContentHash, toPostingFields, type PostingFields } from "./store";
import type { NormalizedPosting } from "./types";

function normalized(overrides: Partial<NormalizedPosting> = {}): NormalizedPosting {
  return {
    source: "greenhouse",
    externalId: "acme:1",
    companyName: "Acme, Inc.",
    title: "Sr. AppSec Engineer",
    locationText: "Remote, United States",
    country: null,
    remoteType: "remote",
    compMin: null,
    compMax: null,
    compCurrency: null,
    compInterval: null,
    descriptionHtml: '<p onclick="x()">Pay $180,000 - $220,000</p><script>bad()</script>',
    url: "https://job-boards.greenhouse.io/acme/jobs/1?gh_src=abc&utm_source=x",
    applyUrl: "javascript:alert(1)",
    postedAt: null,
    authoritative: true,
    ...overrides,
  };
}

describe("toPostingFields", () => {
  it("normalizes keys, sanitizes HTML, cleans URLs and reads salary from the text", () => {
    const fields = toPostingFields(normalized());
    expect(fields).toMatchObject({
      companyName: "Acme, Inc.",
      normCompany: "acme",
      normTitle: "senior application security engineer",
      country: "US",
      compMin: 180000,
      compMax: 220000,
      compCurrency: "USD",
      compInterval: "year",
      url: "https://job-boards.greenhouse.io/acme/jobs/1",
      applyUrl: null,
    });
    expect(fields.descriptionHtml).toBe("<p>Pay $180,000 - $220,000</p>");
    expect(fields.descriptionText).toBe("Pay $180,000 - $220,000");
  });

  it("prefers structured compensation over text", () => {
    const fields = toPostingFields(normalized({ compMin: 1, compMax: 2, compCurrency: "EUR", compInterval: "year" }));
    expect(fields).toMatchObject({ compMin: 1, compMax: 2, compCurrency: "EUR" });
  });
});

describe("mergePostingFields", () => {
  const existing: PostingFields = toPostingFields(
    normalized({ source: "linkedin_alert", descriptionHtml: null, remoteType: "unknown", locationText: "United States" }),
  );

  it("lets authoritative (ATS) data overwrite", () => {
    const incoming = toPostingFields(normalized({ locationText: "Remote, US", remoteType: "remote" }));
    const changes = mergePostingFields(existing, incoming, true);
    expect(changes).toMatchObject({ locationText: "Remote, US", remoteType: "remote" });
    expect(changes.descriptionHtml).toContain("Pay");
  });

  it("only fills gaps from email alerts", () => {
    const ats = toPostingFields(normalized());
    const alert = toPostingFields(
      normalized({ source: "linkedin_alert", title: "AppSec Engineer (email)", locationText: "Somewhere else", descriptionHtml: null }),
    );
    expect(mergePostingFields(ats, alert, false)).toEqual({});
    const sparse = { ...ats, locationText: null };
    expect(mergePostingFields(sparse, alert, false)).toEqual({ locationText: "Somewhere else" });
  });

  it("never replaces a known value with an empty one", () => {
    const incoming = { ...toPostingFields(normalized()), locationText: null, remoteType: "unknown" };
    const changes = mergePostingFields(toPostingFields(normalized()), incoming, true);
    expect(changes).toEqual({});
  });
});

describe("postingContentHash", () => {
  it("changes when meaningful content changes", () => {
    const fields = toPostingFields(normalized());
    expect(postingContentHash(fields)).toBe(postingContentHash({ ...fields, url: "https://other" }));
    expect(postingContentHash(fields)).not.toBe(postingContentHash({ ...fields, title: "Other" }));
  });
});
