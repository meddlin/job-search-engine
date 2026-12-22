// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { apiRequest, describeCrossSiteGuard } from "@/lib/http/guard.testing";

import { GET, POST } from "./route";

const { service } = vi.hoisted(() => ({
  service: { tailorPosting: vi.fn(), getTailorPage: vi.fn() },
}));

vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/resume/tailor/service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/resume/tailor/service")>()),
  tailorPosting: service.tailorPosting,
  getTailorPage: service.getTailorPage,
}));

const context = (postingId: string) => ({ params: Promise.resolve({ postingId }) });

describe("/api/tailor/[postingId]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    service.tailorPosting.mockResolvedValue({ id: 9, warnings: [] });
    service.getTailorPage.mockResolvedValue({ posting: { id: 3 } });
  });

  it("tailors a new draft for a track", async () => {
    const response = await POST(apiRequest("/api/tailor/3", "POST", { body: { track: "appsec", reextract: true } }), context("3"));
    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toEqual({ id: 9, warnings: [] });
    expect(service.tailorPosting).toHaveBeenCalledWith({}, 3, { track: "appsec", reextract: true });
  });

  it("rejects a bad track or ID", async () => {
    expect((await POST(apiRequest("/api/tailor/3", "POST", { body: { track: "ceo" } }), context("3"))).status).toBe(400);
    expect((await POST(apiRequest("/api/tailor/x", "POST", { body: { track: "swe" } }), context("x"))).status).toBe(400);
    expect(service.tailorPosting).not.toHaveBeenCalled();
  });

  it("passes a TailorError's status and details through", async () => {
    const { TailorError } = await import("@/lib/resume/tailor/service");
    service.tailorPosting.mockRejectedValue(new TailorError("No approved bullets", 422, ["detail"]));
    const response = await POST(apiRequest("/api/tailor/3", "POST", { body: { track: "swe" } }), context("3"));
    expect(response.status).toBe(422);
    await expect(response.json()).resolves.toEqual({ error: "No approved bullets", details: ["detail"] });
  });

  it("loads the page data, with an optional draft", async () => {
    const response = await GET(new Request("http://localhost:3000/api/tailor/3?draft=12"), context("3"));
    expect(response.status).toBe(200);
    expect(service.getTailorPage).toHaveBeenCalledWith({}, 3, 12);
  });
});

describeCrossSiteGuard({
  method: "POST",
  path: "/api/tailor/3",
  send: (request) => POST(request, context("3")),
  body: { track: "swe" },
  arrange: () => service.tailorPosting.mockResolvedValue({ id: 9, warnings: [] }),
  effect: () => service.tailorPosting,
  okStatus: 201,
});
