// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { apiRequest, describeCrossSiteGuard } from "@/lib/http/guard.testing";

const { prismaMock, ingestMock } = vi.hoisted(() => ({
  prismaMock: {
    company: { findUnique: vi.fn(), update: vi.fn(), delete: vi.fn() },
  },
  ingestMock: { runAtsIngest: vi.fn() },
}));

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("@/lib/jobs/ingest/atsBoards", () => ingestMock);
vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  return { ...actual, after: (callback: () => unknown) => void callback() };
});

import { DELETE, PATCH } from "./route";

const context = (id: string) => ({ params: Promise.resolve({ id }) });

describeCrossSiteGuard({
  method: "PATCH",
  path: "/api/companies/1",
  send: (request) => PATCH(request, context("1")),
  body: { watch: false },
  arrange: () => {
    prismaMock.company.findUnique.mockResolvedValue({ id: 1, name: "Acme", watch: true });
    prismaMock.company.update.mockResolvedValue({ id: 1, name: "Acme", watch: false });
  },
  effect: () => prismaMock.company.update,
  okStatus: 200,
});

describeCrossSiteGuard({
  method: "DELETE",
  path: "/api/companies/1",
  send: (request) => DELETE(request, context("1")),
  arrange: () => {
    prismaMock.company.findUnique.mockResolvedValue({ id: 1, name: "Acme" });
    prismaMock.company.delete.mockResolvedValue({ id: 1 });
  },
  effect: () => prismaMock.company.delete,
  okStatus: 200,
});

describe("PATCH /api/companies/[id] watch", () => {
  it("polls the whole board when you start watching a company", async () => {
    vi.clearAllMocks();
    prismaMock.company.findUnique.mockResolvedValue({ id: 1, name: "Acme", watch: false });
    prismaMock.company.update.mockResolvedValue({ id: 1, name: "Acme", watch: true });
    const response = await PATCH(apiRequest("/api/companies/1", "PATCH", { body: { watch: true } }), context("1"));
    expect(response.status).toBe(200);
    expect(ingestMock.runAtsIngest).toHaveBeenCalledWith({ trigger: "manual", companyIds: [1] });
  });

  it("does not poll when watching is turned off or unchanged", async () => {
    vi.clearAllMocks();
    prismaMock.company.findUnique.mockResolvedValue({ id: 1, name: "Acme", watch: true });
    prismaMock.company.update.mockResolvedValue({ id: 1, name: "Acme", watch: true });
    await PATCH(apiRequest("/api/companies/1", "PATCH", { body: { watch: true } }), context("1"));
    await PATCH(apiRequest("/api/companies/1", "PATCH", { body: { watch: false } }), context("1"));
    expect(ingestMock.runAtsIngest).not.toHaveBeenCalled();
  });
});
