// @vitest-environment node
import { vi } from "vitest";
import { describeCrossSiteGuard } from "@/lib/http/guard.testing";

const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    company: { findUnique: vi.fn(), update: vi.fn(), delete: vi.fn() },
  },
}));

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));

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
