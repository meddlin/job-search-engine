// @vitest-environment node
import { vi } from "vitest";
import { describeCrossSiteGuard } from "@/lib/http/guard.testing";

const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    dataEntry: { deleteMany: vi.fn(), create: vi.fn() },
    person: { deleteMany: vi.fn(), create: vi.fn() },
  },
}));

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));

import { DELETE } from "./route";

// A cross-site DELETE here would wipe the data table and the people list.
describeCrossSiteGuard({
  method: "DELETE",
  path: "/api/seed",
  send: DELETE,
  arrange: () => {
    for (const mock of [
      prismaMock.dataEntry.deleteMany,
      prismaMock.dataEntry.create,
      prismaMock.person.deleteMany,
      prismaMock.person.create,
    ]) {
      mock.mockResolvedValue({});
    }
  },
  effect: () => prismaMock.dataEntry.deleteMany,
  okStatus: 200,
});
