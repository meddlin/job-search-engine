// @vitest-environment node
import { vi } from "vitest";
import { describeCrossSiteGuard } from "@/lib/http/guard.testing";

const { prismaMock, storeMock } = vi.hoisted(() => ({
  prismaMock: {
    searchProfile: { findUnique: vi.fn(), update: vi.fn() },
  },
  storeMock: { loadProfiles: vi.fn(), refilterPostings: vi.fn() },
}));

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("@/lib/jobs/store", () => storeMock);
vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  return { ...actual, after: (callback: () => unknown) => void callback() };
});

import { PUT } from "./route";

describeCrossSiteGuard({
  method: "PUT",
  path: "/api/search-profiles",
  send: PUT,
  body: { key: "security", enabled: false, titleInclude: ["security engineer"] },
  arrange: () => {
    prismaMock.searchProfile.findUnique.mockResolvedValue({ key: "security", enabled: true });
    prismaMock.searchProfile.update.mockResolvedValue({ key: "security", enabled: false });
    storeMock.refilterPostings.mockResolvedValue(undefined);
  },
  effect: () => prismaMock.searchProfile.update,
  okStatus: 200,
});
