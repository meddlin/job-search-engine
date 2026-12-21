// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const { tx } = vi.hoisted(() => ({
  tx: {
    jobPosting: { findUnique: vi.fn(), update: vi.fn(), delete: vi.fn() },
    jobSighting: { updateMany: vi.fn() },
    jobApplication: { update: vi.fn() },
  },
}));

vi.mock("@/lib/prisma", () => ({
  prisma: { $transaction: (callback: (client: typeof tx) => Promise<unknown>) => callback(tx) },
}));

import { absorbPosting } from "./store";

const early = new Date("2026-12-01T00:00:00Z");
const late = new Date("2026-12-20T00:00:00Z");

function posting(id: number, overrides: Record<string, unknown> = {}) {
  return {
    id,
    companyId: null,
    triage: "new",
    dismissReason: null,
    snoozedUntil: null,
    reviewedAt: null,
    firstSeenAt: late,
    lastSeenAt: late,
    application: null,
    ...overrides,
  };
}

describe("absorbPosting", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("moves sightings, keeps the earliest first-seen date and deletes the duplicate", async () => {
    tx.jobPosting.findUnique
      .mockResolvedValueOnce(posting(10, { companyId: 3 }))
      .mockResolvedValueOnce(posting(20, { firstSeenAt: early }));

    await absorbPosting(10, 20);

    expect(tx.jobSighting.updateMany).toHaveBeenCalledWith({ where: { postingId: 20 }, data: { postingId: 10 } });
    expect(tx.jobPosting.update).toHaveBeenCalledWith({
      where: { id: 10 },
      data: { firstSeenAt: early, lastSeenAt: late, closedAt: null },
    });
    expect(tx.jobPosting.delete).toHaveBeenCalledWith({ where: { id: 20 } });
    expect(tx.jobApplication.update).not.toHaveBeenCalled();
  });

  it("keeps your review decision and Kanban card from the duplicate", async () => {
    tx.jobPosting.findUnique
      .mockResolvedValueOnce(posting(10))
      .mockResolvedValueOnce(
        posting(20, { triage: "shortlisted", reviewedAt: early, companyId: 4, application: { id: 77 } }),
      );

    await absorbPosting(10, 20);

    expect(tx.jobApplication.update).toHaveBeenNthCalledWith(1, { where: { id: 77 }, data: { jobPostingId: null } });
    expect(tx.jobApplication.update).toHaveBeenNthCalledWith(2, { where: { id: 77 }, data: { jobPostingId: 10 } });
    expect(tx.jobPosting.update).toHaveBeenCalledWith({
      where: { id: 10 },
      data: expect.objectContaining({ triage: "shortlisted", reviewedAt: early, companyId: 4 }),
    });
  });

  it("does not overwrite a decision the target already has", async () => {
    tx.jobPosting.findUnique
      .mockResolvedValueOnce(posting(10, { triage: "dismissed", dismissReason: "salary" }))
      .mockResolvedValueOnce(posting(20, { triage: "shortlisted" }));
    await absorbPosting(10, 20);
    expect(tx.jobPosting.update.mock.calls[0][0].data).not.toHaveProperty("triage");
  });

  it("does nothing for the same posting or a missing one", async () => {
    await absorbPosting(5, 5);
    expect(tx.jobPosting.findUnique).not.toHaveBeenCalled();

    tx.jobPosting.findUnique.mockResolvedValueOnce(posting(10)).mockResolvedValueOnce(null);
    await absorbPosting(10, 99);
    expect(tx.jobPosting.delete).not.toHaveBeenCalled();
  });
});
