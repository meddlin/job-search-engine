// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import type { ImportApprovalInput, ImportDraft } from "../types";
import { SYNTHETIC_RESUME_LINES } from "./__fixtures__/synthetic";
import { ApprovalConflictError, applyApproval, normalizeEmployerName, parseApproval, suggestRoleTargets } from "./approve";
import { buildImportDraft } from "./draft";
import { validateStructuredResume } from "./structure";

const TEXT = SYNTHETIC_RESUME_LINES.join("\n");
const NOW = new Date("2026-12-17T00:00:00Z");

function draft(): ImportDraft {
  const { resume } = validateStructuredResume({
    basics: { name: "Jordan Example", email: "jordan.example@example.com", phone: "", location: "", links: [] },
    work: [
      {
        employer: "Contoso Robotics",
        title: "Senior Software Engineer",
        location: "Remote",
        startDate: "Jan 2021",
        endDate: "Present",
        highlights: [
          "Led migration of 40 services from VMs to k8s, cutting deploy time by 60%",
          "Won the company hackathon three years running",
        ],
      },
    ],
    education: [{ institution: "State University", studyType: "B.S.", area: "Computer Science", startDate: "", endDate: "2017" }],
    certificates: [{ name: "OSCP", issuer: "Offensive Security", date: "2022" }],
    skills: ["Python", "Threat Modeling"],
    uncertain: [],
  });
  return buildImportDraft(resume, TEXT, [], NOW);
}

function approvalFrom(value: ImportDraft): ImportApprovalInput {
  return {
    profile: { save: true, name: value.basics.name, email: value.basics.email, phone: "", location: "", links: [] },
    roles: value.roles.map((role) => ({
      key: role.key,
      include: true,
      target: "new",
      employer: role.employer,
      title: role.title,
      location: role.location,
      start: role.start,
      end: role.end,
      current: role.current,
      bullets: role.bullets.map((bullet) => ({ key: bullet.key, include: bullet.include, text: bullet.text })),
    })),
    education: value.education.map((entry) => ({ ...entry })),
    certificates: value.certificates.map((entry) => ({ ...entry })),
    skills: value.skills.filter((skill) => skill.include).map((skill) => skill.name),
  };
}

describe("parseApproval", () => {
  it("accepts the reviewed draft and takes provenance from the stored text, not the client", () => {
    const value = draft();
    const input = approvalFrom(value);
    input.roles[0].bullets[0].text = "Led the migration of 40 services to Kubernetes"; // your own edit
    const result = parseApproval(input, value, TEXT);

    expect(result).toMatchObject({ ok: true });
    if (!result.ok) return;
    expect(result.value.roles).toEqual([
      {
        target: "new",
        employer: "Contoso Robotics",
        title: "Senior Software Engineer",
        location: "Remote",
        startDate: "2021-01",
        endDate: null,
        bullets: [
          {
            text: "Led the migration of 40 services to Kubernetes",
            originalText: "Led migration of 40 services from VMs to k8s, cutting deploy time by 60%",
          },
        ],
      },
    ]);
    expect(result.value.profile).toMatchObject({ name: "Jordan Example", email: "jordan.example@example.com" });
  });

  it("refuses a bullet that isn't in the resume, even if the client ticks it", () => {
    const value = draft();
    const input = approvalFrom(value);
    input.roles[0].bullets[1].include = true;
    const result = parseApproval(input, value, TEXT);
    expect(result).toEqual({ ok: false, errors: [expect.stringContaining("isn't in this resume's text")] });
  });

  it("accepts a bullet once you edit it to match the resume", () => {
    const value = draft();
    const input = approvalFrom(value);
    input.roles[0].bullets[1] = { key: input.roles[0].bullets[1].key, include: true, text: "Built a threat modeling program adopted by 12 product teams" };
    const result = parseApproval(input, value, TEXT);
    expect(result.ok && result.value.roles[0].bullets[1].originalText).toBe("Built a threat modeling program adopted by 12 product teams");
  });

  it("collects every problem: bad dates, missing end, unknown keys", () => {
    const value = draft();
    const input = approvalFrom(value);
    input.roles[0].current = false;
    input.roles[0].start = "Jan 2021";
    input.roles[0].bullets.push({ key: "r9b9", include: true, text: "Injected" });
    input.roles.push({ ...input.roles[0], key: "r42" });
    input.certificates[0].date = "sometime";
    const result = parseApproval(input, value, TEXT);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors).toEqual([
      expect.stringContaining("start date must be YYYY or YYYY-MM"),
      expect.stringContaining("enter an end date or tick Current"),
      expect.stringContaining("doesn't belong to this import"),
      expect.stringContaining("doesn't belong to this import"),
      expect.stringContaining("isn't YYYY or YYYY-MM"),
    ]);
  });

  it("doesn't ask for dates when bullets go to an existing role", () => {
    const value = draft();
    const input = approvalFrom(value);
    input.roles[0].target = 71;
    input.roles[0].start = "";
    input.roles[0].current = false;
    const result = parseApproval(input, value, TEXT);
    expect(result).toMatchObject({ ok: true, value: { roles: [{ target: 71 }] } });
  });

  it("skips unticked roles and leaves the profile alone unless asked", () => {
    const value = draft();
    const input = approvalFrom(value);
    input.profile.save = false;
    input.roles[0].include = false;
    const result = parseApproval(input, value, TEXT);
    expect(result).toMatchObject({ ok: true, value: { profile: null, roles: [] } });
  });
});

describe("employer and role matching", () => {
  it("normalizes employer names across resumes", () => {
    expect(normalizeEmployerName("Contoso Robotics, Inc.")).toBe("contoso robotics");
    expect(normalizeEmployerName("CONTOSO ROBOTICS LLC")).toBe("contoso robotics");
    expect(normalizeEmployerName("Fabrikam, Ltd.")).toBe("fabrikam");
  });

  it("suggests the existing role for the same job", () => {
    const value = draft();
    const targets = suggestRoleTargets(value, [
      { id: 1, employer: "Contoso Robotics Inc", title: "Sr. Software Engineer", startDate: "2021-01", endDate: null },
      { id: 2, employer: "Contoso Robotics Inc", title: "Senior Software Engineer", startDate: "2012", endDate: "2014" },
      { id: 3, employer: "Fabrikam", title: "Senior Software Engineer", startDate: "2021", endDate: null },
    ]);
    expect(targets).toEqual({ r0: 1 });
  });
});

describe("applyApproval", () => {
  function setup(existingBullets: Array<{ id: number; text: string; position: number }> = []) {
    let nextId = 500;
    const tx = {
      resumeDocument: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      candidateProfile: { findFirst: vi.fn().mockResolvedValue(null), create: vi.fn(), update: vi.fn() },
      employer: { upsert: vi.fn().mockResolvedValue({ id: 7 }) },
      role: { create: vi.fn().mockResolvedValue({ id: 70 }), findUnique: vi.fn().mockResolvedValue({ id: 71 }) },
      bullet: {
        findMany: vi.fn().mockResolvedValue(existingBullets),
        create: vi.fn(async ({ data }) => ({ id: nextId++, text: data.text })),
      },
      bulletSource: { create: vi.fn() },
      skill: {
        createMany: vi.fn(),
        findMany: vi.fn().mockResolvedValue([{ id: 1, name: "Kubernetes", aliases: ["k8s"] }]),
        upsert: vi.fn(async ({ create }) => ({ id: 2, name: create.name, aliases: [] })),
      },
      bulletSkill: { createMany: vi.fn() },
      education: { findMany: vi.fn().mockResolvedValue([{ institution: "State University", studyType: "B.S.", area: "Computer Science" }]), create: vi.fn() },
      certification: { findMany: vi.fn().mockResolvedValue([]), create: vi.fn(async ({ data }) => data) },
    };
    const client = { $transaction: vi.fn(async (run: (value: typeof tx) => unknown) => run(tx)) };
    return { tx, client };
  }

  function approved() {
    const value = draft();
    const result = parseApproval(approvalFrom(value), value, TEXT);
    if (!result.ok) throw new Error(result.errors.join("; "));
    return result.value;
  }

  it("writes roles, draft bullets with their sources, alias tags, profile and new facts", async () => {
    const { tx, client } = setup();
    const summary = await applyApproval(client as never, 3, approved());

    expect(tx.resumeDocument.updateMany).toHaveBeenCalledWith({
      where: { id: 3, status: "review" },
      data: { status: "imported", importedAt: expect.any(Date) },
    });
    expect(tx.employer.upsert).toHaveBeenCalledWith({
      where: { normName: "contoso robotics" },
      update: {},
      create: { name: "Contoso Robotics", normName: "contoso robotics" },
    });
    expect(tx.role.create).toHaveBeenCalledWith({
      data: { employerId: 7, title: "Senior Software Engineer", location: "Remote", startDate: "2021-01", endDate: null },
    });
    expect(tx.bullet.create).toHaveBeenCalledWith({
      data: { roleId: 70, text: "Led migration of 40 services from VMs to k8s, cutting deploy time by 60%", position: 0 },
    });
    expect(tx.bulletSource.create).toHaveBeenCalledWith({
      data: { bulletId: 500, documentId: 3, originalText: "Led migration of 40 services from VMs to k8s, cutting deploy time by 60%" },
    });
    expect(tx.bulletSkill.createMany).toHaveBeenCalledWith({ data: [{ bulletId: 500, skillId: 1, origin: "alias" }], skipDuplicates: true });
    expect(tx.candidateProfile.create).toHaveBeenCalledWith({ data: expect.objectContaining({ name: "Jordan Example" }) });
    // The education entry already exists; the certification is new.
    expect(tx.education.create).not.toHaveBeenCalled();
    expect(tx.certification.create).toHaveBeenCalledTimes(1);
    expect(summary).toEqual({
      rolesCreated: 1,
      rolesMatched: 0,
      bulletsCreated: 1,
      sourcesAdded: 1,
      skillTags: 1,
      education: 0,
      certifications: 1,
    });
  });

  it("adds a source to an identical bullet already in the chosen role instead of duplicating it", async () => {
    const { tx, client } = setup([{ id: 42, text: "led migration of 40 services from VMs to k8s,  cutting deploy time by 60%", position: 3 }]);
    const value = approved();
    value.roles[0].target = 71;
    const summary = await applyApproval(client as never, 3, value);

    expect(tx.role.create).not.toHaveBeenCalled();
    expect(tx.bullet.create).not.toHaveBeenCalled();
    expect(tx.bulletSource.create).toHaveBeenCalledWith({ data: expect.objectContaining({ bulletId: 42, documentId: 3 }) });
    expect(summary).toMatchObject({ rolesMatched: 1, bulletsCreated: 0, sourcesAdded: 1 });
  });

  it("refuses to import the same review twice", async () => {
    const { tx, client } = setup();
    tx.resumeDocument.updateMany.mockResolvedValue({ count: 0 });
    await expect(applyApproval(client as never, 3, approved())).rejects.toBeInstanceOf(ApprovalConflictError);
    expect(tx.bullet.create).not.toHaveBeenCalled();
  });
});
