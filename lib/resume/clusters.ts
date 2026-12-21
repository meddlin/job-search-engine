/**
 * Near-duplicate bullets: the same accomplishment worded slightly differently
 * across old resumes. Pairs come from pg_trgm `similarity()` in Postgres;
 * clusters are the connected components of those pairs. Merging keeps one
 * bullet and moves every BulletSource onto it, so no provenance is lost.
 */
import type { Prisma, PrismaClient } from "@prisma/client";

import { formatResumeDate } from "./dates";
import type { BulletCluster, TrackValue } from "./types";

export const DEFAULT_CLUSTER_THRESHOLD = 0.5;
export const MIN_CLUSTER_THRESHOLD = 0.3;
export const MAX_CLUSTER_THRESHOLD = 0.95;

export interface SimilarPair {
  a: number;
  b: number;
  score: number;
}

/** Groups bullet IDs into connected components (union-find). Clusters and their members are sorted. */
export function clusterPairs(pairs: SimilarPair[]): Array<{ ids: number[]; score: number }> {
  const parent = new Map<number, number>();
  const find = (id: number): number => {
    let root = id;
    while (parent.get(root)! !== root) root = parent.get(root)!;
    // Path compression.
    let node = id;
    while (parent.get(node)! !== root) {
      const next = parent.get(node)!;
      parent.set(node, root);
      node = next;
    }
    return root;
  };
  for (const { a, b } of pairs) {
    if (!parent.has(a)) parent.set(a, a);
    if (!parent.has(b)) parent.set(b, b);
    const rootA = find(a);
    const rootB = find(b);
    if (rootA !== rootB) parent.set(Math.max(rootA, rootB), Math.min(rootA, rootB));
  }

  const groups = new Map<number, { ids: number[]; score: number }>();
  for (const id of parent.keys()) {
    const root = find(id);
    const group = groups.get(root) ?? { ids: [], score: 0 };
    group.ids.push(id);
    groups.set(root, group);
  }
  for (const { a, score } of pairs) {
    const group = groups.get(find(a))!;
    group.score = Math.max(group.score, score);
  }
  return Array.from(groups.values())
    .map((group) => ({ ids: group.ids.sort((x, y) => x - y), score: Math.round(group.score * 100) / 100 }))
    .sort((x, y) => y.score - x.score || x.ids[0] - y.ids[0]);
}

export function parseThreshold(value: string | null | undefined): number {
  const parsed = Number(value);
  if (!value || !Number.isFinite(parsed)) return DEFAULT_CLUSTER_THRESHOLD;
  return Math.min(MAX_CLUSTER_THRESHOLD, Math.max(MIN_CLUSTER_THRESHOLD, parsed));
}

type ClusterClient = Pick<PrismaClient, "$queryRaw" | "bullet">;

/**
 * Finds clusters of similar, non-retired bullets within the same role. A
 * bullet is a fact about one role, so bullets of different roles never merge.
 */
export async function findBulletClusters(client: ClusterClient, threshold = DEFAULT_CLUSTER_THRESHOLD): Promise<BulletCluster[]> {
  const pairs = await client.$queryRaw<SimilarPair[]>`
    SELECT a.id AS a, b.id AS b, similarity(a.text, b.text)::float8 AS score
    FROM bullets a
    JOIN bullets b ON a.role_id = b.role_id AND a.id < b.id
    WHERE a.status <> 'retired' AND b.status <> 'retired'
      AND similarity(a.text, b.text) >= ${threshold}
  `;
  const groups = clusterPairs(pairs.map((pair) => ({ a: Number(pair.a), b: Number(pair.b), score: Number(pair.score) })));
  if (groups.length === 0) return [];

  const bullets = await client.bullet.findMany({
    where: { id: { in: groups.flatMap((group) => group.ids) } },
    include: {
      role: { include: { employer: true } },
      sources: { include: { document: { select: { id: true, filename: true } } }, orderBy: { id: "asc" } },
    },
  });
  const byId = new Map(bullets.map((bullet) => [bullet.id, bullet]));

  return groups.flatMap((group) => {
    const members = group.ids.map((id) => byId.get(id)).filter((bullet) => bullet !== undefined);
    if (members.length < 2) return [];
    const role = members[0].role;
    return [
      {
        roleId: role.id,
        roleLabel: `${role.title}, ${role.employer.name} (${formatResumeDate(role.startDate)} – ${formatResumeDate(role.endDate)})`,
        score: group.score,
        bullets: members.map((bullet) => ({
          id: bullet.id,
          text: bullet.text,
          status: bullet.status,
          sources: bullet.sources.map((source) => ({
            documentId: source.document.id,
            filename: source.document.filename,
            originalText: source.originalText,
          })),
        })),
      },
    ];
  });
}

export interface MergeInput {
  keepId: number;
  mergeIds: number[];
  /** Canonical wording: must be one of the cluster's texts or its sources' original texts. */
  text?: string;
}

export function parseMergeInput(body: unknown): MergeInput | { error: string } {
  if (!body || typeof body !== "object") return { error: "Body must be a JSON object" };
  const { keepId, mergeIds, text } = body as Record<string, unknown>;
  if (!Number.isInteger(keepId) || (keepId as number) <= 0) return { error: "keepId must be a bullet ID" };
  if (!Array.isArray(mergeIds) || mergeIds.length === 0 || mergeIds.length > 50) {
    return { error: "mergeIds must list 1 to 50 bullet IDs" };
  }
  if (!mergeIds.every((id) => Number.isInteger(id) && id > 0)) return { error: "mergeIds must be bullet IDs" };
  const ids = Array.from(new Set(mergeIds as number[]));
  if (ids.includes(keepId as number)) return { error: "keepId can't also be merged away" };
  if (text !== undefined && (typeof text !== "string" || !text.trim() || text.length > 2000)) {
    return { error: "text must be a non-empty string" };
  }
  return { keepId: keepId as number, mergeIds: ids, ...(typeof text === "string" ? { text: text.trim() } : {}) };
}

export class MergeError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "MergeError";
  }
}

type MergeTx = Pick<Prisma.TransactionClient, "bullet" | "bulletSource" | "bulletSkill">;

/**
 * Merges bullets into `keepId` inside a transaction: every BulletSource and
 * skill tag moves to the kept bullet, tracks are combined, metric notes are
 * kept, and the merged bullets are deleted. Changing the wording puts the
 * bullet back to draft for re-approval.
 */
export async function mergeBullets(
  client: { $transaction: <T>(run: (tx: MergeTx) => Promise<T>) => Promise<T> },
  input: MergeInput,
): Promise<{ id: number; text: string; status: string; sourceCount: number }> {
  return client.$transaction(async (tx) => {
    const ids = [input.keepId, ...input.mergeIds];
    const bullets = await tx.bullet.findMany({
      where: { id: { in: ids } },
      include: { sources: true, skills: true },
    });
    if (bullets.length !== ids.length) throw new MergeError(404, "One of the bullets no longer exists");
    const keep = bullets.find((bullet) => bullet.id === input.keepId)!;
    const merged = bullets.filter((bullet) => bullet.id !== input.keepId);
    if (merged.some((bullet) => bullet.roleId !== keep.roleId)) {
      throw new MergeError(400, "Only bullets of the same role can be merged");
    }

    const allowedTexts = new Set(bullets.flatMap((bullet) => [bullet.text, ...bullet.sources.map((source) => source.originalText)]));
    const text = input.text ?? keep.text;
    if (!allowedTexts.has(text)) {
      throw new MergeError(400, "The wording must be one of the merged bullets' texts or original texts");
    }

    await tx.bulletSource.updateMany({ where: { bulletId: { in: input.mergeIds } }, data: { bulletId: keep.id } });

    const keptSkillIds = new Set(keep.skills.map((skill) => skill.skillId));
    const movedSkills = merged
      .flatMap((bullet) => bullet.skills)
      .filter((skill) => {
        if (keptSkillIds.has(skill.skillId)) return false;
        keptSkillIds.add(skill.skillId);
        return true;
      });
    if (movedSkills.length > 0) {
      await tx.bulletSkill.createMany({
        data: movedSkills.map((skill) => ({ bulletId: keep.id, skillId: skill.skillId, origin: skill.origin })),
        skipDuplicates: true,
      });
    }

    const tracks = Array.from(new Set<TrackValue>(bullets.flatMap((bullet) => bullet.tracks)));
    const notes = Array.from(new Set(bullets.map((bullet) => bullet.metricNote?.trim()).filter((note): note is string => Boolean(note))));
    const status = text === keep.text ? keep.status : "draft";

    await tx.bullet.deleteMany({ where: { id: { in: input.mergeIds } } });
    const updated = await tx.bullet.update({
      where: { id: keep.id },
      data: { text, tracks, metricNote: notes.length > 0 ? notes.join("\n") : null, status },
    });
    const sourceCount = bullets.reduce((total, bullet) => total + bullet.sources.length, 0);
    return { id: updated.id, text: updated.text, status: updated.status, sourceCount };
  });
}
