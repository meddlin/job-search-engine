// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    jobPosting: { findUnique: vi.fn(), update: vi.fn() },
    jobApplication: { create: vi.fn() },
  },
}));

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));

import { DEFAULT_SEARCH_PROFILES } from "./profiles";
import { applyTriage, parseTriageAction, reviewWhere, toApplicationRemote } from "./review";

const profiles = DEFAULT_SEARCH_PROFILES.map((profile) => ({ ...profile, enabled: true }));
const now = new Date("2026-12-17T12:00:00Z");

describe("parseTriageAction", () => {
  it("accepts the four actions with valid arguments", () => {
    expect(parseTriageAction({ action: "shortlist" })).toEqual({ action: "shortlist" });
    expect(parseTriageAction({ action: "restore" })).toEqual({ action: "restore" });
    expect(parseTriageAction({ action: "dismiss", reason: "salary" })).toEqual({ action: "dismiss", reason: "salary" });
    expect(parseTriageAction({ action: "snooze" })).toEqual({ action: "snooze", days: 3 });
    expect(parseTriageAction({ action: "snooze", days: 7 })).toEqual({ action: "snooze", days: 7 });
  });

  it("rejects anything else", () => {
    expect(parseTriageAction(null)).toHaveProperty("error");
    expect(parseTriageAction({ action: "apply" })).toHaveProperty("error");
    expect(parseTriageAction({ action: "dismiss", reason: "meh" })).toHaveProperty("error");
    expect(parseTriageAction({ action: "snooze", days: 0 })).toHaveProperty("error");
    expect(parseTriageAction({ action: "snooze", days: 1.5 })).toHaveProperty("error");
  });
});

describe("reviewWhere", () => {
  it("shows fresh, open, matched postings plus snoozes that are due", () => {
    const where = reviewWhere("new", null, profiles, now);
    expect(where.matchedProfiles).toEqual({ hasSome: ["swe", "appsec"] });
    expect(where.closedAt).toBeNull();
    expect(JSON.stringify(where.AND)).toContain('"triage":"snoozed"');
    const cutoff = new Date(now.getTime() - 21 * 86_400_000);
    expect(where.OR).toEqual([
      { postedAt: { gte: cutoff } },
      { postedAt: null, firstSeenAt: { gte: cutoff } },
    ]);
  });

  it("narrows to one profile and never matches when none are enabled", () => {
    expect(reviewWhere("shortlisted", "appsec", profiles, now)).toEqual({
      matchedProfiles: { hasSome: ["appsec"] },
      triage: "shortlisted",
    });
    const disabled = profiles.map((profile) => ({ ...profile, enabled: false }));
    expect(reviewWhere("all", null, disabled, now).matchedProfiles).toEqual({ hasSome: ["__none__"] });
  });
});

describe("toApplicationRemote", () => {
  it("maps onto the Kanban form values", () => {
    expect(toApplicationRemote("remote")).toBe("yes");
    expect(toApplicationRemote("hybrid")).toBe("hybrid");
    expect(toApplicationRemote("onsite")).toBe("no");
    expect(toApplicationRemote("unknown")).toBeNull();
  });
});

describe("applyTriage", () => {
  const posting = {
    id: 9,
    companyName: "Acme",
    title: "Senior AppSec Engineer",
    remoteType: "remote",
    url: "https://jobs.lever.co/acme/1",
    applyUrl: "https://jobs.lever.co/acme/1/apply",
    descriptionText: "Do security",
    application: null,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.jobPosting.update.mockImplementation(async ({ data }) => ({ ...posting, ...data }));
  });

  it("returns null for an unknown posting", async () => {
    prismaMock.jobPosting.findUnique.mockResolvedValue(null);
    await expect(applyTriage(1, { action: "shortlist" }, now)).resolves.toBeNull();
  });

  it("shortlisting creates one linked Kanban card", async () => {
    prismaMock.jobPosting.findUnique.mockResolvedValue(posting);
    prismaMock.jobApplication.create.mockResolvedValue({ id: 77 });
    const result = await applyTriage(9, { action: "shortlist" }, now);
    expect(result?.applicationId).toBe(77);
    expect(prismaMock.jobApplication.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        companyName: "Acme",
        positionTitle: "Senior AppSec Engineer",
        status: "initiation",
        remote: "yes",
        jobUrl: "https://jobs.lever.co/acme/1/apply",
        jobPostingId: 9,
        applied: false,
      }),
    });
    expect(prismaMock.jobPosting.update).toHaveBeenCalledWith({
      where: { id: 9 },
      data: { triage: "shortlisted", dismissReason: null, snoozedUntil: null, reviewedAt: now },
    });
  });

  it("does not create a second card when shortlisting again", async () => {
    prismaMock.jobPosting.findUnique.mockResolvedValue({ ...posting, application: { id: 5 } });
    const result = await applyTriage(9, { action: "shortlist" }, now);
    expect(result?.applicationId).toBe(5);
    expect(prismaMock.jobApplication.create).not.toHaveBeenCalled();
  });

  it("dismisses with a reason, snoozes until a date, and restores", async () => {
    prismaMock.jobPosting.findUnique.mockResolvedValue(posting);
    await applyTriage(9, { action: "dismiss", reason: "location" }, now);
    expect(prismaMock.jobPosting.update).toHaveBeenLastCalledWith({
      where: { id: 9 },
      data: { triage: "dismissed", dismissReason: "location", snoozedUntil: null, reviewedAt: now },
    });

    await applyTriage(9, { action: "snooze", days: 3 }, now);
    expect(prismaMock.jobPosting.update).toHaveBeenLastCalledWith({
      where: { id: 9 },
      data: { triage: "snoozed", dismissReason: null, snoozedUntil: new Date("2026-12-20T12:00:00Z"), reviewedAt: now },
    });

    await applyTriage(9, { action: "restore" }, now);
    expect(prismaMock.jobPosting.update).toHaveBeenLastCalledWith({
      where: { id: 9 },
      data: { triage: "new", dismissReason: null, snoozedUntil: null, reviewedAt: null },
    });
  });
});
