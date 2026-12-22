// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import { GET } from "./route";

const { exportsMock } = vi.hoisted(() => ({ exportsMock: { getExportFile: vi.fn() } }));

vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/resume/tailor/export", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/resume/tailor/export")>()),
  getExportFile: exportsMock.getExportFile,
}));

const context = (id: string) => ({ params: Promise.resolve({ id }) });

describe("GET /api/resume-exports/[id]", () => {
  it("serves the file as an attachment, never inline", async () => {
    exportsMock.getExportFile.mockResolvedValue({ id: 1, format: "pdf", filename: "jordan-example-acme.pdf", bytes: new Uint8Array([37, 80, 68, 70]) });
    const response = await GET(new Request("http://localhost:3000/api/resume-exports/1"), context("1"));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/pdf");
    expect(response.headers.get("content-disposition")).toMatch(/^attachment; filename="jordan-example-acme.pdf"/);
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([37, 80, 68, 70]));
  });

  it("404s an unknown export and 400s a bad ID", async () => {
    exportsMock.getExportFile.mockResolvedValue(null);
    expect((await GET(new Request("http://localhost:3000/api/resume-exports/9"), context("9"))).status).toBe(404);
    expect((await GET(new Request("http://localhost:3000/api/resume-exports/x"), context("x"))).status).toBe(400);
  });
});
