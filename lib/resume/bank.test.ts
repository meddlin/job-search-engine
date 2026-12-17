// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import { getBank, parseBulletPatch, updateBullet } from "./bank";

describe("parseBulletPatch", () => {
  it("accepts the edits the bank screen makes", () => {
    expect(parseBulletPatch({ status: "approved" })).toEqual({ status: "approved" });
    expect(parseBulletPatch({ tracks: ["swe", "appsec", "swe"] })).toEqual({ tracks: ["swe", "appsec"] });
    expect(parseBulletPatch({ metricNote: "  From the Q3 report  " })).toEqual({ metricNote: "From the Q3 report" });
    expect(parseBulletPatch({ metricNote: "" })).toEqual({ metricNote: null });
    expect(parseBulletPatch({ addSkill: { name: " Threat  modeling ", origin: "ollama" } })).toEqual({
      addSkill: { name: "Threat modeling", origin: "ollama" },
    });
    expect(parseBulletPatch({ addSkill: { name: "Rust" } })).toEqual({ addSkill: { name: "Rust", origin: "manual" } });
    expect(parseBulletPatch({ removeSkillId: 3 })).toEqual({ removeSkillId: 3 });
  });

  it("rejects anything else", () => {
    expect(parseBulletPatch({ status: "published" })).toHaveProperty("error");
    expect(parseBulletPatch({ tracks: ["devops"] })).toHaveProperty("error");
    expect(parseBulletPatch({ metricNote: 4 })).toHaveProperty("error");
    expect(parseBulletPatch({ addSkill: { name: "<script>" } })).toHaveProperty("error");
    expect(parseBulletPatch({ text: "rewritten by someone" })).toEqual({ error: "Nothing to change" });
    expect(parseBulletPatch(null)).toHaveProperty("error");
  });
});

describe("updateBullet", () => {
  function client() {
    return {
      bullet: {
        findUnique: vi.fn().mockResolvedValue({ id: 5 }),
        update: vi.fn().mockResolvedValue({ id: 5 }),
      },
      skill: {
        createMany: vi.fn(),
        findMany: vi.fn().mockResolvedValue([{ id: 1, name: "Kubernetes", aliases: ["k8s"] }]),
        create: vi.fn().mockResolvedValue({ id: 9, name: "Service mesh", aliases: [] }),
      },
      bulletSkill: { createMany: vi.fn(), deleteMany: vi.fn() },
    };
  }

  it("tags an alias with its canonical skill", async () => {
    const db = client();
    await updateBullet(db as never, 5, { addSkill: { name: "k8s", origin: "manual" } });
    expect(db.skill.create).not.toHaveBeenCalled();
    expect(db.bulletSkill.createMany).toHaveBeenCalledWith({ data: [{ bulletId: 5, skillId: 1, origin: "manual" }], skipDuplicates: true });
  });

  it("creates a skill you approved that the table doesn't have yet", async () => {
    const db = client();
    await updateBullet(db as never, 5, { addSkill: { name: "Service mesh", origin: "ollama" }, status: "approved" });
    expect(db.skill.create).toHaveBeenCalledWith({ data: { name: "Service mesh" }, select: { id: true, name: true, aliases: true } });
    expect(db.bulletSkill.createMany).toHaveBeenCalledWith({ data: [{ bulletId: 5, skillId: 9, origin: "ollama" }], skipDuplicates: true });
    expect(db.bullet.update.mock.calls[0][0].data).toEqual({ status: "approved" });
  });

  it("returns null for a missing bullet", async () => {
    const db = client();
    db.bullet.findUnique.mockResolvedValue(null);
    expect(await updateBullet(db as never, 5, { status: "retired" })).toBeNull();
    expect(db.bullet.update).not.toHaveBeenCalled();
  });
});

describe("getBank", () => {
  it("orders roles newest first, current roles before ended ones", async () => {
    const role = (id: number, startDate: string, endDate: string | null) => ({ id, title: `Role ${id}`, location: null, startDate, endDate, bullets: [] });
    const db = {
      skill: { createMany: vi.fn(), findMany: vi.fn().mockResolvedValue([]) },
      candidateProfile: { findFirst: vi.fn().mockResolvedValue(null) },
      employer: {
        findMany: vi.fn().mockResolvedValue([
          { id: 1, name: "Old Co", roles: [role(1, "2010", "2012")] },
          { id: 2, name: "Now Co", roles: [role(2, "2015-01", "2018-06"), role(3, "2018-07", null)] },
          { id: 3, name: "Empty Co", roles: [] },
        ]),
      },
      education: { findMany: vi.fn().mockResolvedValue([]) },
      certification: { findMany: vi.fn().mockResolvedValue([]) },
      bullet: { groupBy: vi.fn().mockResolvedValue([{ status: "approved", _count: { _all: 4 } }]) },
    };
    const bank = await getBank(db as never);
    expect(bank.employers.map((employer) => [employer.name, employer.roles.map((entry) => entry.id)])).toEqual([
      ["Now Co", [3, 2]],
      ["Old Co", [1]],
    ]);
    expect(bank.counts).toEqual({ draft: 0, approved: 4, retired: 0 });
  });
});
