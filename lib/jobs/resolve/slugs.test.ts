// @vitest-environment node
import { describe, expect, it } from "vitest";

import { slugCandidates } from "./slugs";

describe("slugCandidates", () => {
  it.each([
    ["Stripe, Inc.", ["stripe", "stripeinc", "stripe-inc"]],
    ["GitLab", ["gitlab"]],
    ["The Trade Desk", ["tradedesk", "trade-desk", "thetradedesk", "trade", "the-trade-desk"]],
    ["Johnson & Johnson", ["johnsonandjohnson", "johnson-and-johnson", "johnsonjohnson", "johnson"]],
    ["Zürich Insurance Group", ["zurichinsurancegroup", "zurich-insurance-group", "zurich"]],
  ])("%s -> %j", (name, expected) => {
    expect(slugCandidates(name, 10)).toEqual(expected);
  });

  it("puts the most likely name first and respects the limit", () => {
    expect(slugCandidates("The Trade Desk", 2)).toEqual(["tradedesk", "trade-desk"]);
  });

  it("returns nothing for names with no usable words", () => {
    expect(slugCandidates("Inc.")).toEqual([]);
    expect(slugCandidates("!!!")).toEqual([]);
    expect(slugCandidates("")).toEqual([]);
  });

  it("only produces valid path segments", () => {
    for (const slug of slugCandidates("A/B Testing Co. ../etc", 10)) {
      expect(slug).toMatch(/^[a-z0-9][a-z0-9-]*$/);
    }
  });
});
