// Extracts plain text from one uploaded resume. It runs as a child process
// (see lib/resume/import/extract.ts) with a memory cap, a minimal environment
// and a hard timeout, because PDF and DOCX parsers can be driven into
// pathological CPU or memory use by a crafted file.
//
// Usage: node extract-text.mjs <pdf|docx> <maxPages>   (file bytes on stdin)
// Prints one JSON line: {"ok":true,"text":...} or {"ok":false,"code":...,"error":...}

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const [kind, maxPagesArg] = process.argv.slice(2);
const maxPages = Number(maxPagesArg) || 10;

function reply(payload, exitCode = 0) {
  process.stdout.write(`${JSON.stringify(payload)}\n`, () => process.exit(exitCode));
}

function fail(code, error) {
  reply({ ok: false, code, error }, 1);
}

function packageVersion(name) {
  try {
    let url = new URL(import.meta.resolve(name));
    // Walk up from the package's entry file to its package.json.
    for (let depth = 0; depth < 5; depth += 1) {
      url = new URL("..", url);
      try {
        const pkg = JSON.parse(readFileSync(fileURLToPath(new URL("package.json", url)), "utf8"));
        if (pkg.name === name) return `${name}@${pkg.version}`;
      } catch {
        // keep walking
      }
    }
  } catch {
    // fall through
  }
  return name;
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks);
}

async function extractPdf(bytes) {
  const { getDocumentProxy, extractText } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(bytes), {
    // Never compile font programs with eval (the CVE-2024-4367 class of bug).
    isEvalSupported: false,
    disableFontFace: true,
    stopAtErrors: false,
  });
  if (pdf.numPages > maxPages) {
    return fail("too_many_pages", `The PDF has ${pdf.numPages} pages; resumes over ${maxPages} pages are refused.`);
  }
  const { text } = await extractText(pdf, { mergePages: true });
  reply({ ok: true, text, pageCount: pdf.numPages, extractor: packageVersion("unpdf"), warnings: [] });
}

async function extractDocx(bytes) {
  const mammoth = (await import("mammoth")).default;
  // extractRawText never enables mammoth's external file access, and a buffer
  // input has no base directory, so linked files are never read.
  const result = await mammoth.extractRawText({ buffer: bytes });
  const warnings = result.messages.slice(0, 10).map((message) => String(message.message).slice(0, 200));
  reply({ ok: true, text: result.value, pageCount: null, extractor: packageVersion("mammoth"), warnings });
}

try {
  const bytes = await readStdin();
  if (kind === "pdf") await extractPdf(bytes);
  else if (kind === "docx") await extractDocx(bytes);
  else fail("bad_kind", `Unknown document kind: ${kind}`);
} catch (error) {
  if (error && error.name === "PasswordException") {
    fail("encrypted", "The PDF is password-protected. Remove the password and upload it again.");
  } else {
    const message = error && error.message ? String(error.message) : String(error);
    fail("parse_failed", `Couldn't read the document: ${message.slice(0, 300)}`);
  }
}
