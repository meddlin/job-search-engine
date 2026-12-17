// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { makeDocx, makePdf, SYNTHETIC_RESUME_LINES } from "@/lib/resume/import/__fixtures__/synthetic";
import { MAX_RESUME_BYTES } from "@/lib/resume/import/detect";

import { GET, POST } from "./route";

const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    resumeDocument: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
    },
  },
}));

vi.mock("@/lib/prisma", () => ({
  prisma: prismaMock,
}));

const row = {
  id: 1,
  filename: "resume.pdf",
  mimeType: "application/pdf",
  sizeBytes: 100,
  status: "extracted",
  pageCount: 1,
  errorMessage: null,
  createdAt: new Date("2026-12-17T12:00:00Z"),
  importedAt: null,
  _count: { bulletSources: 0 },
};

function upload(bytes: Uint8Array, name: string, type: string, headers: Record<string, string> = {}) {
  const form = new FormData();
  form.append("file", new File([Buffer.from(bytes)], name, { type }));
  return new Request("http://localhost:3000/api/resumes", { method: "POST", body: form, headers });
}

/** The same upload with the multipart body already encoded, as a server receives it from the network. */
async function encodedUpload(bytes: Uint8Array, name: string, type: string) {
  const form = new FormData();
  form.append("file", new File([Buffer.from(bytes)], name, { type }));
  const encoded = new Response(form);
  return new Request("http://localhost:3000/api/resumes", {
    method: "POST",
    body: new Uint8Array(await encoded.arrayBuffer()),
    headers: { "content-type": encoded.headers.get("content-type")! },
  });
}

describe("/api/resumes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.resumeDocument.findUnique.mockResolvedValue(null);
    prismaMock.resumeDocument.create.mockImplementation(async ({ data }) => ({ ...row, filename: data.filename, mimeType: data.mimeType }));
  });

  it("lists uploaded resumes without their bytes", async () => {
    prismaMock.resumeDocument.findMany.mockResolvedValue([row]);
    const response = await GET();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.documents[0]).toMatchObject({ id: 1, filename: "resume.pdf", createdAt: "2026-12-17T12:00:00.000Z", bulletCount: 0 });
    expect(prismaMock.resumeDocument.findMany.mock.calls[0][0].select).not.toHaveProperty("bytes");
  });

  it("stores a PDF with its hash and extracted text", async () => {
    const pdf = makePdf([SYNTHETIC_RESUME_LINES]);
    const response = await POST(upload(pdf, "Old Resume.pdf", "application/pdf"));

    expect(response.status).toBe(201);
    const data = prismaMock.resumeDocument.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      filename: "Old Resume.pdf",
      mimeType: "application/pdf",
      sizeBytes: pdf.byteLength,
      status: "extracted",
      pageCount: 1,
      extractor: expect.stringMatching(/^unpdf@/),
    });
    expect(data.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(Buffer.from(data.bytes).equals(Buffer.from(pdf))).toBe(true);
    expect(data.extractedText).toContain("Contoso Robotics");
  });

  it("decides the type from the bytes, not the name or the browser's MIME type", async () => {
    const docx = makeDocx(SYNTHETIC_RESUME_LINES);
    const response = await POST(upload(docx, "resume.pdf", "application/pdf"));
    expect(response.status).toBe(201);
    expect(prismaMock.resumeDocument.create.mock.calls[0][0].data.mimeType).toBe(
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );

    const fake = await POST(upload(new TextEncoder().encode("<html>not a resume</html>"), "resume.pdf", "application/pdf"));
    expect(fake.status).toBe(415);
    expect(prismaMock.resumeDocument.create).toHaveBeenCalledTimes(1);
  });

  it("refuses files over 5 MB", async () => {
    const big = new Uint8Array(MAX_RESUME_BYTES + 1);
    big.set(new TextEncoder().encode("%PDF-1.4"));
    const response = await POST(upload(big, "big.pdf", "application/pdf"));
    expect(response.status).toBe(413);

    const huge = new Uint8Array(MAX_RESUME_BYTES + 200 * 1024);
    expect((await POST(await encodedUpload(huge, "huge.pdf", "application/pdf"))).status).toBe(413);

    const declared = await POST(upload(new Uint8Array(10), "x.pdf", "application/pdf", { "content-length": String(50 * 1024 * 1024) }));
    expect(declared.status).toBe(413);
    expect(prismaMock.resumeDocument.create).not.toHaveBeenCalled();
  });

  it("reports a file that was already uploaded", async () => {
    prismaMock.resumeDocument.findUnique.mockResolvedValue({ id: 9, filename: "earlier.pdf" });
    const response = await POST(upload(makePdf([SYNTHETIC_RESUME_LINES]), "again.pdf", "application/pdf"));
    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({ id: 9, error: expect.stringContaining("earlier.pdf") });
  });

  it("refuses a PDF with no text layer without storing it", async () => {
    const response = await POST(upload(makePdf([[]]), "scan.pdf", "application/pdf"));
    expect(response.status).toBe(422);
    await expect(response.json()).resolves.toMatchObject({ error: expect.stringContaining("OCR") });
    expect(prismaMock.resumeDocument.create).not.toHaveBeenCalled();
  });

  it("refuses cross-site uploads and non-multipart bodies", async () => {
    const crossSite = await POST(upload(makePdf([SYNTHETIC_RESUME_LINES]), "r.pdf", "application/pdf", { "sec-fetch-site": "cross-site" }));
    expect(crossSite.status).toBe(403);
    const otherOrigin = await POST(
      upload(makePdf([SYNTHETIC_RESUME_LINES]), "r.pdf", "application/pdf", { origin: "https://evil.example", host: "localhost:3000" }),
    );
    expect(otherOrigin.status).toBe(403);

    const json = await POST(
      new Request("http://localhost:3000/api/resumes", { method: "POST", body: "{}", headers: { "content-type": "application/json" } }),
    );
    expect(json.status).toBe(415);
    expect(prismaMock.resumeDocument.create).not.toHaveBeenCalled();
  });
});
