import { spawn } from "node:child_process";
import { join } from "node:path";

import type { ResumeKind } from "./detect";

export const EXTRACT_TIMEOUT_MS = 20_000;
export const MAX_PDF_PAGES = 10;
/** Text beyond this is cut; no resume is this long. */
export const MAX_EXTRACTED_CHARS = 100_000;
/** Fewer letters than this means there is no text layer (e.g. a scanned PDF). */
const MIN_LETTERS = 40;
const MAX_STDOUT_BYTES = 4 * 1024 * 1024;
const CHILD_MEMORY_MB = 256;

export interface ExtractedText {
  text: string;
  pageCount: number | null;
  extractor: string;
  warnings: string[];
}

export class ExtractionError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ExtractionError";
  }
}

export function extractorScriptPath(): string {
  return join(process.cwd(), "scripts", "resume", "extract-text.mjs");
}

/** Normalizes line endings and removes control characters other than tab and newline. */
export function cleanExtractedText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[^\P{Cc}\n\t]/gu, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, MAX_EXTRACTED_CHARS);
}

interface ChildReply {
  ok: boolean;
  code?: string;
  error?: string;
  text?: string;
  pageCount?: number | null;
  extractor?: string;
  warnings?: string[];
}

/**
 * Extracts text from a PDF (unpdf) or DOCX (mammoth) in a child process with
 * a memory cap and a hard timeout, so a pathological file can't hang or
 * exhaust the web server. The child gets no environment secrets.
 */
export async function extractResumeText(
  bytes: Uint8Array,
  kind: ResumeKind,
  options: { timeoutMs?: number; maxPages?: number; scriptPath?: string } = {},
): Promise<ExtractedText> {
  const timeoutMs = options.timeoutMs ?? EXTRACT_TIMEOUT_MS;
  const child = spawn(
    process.execPath,
    [
      `--max-old-space-size=${CHILD_MEMORY_MB}`,
      options.scriptPath ?? extractorScriptPath(),
      kind,
      String(options.maxPages ?? MAX_PDF_PAGES),
    ],
    {
      cwd: process.cwd(),
      env: { PATH: process.env.PATH ?? "", NODE_ENV: process.env.NODE_ENV ?? "production" },
      stdio: ["pipe", "pipe", "pipe"],
    },
  );

  const reply = await new Promise<ChildReply>((resolve, reject) => {
    const stdout: Buffer[] = [];
    let stdoutBytes = 0;
    let stderr = "";
    let settled = false;
    const finish = (action: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      action();
    };
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish(() => reject(new ExtractionError("timeout", `Text extraction took longer than ${timeoutMs / 1000} s and was stopped.`)));
    }, timeoutMs);

    child.stdout.on("data", (chunk: Buffer) => {
      stdoutBytes += chunk.byteLength;
      if (stdoutBytes > MAX_STDOUT_BYTES) {
        child.kill("SIGKILL");
        finish(() => reject(new ExtractionError("too_large", "The extracted text is unreasonably large.")));
        return;
      }
      stdout.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      if (stderr.length < 4000) stderr += chunk.toString("utf8");
    });
    child.on("error", (error) => finish(() => reject(new ExtractionError("spawn_failed", error.message))));
    child.on("close", (code, signal) => {
      finish(() => {
        const line = Buffer.concat(stdout).toString("utf8").trim().split("\n").pop() ?? "";
        try {
          resolve(JSON.parse(line) as ChildReply);
        } catch {
          const reason = signal ? `was killed (${signal})` : `exited with code ${code}`;
          const oom = /heap out of memory/i.test(stderr) ? " It ran out of memory." : "";
          reject(new ExtractionError("crashed", `The text extractor ${reason}.${oom}`));
        }
      });
    });

    child.stdin.on("error", () => {
      // The child may exit before reading all input (e.g. it was killed); "close" reports that.
    });
    child.stdin.end(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  });

  if (!reply.ok) throw new ExtractionError(reply.code ?? "failed", reply.error ?? "Text extraction failed.");

  const text = cleanExtractedText(reply.text ?? "");
  const letters = text.match(/\p{L}/gu)?.length ?? 0;
  if (letters < MIN_LETTERS) {
    throw new ExtractionError(
      "no_text",
      "No text was found. Scanned resumes need OCR, which isn't supported; upload a PDF with real text or a .docx.",
    );
  }
  return {
    text,
    pageCount: typeof reply.pageCount === "number" ? reply.pageCount : null,
    extractor: (reply.extractor ?? kind).slice(0, 50),
    warnings: Array.isArray(reply.warnings) ? reply.warnings.slice(0, 10) : [],
  };
}
