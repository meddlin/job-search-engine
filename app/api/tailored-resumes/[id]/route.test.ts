// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { apiRequest, describeCrossSiteGuard } from "@/lib/http/guard.testing";

import { POST as APPROVE } from "./approve/route";
import { POST as ADD } from "./bullets/route";
import { DELETE as REMOVE, PATCH as DECIDE } from "./bullets/[bulletId]/route";
import { POST as EXPORT } from "./exports/route";

const { service, exporter } = vi.hoisted(() => ({
  service: { decideBullet: vi.fn(), removeBullet: vi.fn(), addBankBullet: vi.fn(), approveTailoredResume: vi.fn() },
  exporter: { createExport: vi.fn() },
}));

vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/resume/tailor/service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/resume/tailor/service")>()),
  ...service,
}));
vi.mock("@/lib/resume/tailor/export", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/resume/tailor/export")>()),
  createExport: exporter.createExport,
}));

const idContext = (id: string) => ({ params: Promise.resolve({ id }) });
const bulletContext = (id: string, bulletId: string) => ({ params: Promise.resolve({ id, bulletId }) });

beforeEach(() => {
  vi.clearAllMocks();
  for (const fn of Object.values(service)) fn.mockResolvedValue({ id: 5, status: "draft" });
  exporter.createExport.mockResolvedValue({ id: 1, format: "pdf" });
});

describe("PATCH /api/tailored-resumes/[id]/bullets/[bulletId]", () => {
  it("accepts accept, reject and edit decisions", async () => {
    for (const body of [{ decision: "accept" }, { decision: "reject" }, { decision: "edit", text: "  New   text " }]) {
      const response = await DECIDE(apiRequest("/api/tailored-resumes/5/bullets/7", "PATCH", { body }), bulletContext("5", "7"));
      expect(response.status).toBe(200);
    }
    expect(service.decideBullet).toHaveBeenLastCalledWith({}, 5, 7, { decision: "edit", text: "New text" });
  });

  it("rejects an unknown decision or an empty edit", async () => {
    expect((await DECIDE(apiRequest("/api/tailored-resumes/5/bullets/7", "PATCH", { body: { decision: "publish" } }), bulletContext("5", "7"))).status).toBe(400);
    expect((await DECIDE(apiRequest("/api/tailored-resumes/5/bullets/7", "PATCH", { body: { decision: "edit", text: " " } }), bulletContext("5", "7"))).status).toBe(400);
    expect(service.decideBullet).not.toHaveBeenCalled();
  });

  it("returns the verifier's violations when an edit fails", async () => {
    const { TailorError } = await import("@/lib/resume/tailor/service");
    service.decideBullet.mockRejectedValue(new TailorError("Your edit didn't pass the verifier, so it wasn't saved.", 422, ['"45%" is not in the source bullet(s).']));
    const response = await DECIDE(apiRequest("/api/tailored-resumes/5/bullets/7", "PATCH", { body: { decision: "edit", text: "x" } }), bulletContext("5", "7"));
    expect(response.status).toBe(422);
    await expect(response.json()).resolves.toMatchObject({ details: ['"45%" is not in the source bullet(s).'] });
  });
});

describe("POST /api/tailored-resumes/[id]/exports", () => {
  it("requires pdf or docx", async () => {
    expect((await EXPORT(apiRequest("/api/tailored-resumes/5/exports", "POST", { body: { format: "html" } }), idContext("5"))).status).toBe(400);
    expect(exporter.createExport).not.toHaveBeenCalled();
  });

  it("returns the round-trip report when the gate fails", async () => {
    const { RoundTripFailedError } = await import("@/lib/resume/tailor/export");
    const report = { ok: false, format: "pdf" as const, extractor: "unpdf", extractedChars: 10, checks: [{ name: "name_first" as const, ok: false, detail: "nope" }] };
    exporter.createExport.mockRejectedValue(new RoundTripFailedError(report));
    const response = await EXPORT(apiRequest("/api/tailored-resumes/5/exports", "POST", { body: { format: "pdf" } }), idContext("5"));
    expect(response.status).toBe(422);
    await expect(response.json()).resolves.toMatchObject({ details: ["nope"], report });
  });
});

describe("POST /api/tailored-resumes/[id]/bullets", () => {
  it("requires a bank bullet ID", async () => {
    expect((await ADD(apiRequest("/api/tailored-resumes/5/bullets", "POST", { body: { bulletId: "7" } }), idContext("5"))).status).toBe(400);
  });
});

describeCrossSiteGuard({
  method: "PATCH",
  path: "/api/tailored-resumes/5/bullets/7",
  send: (request) => DECIDE(request, bulletContext("5", "7")),
  body: { decision: "accept" },
  effect: () => service.decideBullet,
  okStatus: 200,
});

describeCrossSiteGuard({
  method: "DELETE",
  path: "/api/tailored-resumes/5/bullets/7",
  send: (request) => REMOVE(request, bulletContext("5", "7")),
  effect: () => service.removeBullet,
  okStatus: 200,
});

describeCrossSiteGuard({
  method: "POST",
  path: "/api/tailored-resumes/5/bullets",
  send: (request) => ADD(request, idContext("5")),
  body: { bulletId: 7 },
  effect: () => service.addBankBullet,
  okStatus: 201,
});

describeCrossSiteGuard({
  method: "POST",
  path: "/api/tailored-resumes/5/approve",
  send: (request) => APPROVE(request, idContext("5")),
  body: {},
  effect: () => service.approveTailoredResume,
  okStatus: 200,
});

describeCrossSiteGuard({
  method: "POST",
  path: "/api/tailored-resumes/5/exports",
  send: (request) => EXPORT(request, idContext("5")),
  body: { format: "docx" },
  effect: () => exporter.createExport,
  okStatus: 201,
});
