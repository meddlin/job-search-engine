// @vitest-environment node
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { DEFAULT_RULES, loadRules, parseRules } from "./rules";

describe("tailoring rules", () => {
  it("loads the committed config file", async () => {
    const { rules, warning } = await loadRules(join(process.cwd(), "config", "tailor-rules.json"));
    expect(warning).toBeNull();
    expect(rules.verbInflation.length).toBeGreaterThan(0);
    expect(rules.scopePhrases).toContain("org-wide");
  });

  it("falls back to the defaults on a missing or invalid file, never switching a check off", async () => {
    const dir = await mkdtemp(join(tmpdir(), "rules-"));
    try {
      expect((await loadRules(join(dir, "missing.json"))).rules).toBe(DEFAULT_RULES);
      await writeFile(join(dir, "bad.json"), JSON.stringify({ minSimilarity: 0.01, verbInflation: [], scopePhrases: [] }));
      const loaded = await loadRules(join(dir, "bad.json"));
      expect(loaded.rules).toBe(DEFAULT_RULES);
      expect(loaded.warning).toMatch(/invalid/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("normalizes terms", () => {
    expect(parseRules({ minSimilarity: 0.5, verbInflation: [{ from: [" Used "], to: ["BUILT", 3] }], scopePhrases: ["Team  of"] }, "x")).toEqual({
      minSimilarity: 0.5,
      verbInflation: [{ from: ["used"], to: ["built"] }],
      scopePhrases: ["team of"],
      source: "x",
    });
  });
});
