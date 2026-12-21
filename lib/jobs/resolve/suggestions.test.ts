// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    companyResolution: { findMany: vi.fn(), findUnique: vi.fn(), update: vi.fn(), delete: vi.fn() },
    company: { upsert: vi.fn(), findMany: vi.fn() },
  },
}));

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));

import { applySuggestionAction, isSuggestionAction, listCompanySuggestions } from "./suggestions";

const checkedAt = new Date("2026-12-20T00:00:00Z");

function row(overrides: Record<string, unknown>) {
  return {
    id: 1,
    normCompany: "acme",
    displayName: "Acme",
    status: "found",
    atsVendor: "lever",
    atsSlug: "acme",
    companyId: 5,
    company: { id: 5, watch: false },
    alertCount: 2,
    tried: [],
    detail: "2 of 2 alerted titles listed on the board",
    checkedAt,
    ...overrides,
  };
}

describe("listCompanySuggestions", () => {
  beforeEach(() => vi.clearAllMocks());

  it("lists unwatched found boards and unconfirmed boards, and summarizes misses", async () => {
    prismaMock.company.findMany.mockResolvedValue([{ atsVendor: "lever", atsSlug: "addedbylink" }]);
    prismaMock.companyResolution.findMany.mockResolvedValue([
      row({ id: 6, displayName: "Added by link", status: "ambiguous", companyId: null, company: null, atsSlug: "addedbylink" }),
      row({}),
      row({ id: 2, displayName: "Watched", company: { id: 6, watch: true } }),
      row({ id: 3, displayName: "Maybe", status: "ambiguous", companyId: null, company: null, atsVendor: "ashby", atsSlug: "maybe" }),
      row({ id: 4, displayName: "Nowhere", status: "not_found", atsVendor: null, atsSlug: null, tried: ["lever:nowhere"] }),
      row({ id: 5, status: "dismissed" }),
    ]);
    const result = await listCompanySuggestions();
    expect(result.suggestions.map((entry) => [entry.displayName, entry.status, entry.boardUrl])).toEqual([
      ["Acme", "found", "https://jobs.lever.co/acme"],
      ["Maybe", "ambiguous", "https://jobs.ashbyhq.com/maybe"],
    ]);
    expect(result.notFound).toEqual([
      { id: 4, displayName: "Nowhere", alertCount: 2, tried: ["lever:nowhere"], checkedAt: checkedAt.toISOString() },
    ]);
    expect(result.dismissed).toBe(1);
  });
});

describe("applySuggestionAction", () => {
  beforeEach(() => vi.clearAllMocks());

  it("validates actions", () => {
    expect(isSuggestionAction("watch")).toBe(true);
    expect(isSuggestionAction("delete")).toBe(false);
  });

  it("returns 404 for an unknown suggestion", async () => {
    prismaMock.companyResolution.findUnique.mockResolvedValue(null);
    await expect(applySuggestionAction(9, "watch")).resolves.toEqual({ ok: false, status: 404, error: "Suggestion not found" });
  });

  it("watch turns polling on, creating the company for an unconfirmed board", async () => {
    prismaMock.companyResolution.findUnique.mockResolvedValue(row({ status: "ambiguous", companyId: null }));
    prismaMock.company.upsert.mockResolvedValue({ id: 8 });
    await expect(applySuggestionAction(1, "watch")).resolves.toEqual({ ok: true, companyId: 8 });
    expect(prismaMock.company.upsert).toHaveBeenCalledWith({
      where: { atsVendor_atsSlug: { atsVendor: "lever", atsSlug: "acme" } },
      create: { name: "Acme", atsVendor: "lever", atsSlug: "acme", watch: true, origin: "alert_resolution" },
      update: { watch: true },
    });
    expect(prismaMock.companyResolution.update).toHaveBeenCalledWith({ where: { id: 1 }, data: { status: "found", companyId: 8 } });
  });

  it("refuses to watch a miss, dismisses, and restores by forgetting the result", async () => {
    prismaMock.companyResolution.findUnique.mockResolvedValue(row({ status: "not_found", atsVendor: null, atsSlug: null }));
    await expect(applySuggestionAction(1, "watch")).resolves.toMatchObject({ ok: false, status: 409 });

    await applySuggestionAction(1, "dismiss");
    expect(prismaMock.companyResolution.update).toHaveBeenCalledWith({ where: { id: 1 }, data: { status: "dismissed" } });

    await applySuggestionAction(1, "restore");
    expect(prismaMock.companyResolution.delete).toHaveBeenCalledWith({ where: { id: 1 } });
  });
});
