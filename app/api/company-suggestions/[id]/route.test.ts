// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { apiRequest, describeCrossSiteGuard } from "@/lib/http/guard.testing";

const { suggestionsMock, ingestMock, resolverMock } = vi.hoisted(() => ({
  suggestionsMock: { applySuggestionAction: vi.fn() },
  ingestMock: { runAtsIngest: vi.fn() },
  resolverMock: { runAlertResolution: vi.fn() },
}));

vi.mock("@/lib/jobs/resolve/suggestions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/jobs/resolve/suggestions")>();
  return { ...actual, applySuggestionAction: suggestionsMock.applySuggestionAction };
});
vi.mock("@/lib/jobs/ingest/atsBoards", () => ingestMock);
vi.mock("@/lib/jobs/resolve/alertResolver", () => resolverMock);
vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  return { ...actual, after: (callback: () => unknown) => void callback() };
});

import { PATCH } from "./route";

const context = (id: string) => ({ params: Promise.resolve({ id }) });

describeCrossSiteGuard({
  method: "PATCH",
  path: "/api/company-suggestions/1",
  send: (request) => PATCH(request, context("1")),
  body: { action: "dismiss" },
  arrange: () => suggestionsMock.applySuggestionAction.mockResolvedValue({ ok: true, companyId: null }),
  effect: () => suggestionsMock.applySuggestionAction,
  okStatus: 200,
});

describe("PATCH /api/company-suggestions/[id]", () => {
  beforeEach(() => vi.clearAllMocks());

  it("rejects bad ids and unknown actions before doing anything", async () => {
    expect((await PATCH(apiRequest("/api/company-suggestions/x", "PATCH", { body: { action: "watch" } }), context("x"))).status).toBe(400);
    expect((await PATCH(apiRequest("/api/company-suggestions/1", "PATCH", { body: { action: "delete" } }), context("1"))).status).toBe(400);
    expect(suggestionsMock.applySuggestionAction).not.toHaveBeenCalled();
  });

  it("passes through a not-found or conflict result", async () => {
    suggestionsMock.applySuggestionAction.mockResolvedValue({ ok: false, status: 404, error: "Suggestion not found" });
    const response = await PATCH(apiRequest("/api/company-suggestions/9", "PATCH", { body: { action: "watch" } }), context("9"));
    expect(response.status).toBe(404);
  });

  it("watching polls the board and then folds the company's alert jobs in", async () => {
    suggestionsMock.applySuggestionAction.mockResolvedValue({ ok: true, companyId: 7 });
    const response = await PATCH(apiRequest("/api/company-suggestions/1", "PATCH", { body: { action: "watch" } }), context("1"));
    expect(response.status).toBe(200);
    await vi.waitFor(() => expect(resolverMock.runAlertResolution).toHaveBeenCalledWith({ trigger: "manual" }));
    expect(ingestMock.runAtsIngest).toHaveBeenCalledWith({ trigger: "manual", companyIds: [7] });
  });

  it("does not poll for dismiss", async () => {
    suggestionsMock.applySuggestionAction.mockResolvedValue({ ok: true, companyId: 7 });
    await PATCH(apiRequest("/api/company-suggestions/1", "PATCH", { body: { action: "dismiss" } }), context("1"));
    expect(ingestMock.runAtsIngest).not.toHaveBeenCalled();
  });
});
