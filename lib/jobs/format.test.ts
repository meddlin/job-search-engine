// @vitest-environment node
import { describe, expect, it } from "vitest";

import { formatAge, formatSalary, groupPostings, sourceLabel } from "./format";

describe("formatSalary", () => {
  it("formats ranges compactly", () => {
    expect(formatSalary({ compMin: 139200, compMax: 235200, compCurrency: "USD", compInterval: "year" })).toBe("$139.2k–$235.2k");
    expect(formatSalary({ compMin: 85, compMax: 95, compCurrency: "USD", compInterval: "hour" })).toBe("$85–$95/hr");
    expect(formatSalary({ compMin: null, compMax: 200000, compCurrency: "EUR", compInterval: "year" })).toBe("EUR 200k");
    expect(formatSalary({ compMin: null, compMax: null, compCurrency: null, compInterval: null })).toBeNull();
  });
});

describe("formatAge", () => {
  const now = new Date("2026-12-17T12:00:00Z");
  it("uses the largest sensible unit", () => {
    expect(formatAge("2026-12-17T11:30:00Z", now)).toBe("30m");
    expect(formatAge("2026-12-16T12:00:00Z", now)).toBe("24h");
    expect(formatAge("2026-12-10T12:00:00Z", now)).toBe("7d");
    expect(formatAge(null, now)).toBe("");
  });
});

describe("sourceLabel", () => {
  it("labels known sources", () => {
    expect(sourceLabel("linkedin_alert")).toBe("LinkedIn alert");
    expect(sourceLabel("greenhouse")).toBe("Greenhouse");
    expect(sourceLabel("some_new_source")).toBe("some new source");
  });
});

describe("groupPostings", () => {
  it("groups the same role at the same company and keeps order", () => {
    const groups = groupPostings([
      { id: 1, companyName: "Palantir", normTitle: "senior identity security engineer" },
      { id: 2, companyName: "GitLab", normTitle: "senior back end engineer" },
      { id: 3, companyName: "palantir", normTitle: "senior identity security engineer" },
    ]);
    expect(groups.map((group) => group.items.map((item) => item.id))).toEqual([[1, 3], [2]]);
    expect(groups[0].primary.id).toBe(1);
  });

  it("never groups postings without a company", () => {
    const groups = groupPostings([
      { id: 1, companyName: "", normTitle: "senior software engineer" },
      { id: 2, companyName: " ", normTitle: "senior software engineer" },
    ]);
    expect(groups).toHaveLength(2);
  });
});
