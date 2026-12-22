/**
 * A small synthetic experience bank for tailoring tests. Every name, number
 * and contact detail here is made up. Never put a real resume in this repo.
 */
import { SEED_SKILLS } from "../../skills";
import type { BulletFact, RoleFact, SkillFact, TailorBank } from "../retrieve";
import { DEFAULT_RULES } from "../rules";
import type { VerifyContext } from "../verify";

export const ROLES: RoleFact[] = [
  { id: 10, employer: "Northwind Payments", title: "Senior Software Engineer", location: "Remote", startDate: "2021-03", endDate: null },
  { id: 20, employer: "Contoso Health", title: "Software Engineer", location: "Austin, TX", startDate: "2017-06", endDate: "2021-02" },
  { id: 30, employer: "Fabrikam Labs", title: "Junior Developer", location: null, startDate: "2015-01", endDate: "2017-05" },
];

function bullet(id: number, roleId: number, text: string, skills: string[], extra: Partial<BulletFact> = {}): BulletFact {
  return { id, roleId, text, skills, status: "approved", tracks: [], position: id % 10, ...extra };
}

export const BULLETS: BulletFact[] = [
  bullet(101, 10, "Integrated Semgrep SAST scanning into GitLab CI for 40 services, cutting security review time by 30%", ["Semgrep", "SAST", "GitLab CI"], { tracks: ["appsec", "swe"] }),
  bullet(102, 10, "Used Terraform to provision AWS accounts for the payments platform", ["Terraform", "AWS"], { tracks: ["swe"] }),
  bullet(103, 10, "Contributed to the threat model for the card tokenization service", ["Threat modeling"], { tracks: ["appsec"] }),
  bullet(104, 10, "Wrote Go services handling 2,000 requests per second on Kubernetes", ["Go", "Kubernetes"], { tracks: ["swe"] }),
  bullet(105, 10, "Reviewed pull requests for OAuth and OIDC changes", ["OAuth", "OpenID Connect", "Secure code review"], { tracks: ["appsec"] }),
  bullet(201, 20, "Built a patient-records API in Python and PostgreSQL", ["Python", "PostgreSQL"], { tracks: ["swe"] }),
  bullet(202, 20, "Helped migrate deployments to Docker", ["Docker"], { tracks: ["swe"] }),
  bullet(203, 20, "Ran quarterly penetration tests with Burp Suite", ["Penetration testing", "Burp Suite"], { tracks: ["appsec"] }),
  bullet(301, 30, "Maintained internal PHP tools for the support team", [], { tracks: ["swe"] }),
  bullet(401, 10, "A draft bullet that is not approved yet", [], { status: "draft" }),
  bullet(402, 10, "A retired bullet about Java", ["Java"], { status: "retired" }),
];

export const SKILLS: SkillFact[] = SEED_SKILLS.map((skill, index) => ({ id: index + 1, name: skill.name, aliases: skill.aliases, category: skill.category }));

export function makeBank(overrides: Partial<TailorBank> = {}): TailorBank {
  return {
    roles: new Map(ROLES.map((role) => [role.id, role])),
    bullets: new Map(BULLETS.map((entry) => [entry.id, entry])),
    skills: SKILLS,
    profile: { name: "Jordan Example", email: "jordan@example.com", phone: "+1 555 010 0199", location: "Austin, TX", links: ["https://example.com/jordan"] },
    education: [{ institution: "Example State University", studyType: "B.S.", area: "Computer Science", startDate: "2011", endDate: "2015" }],
    certifications: [{ name: "OSCP", issuer: "OffSec", date: "2020-05" }],
    ...overrides,
  };
}

export function makeContext(overrides: Partial<VerifyContext> = {}): VerifyContext {
  const bank = makeBank();
  return { bullets: bank.bullets, skills: bank.skills, rules: DEFAULT_RULES, ...overrides };
}

export const POSTING_TEXT = `Senior Application Security Engineer

About us
Example Corp builds payments software.

What you'll do:
- Build SAST and DAST tooling into CI/CD pipelines
- Lead threat modeling for new services

Requirements:
- 5+ years of experience in application security
- Experience with Semgrep or similar static analysis tools
- Strong Go or Python skills

Nice to have:
- Kubernetes experience
- OSCP certification

Benefits:
- Health insurance and a 401(k)
`;

/**
 * The Prisma calls `loadTailorBank` makes, answered from the synthetic bank,
 * for tests of code that loads the bank through a client.
 */
export function bankClientMock() {
  const bank = makeBank();
  return {
    role: { findMany: async () => ROLES.map((role) => ({ ...role, employerId: role.id, employer: { name: role.employer } })) },
    bullet: {
      findMany: async () =>
        BULLETS.map((entry) => ({ ...entry, skills: entry.skills.map((name) => ({ skill: { name } })) })),
    },
    skill: { findMany: async () => SKILLS, createMany: async () => ({ count: 0 }) },
    candidateProfile: { findFirst: async () => ({ id: 1, ...bank.profile }) },
    education: { findMany: async () => bank.education },
    certification: { findMany: async () => bank.certifications },
  };
}
