// @vitest-environment node
import { describe, expect, it } from "vitest";

import { docxParts, makeDocx, makePdf, makeZip } from "./__fixtures__/synthetic";
import { cleanFilename, detectResumeType, MAX_DOCX_EXPANDED_BYTES, MAX_RESUME_BYTES, sha256Hex } from "./detect";
import { readZipEntries } from "./zip";

describe("detectResumeType", () => {
  it("recognizes a PDF by its %PDF- header", () => {
    expect(detectResumeType(makePdf([["Hello"]]))).toEqual({ ok: true, kind: "pdf", mimeType: "application/pdf" });
  });

  it("recognizes a DOCX by its ZIP entries", () => {
    const result = detectResumeType(makeDocx(["Hello"]));
    expect(result).toMatchObject({ ok: true, kind: "docx" });
  });

  it("ignores what the file claims to be: text named resume.pdf is refused", () => {
    const bytes = new TextEncoder().encode("Totally a PDF, trust me");
    expect(detectResumeType(bytes)).toMatchObject({ ok: false, status: 415 });
  });

  it("refuses a ZIP that isn't a Word document (e.g. a spreadsheet)", () => {
    const xlsx = makeZip([
      { name: "[Content_Types].xml", data: "<Types/>" },
      { name: "xl/workbook.xml", data: "<workbook/>" },
    ]);
    expect(detectResumeType(xlsx)).toMatchObject({ ok: false, status: 415, error: expect.stringContaining("not a Word") });
  });

  it("explains that legacy .doc files must be converted", () => {
    const ole = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0]);
    expect(detectResumeType(ole)).toMatchObject({ ok: false, status: 415, error: expect.stringContaining(".docx") });
  });

  it("refuses a DOCX that claims to expand past the limit (zip bomb)", () => {
    const parts = docxParts(["Hello"]);
    parts[2] = { ...parts[2], declaredSize: MAX_DOCX_EXPANDED_BYTES + 1 };
    expect(detectResumeType(makeZip(parts))).toMatchObject({ ok: false, status: 422, error: expect.stringContaining("unreasonable") });
  });

  it("refuses a damaged ZIP", () => {
    const bytes = makeDocx(["Hello"]).slice(0, 60);
    expect(detectResumeType(bytes)).toMatchObject({ ok: false, status: 422 });
  });

  it("enforces the 5 MB cap before looking at the content", () => {
    const atCap = new Uint8Array(MAX_RESUME_BYTES);
    atCap.set(new TextEncoder().encode("%PDF-1.4"));
    expect(detectResumeType(atCap)).toMatchObject({ ok: true, kind: "pdf" });

    const overCap = new Uint8Array(MAX_RESUME_BYTES + 1);
    overCap.set(new TextEncoder().encode("%PDF-1.4"));
    expect(detectResumeType(overCap)).toMatchObject({ ok: false, status: 413 });
  });

  it("refuses an empty file", () => {
    expect(detectResumeType(new Uint8Array())).toMatchObject({ ok: false, status: 422 });
  });
});

describe("readZipEntries", () => {
  it("lists entries with their sizes without decompressing", () => {
    const entries = readZipEntries(makeZip([{ name: "a.txt", data: "hello" }, { name: "b/c.xml", data: "<x/>", declaredSize: 999 }]));
    expect(entries).toEqual([
      { name: "a.txt", compressedSize: 5, uncompressedSize: 5, encrypted: false },
      { name: "b/c.xml", compressedSize: 4, uncompressedSize: 999, encrypted: false },
    ]);
  });

  it("returns null for bytes that aren't a ZIP", () => {
    expect(readZipEntries(new TextEncoder().encode("not a zip at all, just some text here"))).toBeNull();
  });
});

describe("helpers", () => {
  it("hashes bytes with SHA-256", () => {
    expect(sha256Hex(new TextEncoder().encode("abc"))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("cleans file names", () => {
    expect(cleanFilename("C:\\Users\\me\\Old Resume\u0007.pdf", "pdf")).toBe("Old Resume.pdf");
    expect(cleanFilename("../../etc/passwd", "docx")).toBe("passwd");
    expect(cleanFilename("", "docx")).toBe("resume.docx");
  });
});
