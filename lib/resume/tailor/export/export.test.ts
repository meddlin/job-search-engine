// @vitest-environment node
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { makePdf } from "../../import/__fixtures__/synthetic";
import { makeBank } from "../__fixtures__/bank";
import { buildSnapshot } from "../snapshot";
import { renderDocx } from "./docx";
import { expectedWords, exportFilename, renderModel } from "./model";
import { checkExtractedText, orderedSubsequence, roundTrip } from "./roundtrip";
import { detectTypst, findTypst, parseTypstVersion, renderPdf, TYPST_TEMPLATE, TypstNotFoundError, type CommandRunner } from "./typst";

// The real CLI is used only where it is installed (not in CI).
const typstInstalled = Boolean(await findTypst());

const bank = makeBank();
const snapshot = buildSnapshot({
  id: 7,
  track: "appsec",
  posting: { id: 3, companyName: "Example Corp", title: "Senior AppSec Engineer" },
  bank,
  bullets: [
    { roleId: 20, position: 0, text: "Ran quarterly penetration tests with Burp Suite", sourceBulletIds: [203] },
    { roleId: 10, position: 1, text: "Reviewed pull requests for OAuth and OIDC changes", sourceBulletIds: [105] },
    { roleId: 10, position: 0, text: "Integrated Semgrep SAST scanning into GitLab CI across 40 services", sourceBulletIds: [101] },
  ],
  frozenAt: new Date("2026-12-21T12:00:00Z"),
});
const model = renderModel(snapshot);

describe("snapshot", () => {
  it("takes structural facts from the bank and orders roles by recency", () => {
    expect(snapshot.candidate).toEqual({ name: "Jordan Example", email: "jordan@example.com", phone: "+1 555 010 0199", location: "Austin, TX", links: ["https://example.com/jordan"] });
    expect(snapshot.experience.map((role) => [role.employer, role.title, role.dates])).toEqual([
      ["Northwind Payments", "Senior Software Engineer", "Mar 2021 – Present"],
      ["Contoso Health", "Software Engineer", "Jun 2017 – Feb 2021"],
    ]);
    expect(snapshot.experience[0].bullets.map((bullet) => bullet.sourceBulletIds)).toEqual([[101], [105]]);
  });

  it("lists only skills the included bullets show", () => {
    const names = snapshot.skills.flatMap((line) => line.names);
    expect(names).toEqual(expect.arrayContaining(["Semgrep", "SAST", "OAuth", "Burp Suite", "Penetration testing"]));
    // Bullet 104 (Go, Kubernetes) isn't on this resume.
    expect(names).not.toContain("Kubernetes");
    expect(names).not.toContain("Go");
  });
});

describe("Typst export", () => {
  it("passes data only through resume.json and never puts text in the template", async () => {
    const hostile = renderModel({
      ...snapshot,
      experience: [{ ...snapshot.experience[0], bullets: [{ text: '#import "/etc/passwd" #eval("1") ]#[ *bold* `code`', sourceBulletIds: [101] }] }],
    });
    const seen: { template?: string; data?: unknown; args?: string[]; env?: Record<string, string> } = {};
    const runner: CommandRunner = vi.fn(async (_command, args, options) => {
      if (args[0] === "--version") return { code: 0, stdout: "typst 0.15.1 (8ace67d9)", stderr: "", timedOut: false };
      const root = args[args.indexOf("--root") + 1];
      seen.args = args;
      seen.env = options.env;
      seen.template = await readFile(join(root, "resume.typ"), "utf8");
      seen.data = JSON.parse(await readFile(join(root, "resume.json"), "utf8"));
      await writeFile(args[args.length - 1], "%PDF-1.7 fake");
      return { code: 0, stdout: "", stderr: "", timedOut: false };
    });

    const output = await renderPdf(hostile, { runner, env: { TYPST_BIN: process.execPath }, sourceDateEpoch: 1_766_318_400 });

    expect(seen.template).toBe(TYPST_TEMPLATE);
    expect(seen.template).not.toContain("passwd");
    expect(seen.template).toContain('json("resume.json")');
    expect((seen.data as { experience: Array<{ bullets: string[] }> }).experience[0].bullets[0]).toBe('#import "/etc/passwd" #eval("1") ]#[ *bold* `code`');
    expect(seen.args).toEqual(expect.arrayContaining(["compile", "--ignore-system-fonts", "--format", "pdf"]));
    expect(seen.env).toMatchObject({ SOURCE_DATE_EPOCH: "1766318400" });
    expect(Object.keys(seen.env ?? {}).some((key) => /DATABASE|SECRET|TOKEN|KEY/.test(key))).toBe(false);
    expect(new TextDecoder().decode(output.bytes)).toBe("%PDF-1.7 fake");
    expect(output.renderer).toBe("typst 0.15.1");
  });

  it("says how to install Typst when it isn't on PATH", async () => {
    await expect(detectTypst({ env: { PATH: "/nonexistent" } })).rejects.toThrow(TypstNotFoundError);
    await expect(detectTypst({ env: { PATH: "/nonexistent" } })).rejects.toThrow(/brew install typst/);
  });

  it("refuses Typst older than 0.14", async () => {
    const runner: CommandRunner = async () => ({ code: 0, stdout: "typst 0.12.0", stderr: "", timedOut: false });
    await expect(detectTypst({ runner, env: { TYPST_BIN: process.execPath } })).rejects.toThrow(/0\.14\.0 or later/);
  });

  it("reports a Typst failure or timeout", async () => {
    const failing: CommandRunner = async (_command, args) =>
      args[0] === "--version" ? { code: 0, stdout: "typst 0.15.1", stderr: "", timedOut: false } : { code: 1, stdout: "", stderr: "error: boom", timedOut: false };
    await expect(renderPdf(model, { runner: failing, env: { TYPST_BIN: process.execPath } })).rejects.toThrow(/Typst failed: error: boom/);
    const slow: CommandRunner = async (_command, args) =>
      args[0] === "--version" ? { code: 0, stdout: "typst 0.15.1", stderr: "", timedOut: false } : { code: null, stdout: "", stderr: "", timedOut: true };
    await expect(renderPdf(model, { runner: slow, env: { TYPST_BIN: process.execPath } })).rejects.toThrow(/longer than/);
  });

  it("parses versions", () => {
    expect(parseTypstVersion("typst 0.15.1 (8ace67d9)")).toEqual([0, 15, 1]);
    expect(parseTypstVersion("nope")).toBeNull();
  });

  it("names files with ASCII only", () => {
    expect(exportFilename({ ...snapshot, candidate: { ...snapshot.candidate, name: "Jördan Ex\"ample" } }, "pdf")).toBe("jordan-ex-ample-example-corp-senior-appsec-engineer.pdf");
  });
});

describe("round-trip gate", () => {
  it("passes a real DOCX made by the docx package and read back with mammoth", async () => {
    const { bytes, renderer } = await renderDocx(model);
    expect(renderer).toMatch(/^docx@9\./);
    const report = await roundTrip(model, bytes, "docx");
    expect(report.checks.filter((check) => !check.ok)).toEqual([]);
    expect(report.ok).toBe(true);
    expect(report.extractor).toMatch(/mammoth/);
  }, 30_000);

  it("passes a text PDF whose lines follow the snapshot, read back with unpdf", async () => {
    const lines = [
      model.name,
      model.contact.join(" | "),
      "Experience",
      ...model.experience.flatMap((role) => [`${role.title}, ${role.employer}, ${role.location ?? ""} ${role.dates}`, ...role.bullets.map((bullet) => `• ${bullet}`)]),
      "Skills",
      ...model.skills.map((line) => `${line.category}: ${line.names}`),
      "Education",
      ...model.education.map((entry) => `${entry.institution}, ${entry.detail} ${entry.dates}`),
      "Certifications",
      ...model.certifications.map((entry) => `${entry.name}, ${entry.detail}`),
    ];
    const report = await roundTrip(model, makePdf([lines]), "pdf");
    expect(report.checks.filter((check) => !check.ok)).toEqual([]);
    expect(report.extractor).toMatch(/unpdf/);
  }, 30_000);

  it.skipIf(!typstInstalled)("passes a PDF compiled by the real Typst CLI, and renders the same bytes twice", async () => {
    const hostile = renderModel({
      ...snapshot,
      experience: [{ ...snapshot.experience[0], bullets: [{ text: 'Shipped #import "x" and *not bold* safely', sourceBulletIds: [101] }] }],
    });
    const first = await renderPdf(hostile, { sourceDateEpoch: 1_766_318_400 });
    const second = await renderPdf(hostile, { sourceDateEpoch: 1_766_318_400 });
    expect(Buffer.from(first.bytes).equals(Buffer.from(second.bytes))).toBe(true);
    const report = await roundTrip(hostile, first.bytes, "pdf");
    expect(report.checks.filter((check) => !check.ok)).toEqual([]);
  }, 60_000);

  it("fails when a word is missing or out of order", () => {
    const text = expectedWords(model).filter((word) => word !== "burp").join(" ");
    const checks = checkExtractedText(model, text, 1000);
    expect(checks.find((check) => check.name === "words_in_order")).toMatchObject({ ok: false });
    expect(checks.find((check) => check.name === "words_in_order")?.detail).toMatch(/"burp"/);
  });

  it("fails when the name isn't first", () => {
    const text = `Resume\n${expectedWords(model).join(" ")}`;
    expect(checkExtractedText(model, text, 1000).find((check) => check.name === "name_first")?.ok).toBe(false);
  });

  it("fails when the contact details are missing from the body", () => {
    const words = expectedWords(model).join(" ").replace("jordan example com", "").replace("555 010 0199", "");
    const check = checkExtractedText(model, words, 1000).find((entry) => entry.name === "contact_in_body");
    expect(check?.ok).toBe(false);
    expect(check?.detail).toMatch(/email address, the phone number/);
  });

  it("fails on private-use (icon font) glyphs", () => {
    const text = `${expectedWords(model).join(" ")} \uF0E0`;
    expect(checkExtractedText(model, text, 1000).find((check) => check.name === "no_private_use")).toMatchObject({ ok: false, detail: expect.stringMatching(/U\+F0E0/) });
  });

  it("fails an oversized file", () => {
    const lines = expectedWords(model).join(" ").replace("experience", "\nexperience\n").replace("skills", "\nskills\n").replace("education", "\neducation\n").replace("certifications", "\ncertifications\n");
    expect(checkExtractedText(model, lines, 3_000_000).find((check) => check.name === "headings")?.ok).toBe(false);
  });

  it("matches words as an ordered subsequence", () => {
    expect(orderedSubsequence(["a", "c"], ["a", "b", "c"])).toEqual({ ok: true });
    expect(orderedSubsequence(["c", "a"], ["a", "b", "c"])).toEqual({ ok: false, missingIndex: 1 });
  });

  it("reports an extraction failure as a failed check", async () => {
    const report = await roundTrip(model, new Uint8Array([1, 2, 3]), "pdf", async () => {
      throw new Error("not a PDF");
    });
    expect(report.ok).toBe(false);
    expect(report.checks[0].detail).toMatch(/not a PDF/);
  });
});
