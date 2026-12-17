// @vitest-environment node
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { makeDocx, makePdf, SYNTHETIC_RESUME_LINES } from "./__fixtures__/synthetic";
import { cleanExtractedText, extractResumeText, ExtractionError } from "./extract";

const scratch = mkdtempSync(join(tmpdir(), "resume-extract-test-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

describe("extractResumeText", () => {
  it("extracts the text of a generated PDF with unpdf", async () => {
    const result = await extractResumeText(makePdf([SYNTHETIC_RESUME_LINES]), "pdf");
    expect(result.extractor).toMatch(/^unpdf@\d/);
    expect(result.pageCount).toBe(1);
    expect(result.text).toContain("Senior Software Engineer, Contoso Robotics");
    expect(result.text).toContain("• Led migration of 40 services from VMs to k8s, cutting deploy time by 60%");
    expect(result.text.split("\n")).toContain("Jan 2021 – Present | Remote");
  });

  it("extracts the text of a generated DOCX with mammoth", async () => {
    const result = await extractResumeText(makeDocx(SYNTHETIC_RESUME_LINES), "docx");
    expect(result.extractor).toMatch(/^mammoth@\d/);
    expect(result.pageCount).toBeNull();
    expect(result.text).toContain("• Reduced p99 API latency from 900 ms to 250 ms with Redis caching");
    expect(result.text).toContain("OSCP, Offensive Security, 2022");
  });

  it("refuses a PDF over the page cap", async () => {
    const pages = Array.from({ length: 4 }, (_, index) => [`Page ${index + 1} of a long document with plenty of words`]);
    await expect(extractResumeText(makePdf(pages), "pdf", { maxPages: 3 })).rejects.toMatchObject({
      code: "too_many_pages",
      message: expect.stringContaining("4 pages"),
    });
  });

  it("reports a PDF without a text layer", async () => {
    await expect(extractResumeText(makePdf([[]]), "pdf")).rejects.toMatchObject({ code: "no_text" });
  });

  it("reports a document the parser can't read", async () => {
    const broken = new TextEncoder().encode("%PDF-1.4\nthis is not really a pdf");
    await expect(extractResumeText(broken, "pdf")).rejects.toBeInstanceOf(ExtractionError);
  });

  it("kills an extractor that runs past the timeout", async () => {
    const hang = join(scratch, "hang.mjs");
    writeFileSync(hang, "setInterval(() => {}, 1000);\n");
    const started = Date.now();
    await expect(extractResumeText(makePdf([["x"]]), "pdf", { scriptPath: hang, timeoutMs: 300 })).rejects.toMatchObject({
      code: "timeout",
    });
    expect(Date.now() - started).toBeLessThan(5000);
  });

  it("does not hand the parent's secrets to the extractor", async () => {
    const probe = join(scratch, "env.mjs");
    writeFileSync(
      probe,
      'process.stdout.write(JSON.stringify({ ok: true, text: "Environment ".repeat(10) + Object.keys(process.env).sort().join(" "), pageCount: 1, extractor: "probe" }));\n',
    );
    process.env.RESUME_TEST_SECRET = "hunter2";
    try {
      const result = await extractResumeText(makePdf([["x"]]), "pdf", { scriptPath: probe });
      expect(result.text).not.toContain("RESUME_TEST_SECRET");
      expect(result.text).not.toContain("DATABASE_URL");
    } finally {
      delete process.env.RESUME_TEST_SECRET;
    }
  });
});

describe("cleanExtractedText", () => {
  it("normalizes line endings and drops control characters", () => {
    expect(cleanExtractedText("a\r\nb\u0000c\t d  \n\n\n\ne")).toBe("a\nbc\t d\n\ne");
  });
});
