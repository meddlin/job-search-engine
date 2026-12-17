// @vitest-environment node
import { describe, expect, it } from "vitest";

import { countryFromCodes, formatPlace, payInterval, subdomainSlug, toNumber } from "./shared";

describe("payInterval", () => {
  it.each([
    ["year", "year"],
    ["per_year", "year"],
    ["Annually", "year"],
    ["month", "month"],
    ["HOUR", "hour"],
    ["two_weeks", "two_weeks"],
    ["week", "week"],
    ["day", "day"],
    [null, null],
  ])("%s -> %s", (input, expected) => {
    expect(payInterval(input)).toBe(expected);
  });
});

describe("countryFromCodes", () => {
  it("prefers US, else a single shared code, else null", () => {
    expect(countryFromCodes(["ca", "US"])).toBe("US");
    expect(countryFromCodes(["NL", "nl", null])).toBe("NL");
    expect(countryFromCodes(["NL", "BG"])).toBeNull();
    expect(countryFromCodes(["", "Netherlands"])).toBeNull();
  });
});

describe("toNumber", () => {
  it("accepts numbers and numeric strings only", () => {
    expect(toNumber(5)).toBe(5);
    expect(toNumber("120000.50")).toBe(120000.5);
    expect(toNumber("120k")).toBeNull();
    expect(toNumber(null)).toBeNull();
  });
});

describe("formatPlace", () => {
  it("drops empty and repeated parts", () => {
    expect(formatPlace(["New York", "New York", "United States"])).toBe("New York, United States");
    expect(formatPlace(["", null])).toBeNull();
  });
});

describe("subdomainSlug", () => {
  it("returns one employer label and refuses vendor hosts and deeper names", () => {
    expect(subdomainSlug(new URL("https://acme.recruitee.com/o/x"), "recruitee.com", ["www"])).toBe("acme");
    expect(subdomainSlug(new URL("https://www.recruitee.com/"), "recruitee.com", ["www"])).toBeNull();
    expect(subdomainSlug(new URL("https://a.b.recruitee.com/"), "recruitee.com")).toBeNull();
    expect(subdomainSlug(new URL("https://recruitee.com/"), "recruitee.com")).toBeNull();
    expect(subdomainSlug(new URL("https://acme.recruitee.com.evil.test/"), "recruitee.com")).toBeNull();
  });
});
