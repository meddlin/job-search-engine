// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const { prismaMock, storeMock } = vi.hoisted(() => ({
  prismaMock: {
    jobSighting: { findMany: vi.fn(), update: vi.fn(), count: vi.fn() },
    jobPosting: { count: vi.fn(), update: vi.fn() },
    company: { update: vi.fn() },
  },
  storeMock: { upsertPosting: vi.fn(), loadProfiles: vi.fn() },
}));

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("../store", () => storeMock);

import { lever } from "../ats/lever";
import type { NormalizedPosting } from "../types";
import { applyBoardResponse } from "./atsBoards";

function posting(externalId: string): NormalizedPosting {
  return {
    source: "lever",
    externalId,
    companyName: "Acme",
    title: `Job ${externalId}`,
    locationText: null,
    country: null,
    remoteType: "unknown",
    compMin: null,
    compMax: null,
    compCurrency: null,
    compInterval: null,
    descriptionHtml: null,
    url: null,
    applyUrl: null,
    postedAt: null,
    authoritative: true,
  };
}

const parsed = {
  postings: [posting("acme:1"), posting("acme:2"), posting("acme:3")],
  reportedTotal: null,
  rawCount: 3,
  companyName: null,
};
const now = new Date("2026-12-21T12:00:00Z");

describe("applyBoardResponse", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    let id = 100;
    storeMock.upsertPosting.mockImplementation(async () => ({ postingId: (id += 1), outcome: "created" }));
    prismaMock.jobSighting.findMany.mockResolvedValue([]);
    prismaMock.jobPosting.count.mockResolvedValue(3);
  });

  it("stores the whole board, checks for closed postings and saves the ETag", async () => {
    const applied = await applyBoardResponse({ id: 5 }, lever, parsed, { status: 200, etag: '"v1"' }, { profiles: [], now });
    expect(storeMock.upsertPosting).toHaveBeenCalledTimes(3);
    expect([...applied.postingIds.keys()]).toEqual(["acme:1", "acme:2", "acme:3"]);
    expect(applied.created).toBe(3);
    expect(prismaMock.jobSighting.findMany).toHaveBeenCalled();
    expect(prismaMock.company.update).toHaveBeenCalledWith({
      where: { id: 5 },
      data: expect.objectContaining({ etag: '"v1"', lastStatus: 200, openPostingCount: 3 }),
    });
  });

  it("with `only`, stores just those postings, closes nothing and keeps the old ETag", async () => {
    const applied = await applyBoardResponse({ id: 5 }, lever, parsed, { status: 200, etag: '"v1"' }, {
      profiles: [],
      now,
      only: new Set(["acme:2"]),
    });
    expect(storeMock.upsertPosting).toHaveBeenCalledTimes(1);
    expect(storeMock.upsertPosting.mock.calls[0][0].externalId).toBe("acme:2");
    expect([...applied.postingIds.keys()]).toEqual(["acme:2"]);
    expect(prismaMock.jobSighting.findMany).not.toHaveBeenCalled();
    expect(prismaMock.company.update.mock.calls[0][0].data).not.toHaveProperty("etag");
  });
});
