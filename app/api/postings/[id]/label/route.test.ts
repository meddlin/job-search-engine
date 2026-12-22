// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiRequest, describeCrossSiteGuard } from "@/lib/http/guard.testing";

const { reviewMock } = vi.hoisted(() => ({
  reviewMock: { setEvalLabel: vi.fn(), clearEvalLabel: vi.fn() },
}));

vi.mock("@/lib/jobs/review", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/jobs/review")>();
  return { ...actual, setEvalLabel: reviewMock.setEvalLabel, clearEvalLabel: reviewMock.clearEvalLabel };
});

import { DELETE, PUT } from "./route";

const context = (id: string) => ({ params: Promise.resolve({ id }) });

describeCrossSiteGuard({
  method: "PUT",
  path: "/api/postings/7/label",
  send: (request) => PUT(request, context("7")),
  body: { label: "not_fit", reason: "location" },
  arrange: () => reviewMock.setEvalLabel.mockResolvedValue({ postingId: 7, label: "not_fit", reason: "location" }),
  effect: () => reviewMock.setEvalLabel,
  okStatus: 200,
});

describeCrossSiteGuard({
  method: "DELETE",
  path: "/api/postings/7/label",
  send: (request) => DELETE(request, context("7")),
  arrange: () => reviewMock.clearEvalLabel.mockResolvedValue(1),
  effect: () => reviewMock.clearEvalLabel,
  okStatus: 200,
});

describe("/api/postings/[id]/label", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("saves a fit or not-fit label", async () => {
    reviewMock.setEvalLabel.mockResolvedValue({ postingId: 7, label: "fit", reason: null });
    const response = await PUT(apiRequest("/api/postings/7/label", "PUT", { body: { label: "fit" } }), context("7"));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ postingId: 7, label: "fit", reason: null });
    expect(reviewMock.setEvalLabel).toHaveBeenCalledWith(7, { label: "fit", reason: null });
  });

  it("rejects bad IDs, labels and reasons before touching the database", async () => {
    const send = (id: string, body: unknown) => PUT(apiRequest(`/api/postings/${id}/label`, "PUT", { body }), context(id));
    expect((await send("abc", { label: "fit" })).status).toBe(400);
    expect((await send("7", { label: "maybe" })).status).toBe(400);
    expect((await send("7", { label: "not_fit", reason: "boring" })).status).toBe(400);
    expect(reviewMock.setEvalLabel).not.toHaveBeenCalled();
  });

  it("answers 404 for an unknown posting", async () => {
    reviewMock.setEvalLabel.mockResolvedValue(null);
    const response = await PUT(apiRequest("/api/postings/9/label", "PUT", { body: { label: "fit" } }), context("9"));
    expect(response.status).toBe(404);
  });

  it("removes a label", async () => {
    reviewMock.clearEvalLabel.mockResolvedValue(1);
    const response = await DELETE(apiRequest("/api/postings/7/label", "DELETE"), context("7"));
    await expect(response.json()).resolves.toEqual({ postingId: 7, removed: 1 });
    expect(reviewMock.clearEvalLabel).toHaveBeenCalledWith(7);
  });
});
