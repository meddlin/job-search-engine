// @vitest-environment node
import { describe, expect, it } from "vitest";

import { formatResumeDate, isAfter, isResumeDate, normalizeResumeDate, splitDateRange } from "./dates";

const NOW = new Date("2026-12-17T00:00:00Z");
const parse = (value: string) => normalizeResumeDate(value, NOW);

describe("normalizeResumeDate", () => {
  it.each([
    ["2019", "2019"],
    ["Jan 2019", "2019-01"],
    ["January 2019", "2019-01"],
    ["Sept. 2019", "2019-09"],
    ["sep, 2019", "2019-09"],
    ["01/2019", "2019-01"],
    ["1-2019", "2019-01"],
    ["2019-03", "2019-03"],
    ["2019/3", "2019-03"],
    ["2019-03-15", "2019-03"],
    ["13/03/2019", "2019-03"],
    ["03/13/2019", "2019-03"],
    ["05/05/2019", "2019-05"],
  ])("reads %s as %s", (input, expected) => {
    expect(parse(input)).toMatchObject({ kind: "date", value: expected });
  });

  it("never adds precision the resume didn't give", () => {
    expect(parse("2019")).toEqual({ kind: "date", value: "2019" });
    expect(parse("Summer 2019")).toMatchObject({ kind: "date", value: "2019", note: expect.stringContaining("year only") });
    expect(parse("Q3 2019")).toMatchObject({ kind: "date", value: "2019" });
    // Month/day order is ambiguous, so only the year is kept.
    expect(parse("03/04/2019")).toMatchObject({ kind: "date", value: "2019", note: expect.stringContaining("month/day") });
  });

  it("flags two-digit years it had to interpret", () => {
    expect(parse("Jan '19")).toMatchObject({ kind: "date", value: "2019-01", note: expect.stringContaining("'19") });
    expect(parse("'98")).toMatchObject({ kind: "date", value: "1998" });
    expect(parse("01/19")).toMatchObject({ kind: "date", value: "2019-01" });
  });

  it("recognizes current roles and empty values", () => {
    for (const value of ["Present", "current", "Now", "to date", "Ongoing."]) expect(parse(value)).toEqual({ kind: "present" });
    expect(parse("")).toEqual({ kind: "empty" });
    expect(normalizeResumeDate(null, NOW)).toEqual({ kind: "empty" });
  });

  it("refuses what it can't read instead of guessing", () => {
    expect(parse("Jan 19")).toMatchObject({ kind: "invalid" });
    expect(parse("sometime in 2019")).toMatchObject({ kind: "invalid" });
    expect(parse("13/2019")).toMatchObject({ kind: "invalid", reason: expect.stringContaining("month") });
    expect(parse("2031")).toMatchObject({ kind: "invalid", reason: expect.stringContaining("out of range") });
    expect(parse("Smarch 2019")).toMatchObject({ kind: "invalid" });
  });
});

describe("date helpers", () => {
  it("splits ranges the model left in one field", () => {
    expect(splitDateRange("Jan 2019 – Present")).toEqual(["Jan 2019", "Present"]);
    expect(splitDateRange("2017-2019")).toEqual(["2017", "2019"]);
    expect(splitDateRange("06/2017 to 12/2020")).toEqual(["06/2017", "12/2020"]);
    expect(splitDateRange("2019-01 - 2020-03")).toEqual(["2019-01", "2020-03"]);
    expect(splitDateRange("2019-01")).toBeNull();
  });

  it("validates stored values", () => {
    expect(isResumeDate("2019")).toBe(true);
    expect(isResumeDate("2019-12")).toBe(true);
    expect(isResumeDate("2019-13")).toBe(false);
    expect(isResumeDate("2019-1")).toBe(false);
  });

  it("orders dates at the precision they have", () => {
    expect(isAfter("2020", "2019")).toBe(true);
    expect(isAfter("2019-05", "2019-03")).toBe(true);
    expect(isAfter("2019", "2019-03")).toBe(false);
    expect(isAfter("2019-03", "2019-03")).toBe(false);
  });

  it("formats dates for display", () => {
    expect(formatResumeDate("2019-03")).toBe("Mar 2019");
    expect(formatResumeDate("2019")).toBe("2019");
    expect(formatResumeDate(null)).toBe("Present");
  });
});
