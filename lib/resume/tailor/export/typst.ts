/**
 * PDF export with the Typst CLI (Apache-2.0). Resume data reaches Typst only
 * as a JSON file read with `json()`: the template below is a constant with
 * no resume text in it, so nothing in a bullet, a name or a posting can run
 * as Typst code (`#` would otherwise enter code mode). Typst runs with no
 * shell, a minimal environment, a timeout, `--root` set to a fresh temporary
 * directory, and only its embedded fonts, so the same snapshot renders the
 * same bytes on any machine.
 */
import { spawn } from "node:child_process";
import { constants } from "node:fs";
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

import type { RenderModel } from "./model";

export const TYPST_TIMEOUT_MS = 30_000;
export const MIN_TYPST_VERSION: [number, number, number] = [0, 14, 0];
const MAX_OUTPUT_BYTES = 256 * 1024;

export class TypstNotFoundError extends Error {
  constructor(detail?: string) {
    super(
      [
        "Typst isn't installed or isn't on PATH, so the PDF can't be made.",
        "Install it with `brew install typst` (macOS), or download a 0.15.x release from https://github.com/typst/typst/releases,",
        "then try again. To use a specific binary, set TYPST_BIN.",
        detail ?? "",
      ]
        .join(" ")
        .trim(),
    );
    this.name = "TypstNotFoundError";
  }
}

export class TypstRenderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TypstRenderError";
  }
}

/** The whole template. Data comes only from resume.json. */
export const TYPST_TEMPLATE = `// Tailored resume: single column, ATS-safe (docs/research appendix 04 §5.3).
// Every word comes from resume.json through json(). This file holds no resume
// data, so nothing in the data can run as Typst code.
#let data = json("resume.json")

#set document(title: data.title, author: data.name)
#set page(paper: "us-letter", margin: (x: 0.7in, y: 0.6in))
#set text(font: "Libertinus Serif", size: 10.5pt, lang: "en", hyphenate: false)
#set par(justify: false, leading: 0.55em, spacing: 0.7em)
#set list(indent: 0.4em, body-indent: 0.5em, spacing: 0.5em)
#show heading.where(level: 1): set text(size: 12pt, weight: "bold")
#show heading.where(level: 1): set block(above: 1.1em, below: 0.6em)

#let present(value) = value != none and value != ""

#text(size: 18pt, weight: "bold", data.name)

#data.contact.join(" | ")

#if data.experience.len() > 0 {
  heading(level: 1, data.headings.experience)
  for role in data.experience {
    block(above: 0.9em, below: 0.45em, breakable: false)[
      #strong(role.title), #role.employer#if present(role.location) [, #role.location] #h(1fr) #role.dates
    ]
    list(..role.bullets)
  }
}

#if data.skills.len() > 0 {
  heading(level: 1, data.headings.skills)
  for line in data.skills {
    block(below: 0.45em)[#strong(line.category + ":") #line.names]
  }
}

#if data.education.len() > 0 {
  heading(level: 1, data.headings.education)
  for entry in data.education {
    block(below: 0.45em)[#strong(entry.institution)#if present(entry.detail) [, #entry.detail] #h(1fr) #entry.dates]
  }
}

#if data.certifications.len() > 0 {
  heading(level: 1, data.headings.certifications)
  for entry in data.certifications {
    block(below: 0.45em)[#strong(entry.name)#if present(entry.detail) [, #entry.detail]]
  }
}
`;

export interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

export type CommandRunner = (command: string, args: string[], options: { env: Record<string, string>; timeoutMs: number }) => Promise<RunResult>;

/** Runs a binary without a shell, capturing capped output, killing it at the timeout. */
export const runCommand: CommandRunner = (command, args, options) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, { env: options.env as NodeJS.ProcessEnv, stdio: ["ignore", "pipe", "pipe"], shell: false });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, options.timeoutMs);
    child.stdout.on("data", (chunk: Buffer) => {
      if (stdout.length < MAX_OUTPUT_BYTES) stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      if (stderr.length < MAX_OUTPUT_BYTES) stderr += chunk.toString("utf8");
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut });
    });
  });

/** TYPST_BIN, or the first executable `typst` on PATH. Null when there is none. */
export async function findTypst(env: Record<string, string | undefined> = process.env): Promise<string | null> {
  const configured = env.TYPST_BIN?.trim();
  const candidates = configured ? [configured] : (env.PATH ?? "").split(delimiter).filter(Boolean).map((dir) => join(dir, process.platform === "win32" ? "typst.exe" : "typst"));
  for (const candidate of candidates) {
    try {
      await access(candidate, constants.X_OK);
      return candidate;
    } catch {
      // keep looking
    }
  }
  return null;
}

/** "typst 0.15.1 (abc123)" -> [0, 15, 1] */
export function parseTypstVersion(output: string): [number, number, number] | null {
  const match = /typst\s+(\d+)\.(\d+)\.(\d+)/i.exec(output);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

function atLeast(version: [number, number, number], minimum: [number, number, number]): boolean {
  for (let index = 0; index < 3; index += 1) {
    if (version[index] !== minimum[index]) return version[index] > minimum[index];
  }
  return true;
}

function childEnv(extra: Record<string, string> = {}): Record<string, string> {
  return { PATH: process.env.PATH ?? "", ...(process.env.HOME ? { HOME: process.env.HOME } : {}), ...extra };
}

export interface TypstInfo {
  path: string;
  version: string;
}

/** Locates Typst and checks its version; throws TypstNotFoundError with install instructions. */
export async function detectTypst(options: { runner?: CommandRunner; env?: Record<string, string | undefined> } = {}): Promise<TypstInfo> {
  const path = await findTypst(options.env);
  if (!path) throw new TypstNotFoundError();
  let result: RunResult;
  try {
    result = await (options.runner ?? runCommand)(path, ["--version"], { env: childEnv(), timeoutMs: 10_000 });
  } catch (error) {
    throw new TypstNotFoundError(`Running ${path} failed: ${error instanceof Error ? error.message : String(error)}.`);
  }
  const version = parseTypstVersion(result.stdout || result.stderr);
  if (result.code !== 0 || !version) throw new TypstNotFoundError(`${path} didn't report a Typst version.`);
  if (!atLeast(version, MIN_TYPST_VERSION)) {
    throw new TypstNotFoundError(`Found Typst ${version.join(".")}; ${MIN_TYPST_VERSION.join(".")} or later is required for tagged PDFs and clean text extraction.`);
  }
  return { path, version: version.join(".") };
}

export interface PdfOutput {
  bytes: Uint8Array;
  renderer: string;
}

/**
 * Writes the template and resume.json to a fresh temporary directory, runs
 * `typst compile` there, and returns the PDF. The directory is always removed.
 */
export async function renderPdf(
  model: RenderModel,
  options: { runner?: CommandRunner; env?: Record<string, string | undefined>; timeoutMs?: number; sourceDateEpoch?: number } = {},
): Promise<PdfOutput> {
  const runner = options.runner ?? runCommand;
  const typst = await detectTypst({ runner, env: options.env });
  const dir = await mkdtemp(join(tmpdir(), "resume-typst-"));
  try {
    const template = join(dir, "resume.typ");
    const output = join(dir, "resume.pdf");
    await writeFile(join(dir, "resume.json"), JSON.stringify(model), { mode: 0o600 });
    await writeFile(template, TYPST_TEMPLATE, { mode: 0o600 });
    const result = await runner(
      typst.path,
      [
        "compile",
        "--root",
        dir,
        "--ignore-system-fonts",
        "--package-path",
        join(dir, "packages"),
        "--package-cache-path",
        join(dir, "package-cache"),
        "--format",
        "pdf",
        template,
        output,
      ],
      {
        env: childEnv(options.sourceDateEpoch !== undefined ? { SOURCE_DATE_EPOCH: String(Math.floor(options.sourceDateEpoch)) } : {}),
        timeoutMs: options.timeoutMs ?? TYPST_TIMEOUT_MS,
      },
    );
    if (result.timedOut) throw new TypstRenderError(`Typst took longer than ${(options.timeoutMs ?? TYPST_TIMEOUT_MS) / 1000}s and was stopped.`);
    if (result.code !== 0) throw new TypstRenderError(`Typst failed: ${(result.stderr || result.stdout).trim().slice(0, 1000)}`);
    const bytes = new Uint8Array(await readFile(output));
    return { bytes, renderer: `typst ${typst.version}` };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
