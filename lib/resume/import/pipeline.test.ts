// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { SYNTHETIC_RESUME_LINES } from "./__fixtures__/synthetic";
import { deleteDocument, STALE_STRUCTURING_MS, structureDocument } from "./pipeline";

const TEXT = SYNTHETIC_RESUME_LINES.join("\n");
const NOW = new Date("2026-12-17T12:00:00Z");

const summaryRow = {
  id: 1,
  filename: "r.pdf",
  mimeType: "application/pdf",
  sizeBytes: 10,
  status: "review",
  pageCount: 1,
  errorMessage: null,
  createdAt: NOW,
  importedAt: null,
  _count: { bulletSources: 0 },
};

function client() {
  return {
    resumeDocument: {
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findUnique: vi.fn(async ({ select }: { select: Record<string, unknown> }) =>
        "extractedText" in select && Object.keys(select).length === 1 ? { extractedText: TEXT } : summaryRow,
      ),
      delete: vi.fn(),
    },
    role: { findMany: vi.fn() },
  };
}

function ollama(content: unknown, status = 200) {
  return vi.fn(async () => new Response(JSON.stringify({ message: { content: JSON.stringify(content) } }), { status }));
}

const reply = {
  basics: { name: "Jordan Example", email: "", phone: "", location: "", links: [] },
  work: [{ employer: "Contoso Robotics", title: "Senior Software Engineer", location: "", startDate: "Jan 2021", endDate: "Present", highlights: ["Added SAST with Semgrep to CI/CD for every repository"] }],
  education: [],
  certificates: [],
  skills: [],
  uncertain: [],
};

describe("structureDocument", () => {
  beforeEach(() => vi.clearAllMocks());

  it("claims the document, runs the model and stores the checked draft", async () => {
    const db = client();
    const result = await structureDocument(db as never, 1, { fetchImpl: ollama(reply), now: NOW });

    expect(result).toMatchObject({ status: 200, document: { id: 1, status: "review" } });
    const [claim, store] = db.resumeDocument.updateMany.mock.calls.map((call) => call[0]);
    expect(claim.data).toEqual({ status: "structuring", errorMessage: null });
    expect(claim.where.OR[1]).toEqual({ status: "structuring", updatedAt: { lt: new Date(NOW.getTime() - STALE_STRUCTURING_MS) } });
    expect(store.where).toEqual({ id: 1, status: "structuring" });
    expect(store.data).toMatchObject({ status: "review", llmModel: "qwen3:8b", promptVersion: "resume-import-v1", errorMessage: null });
    expect(store.data.draft.roles[0]).toMatchObject({ employer: "Contoso Robotics", start: "2021-01", current: true });
    expect(store.data.draft.roles[0].bullets[0]).toMatchObject({ match: "verbatim" });
  });

  it("refuses to start a second run while one is in progress", async () => {
    const db = client();
    db.resumeDocument.updateMany.mockResolvedValue({ count: 0 });
    db.resumeDocument.findUnique.mockResolvedValue({ status: "structuring" } as never);
    const fetchImpl = ollama(reply);
    expect(await structureDocument(db as never, 1, { fetchImpl })).toEqual({ status: 409, error: "This resume is already being structured." });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("marks the document failed when the model can't be reached", async () => {
    const db = client();
    const result = await structureDocument(db as never, 1, { fetchImpl: ollama({}, 500), now: NOW });
    expect(result).toMatchObject({ status: 502, error: expect.stringContaining("Is Ollama running?") });
    expect(db.resumeDocument.updateMany.mock.calls[1][0]).toEqual({
      where: { id: 1, status: "structuring" },
      data: { status: "failed", errorMessage: expect.stringContaining("HTTP 500") },
    });
  });

  it("reports a missing or imported document", async () => {
    const db = client();
    db.resumeDocument.updateMany.mockResolvedValue({ count: 0 });
    db.resumeDocument.findUnique.mockResolvedValueOnce(null as never);
    expect(await structureDocument(db as never, 1)).toMatchObject({ status: 404 });
    db.resumeDocument.findUnique.mockResolvedValueOnce({ status: "imported" } as never);
    expect(await structureDocument(db as never, 1)).toMatchObject({ status: 409, error: expect.stringContaining("already imported") });
  });
});

describe("deleteDocument", () => {
  it("keeps imported resumes, which bullets cite as their source", async () => {
    const db = client();
    db.resumeDocument.findUnique.mockResolvedValue({ status: "imported" } as never);
    expect(await deleteDocument(db as never, 1)).toMatchObject({ status: 409 });
    expect(db.resumeDocument.delete).not.toHaveBeenCalled();

    db.resumeDocument.findUnique.mockResolvedValue({ status: "review" } as never);
    expect(await deleteDocument(db as never, 1)).toEqual({ status: 200 });
    expect(db.resumeDocument.delete).toHaveBeenCalledWith({ where: { id: 1 } });
  });
});
