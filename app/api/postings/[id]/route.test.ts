// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { describeCrossSiteGuard } from "@/lib/http/guard.testing";

const { reviewMock } = vi.hoisted(() => ({
  reviewMock: { applyTriage: vi.fn(), getPostingDetail: vi.fn() },
}));

vi.mock("@/lib/jobs/review", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/jobs/review")>();
  return { ...actual, applyTriage: reviewMock.applyTriage, getPostingDetail: reviewMock.getPostingDetail };
});

import { GET, PATCH } from "./route";

const context = (id: string) => ({ params: Promise.resolve({ id }) });
const patchRequest = (body: unknown) =>
  new Request("http://localhost/api/postings/1", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

describe("/api/postings/[id]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects bad IDs and unknown postings", async () => {
    expect((await GET(new Request("http://localhost"), context("abc"))).status).toBe(400);
    reviewMock.getPostingDetail.mockResolvedValue(null);
    expect((await GET(new Request("http://localhost"), context("5"))).status).toBe(404);
  });

  it("returns the posting detail", async () => {
    reviewMock.getPostingDetail.mockResolvedValue({ id: 5, title: "Senior AppSec Engineer" });
    const response = await GET(new Request("http://localhost"), context("5"));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ id: 5, title: "Senior AppSec Engineer" });
  });

  it("validates triage actions before touching the database", async () => {
    expect((await PATCH(patchRequest("{not json"), context("1"))).status).toBe(400);
    const bad = await PATCH(patchRequest({ action: "dismiss", reason: "nope" }), context("1"));
    expect(bad.status).toBe(400);
    expect(reviewMock.applyTriage).not.toHaveBeenCalled();
  });

  it("applies a valid action", async () => {
    reviewMock.applyTriage.mockResolvedValue({
      posting: { id: 1, triage: "shortlisted", dismissReason: null, snoozedUntil: null },
      applicationId: 12,
    });
    const response = await PATCH(patchRequest({ action: "shortlist" }), context("1"));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      id: 1,
      triage: "shortlisted",
      dismissReason: null,
      snoozedUntil: null,
      applicationId: 12,
    });
    expect(reviewMock.applyTriage).toHaveBeenCalledWith(1, { action: "shortlist" });
  });

  it("returns 404 when the posting disappears", async () => {
    reviewMock.applyTriage.mockResolvedValue(null);
    expect((await PATCH(patchRequest({ action: "restore" }), context("1"))).status).toBe(404);
  });
});

describeCrossSiteGuard({
  method: "PATCH",
  path: "/api/postings/1",
  send: (request) => PATCH(request, context("1")),
  body: { action: "shortlist" },
  arrange: () =>
    reviewMock.applyTriage.mockResolvedValue({
      posting: { id: 1, triage: "shortlisted", dismissReason: null, snoozedUntil: null },
      applicationId: null,
    }),
  effect: () => reviewMock.applyTriage,
  okStatus: 200,
});
