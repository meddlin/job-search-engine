// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const { prismaMock, storeMock, ingestMock, runsMock } = vi.hoisted(() => ({
  prismaMock: {
    jobPosting: { findMany: vi.fn() },
    companyResolution: { findMany: vi.fn(), upsert: vi.fn() },
    company: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn() },
  },
  storeMock: { absorbPosting: vi.fn(), loadProfiles: vi.fn() },
  ingestMock: { applyBoardResponse: vi.fn(), createAtsFetcher: vi.fn() },
  runsMock: {
    startSourceRun: vi.fn(),
    heartbeatSourceRun: vi.fn(),
    completeSourceRun: vi.fn(),
    failSourceRun: vi.fn(),
  },
}));

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("../store", () => storeMock);
vi.mock("../ingest/atsBoards", () => ingestMock);
vi.mock("../runs", () => runsMock);

import { normalizeTitle } from "../normalize";
import {
  groupAlertPostings,
  matchAlertPostings,
  needsProbe,
  probeVendors,
  RETRY_AFTER_DAYS,
  runAlertResolution,
  type AlertPostingRef,
} from "./alertResolver";

const now = new Date("2026-12-21T12:00:00Z");

function alertRef(id: number, companyName: string, title: string, locationText: string | null = null): AlertPostingRef {
  return {
    id,
    companyName,
    normCompany: companyName.toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\b(inc|llc)\b/g, "").trim(),
    normTitle: normalizeTitle(title),
    locationText,
  };
}

/** A fake fetcher answering from a URL -> body map; anything else is a 404. */
function fakeFetcher(boards: Record<string, unknown>) {
  const fetcher = {
    requestCount: 0,
    urls: [] as string[],
    async get(url: string) {
      fetcher.requestCount += 1;
      fetcher.urls.push(url);
      const body = Object.entries(boards).find(([prefix]) => url.startsWith(prefix))?.[1];
      return body === undefined
        ? { url, status: 404, notModified: false, etag: null, body: "{}" }
        : { url, status: 200, notModified: false, etag: '"v1"', body: JSON.stringify(body) };
    },
  };
  return fetcher;
}

describe("groupAlertPostings", () => {
  it("groups by company, names the group by its most common spelling, and sorts by volume", () => {
    const groups = groupAlertPostings([
      alertRef(1, "Acme Inc", "Senior Engineer"),
      alertRef(2, "Acme", "Staff Engineer"),
      alertRef(3, "Acme", "Security Engineer"),
      alertRef(4, "Globex", "Senior Engineer"),
      { ...alertRef(5, "", "Orphan"), normCompany: "" },
    ]);
    expect(groups.map((group) => [group.normCompany, group.displayName, group.postings.length])).toEqual([
      ["acme", "Acme", 3],
      ["globex", "Globex", 1],
    ]);
  });
});

describe("needsProbe", () => {
  it("probes new companies and retries misses only after the retry window", () => {
    expect(needsProbe(null, now)).toBe(true);
    expect(needsProbe({ status: "not_found", checkedAt: new Date(now.getTime() - 86_400_000) }, now)).toBe(false);
    expect(
      needsProbe({ status: "ambiguous", checkedAt: new Date(now.getTime() - (RETRY_AFTER_DAYS + 1) * 86_400_000) }, now),
    ).toBe(true);
    expect(needsProbe({ status: "found", checkedAt: new Date(0) }, now)).toBe(false);
    expect(needsProbe({ status: "dismissed", checkedAt: new Date(0) }, now)).toBe(false);
  });
});

describe("probeVendors", () => {
  it("only includes vendors with a fixed API host that 404s unknown boards", () => {
    const vendors = probeVendors().map((adapter) => adapter.vendor);
    expect(vendors.slice(0, 3)).toEqual(["greenhouse", "lever", "ashby"]);
    expect(vendors).not.toContain("recruitee");
    expect(vendors).not.toContain("teamtailor");
    expect(probeVendors().every((adapter) => adapter.unknownSlugReturns404)).toBe(true);
  });
});

describe("matchAlertPostings", () => {
  it("pairs alerts with board postings that are the same job", () => {
    const matches = matchAlertPostings(
      [alertRef(1, "Acme", "Sr. Software Engineer, Payments"), alertRef(2, "Acme", "Product Designer")],
      [
        { key: "acme:10", normTitle: normalizeTitle("Senior Software Engineer, Payments"), locationText: null },
        { key: "acme:11", normTitle: normalizeTitle("Data Scientist"), locationText: null },
      ],
    );
    expect(matches).toEqual([{ alertPostingId: 1, boardKey: "acme:10" }]);
  });
});

describe("runAlertResolution", () => {
  const leverBoard = [
    { id: "j-1", text: "Senior Software Engineer, Payments", categories: { location: "Remote" }, hostedUrl: "https://jobs.lever.co/acme/j-1" },
    { id: "j-2", text: "Office Manager", categories: { location: "Austin, TX" }, hostedUrl: "https://jobs.lever.co/acme/j-2" },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    runsMock.startSourceRun.mockResolvedValue(42);
    storeMock.loadProfiles.mockResolvedValue([]);
    prismaMock.companyResolution.findMany.mockResolvedValue([]);
    prismaMock.company.findMany.mockResolvedValue([]);
    prismaMock.company.findUnique.mockResolvedValue(null);
    prismaMock.company.create.mockImplementation(async ({ data }) => ({ id: 7, watch: false, ...data }));
    ingestMock.applyBoardResponse.mockResolvedValue({
      created: 1,
      updated: 0,
      closed: 0,
      postingIds: new Map([["acme:j-1", 500]]),
    });
  });

  it("skips without a run when there are no alert-only postings", async () => {
    prismaMock.jobPosting.findMany.mockResolvedValue([]);
    const summary = await runAlertResolution({ trigger: "cli", now, fetcher: fakeFetcher({}) });
    expect(summary.status).toBe("skipped");
    expect(runsMock.startSourceRun).not.toHaveBeenCalled();
  });

  it("probes likely names, accepts a board only when it lists an alerted title, and stores just that job", async () => {
    prismaMock.jobPosting.findMany.mockResolvedValue([alertRef(1, "Acme", "Sr. Software Engineer, Payments", "Remote")]);
    const fetcher = fakeFetcher({ "https://api.lever.co/v0/postings/acme": leverBoard });

    const summary = await runAlertResolution({ trigger: "cli", now, fetcher });

    expect(fetcher.urls).toEqual([
      "https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true",
      "https://api.lever.co/v0/postings/acme?mode=json",
    ]);
    expect(prismaMock.company.create).toHaveBeenCalledWith({
      data: { name: "Acme", atsVendor: "lever", atsSlug: "acme", watch: false, origin: "alert_resolution" },
    });
    const [, , , , context] = ingestMock.applyBoardResponse.mock.calls[0];
    expect([...context.only]).toEqual(["acme:j-1"]);
    expect(storeMock.absorbPosting).toHaveBeenCalledWith(500, 1);
    expect(prismaMock.companyResolution.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { normCompany: "acme" },
        create: expect.objectContaining({ status: "found", atsVendor: "lever", atsSlug: "acme", companyId: 7 }),
      }),
    );
    expect(summary).toMatchObject({ status: "completed", details: expect.objectContaining({ found: 1, merged: 1 }) });
  });

  it("marks a board that lists none of the alerted titles as unconfirmed, and stores nothing", async () => {
    prismaMock.jobPosting.findMany.mockResolvedValue([alertRef(1, "Acme", "Principal Data Scientist")]);
    const fetcher = fakeFetcher({ "https://api.lever.co/v0/postings/acme": leverBoard });

    const summary = await runAlertResolution({ trigger: "cli", now, fetcher });

    expect(ingestMock.applyBoardResponse).not.toHaveBeenCalled();
    expect(prismaMock.company.create).not.toHaveBeenCalled();
    expect(prismaMock.companyResolution.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ create: expect.objectContaining({ status: "ambiguous", atsVendor: "lever", atsSlug: "acme" }) }),
    );
    expect(summary.details).toMatchObject({ ambiguous: 1 });
  });

  it("records a miss with every name it tried, and skips fresh misses next time", async () => {
    prismaMock.jobPosting.findMany.mockResolvedValue([alertRef(1, "Acme", "Senior Engineer")]);
    const fetcher = fakeFetcher({});
    await runAlertResolution({ trigger: "cli", now, fetcher });
    const saved = prismaMock.companyResolution.upsert.mock.calls[0][0].create;
    expect(saved.status).toBe("not_found");
    expect(saved.tried).toHaveLength(probeVendors().length);
    expect(fetcher.requestCount).toBe(probeVendors().length);

    prismaMock.companyResolution.findMany.mockResolvedValue([{ normCompany: "acme", status: "not_found", checkedAt: now, companyId: null }]);
    const second = fakeFetcher({});
    await runAlertResolution({ trigger: "cli", now, fetcher: second });
    expect(second.requestCount).toBe(0);
  });

  it("defers companies it can't finish within the request budget", async () => {
    prismaMock.jobPosting.findMany.mockResolvedValue([alertRef(1, "Acme", "Senior Engineer"), alertRef(2, "Globex", "Senior Engineer")]);
    const fetcher = fakeFetcher({});
    const summary = await runAlertResolution({ trigger: "cli", now, fetcher, maxRequests: probeVendors().length + 1 });
    expect(fetcher.requestCount).toBe(probeVendors().length);
    expect(summary.details).toMatchObject({ notFound: 1, deferred: 1 });
  });

  it("matches alerts for a company already on the list without probing", async () => {
    prismaMock.jobPosting.findMany
      .mockResolvedValueOnce([alertRef(1, "Acme", "Sr. Software Engineer, Payments")])
      .mockResolvedValueOnce([{ id: 300, normTitle: normalizeTitle("Senior Software Engineer, Payments"), locationText: null }]);
    prismaMock.company.findMany.mockResolvedValue([
      { id: 9, name: "Acme, Inc.", atsVendor: "greenhouse", atsSlug: "acme", watch: true, etag: null, lastPolledAt: now },
    ]);
    const fetcher = fakeFetcher({});

    await runAlertResolution({ trigger: "cli", now, fetcher });

    expect(fetcher.requestCount).toBe(0);
    expect(storeMock.absorbPosting).toHaveBeenCalledWith(300, 1);
    expect(prismaMock.companyResolution.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ create: expect.objectContaining({ status: "found", companyId: 9 }) }),
    );
  });

  it("leaves dismissed companies alone", async () => {
    prismaMock.jobPosting.findMany.mockResolvedValue([alertRef(1, "Acme", "Senior Engineer")]);
    prismaMock.companyResolution.findMany.mockResolvedValue([{ normCompany: "acme", status: "dismissed", checkedAt: new Date(0), companyId: null }]);
    const fetcher = fakeFetcher({});
    await runAlertResolution({ trigger: "cli", now, fetcher });
    expect(fetcher.requestCount).toBe(0);
    expect(prismaMock.companyResolution.upsert).not.toHaveBeenCalled();
  });
});
