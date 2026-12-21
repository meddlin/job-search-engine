// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const { prismaMock, ingestMock } = vi.hoisted(() => ({
  prismaMock: { company: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() } },
  ingestMock: { checkBoard: vi.fn(), createAtsFetcher: vi.fn(() => ({})), runAtsIngest: vi.fn() },
}));

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("@/lib/jobs/ingest/atsBoards", () => ingestMock);
vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  return { ...actual, after: (callback: () => unknown) => void callback() };
});

import { describeCrossSiteGuard } from "@/lib/http/guard.testing";

import { POST } from "./route";

describeCrossSiteGuard({
  method: "POST",
  path: "/api/companies/bulk",
  send: (request) => POST(request),
  body: { urls: ["https://jobs.lever.co/acme"] },
  arrange: () => {
    prismaMock.company.findUnique.mockResolvedValue(null);
    ingestMock.checkBoard.mockResolvedValue({ ok: true, status: 200, jobCount: 1, companyName: "Acme", sampleTitles: [] });
    prismaMock.company.create.mockResolvedValue({ id: 1, name: "Acme" });
  },
  effect: () => prismaMock.company.create,
  okStatus: 200,
});

const post = (body: unknown) =>
  new Request("http://localhost/api/companies/bulk", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

describe("POST /api/companies/bulk", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.company.findUnique.mockResolvedValue(null);
    let id = 10;
    prismaMock.company.create.mockImplementation(async ({ data }) => ({ id: (id += 1), ...data }));
  });

  it("validates the body", async () => {
    expect((await POST(post({ urls: "nope" }))).status).toBe(400);
    expect((await POST(post({ urls: [" ", ""] }))).status).toBe(400);
    expect((await POST(post({ urls: Array.from({ length: 26 }, (_, i) => `https://jobs.lever.co/c${i}`) }))).status).toBe(400);
  });

  it("checks each new board once, reports every link, and polls what it added", async () => {
    prismaMock.company.findUnique.mockImplementation(async ({ where }) =>
      where.atsVendor_atsSlug.atsSlug === "known" ? { id: 3, name: "Known", watch: false } : null,
    );
    ingestMock.checkBoard.mockImplementation(async (vendor: string, slug: string) =>
      slug === "gone"
        ? { ok: false, status: 404, error: "Board not found" }
        : { ok: true, status: 200, jobCount: 12, companyName: slug === "acme" ? "Acme Corp" : null, sampleTitles: [] },
    );

    const response = await POST(
      post({
        urls: [
          "https://job-boards.greenhouse.io/acme",
          "https://jobs.lever.co/acme/123",
          "https://jobs.lever.co/acme",
          "https://jobs.ashbyhq.com/gone",
          "https://jobs.lever.co/known",
          "https://www.linkedin.com/jobs/view/1",
        ],
      }),
    );
    const { results } = await response.json();

    expect(results.map((result: { status: string }) => result.status)).toEqual([
      "added",
      "added",
      "not_found",
      "exists",
      "unrecognized",
    ]);
    expect(results[0]).toMatchObject({ name: "Acme Corp", jobCount: 12 });
    expect(ingestMock.checkBoard).toHaveBeenCalledTimes(3);
    expect(prismaMock.company.update).toHaveBeenCalledWith({ where: { id: 3 }, data: { watch: true } });
    expect(ingestMock.runAtsIngest).toHaveBeenCalledWith({ trigger: "manual", companyIds: [11, 12] });
  });
});
