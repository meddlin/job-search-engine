/**
 * Exports an approved tailored resume. Only the frozen snapshot is read;
 * the draft, the bank and the model are not consulted. A file is stored
 * only when it passes the round-trip check, and nothing is ever submitted
 * anywhere: the file is downloaded by you.
 */
import { createHash } from "node:crypto";

import type { PrismaClient } from "@prisma/client";

import { TailorError } from "../service";
import type { ExportFormatValue, ExportView, ResumeSnapshot, RoundTripReport } from "../types";
import { renderDocx } from "./docx";
import { exportFilename, renderModel } from "./model";
import { roundTrip, type TextExtractor } from "./roundtrip";
import { renderPdf, TypstNotFoundError, TypstRenderError, type CommandRunner } from "./typst";

export const MIME_TYPES: Record<ExportFormatValue, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};

export class RoundTripFailedError extends TailorError {
  constructor(readonly report: RoundTripReport) {
    super(
      `The ${report.format.toUpperCase()} failed the round-trip check, so it wasn't saved.`,
      422,
      report.checks.filter((check) => !check.ok).map((check) => check.detail),
    );
    this.name = "RoundTripFailedError";
  }
}

export function parseExportFormat(body: unknown): ExportFormatValue | null {
  const format = body && typeof body === "object" ? (body as { format?: unknown }).format : null;
  return format === "pdf" || format === "docx" ? format : null;
}

export interface ExportDeps {
  runner?: CommandRunner;
  extract?: TextExtractor;
}

export async function createExport(client: PrismaClient, tailoredResumeId: number, format: ExportFormatValue, deps: ExportDeps = {}): Promise<ExportView> {
  const row = await client.tailoredResume.findUnique({ where: { id: tailoredResumeId }, select: { id: true, status: true, snapshot: true } });
  if (!row) throw new TailorError("Tailored resume not found", 404);
  if ((row.status !== "approved" && row.status !== "exported") || !row.snapshot) {
    throw new TailorError("Only an approved resume can be exported. Review and approve the draft first.", 409);
  }
  const snapshot = row.snapshot as unknown as ResumeSnapshot;
  const model = renderModel(snapshot);

  let rendered: { bytes: Uint8Array; renderer: string };
  try {
    rendered =
      format === "pdf"
        ? await renderPdf(model, { runner: deps.runner, sourceDateEpoch: Date.parse(snapshot.frozenAt) / 1000 })
        : await renderDocx(model);
  } catch (error) {
    if (error instanceof TypstNotFoundError) throw new TailorError(error.message, 503);
    if (error instanceof TypstRenderError) throw new TailorError(error.message, 500);
    throw error;
  }

  const report = await roundTrip(model, rendered.bytes, format, deps.extract);
  if (!report.ok) throw new RoundTripFailedError(report);

  const sha256 = createHash("sha256").update(rendered.bytes).digest("hex");
  const filename = exportFilename(snapshot, format);
  const created = await client.$transaction(async (tx) => {
    const entry = await tx.resumeExport.create({
      data: {
        tailoredResumeId,
        format,
        renderer: rendered.renderer,
        filename,
        sha256,
        sizeBytes: rendered.bytes.byteLength,
        bytes: Buffer.from(rendered.bytes),
        roundTripReport: report as unknown as object,
      },
      select: { id: true, createdAt: true },
    });
    await tx.tailoredResume.update({ where: { id: tailoredResumeId }, data: { status: "exported" } });
    return entry;
  });
  return {
    id: created.id,
    format,
    renderer: rendered.renderer,
    filename,
    sha256,
    sizeBytes: rendered.bytes.byteLength,
    createdAt: created.createdAt.toISOString(),
    roundTripReport: report,
  };
}

export async function getExportFile(client: PrismaClient, id: number) {
  return client.resumeExport.findUnique({ where: { id }, select: { id: true, format: true, filename: true, bytes: true } });
}
