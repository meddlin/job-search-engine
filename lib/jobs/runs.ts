import type { Prisma } from "@prisma/client";

import { prisma } from "@/lib/prisma";

import type { RunStats, RunTrigger } from "./types";

/** A run whose heartbeat is older than this is treated as crashed. */
export const STALE_RUN_MS = 15 * 60 * 1000;

export class SourceAlreadyRunningError extends Error {
  constructor(sourceKey: string) {
    super(`A ${sourceKey} run is already in progress`);
    this.name = "SourceAlreadyRunningError";
  }
}

function toJson(value: Record<string, unknown> | undefined): Prisma.InputJsonValue | undefined {
  return value === undefined ? undefined : (JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue);
}

/** Starts a run, refusing to overlap a live run of the same source. */
export async function startSourceRun(sourceKey: string, trigger: RunTrigger): Promise<number> {
  const now = new Date();
  const staleBefore = new Date(now.getTime() - STALE_RUN_MS);

  await prisma.sourceRun.updateMany({
    where: {
      sourceKey,
      status: "running",
      OR: [{ heartbeatAt: { lt: staleBefore } }, { heartbeatAt: null, startedAt: { lt: staleBefore } }],
    },
    data: { status: "failed", finishedAt: now, errorMessage: "Run stopped responding (no heartbeat)" },
  });

  const live = await prisma.sourceRun.findFirst({ where: { sourceKey, status: "running" } });
  if (live) throw new SourceAlreadyRunningError(sourceKey);

  const run = await prisma.sourceRun.create({
    data: { sourceKey, trigger, status: "running", startedAt: now, heartbeatAt: now },
  });
  return run.id;
}

export async function heartbeatSourceRun(runId: number, stats?: Partial<RunStats>): Promise<void> {
  await prisma.sourceRun.update({
    where: { id: runId },
    data: { heartbeatAt: new Date(), ...(stats ?? {}) },
  });
}

export async function completeSourceRun(
  runId: number,
  stats: RunStats,
  details?: Record<string, unknown>,
): Promise<void> {
  await prisma.sourceRun.update({
    where: { id: runId },
    data: { status: "completed", finishedAt: new Date(), heartbeatAt: new Date(), ...stats, details: toJson(details) },
  });
}

export async function failSourceRun(
  runId: number,
  error: unknown,
  stats?: RunStats,
  details?: Record<string, unknown>,
): Promise<void> {
  const message = error instanceof Error ? error.message : String(error);
  await prisma.sourceRun.update({
    where: { id: runId },
    data: {
      status: "failed",
      finishedAt: new Date(),
      errorMessage: message.slice(0, 4000),
      ...(stats ?? {}),
      details: toJson(details),
    },
  });
}

export async function lastCompletedRun(sourceKey: string) {
  return prisma.sourceRun.findFirst({
    where: { sourceKey, status: "completed" },
    orderBy: { startedAt: "desc" },
  });
}
