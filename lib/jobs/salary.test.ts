// @vitest-environment node
import { describe, expect, it } from "vitest";

import { extractSalaryFromText } from "./salary";

describe("extractSalaryFromText", () => {
  it.each([
    ["The base salary range is $180,000 - $220,000 USD.", { min: 180000, max: 220000, interval: "year" }],
    ["Pay: $150K–$190K", { min: 150000, max: 190000, interval: "year" }],
    ["Compensation $150-190k depending on level", { min: 150000, max: 190000, interval: "year" }],
    ["USD 85 to 95 per hour", { min: 85, max: 95, interval: "hour" }],
    ["$139,200—$235,200 USD", { min: 139200, max: 235200, interval: "year" }],
  ])("%s", (text, expected) => {
    expect(extractSalaryFromText(text)).toMatchObject({ ...expected, currency: "USD" });
  });

  it.each([
    "We raised $50M - $60M in funding",
    "Serve 1 - 2 million users",
    "No salary listed",
    "$5 - $10 gift card",
  ])("ignores non-salary numbers: %s", (text) => {
    expect(extractSalaryFromText(text)).toBeNull();
  });
});
