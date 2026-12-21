// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { describeCrossSiteGuard } from "@/lib/http/guard.testing";

const { prismaMock, ingestMock } = vi.hoisted(() => ({
  prismaMock: {
    company: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn() },
  },
  ingestMock: { checkBoard: vi.fn(), runAtsIngest: vi.fn() },
}));

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("@/lib/jobs/ingest/atsBoards", () => ingestMock);
vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  return { ...actual, after: (callback: () => unknown) => void callback() };
});

import { GET, POST } from "./route";

const post = (body: unknown) =>
  new Request("http://localhost/api/companies", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

describe("/api/companies", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.company.findUnique.mockResolvedValue(null);
  });

  it("lists companies with their public board URL", async () => {
    prismaMock.company.findMany.mockResolvedValue([{ id: 1, name: "Acme", atsVendor: "lever", atsSlug: "acme" }]);
    const response = await GET();
    await expect(response.json()).resolves.toEqual([
      { id: 1, name: "Acme", atsVendor: "lever", atsSlug: "acme", boardUrl: "https://jobs.lever.co/acme" },
    ]);
  });

  it("rejects links that are not a supported board without making a request", async () => {
    const response = await POST(post({ url: "https://www.linkedin.com/jobs/view/123" }));
    expect(response.status).toBe(400);
    expect(ingestMock.checkBoard).not.toHaveBeenCalled();
  });

  it("rejects duplicates", async () => {
    prismaMock.company.findUnique.mockResolvedValue({ id: 3, name: "Acme" });
    const response = await POST(post({ url: "https://jobs.lever.co/acme" }));
    expect(response.status).toBe(409);
  });

  it("reports boards that do not exist", async () => {
    ingestMock.checkBoard.mockResolvedValue({ ok: false, status: 404, error: "Board not found" });
    const response = await POST(post({ url: "https://jobs.ashbyhq.com/nope" }));
    expect(response.status).toBe(404);
    expect(prismaMock.company.create).not.toHaveBeenCalled();
  });

  it("checks the board, saves it, and polls it once", async () => {
    ingestMock.checkBoard.mockResolvedValue({ ok: true, status: 200, jobCount: 12, companyName: "Acme Corp", sampleTitles: [] });
    prismaMock.company.create.mockResolvedValue({ id: 4, name: "Acme Corp" });
    const response = await POST(post({ url: "https://job-boards.greenhouse.io/acme" }));
    expect(response.status).toBe(201);
    expect(ingestMock.checkBoard).toHaveBeenCalledWith("greenhouse", "acme");
    expect(prismaMock.company.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ name: "Acme Corp", atsVendor: "greenhouse", atsSlug: "acme", watch: true }),
    });
    expect(ingestMock.runAtsIngest).toHaveBeenCalledWith({ trigger: "manual", companyIds: [4] });
  });

  it("accepts vendor and slug directly but validates the slug", async () => {
    expect((await POST(post({ vendor: "lever", slug: "../etc" }))).status).toBe(400);
    expect((await POST(post({ vendor: "workday", slug: "acme" }))).status).toBe(400);
  });
});

describeCrossSiteGuard({
  method: "POST",
  path: "/api/companies",
  send: POST,
  body: { url: "https://jobs.lever.co/acme" },
  arrange: () => {
    prismaMock.company.findUnique.mockResolvedValue(null);
    ingestMock.checkBoard.mockResolvedValue({ ok: true, status: 200, jobCount: 3, companyName: "Acme", sampleTitles: [] });
    prismaMock.company.create.mockResolvedValue({ id: 4, name: "Acme" });
    ingestMock.runAtsIngest.mockResolvedValue(undefined);
  },
  effect: () => prismaMock.company.create,
  okStatus: 201,
});
