import { createHash } from "node:crypto";

import { readZipEntries } from "./zip";

/** Largest resume accepted for upload. */
export const MAX_RESUME_BYTES = 5 * 1024 * 1024;
/** A DOCX may not expand to more than this when unzipped (zip-bomb guard). */
export const MAX_DOCX_EXPANDED_BYTES = 50 * 1024 * 1024;
export const MAX_DOCX_ENTRIES = 2000;

export type ResumeKind = "pdf" | "docx";

export const RESUME_MIME_TYPES: Record<ResumeKind, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};

export type DetectResult =
  | { ok: true; kind: ResumeKind; mimeType: string }
  | { ok: false; status: 413 | 415 | 422; error: string };

function startsWith(bytes: Uint8Array, signature: number[]): boolean {
  return signature.every((byte, index) => bytes[index] === byte);
}

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d]; // "%PDF-"
const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04]; // "PK\3\4"
const OLE_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]; // legacy .doc

/**
 * Decides what an upload is from its bytes, never its name or the browser's
 * MIME type, and enforces the size cap.
 */
export function detectResumeType(bytes: Uint8Array): DetectResult {
  if (bytes.byteLength > MAX_RESUME_BYTES) {
    return { ok: false, status: 413, error: `The file is larger than ${MAX_RESUME_BYTES / 1024 / 1024} MB.` };
  }
  if (bytes.byteLength === 0) return { ok: false, status: 422, error: "The file is empty." };

  if (startsWith(bytes, PDF_MAGIC)) return { ok: true, kind: "pdf", mimeType: RESUME_MIME_TYPES.pdf };

  if (startsWith(bytes, OLE_MAGIC)) {
    return {
      ok: false,
      status: 415,
      error: "This is an old Word .doc file. Save it as .docx or PDF and upload that.",
    };
  }

  if (startsWith(bytes, ZIP_MAGIC)) {
    const entries = readZipEntries(bytes);
    if (!entries) return { ok: false, status: 422, error: "The ZIP container is damaged or unsupported." };
    const names = new Set(entries.map((entry) => entry.name));
    if (!names.has("[Content_Types].xml") || !names.has("word/document.xml")) {
      return { ok: false, status: 415, error: "This is a ZIP file but not a Word document." };
    }
    if (entries.some((entry) => entry.encrypted)) {
      return { ok: false, status: 422, error: "The Word document is encrypted." };
    }
    const expanded = entries.reduce((total, entry) => total + entry.uncompressedSize, 0);
    if (entries.length > MAX_DOCX_ENTRIES || expanded > MAX_DOCX_EXPANDED_BYTES) {
      return { ok: false, status: 422, error: "The Word document expands to an unreasonable size." };
    }
    return { ok: true, kind: "docx", mimeType: RESUME_MIME_TYPES.docx };
  }

  return { ok: false, status: 415, error: "Only PDF and Word (.docx) files are supported." };
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** A display-safe file name: no path, no control characters, at most 255 characters. */
export function cleanFilename(name: string | null | undefined, kind: ResumeKind): string {
  const base = (name ?? "").split(/[\\/]/).pop() ?? "";
  const cleaned = base.replace(/\p{Cc}/gu, "").replace(/\s+/g, " ").trim().slice(0, 255);
  return cleaned || `resume.${kind}`;
}
