// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import { clusterPairs, findBulletClusters, MergeError, mergeBullets, parseMergeInput, parseThreshold } from "./clusters";

describe("clusterPairs", () => {
  it("groups connected pairs and keeps the best score per cluster", () => {
    expect(
      clusterPairs([
        { a: 1, b: 2, score: 0.61 },
        { a: 2, b: 5, score: 0.8 },
        { a: 7, b: 9, score: 0.55 },
        { a: 3, b: 1, score: 0.52 },
      ]),
    ).toEqual([
      { ids: [1, 2, 3, 5], score: 0.8 },
      { ids: [7, 9], score: 0.55 },
    ]);
  });

  it("returns nothing for no pairs", () => {
    expect(clusterPairs([])).toEqual([]);
  });
});

describe("findBulletClusters", () => {
  it("asks Postgres for pg_trgm pairs within a role and assembles clusters", async () => {
    const role = { id: 4, title: "Software Engineer", startDate: "2017-06", endDate: "2020-12", employer: { name: "Fabrikam" } };
    const source = (documentId: number, filename: string, originalText: string) => ({ originalText, document: { id: documentId, filename } });
    const client = {
      $queryRaw: vi.fn().mockResolvedValue([{ a: 10, b: 11, score: 0.72 }]),
      bullet: {
        findMany: vi.fn().mockResolvedValue([
          { id: 10, text: "Reduced p99 latency from 900 ms to 250 ms", status: "approved", role, sources: [source(1, "2019.pdf", "Reduced p99 latency from 900 ms to 250 ms")] },
          { id: 11, text: "Cut p99 API latency from 900ms to 250ms", status: "draft", role, sources: [source(2, "2021.docx", "Cut p99 API latency from 900ms to 250ms")] },
        ]),
      },
    };

    const clusters = await findBulletClusters(client as never, 0.6);

    const [strings, ...values] = client.$queryRaw.mock.calls[0];
    const sql = (strings as string[]).join("?");
    expect(sql).toContain("similarity(a.text, b.text)");
    expect(sql).toContain("a.role_id = b.role_id");
    expect(sql).toContain("<> 'retired'");
    expect(values).toEqual([0.6]);
    expect(clusters).toEqual([
      {
        roleId: 4,
        roleLabel: "Software Engineer, Fabrikam (Jun 2017 – Dec 2020)",
        score: 0.72,
        bullets: [
          expect.objectContaining({ id: 10, sources: [{ documentId: 1, filename: "2019.pdf", originalText: "Reduced p99 latency from 900 ms to 250 ms" }] }),
          expect.objectContaining({ id: 11 }),
        ],
      },
    ]);
  });

  it("skips the second query when nothing is similar", async () => {
    const client = { $queryRaw: vi.fn().mockResolvedValue([]), bullet: { findMany: vi.fn() } };
    expect(await findBulletClusters(client as never)).toEqual([]);
    expect(client.bullet.findMany).not.toHaveBeenCalled();
  });
});

describe("parse helpers", () => {
  it("clamps the threshold", () => {
    expect(parseThreshold(null)).toBe(0.5);
    expect(parseThreshold("0.7")).toBe(0.7);
    expect(parseThreshold("0.01")).toBe(0.3);
    expect(parseThreshold("5")).toBe(0.95);
    expect(parseThreshold("abc")).toBe(0.5);
  });

  it("validates a merge request", () => {
    expect(parseMergeInput({ keepId: 1, mergeIds: [2, 3, 2] })).toEqual({ keepId: 1, mergeIds: [2, 3] });
    expect(parseMergeInput({ keepId: 1, mergeIds: [1] })).toEqual({ error: expect.stringContaining("can't also") });
    expect(parseMergeInput({ keepId: 1, mergeIds: [] })).toEqual({ error: expect.any(String) });
    expect(parseMergeInput({ keepId: "1", mergeIds: [2] })).toEqual({ error: expect.any(String) });
    expect(parseMergeInput({ keepId: 1, mergeIds: [2], text: "  " })).toEqual({ error: expect.any(String) });
  });
});

describe("mergeBullets", () => {
  function setup(overrides: { roleOfSecond?: number } = {}) {
    const bullets = [
      {
        id: 10,
        roleId: 4,
        text: "Reduced p99 latency from 900 ms to 250 ms",
        status: "approved",
        tracks: ["swe"],
        metricNote: "Grafana dashboard, Q3 2019",
        sources: [{ id: 100, bulletId: 10, documentId: 1, originalText: "Reduced p99 latency from 900 ms to 250 ms" }],
        skills: [{ bulletId: 10, skillId: 1, origin: "alias" }],
      },
      {
        id: 11,
        roleId: overrides.roleOfSecond ?? 4,
        text: "Cut p99 API latency from 900ms to 250ms with Redis",
        status: "draft",
        tracks: ["appsec"],
        metricNote: null,
        sources: [{ id: 101, bulletId: 11, documentId: 2, originalText: "Cut p99 API latency from 900ms to 250ms with Redis" }],
        skills: [
          { bulletId: 11, skillId: 1, origin: "alias" },
          { bulletId: 11, skillId: 2, origin: "ollama" },
        ],
      },
    ];
    const tx = {
      bullet: {
        findMany: vi.fn().mockResolvedValue(bullets),
        deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
        update: vi.fn(async ({ data }) => ({ id: 10, ...data })),
      },
      bulletSource: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      bulletSkill: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
    };
    const client = { $transaction: vi.fn(async (run: (value: typeof tx) => unknown) => run(tx)) };
    return { tx, client };
  }

  it("moves every source and tag to the kept bullet and deletes the rest", async () => {
    const { tx, client } = setup();
    const result = await mergeBullets(client as never, { keepId: 10, mergeIds: [11] });

    expect(tx.bulletSource.updateMany).toHaveBeenCalledWith({ where: { bulletId: { in: [11] } }, data: { bulletId: 10 } });
    expect(tx.bulletSkill.createMany).toHaveBeenCalledWith({ data: [{ bulletId: 10, skillId: 2, origin: "ollama" }], skipDuplicates: true });
    expect(tx.bullet.deleteMany).toHaveBeenCalledWith({ where: { id: { in: [11] } } });
    expect(tx.bullet.update).toHaveBeenCalledWith({
      where: { id: 10 },
      data: {
        text: "Reduced p99 latency from 900 ms to 250 ms",
        tracks: ["swe", "appsec"],
        metricNote: "Grafana dashboard, Q3 2019",
        status: "approved",
      },
    });
    expect(result).toEqual({ id: 10, text: "Reduced p99 latency from 900 ms to 250 ms", status: "approved", sourceCount: 2 });
    // Sources move before the merged bullets are deleted, so the cascade can't take them.
    expect(tx.bulletSource.updateMany.mock.invocationCallOrder[0]).toBeLessThan(tx.bullet.deleteMany.mock.invocationCallOrder[0]);
  });

  it("puts a bullet back to draft when its wording changes", async () => {
    const { tx, client } = setup();
    await mergeBullets(client as never, { keepId: 10, mergeIds: [11], text: "Cut p99 API latency from 900ms to 250ms with Redis" });
    expect(tx.bullet.update.mock.calls[0][0].data).toMatchObject({ text: "Cut p99 API latency from 900ms to 250ms with Redis", status: "draft" });
  });

  it("refuses wording that none of the bullets or sources had", async () => {
    const { tx, client } = setup();
    await expect(mergeBullets(client as never, { keepId: 10, mergeIds: [11], text: "Cut latency by 99%" })).rejects.toBeInstanceOf(MergeError);
    expect(tx.bulletSource.updateMany).not.toHaveBeenCalled();
  });

  it("refuses to merge bullets of different roles", async () => {
    const { tx, client } = setup({ roleOfSecond: 5 });
    await expect(mergeBullets(client as never, { keepId: 10, mergeIds: [11] })).rejects.toMatchObject({ status: 400 });
    expect(tx.bullet.deleteMany).not.toHaveBeenCalled();
  });

  it("reports bullets that no longer exist", async () => {
    const { client } = setup();
    await expect(mergeBullets(client as never, { keepId: 10, mergeIds: [11, 12] })).rejects.toMatchObject({ status: 404 });
  });
});
