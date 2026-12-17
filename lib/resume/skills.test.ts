// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import { ensureSeedSkills, findSkill, matchSkills, SEED_SKILLS, suggestSkills, validateSkillSuggestions } from "./skills";

const names = (text: string) => matchSkills(text, SEED_SKILLS).map((skill) => skill.name);

describe("matchSkills (seeded alias table)", () => {
  it("resolves aliases to canonical skills", () => {
    expect(names("Moved 40 services to k8s on EKS")).toEqual(["Kubernetes"]);
    expect(names("Ran pentests and threat models for payments")).toEqual(["Threat modeling", "Penetration testing"]);
    expect(names("Wrote services in Golang and Postgres")).toEqual(["Go", "PostgreSQL"]);
  });

  it("respects symbols in names like C++, C# and Node.js", () => {
    expect(names("Ported C++ and C# libraries to Node.js")).toEqual(["C++", "C#", "Node.js"]);
    expect(names("Built the C compiler")).toEqual([]);
  });

  it("matches short or everyday words only with their capitalization", () => {
    expect(names("Helped the team go live and react to incidents")).toEqual([]);
    expect(names("Rewrote the API in Go and the UI in React")).toEqual(["Go", "React"]);
    expect(names("used aws credentials")).toEqual([]);
    expect(names("Deployed to AWS")).toEqual(["AWS"]);
  });

  it("doesn't match inside longer words", () => {
    expect(names("Tuned MySQL and PostgreSQL")).toEqual(["PostgreSQL"]);
    expect(names("Wrote JavaScript")).toEqual(["JavaScript"]);
  });
});

describe("findSkill", () => {
  it("finds a skill by name or alias, ignoring case", () => {
    expect(findSkill("kubernetes", SEED_SKILLS)?.name).toBe("Kubernetes");
    expect(findSkill("K8S", SEED_SKILLS)?.name).toBe("Kubernetes");
    expect(findSkill("COBOL", SEED_SKILLS)).toBeUndefined();
  });
});

describe("ensureSeedSkills", () => {
  it("inserts the seed table without overwriting existing rows", async () => {
    const createMany = vi.fn().mockResolvedValue({ count: 0 });
    await ensureSeedSkills({ skill: { createMany } });
    expect(createMany).toHaveBeenCalledWith({ data: SEED_SKILLS, skipDuplicates: true });
  });
});

describe("skill suggestions from the local model", () => {
  const bullet = "Led migration of 40 services from VMs to k8s, adding mutual TLS between them";

  it("keeps only suggestions whose evidence is in the bullet, resolved through aliases", () => {
    const suggestions = validateSkillSuggestions(
      {
        skills: [
          { name: "k8s", evidence: "k8s" },
          { name: "Service mesh", evidence: "mutual TLS between them" },
          { name: "Terraform", evidence: "provisioned with Terraform" },
          { name: "Leadership", evidence: "" },
          { name: "Kubernetes", evidence: "VMs to k8s" },
          "nonsense",
        ],
      },
      bullet,
      SEED_SKILLS,
      [],
    );
    expect(suggestions).toEqual([
      { name: "Kubernetes", evidence: "k8s", known: true },
      { name: "Service mesh", evidence: "mutual TLS between them", known: false },
    ]);
  });

  it("drops skills already tagged and caps the list", () => {
    const many = Array.from({ length: 20 }, (_, index) => ({ name: `Skill ${index}`, evidence: "services" }));
    expect(validateSkillSuggestions({ skills: many }, bullet, SEED_SKILLS, ["Skill 0"])).toHaveLength(8);
    expect(validateSkillSuggestions({ skills: [{ name: "Kubernetes", evidence: "k8s" }] }, bullet, SEED_SKILLS, ["kubernetes"])).toEqual([]);
    expect(validateSkillSuggestions(null, bullet, SEED_SKILLS, [])).toEqual([]);
  });

  it("asks Ollama with the bullet as delimited data and validates the reply", async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(
        JSON.stringify({
          message: { content: JSON.stringify({ skills: [{ name: "TLS", evidence: "mutual TLS" }, { name: "Rust", evidence: "rewrote in Rust" }] }) },
        }),
      ),
    );
    const suggestions = await suggestSkills(bullet, SEED_SKILLS, [], { fetchImpl });
    expect(suggestions).toEqual([{ name: "TLS", evidence: "mutual TLS", known: true }]);
    const body = JSON.parse(String((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(body.messages[1].content).toContain(`<bullet>\n${bullet}\n</bullet>`);
    expect(body.format.properties.skills.items.required).toEqual(["name", "evidence"]);
  });
});
