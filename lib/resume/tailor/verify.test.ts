// @vitest-environment node
import { describe, expect, it } from "vitest";

import { makeContext } from "./__fixtures__/bank";
import { DEFAULT_RULES } from "./rules";
import { groundedSimilarity, hasPhrase, inferOperation, novelQuantities, quantities, termTokens, verifyBullet, words, type CandidateBullet } from "./verify";

const context = makeContext();

function check(candidate: Partial<CandidateBullet> & { text: string }) {
  return verifyBullet({ roleId: 10, sourceBulletIds: [101], operation: "reword", ...candidate }, context);
}

function rules(result: ReturnType<typeof verifyBullet>) {
  return result.violations.map((violation) => violation.rule);
}

describe("verifyBullet", () => {
  it("passes a faithful reword of one source bullet", () => {
    const result = check({ text: "Integrated Semgrep SAST scanning into GitLab CI across 40 services, cutting security review time by 30%" });
    expect(result.violations).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.similarity).toBeGreaterThan(0.8);
  });

  it("passes the source text verbatim", () => {
    const result = check({ text: "Integrated Semgrep SAST scanning into GitLab CI for 40 services, cutting security review time by 30%", operation: "verbatim" });
    expect(result.ok).toBe(true);
    expect(result.similarity).toBe(1);
  });

  describe("citations", () => {
    it("fails a bullet with no citation", () => {
      const result = check({ text: "Integrated Semgrep SAST scanning", sourceBulletIds: [] });
      expect(result.ok).toBe(false);
      expect(rules(result)).toContain("citation");
    });

    it("fails a citation that doesn't exist", () => {
      const result = check({ text: "Integrated Semgrep SAST scanning", sourceBulletIds: [999] });
      expect(result.violations[0]).toMatchObject({ rule: "citation", terms: ["999"] });
      expect(result.violations[0].message).toMatch(/doesn't exist/);
    });

    it("fails a citation of a draft or retired bullet", () => {
      expect(check({ text: "A draft bullet that is not approved yet", sourceBulletIds: [401] }).violations[0].message).toMatch(/isn't approved/);
      expect(check({ text: "A retired bullet about Java", sourceBulletIds: [402] }).violations[0].message).toMatch(/retired/);
    });

    it("fails a cross-role citation: a bullet can't move to another role", () => {
      // Bullet 203 belongs to role 20; this bullet is rendered under role 10.
      const result = check({ text: "Ran quarterly penetration tests with Burp Suite", sourceBulletIds: [203], operation: "verbatim" });
      expect(result.ok).toBe(false);
      expect(result.violations).toContainEqual(expect.objectContaining({ rule: "citation", terms: ["203"] }));
      expect(result.violations[0].message).toMatch(/another role/);
    });

    it("fails a merge across roles even when one source is in the role", () => {
      const result = check({ text: "Integrated Semgrep SAST into CI and ran penetration tests with Burp Suite", sourceBulletIds: [101, 203], operation: "merge" });
      expect(result.ok).toBe(false);
      expect(rules(result)).toContain("citation");
    });

    it("fails more than two sources and duplicate citations", () => {
      expect(rules(check({ text: "x y z", sourceBulletIds: [101, 102, 103], operation: "merge" }))).toContain("citation");
      expect(check({ text: "Integrated Semgrep", sourceBulletIds: [101, 101], operation: "merge" }).violations.some((v) => /cited twice/.test(v.message))).toBe(true);
    });

    it("passes a merge of two bullets of the same role", () => {
      const result = check({
        text: "Integrated Semgrep SAST scanning into GitLab CI for 40 services and reviewed pull requests for OAuth and OIDC changes",
        sourceBulletIds: [101, 105],
        operation: "merge",
      });
      expect(result.violations).toEqual([]);
    });
  });

  describe("operation", () => {
    it("fails a merge that cites one bullet, and a reword that cites two", () => {
      expect(rules(check({ text: "Integrated Semgrep SAST scanning", operation: "merge" }))).toContain("operation");
      expect(rules(check({ text: "Integrated Semgrep SAST scanning", sourceBulletIds: [101, 105], operation: "reword" }))).toContain("operation");
    });

    it("fails text marked verbatim that isn't", () => {
      expect(rules(check({ text: "Integrated Semgrep SAST scanning into GitLab CI for 40 services", operation: "verbatim" }))).toContain("operation");
    });
  });

  describe("numbers", () => {
    it("catches a planted invented metric", () => {
      const result = check({ text: "Integrated Semgrep SAST scanning into GitLab CI for 40 services, cutting security review time by 45%" });
      expect(result.ok).toBe(false);
      expect(result.violations).toContainEqual(expect.objectContaining({ rule: "novel_number", terms: ["45%"] }));
    });

    it("catches new dollar amounts, multipliers, units and number words", () => {
      expect(check({ text: "Integrated Semgrep SAST scanning into GitLab CI for 40 services, saving $2M a year" }).violations[0].terms).toContain("$2m");
      expect(check({ text: "Integrated Semgrep SAST into GitLab CI for 40 services, making reviews 3x faster" }).violations.find((v) => v.rule === "novel_number")?.terms).toContain("3x");
      expect(check({ text: "Integrated Semgrep SAST scanning into GitLab CI for 40 services in 200ms" }).violations.find((v) => v.rule === "novel_number")?.terms).toContain("200ms");
      expect(check({ text: "Integrated Semgrep SAST scanning into GitLab CI for hundreds of services" }).violations.find((v) => v.rule === "novel_number")?.terms).toContain("#hundred");
    });

    it("rejects a number whose unit changed", () => {
      // The source says "30%"; "30 services" is a different claim.
      expect(novelQuantities("cut review time for 30 services", "cutting review time by 30%")).toEqual(["30"]);
    });

    it("accepts the same quantity written differently", () => {
      expect(novelQuantities("cut costs by 30 percent", "cut costs by 30%")).toEqual([]);
      expect(novelQuantities("handled 2000 requests", "handled 2,000 requests")).toEqual([]);
      expect(novelQuantities("for three teams", "for 3 teams")).toEqual([]);
    });

    it("ignores digits that are part of a name", () => {
      expect(quantities("Moved data to S3 and EC2 with OAuth2")).toEqual([]);
    });

    it("treats a new year as a novel number", () => {
      expect(check({ text: "Integrated Semgrep SAST scanning into GitLab CI for 40 services in 2019" }).violations.find((v) => v.rule === "novel_number")?.terms).toContain("2019");
    });
  });

  describe("tools and skills", () => {
    it("fails a skill the source bullet doesn't show", () => {
      const result = check({ text: "Integrated Semgrep SAST scanning and Kubernetes admission checks into GitLab CI for 40 services" });
      expect(result.violations).toContainEqual(expect.objectContaining({ rule: "novel_skill", terms: ["Kubernetes"] }));
    });

    it("fails a new tool-shaped or capitalized name that isn't in the skill table", () => {
      const result = check({ text: "Integrated Semgrep SAST scanning with HashiCorp Vault into GitLab CI for 40 services" });
      expect(result.violations).toContainEqual(expect.objectContaining({ rule: "novel_term" }));
      expect(result.violations.find((v) => v.rule === "novel_term")?.terms).toEqual(expect.arrayContaining(["HashiCorp", "Vault"]));
    });

    it("accepts an alias of a skill the source shows", () => {
      // Bullet 104 shows Kubernetes; "k8s" is its alias.
      const result = verifyBullet(
        { roleId: 10, text: "Wrote Go services handling 2,000 requests per second on k8s", sourceBulletIds: [104], operation: "reword" },
        context,
      );
      expect(result.violations).toEqual([]);
    });

    it("accepts a skill that is only in the source bullet's tags", () => {
      // Bullet 105 is tagged "Secure code review" though its text says "Reviewed pull requests".
      const result = verifyBullet(
        { roleId: 10, text: "Reviewed pull requests for OAuth and OIDC changes as secure code review", sourceBulletIds: [105], operation: "reword" },
        context,
      );
      expect(rules(result)).not.toContain("novel_skill");
    });
  });

  describe("job-description terms", () => {
    it("fails a JD term that the source doesn't evidence", () => {
      const result = check({ text: "Integrated Semgrep SAST scanning into GitLab CI for 40 services", jdTermsUsed: ["DAST"] });
      expect(result.violations).toContainEqual(expect.objectContaining({ rule: "jd_term", terms: ["DAST"] }));
    });

    it("fails an evidenced JD term that wasn't offered", () => {
      const result = verifyBullet(
        { roleId: 10, text: "Integrated Semgrep SAST scanning into GitLab CI for 40 services", sourceBulletIds: [101], operation: "reword", jdTermsUsed: ["SAST"] },
        makeContext({ allowedJdTerms: ["Semgrep"] }),
      );
      expect(rules(result)).toContain("jd_term");
    });

    it("passes an offered, evidenced JD term", () => {
      const result = verifyBullet(
        { roleId: 10, text: "Integrated Semgrep SAST scanning into GitLab CI for 40 services", sourceBulletIds: [101], operation: "reword", jdTermsUsed: ["static analysis"] },
        makeContext({ allowedJdTerms: ["static analysis"] }),
      );
      expect(result.violations).toEqual([]);
    });
  });

  describe("verb inflation", () => {
    it("catches used -> built", () => {
      const result = verifyBullet(
        { roleId: 10, text: "Built Terraform modules to provision AWS accounts for the payments platform", sourceBulletIds: [102], operation: "reword" },
        context,
      );
      expect(result.violations).toContainEqual(expect.objectContaining({ rule: "verb_inflation", terms: ["built"] }));
      expect(result.violations.find((v) => v.rule === "verb_inflation")?.message).toMatch(/"built" overstates "used"/);
    });

    it("catches contributed -> led", () => {
      const result = verifyBullet(
        { roleId: 10, text: "Led the threat model for the card tokenization service", sourceBulletIds: [103], operation: "reword" },
        context,
      );
      expect(result.violations).toContainEqual(expect.objectContaining({ rule: "verb_inflation", terms: ["led"] }));
    });

    it("catches helped -> drove", () => {
      const result = verifyBullet({ roleId: 20, text: "Drove the migration of deployments to Docker", sourceBulletIds: [202], operation: "reword" }, context);
      expect(rules(result)).toContain("verb_inflation");
    });

    it("allows a strong verb the source already uses", () => {
      const result = verifyBullet({ roleId: 20, text: "Built a patient-records API with Python and PostgreSQL", sourceBulletIds: [201], operation: "reword" }, context);
      expect(rules(result)).not.toContain("verb_inflation");
    });

    it("uses the editable rule list", () => {
      const strict = makeContext({ rules: { ...DEFAULT_RULES, verbInflation: [{ from: ["*"], to: ["integrated"] }] } });
      const result = verifyBullet(
        { roleId: 10, text: "Integrated Terraform to provision AWS accounts for the payments platform", sourceBulletIds: [102], operation: "reword" },
        strict,
      );
      expect(rules(result)).toContain("verb_inflation");
    });
  });

  describe("scope words", () => {
    it("catches new scope claims", () => {
      expect(check({ text: "Integrated Semgrep SAST scanning org-wide into GitLab CI for 40 services" }).violations).toContainEqual(
        expect.objectContaining({ rule: "scope_word", terms: ["org-wide"] }),
      );
      expect(rules(check({ text: "With a team of engineers, integrated Semgrep SAST into GitLab CI for 40 services" }))).toContain("scope_word");
    });
  });

  describe("drift", () => {
    it("fails text that mostly isn't from the source", () => {
      const result = check({ text: "Championed a culture of secure development and mentoring" });
      expect(result.ok).toBe(false);
      expect(rules(result)).toContain("drift");
      expect(result.similarity).toBeLessThan(DEFAULT_RULES.minSimilarity);
    });
  });

  it("fails empty, multi-line and overlong text", () => {
    expect(rules(check({ text: "" }))).toContain("format");
    expect(rules(check({ text: "Integrated Semgrep\nSAST scanning" }))).toContain("format");
    expect(rules(check({ text: "word ".repeat(120) }))).toContain("format");
  });
});

describe("helpers", () => {
  it("matches phrases by whole words", () => {
    expect(hasPhrase(words("We worked with Kafka"), "worked with")).toBe(true);
    expect(hasPhrase(words("We reworked withdrawals"), "worked with")).toBe(false);
  });

  it("finds tool-shaped and capitalized tokens but not sentence starts", () => {
    expect(termTokens("Built Node.js services on AWS with GitHub, S3 and C++ for Acme")).toEqual(["Node.js", "AWS", "GitHub", "S3", "C++", "Acme"]);
  });

  it("scores grounded similarity as the share of the text found in the sources", () => {
    expect(groundedSimilarity("alpha beta", "alpha beta gamma delta")).toBe(1);
    expect(groundedSimilarity("xyz qqq", "alpha beta")).toBe(0);
  });

  it("infers the operation from text and citations", () => {
    const [source] = [makeContext().bullets.get(101)!];
    expect(inferOperation(source.text, [source], "reword")).toBe("verbatim");
    expect(inferOperation(source.text, [source], "reorder_only")).toBe("reorder_only");
    expect(inferOperation("changed", [source], "verbatim")).toBe("reword");
    expect(inferOperation("merged", [source, source], "reword")).toBe("merge");
  });
});

describe("live-run regressions", () => {
  it("catches an outcome claim: tracked to closure -> ensured all were resolved", () => {
    const context = makeContext();
    const bullets = new Map(context.bullets);
    bullets.set(901, { id: 901, roleId: 20, text: "Ran quarterly penetration tests with Burp Suite and tracked findings to closure", status: "approved", skills: ["Burp Suite"] });
    const result = verifyBullet(
      { roleId: 20, text: "Executed quarterly penetration tests using Burp Suite and ensured all findings were resolved", sourceBulletIds: [901], operation: "reword" },
      { ...context, bullets },
    );
    expect(result.violations).toContainEqual(expect.objectContaining({ rule: "verb_inflation", terms: expect.arrayContaining(["ensured"]) }));
  });
});
