// @vitest-environment node
import { describe, expect, it } from "vitest";

import {
  contentHash,
  decodeEntityEscapedHtml,
  detectCountry,
  detectRemoteType,
  htmlToText,
  normalizeCompany,
  normalizeTitle,
  safeHttpUrl,
  sanitizeDescriptionHtml,
  stripTrackingParams,
} from "./normalize";

describe("normalizeTitle", () => {
  it.each([
    ["Sr. AppSec Engineer (R12345)", "senior application security engineer"],
    ["Senior Software Engineer, Backend", "senior software engineer back end"],
    ["Staff SWE - Platform", "staff software engineer platform"],
    ["Software Engineer III (Req #4521)", "software engineer iii"],
    ["Full-Stack Developer, C++ / C#", "full stack developer c++ c#"],
    ["Product Security Engineer & Researcher", "product security engineer and researcher"],
  ])("%s -> %s", (input, expected) => {
    expect(normalizeTitle(input)).toBe(expected);
  });
});

describe("normalizeCompany", () => {
  it("drops punctuation and legal suffixes", () => {
    expect(normalizeCompany("Acme, Inc.")).toBe("acme");
    expect(normalizeCompany("The Trade Desk")).toBe("trade desk");
    expect(normalizeCompany("Smith & Sons LLC")).toBe("smith and sons");
  });
});

describe("detectRemoteType", () => {
  it.each([
    ["Remote, United States", "remote"],
    ["New York, NY (Hybrid)", "hybrid"],
    ["Remote or hybrid - Seattle", "hybrid"],
    ["Austin, TX - Onsite", "onsite"],
    ["This role is not remote", "onsite"],
    ["San Francisco, CA", "unknown"],
    ["", "unknown"],
  ])("%s -> %s", (input, expected) => {
    expect(detectRemoteType(input)).toBe(expected);
  });
});

describe("detectCountry", () => {
  it.each([
    ["Remote, United States", "US"],
    ["Remote - US", "US"],
    ["New York, NY", "US"],
    ["Denver, CO", "US"],
    ["Washington, D.C.", "US"],
    ["U.S. (Remote)", "US"],
    ["Remote, Canada; Remote, United States", "US"],
    ["London, UK", "NON_US"],
    ["Toronto, ON, Canada", "NON_US"],
    ["Bengaluru", "NON_US"],
    ["Remote - Latin America", "NON_US"],
    ["New Mexico", "US"],
    ["Anywhere", null],
    [null, null],
  ])("%s -> %s", (input, expected) => {
    expect(detectCountry(input)).toBe(expected);
  });
});

describe("stripTrackingParams", () => {
  it("removes tracking parameters but keeps identifiers", () => {
    expect(
      stripTrackingParams("https://www.indeed.com/viewjob?jk=abc123&utm_source=email&from=jobalert"),
    ).toBe("https://www.indeed.com/viewjob?jk=abc123");
    expect(
      stripTrackingParams("https://www.linkedin.com/jobs/view/123/?trackingId=x&refId=y#section"),
    ).toBe("https://www.linkedin.com/jobs/view/123/");
    expect(stripTrackingParams("https://acme.com/careers?gh_jid=42&gh_src=abc")).toBe(
      "https://acme.com/careers?gh_jid=42",
    );
  });

  it("returns unparseable input unchanged", () => {
    expect(stripTrackingParams("not a url")).toBe("not a url");
  });
});

describe("safeHttpUrl", () => {
  it("only allows http and https", () => {
    expect(safeHttpUrl("https://example.com/a")).toBe("https://example.com/a");
    expect(safeHttpUrl("javascript:alert(1)")).toBeNull();
    expect(safeHttpUrl("data:text/html,hi")).toBeNull();
    expect(safeHttpUrl(null)).toBeNull();
  });
});

describe("sanitizeDescriptionHtml", () => {
  it("removes scripts, handlers, styles, images and unsafe links", () => {
    const dirty = `
      <h1>About</h1>
      <p onclick="steal()">We <strong>build</strong> things.<img src="x" onerror="alert(1)"></p>
      <script>alert(1)</script><style>p{}</style>
      <iframe src="https://evil.test"></iframe>
      <a href="javascript:alert(1)">bad</a>
      <a href="https://acme.com/benefits">benefits</a>`;
    const clean = sanitizeDescriptionHtml(dirty)!;
    expect(clean).not.toMatch(/script|onclick|onerror|<img|<iframe|<style|javascript:/i);
    expect(clean).toContain("<h3>About</h3>");
    expect(clean).toContain("<strong>build</strong>");
    expect(clean).toContain('href="https://acme.com/benefits"');
    expect(clean).toContain('rel="noopener noreferrer nofollow"');
  });

  it("decodes Greenhouse's entity-escaped HTML before sanitizing", () => {
    const escaped = "&lt;div&gt;&lt;p&gt;Hello &amp;amp; welcome&lt;/p&gt;&lt;script&gt;x()&lt;/script&gt;&lt;/div&gt;";
    expect(decodeEntityEscapedHtml(escaped)).toContain("<p>Hello &amp; welcome</p>");
    const clean = sanitizeDescriptionHtml(escaped)!;
    expect(clean).toContain("<p>Hello &amp; welcome</p>");
    expect(clean).not.toContain("script");
  });

  it("returns null for empty input", () => {
    expect(sanitizeDescriptionHtml("")).toBeNull();
    expect(sanitizeDescriptionHtml("<script>x</script>")).toBeNull();
  });
});

describe("htmlToText", () => {
  it("keeps block boundaries as line breaks", () => {
    expect(htmlToText("<p>One</p><ul><li>Two</li><li>Three</li></ul>")).toBe("One\nTwo\nThree");
  });
});

describe("contentHash", () => {
  it("is stable and treats null and empty the same", () => {
    expect(contentHash("a", null, 1)).toBe(contentHash("a", "", 1));
    expect(contentHash("a", "b")).not.toBe(contentHash("ab"));
  });
});
