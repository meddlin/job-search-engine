/**
 * The import pipeline: upload -> detect -> hash -> extract (isolated) ->
 * structure (local Ollama) -> deterministic checks -> review. Nothing reaches
 * the experience bank until `approve.ts` runs on your approval.
 */
import type { Prisma, PrismaClient } from "@prisma/client";

import { OllamaDisabledError } from "@/lib/ollama/client";

import type { ImportDraft, ResumeDocumentDetail, ResumeDocumentSummary } from "../types";
import { cleanFilename, detectResumeType, sha256Hex } from "./detect";
import { buildImportDraft } from "./draft";
import { ExtractionError, extractResumeText } from "./extract";
import { structureResumeText } from "./structure";
import { suggestRoleTargets } from "./approve";

type DocumentClient = Pick<PrismaClient, "resumeDocument" | "role" | "candidateProfile">;

const SUMMARY_SELECT = {
  id: true,
  filename: true,
  mimeType: true,
  sizeBytes: true,
  status: true,
  pageCount: true,
  errorMessage: true,
  createdAt: true,
  importedAt: true,
  _count: { select: { bulletSources: true } },
} as const;

type SummaryRow = Prisma.ResumeDocumentGetPayload<{ select: typeof SUMMARY_SELECT }>;

function toSummary(row: SummaryRow): ResumeDocumentSummary {
  return {
    id: row.id,
    filename: row.filename,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    status: row.status,
    pageCount: row.pageCount,
    errorMessage: row.errorMessage,
    createdAt: row.createdAt.toISOString(),
    importedAt: row.importedAt?.toISOString() ?? null,
    bulletCount: row._count.bulletSources,
  };
}

export async function listDocuments(client: DocumentClient): Promise<ResumeDocumentSummary[]> {
  const rows = await client.resumeDocument.findMany({ select: SUMMARY_SELECT, orderBy: { createdAt: "desc" } });
  return rows.map(toSummary);
}

export type UploadResult =
  | { status: 201; document: ResumeDocumentSummary }
  | { status: 409; error: string; id: number }
  | { status: 413 | 415 | 422; error: string };

/** Stores an upload after checking its type and size and extracting its text. */
export async function uploadResume(
  client: DocumentClient,
  bytes: Uint8Array<ArrayBuffer>,
  filename: string | null,
  extract: typeof extractResumeText = extractResumeText,
): Promise<UploadResult> {
  const detected = detectResumeType(bytes);
  if (!detected.ok) return { status: detected.status, error: detected.error };

  const sha256 = sha256Hex(bytes);
  const duplicate = await client.resumeDocument.findUnique({ where: { sha256 }, select: { id: true, filename: true } });
  if (duplicate) {
    return { status: 409, error: `This file was already uploaded as “${duplicate.filename}”.`, id: duplicate.id };
  }

  let extracted;
  try {
    extracted = await extract(bytes, detected.kind);
  } catch (error) {
    if (error instanceof ExtractionError) return { status: 422, error: error.message };
    throw error;
  }

  const row = await client.resumeDocument.create({
    data: {
      filename: cleanFilename(filename, detected.kind),
      mimeType: detected.mimeType,
      sizeBytes: bytes.byteLength,
      bytes,
      sha256,
      extractedText: extracted.text,
      pageCount: extracted.pageCount,
      extractor: extracted.extractor,
      status: "extracted",
    },
    select: SUMMARY_SELECT,
  });
  return { status: 201, document: toSummary(row) };
}

export type StructureOutcome =
  | { status: 200; document: ResumeDocumentSummary }
  | { status: 404 | 409 | 502 | 503; error: string };

/** A run that has said "structuring" for this long is presumed dead (server restart) and may be retried. */
export const STALE_STRUCTURING_MS = 10 * 60 * 1000;

/**
 * Runs the local model over a stored document and saves the checked draft
 * for review. Can be re-run until the import is approved. The document is
 * claimed first, so two runs never overlap.
 */
export async function structureDocument(
  client: DocumentClient,
  id: number,
  options: { fetchImpl?: typeof fetch; timeoutMs?: number; now?: Date } = {},
): Promise<StructureOutcome> {
  const now = options.now ?? new Date();
  const claimed = await client.resumeDocument.updateMany({
    where: {
      id,
      extractedText: { not: null },
      OR: [
        { status: { in: ["extracted", "review", "failed"] } },
        { status: "structuring", updatedAt: { lt: new Date(now.getTime() - STALE_STRUCTURING_MS) } },
      ],
    },
    data: { status: "structuring", errorMessage: null },
  });
  if (claimed.count !== 1) {
    const existing = await client.resumeDocument.findUnique({ where: { id }, select: { status: true } });
    if (!existing) return { status: 404, error: "Resume not found" };
    if (existing.status === "imported") return { status: 409, error: "This resume was already imported." };
    if (existing.status === "structuring") return { status: 409, error: "This resume is already being structured." };
    return { status: 409, error: "This resume has no extracted text." };
  }

  const document = await client.resumeDocument.findUnique({ where: { id }, select: { extractedText: true } });
  const text = document?.extractedText ?? "";
  let data: Prisma.ResumeDocumentUpdateManyMutationInput;
  let failure: { status: 502 | 503; error: string } | null = null;
  try {
    const result = await structureResumeText(text, options);
    const draft = buildImportDraft(result.resume, text, result.warnings);
    data = {
      draft: draft as unknown as Prisma.InputJsonValue,
      status: "review",
      llmModel: result.model.slice(0, 100),
      promptVersion: result.promptVersion,
      errorMessage: null,
    };
  } catch (error) {
    const disabled = error instanceof OllamaDisabledError;
    const message = disabled
      ? "The local model is turned off (OLLAMA_ENABLED=0), so the resume can't be structured."
      : `The local model couldn't structure this resume: ${error instanceof Error ? error.message : String(error)}. Is Ollama running?`;
    data = { status: "failed", errorMessage: message.slice(0, 1000) };
    failure = { status: disabled ? 503 : 502, error: message };
  }

  await client.resumeDocument.updateMany({ where: { id, status: "structuring" }, data });
  if (failure) return failure;
  const row = await client.resumeDocument.findUnique({ where: { id }, select: SUMMARY_SELECT });
  if (!row) return { status: 404, error: "Resume not found" };
  return { status: 200, document: toSummary(row) };
}

export async function getDocumentDetail(client: DocumentClient, id: number): Promise<ResumeDocumentDetail | null> {
  const row = await client.resumeDocument.findUnique({
    where: { id },
    select: { ...SUMMARY_SELECT, extractor: true, llmModel: true, promptVersion: true, extractedText: true, draft: true },
  });
  if (!row) return null;

  const [roles, profileCount] = await Promise.all([
    client.role.findMany({
      include: { employer: { select: { name: true } } },
      orderBy: [{ employerId: "asc" }, { startDate: "desc" }],
    }),
    client.candidateProfile.count(),
  ]);
  const roleOptions = roles.map((role) => ({
    id: role.id,
    employer: role.employer.name,
    title: role.title,
    startDate: role.startDate,
    endDate: role.endDate,
  }));
  const draft = (row.draft as ImportDraft | null) ?? null;

  return {
    ...toSummary(row),
    extractor: row.extractor,
    llmModel: row.llmModel,
    promptVersion: row.promptVersion,
    extractedText: row.extractedText,
    draft,
    roleOptions,
    suggestedTargets: draft && row.status === "review" ? suggestRoleTargets(draft, roleOptions) : {},
    hasProfile: profileCount > 0,
  };
}

/** Deletes an upload that was never imported. Imported resumes are provenance and are kept. */
export async function deleteDocument(client: DocumentClient, id: number): Promise<{ status: 200 | 404 | 409; error?: string }> {
  const row = await client.resumeDocument.findUnique({ where: { id }, select: { status: true } });
  if (!row) return { status: 404, error: "Resume not found" };
  if (row.status === "imported") {
    return { status: 409, error: "Imported resumes are kept: your bullets cite them as their source." };
  }
  await client.resumeDocument.delete({ where: { id } });
  return { status: 200 };
}

export async function getDocumentFile(
  client: DocumentClient,
  id: number,
): Promise<{ filename: string; mimeType: string; bytes: Uint8Array } | null> {
  return client.resumeDocument.findUnique({ where: { id }, select: { filename: true, mimeType: true, bytes: true } });
}
