// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { personio } from "./personio";

const body = readFileSync(new URL("./__fixtures__/personio.xml", import.meta.url), "utf8");

describe("personio", () => {
  const result = personio.parseList(body, { slug: "acme", companyName: "Acme" });

  it("parses positions and skips ones without an id", () => {
    expect(result.rawCount).toBe(3);
    expect(result.postings.map((posting) => posting.externalId)).toEqual(["acme:900001", "acme:900002"]);
  });

  it("joins offices, builds the description from sections and reads offset dates without a colon", () => {
    const [posting] = result.postings;
    expect(posting).toMatchObject({
      source: "personio",
      title: "Senior Backend Engineer (d/f/m)",
      locationText: "Munich; Berlin",
      remoteType: "unknown",
      url: "https://acme.jobs.personio.de/job/900001",
      raw: { subcompany: "Acme GmbH & Co. KG", seniority: "experienced" },
    });
    expect(posting.descriptionHtml).toBe(
      "<h3>Your mission</h3>\n<p>Scale the <b>payroll</b> engine.</p>\n<h3>Your profile</h3>\n<ul><li>Kotlin</li></ul>",
    );
    expect(posting.postedAt?.toISOString()).toBe("2026-12-03T08:48:46.000Z");
  });

  it("detects remote from the office name and builds a job link when applyUrl is missing", () => {
    expect(result.postings[1]).toMatchObject({
      remoteType: "remote",
      descriptionHtml: null,
      url: "https://acme.jobs.personio.de/job/900002",
    });
    expect(result.postings[1].postedAt?.toISOString()).toBe("2026-12-01T08:00:00.000Z");
  });

  it("uses the documented feed on .de and accepts .com links", () => {
    expect(personio.listUrl("acme")).toBe("https://acme.jobs.personio.de/xml");
    expect(personio.slugFromUrl(new URL("https://acme.jobs.personio.com/job/1"))).toBe("acme");
  });
});
