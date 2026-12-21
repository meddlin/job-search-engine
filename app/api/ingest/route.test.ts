// @vitest-environment node
import { vi } from "vitest";
import { describeCrossSiteGuard } from "@/lib/http/guard.testing";

const { sourcesMock } = vi.hoisted(() => ({
  sourcesMock: {
    getSourceStatuses: vi.fn(),
    runSource: vi.fn(),
    isSourceKey: (value: unknown) => value === "ats_boards" || value === "gmail_alerts",
  },
}));

vi.mock("@/lib/jobs/sources", () => sourcesMock);
vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  return { ...actual, after: (callback: () => unknown) => void callback() };
});

import { POST } from "./route";

describeCrossSiteGuard({
  method: "POST",
  path: "/api/ingest",
  send: POST,
  body: { source: "ats_boards" },
  arrange: () => {
    sourcesMock.getSourceStatuses.mockResolvedValue([
      { key: "ats_boards", label: "Employer boards", configured: true, configurationHint: null, running: false },
    ]);
    sourcesMock.runSource.mockResolvedValue({});
  },
  effect: () => sourcesMock.runSource,
  okStatus: 202,
});
