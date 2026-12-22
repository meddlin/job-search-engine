// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { prismaMock, storeMock, runsMock } = vi.hoisted(() => ({
  prismaMock: {
    jobPosting: { findMany: vi.fn() },
    jobScreen: { findMany: vi.fn(), create: vi.fn() },
    bullet: { findMany: vi.fn() },
    role: { findMany: vi.fn() },
  },
  storeMock: { loadProfiles: vi.fn() },
  runsMock: {
    startSourceRun: vi.fn(),
    heartbeatSourceRun: vi.fn(),
    completeSourceRun: vi.fn(),
    failSourceRun: vi.fn(),
  },
}));

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("@/lib/jobs/store", () => storeMock);
vi.mock("@/lib/jobs/runs", () => runsMock);

import { DEFAULT_SEARCH_PROFILES } from "@/lib/jobs/profiles";

import { PROMPT_VERSION } from "./prompt";
import {
  isModelInstalled,
  MAX_ERROR_ATTEMPTS,
  needsScreen,
  runFitScreening,
  selectForScreening,
  type CandidatePosting,
} from "./run";

const now = new Date("2026-12-21T12:00:00Z");
const description = "Own the application security program. ".repeat(10);

function candidate(id: number, overrides: Partial<CandidatePosting> & Record<string, unknown> = {}) {
  return {
    id,
    title: `Security Engineer ${id}`,
    companyName: `Company ${id}`,
    normTitle: `security engineer ${id}`,
    locationText: "Remote",
    remoteType: "remote",
    compMin: null,
    compMax: null,
    compCurrency: null,
    compInterval: null,
    descriptionHtml: null,
    descriptionText: description,
    matchedProfiles: ["appsec"],
    contentHash: `hash-${id}`,
    postedAt: new Date(now.getTime() - id * 3_600_000),
    firstSeenAt: new Date(now.getTime() - id * 3_600_000),
    ...overrides,
  };
}

describe("needsScreen", () => {
  const posting = { contentHash: "h1" };
  it("screens a posting with no screen, or whose content changed", () => {
    expect(needsScreen(posting, [])).toBe(true);
    expect(needsScreen(posting, [{ status: "ok", contentHash: "h0" }])).toBe(true);
  });
  it("treats a valid or failed screen of the same content as final", () => {
    expect(needsScreen(posting, [{ status: "ok", contentHash: "h1" }])).toBe(false);
    expect(needsScreen(posting, [{ status: "failed", contentHash: "h1" }])).toBe(false);
  });
  it("retries timeouts and HTTP errors a few times", () => {
    const errors = Array.from({ length: MAX_ERROR_ATTEMPTS - 1 }, () => ({ status: "error", contentHash: "h1" }));
    expect(needsScreen(posting, errors)).toBe(true);
    expect(needsScreen(posting, [...errors, { status: "error", contentHash: "h1" }])).toBe(false);
  });
});

describe("selectForScreening", () => {
  it("takes screenable postings that need a screen, newest first, capped", () => {
    const postings = [
      candidate(3),
      candidate(1),
      candidate(2, { descriptionText: "Too short." }),
      candidate(4),
      candidate(5, { postedAt: null, firstSeenAt: new Date(now.getTime() - 30 * 60_000) }),
    ];
    const history = new Map([[4, [{ status: "ok", contentHash: "hash-4" }]]]);
    const { selected, eligible } = selectForScreening(postings, history, 2);
    expect(eligible).toBe(3);
    expect(selected.map((posting) => posting.id)).toEqual([5, 1]);
  });

  it("screens one location of a role before a second location of any role", () => {
    const postings = [
      candidate(1, { companyName: "Acme", normTitle: "security engineer" }),
      candidate(2, { companyName: "Acme", normTitle: "security engineer" }),
      candidate(3, { companyName: "Globex", normTitle: "security engineer" }),
    ];
    expect(selectForScreening(postings, new Map(), 10).selected.map((posting) => posting.id)).toEqual([1, 3, 2]);
  });
});

describe("isModelInstalled", () => {
  const installed = [{ name: "qwen3:8b" }, { name: "nomic-embed-text:latest" }].map((model) => ({ ...model, sizeBytes: 1, family: null, parameterSize: null, quantization: null }));
  it("matches exact tags and the implicit :latest", () => {
    expect(isModelInstalled("qwen3:8b", installed)).toBe(true);
    expect(isModelInstalled("nomic-embed-text", installed)).toBe(true);
    expect(isModelInstalled("qwen3:14b", installed)).toBe(false);
  });
});

const validReply = JSON.stringify({
  track: "appsec",
  mustHaves: [],
  whyFit: ["AppSec focus"],
  concerns: [],
  dealbreakers: [],
  oneLine: "Good match.",
  fitScore: 80,
  verdict: "possible",
});

/** A fake Ollama: /api/version, /api/tags and /api/chat answering with `chat()` in turn. */
function fakeOllama(chat: () => Response | Promise<Response>, options: { up?: boolean; models?: string[] } = {}) {
  return vi.fn(async (url: string) => {
    if (options.up === false) throw new Error("connect ECONNREFUSED");
    if (url.endsWith("/api/version")) return new Response(JSON.stringify({ version: "0.40.11" }));
    if (url.endsWith("/api/tags")) {
      return new Response(JSON.stringify({ models: (options.models ?? ["qwen3:8b"]).map((name) => ({ name, size: 5e9 })) }));
    }
    if (url.endsWith("/api/chat")) return chat();
    return new Response("not found", { status: 404 });
  });
}

const chatOk = () => new Response(JSON.stringify({ message: { content: validReply }, prompt_eval_count: 500, eval_count: 90 }));

describe("runFitScreening", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    storeMock.loadProfiles.mockResolvedValue(DEFAULT_SEARCH_PROFILES.map((profile) => ({ ...profile, enabled: true })));
    runsMock.startSourceRun.mockResolvedValue(77);
    prismaMock.jobScreen.findMany.mockResolvedValue([]);
    prismaMock.jobScreen.create.mockResolvedValue({});
    prismaMock.bullet.findMany.mockResolvedValue([]);
    prismaMock.role.findMany.mockResolvedValue([]);
    prismaMock.jobPosting.findMany.mockImplementation(async (args: { where?: { triage?: { in?: string[] } } }) =>
      args.where?.triage?.in?.includes("shortlisted") ? [] : [candidate(1), candidate(2), candidate(3), candidate(4)],
    );
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("asks only for open, fresh, untriaged, profile-matched postings with a description", async () => {
    await runFitScreening({ trigger: "cli", now, model: "qwen3:8b", fetchImpl: fakeOllama(chatOk) as unknown as typeof fetch });
    const where = prismaMock.jobPosting.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ closedAt: null, descriptionText: { not: null }, matchedProfiles: { hasSome: ["swe", "appsec"] } });
    expect(JSON.stringify(where.AND)).toContain('"triage":"new"');
    expect(prismaMock.jobScreen.findMany.mock.calls[0][0].where).toEqual({
      postingId: { in: [1, 2, 3, 4] },
      model: "qwen3:8b",
      promptVersion: PROMPT_VERSION,
    });
  });

  it("screens at most the per-run cap, newest first, and stores each screen", async () => {
    const summary = await runFitScreening({ trigger: "cli", now, model: "qwen3:8b", maxPerRun: 2, fetchImpl: fakeOllama(chatOk) as unknown as typeof fetch });
    expect(summary.status).toBe("completed");
    expect(prismaMock.jobScreen.create).toHaveBeenCalledTimes(2);
    expect(prismaMock.jobScreen.create.mock.calls.map((call) => call[0].data.postingId)).toEqual([1, 2]);
    expect(prismaMock.jobScreen.create.mock.calls[0][0].data).toMatchObject({
      model: "qwen3:8b",
      promptVersion: PROMPT_VERSION,
      status: "ok",
      fitScore: 80,
      verdict: "possible",
      contentHash: "hash-1",
      promptTokens: 500,
      outputTokens: 90,
    });
    expect(summary.stats).toMatchObject({ requestCount: 2, fetchedCount: 4, createdCount: 2, updatedCount: 0 });
    expect(summary.message).toBe("2 scored, 0 failed validation, 0 errors with qwen3:8b; 2 left for later runs");
    expect(runsMock.heartbeatSourceRun).toHaveBeenCalledTimes(2);
    expect(runsMock.completeSourceRun).toHaveBeenCalledWith(77, expect.anything(), expect.objectContaining({ scored: 2, remaining: 2 }));
  });

  it("stops starting new screens once the time cap is reached", async () => {
    let time = 0;
    // Each Ollama call takes four minutes of fake time.
    const chat = () => {
      time += 4 * 60_000;
      return chatOk();
    };
    const summary = await runFitScreening({
      trigger: "cli",
      now,
      model: "qwen3:8b",
      maxMinutes: 10,
      clock: () => time,
      fetchImpl: fakeOllama(chat) as unknown as typeof fetch,
    });
    expect(prismaMock.jobScreen.create).toHaveBeenCalledTimes(3);
    expect(summary.details).toMatchObject({ stoppedBy: "time", scored: 3, remaining: 1 });
  });

  it("stores a reply that fails validation as a failed screen without a score", async () => {
    const bad = () => new Response(JSON.stringify({ message: { content: '{"fitScore": "high"}' } }));
    const summary = await runFitScreening({ trigger: "cli", now, model: "qwen3:8b", maxPerRun: 1, fetchImpl: fakeOllama(bad) as unknown as typeof fetch });
    const data = prismaMock.jobScreen.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ status: "failed", fitScore: null, verdict: null });
    expect(data.result.reply).toBe('{"fitScore": "high"}');
    expect(summary.stats).toMatchObject({ createdCount: 0, updatedCount: 1 });
  });

  it("gives up after three errors in a row", async () => {
    const down = () => new Response("overloaded", { status: 503 });
    const summary = await runFitScreening({ trigger: "cli", now, model: "qwen3:8b", fetchImpl: fakeOllama(down) as unknown as typeof fetch });
    expect(summary.status).toBe("failed");
    expect(prismaMock.jobScreen.create).toHaveBeenCalledTimes(3);
    expect(prismaMock.jobScreen.create.mock.calls[0][0].data.status).toBe("error");
    expect(runsMock.failSourceRun).toHaveBeenCalled();
  });

  it("fails the run when Ollama is unreachable or the model isn't installed", async () => {
    const unreachable = await runFitScreening({ trigger: "cli", now, model: "qwen3:8b", fetchImpl: fakeOllama(chatOk, { up: false }) as unknown as typeof fetch });
    expect(unreachable).toMatchObject({ status: "failed", message: "Ollama is not reachable at http://localhost:11434" });
    const missing = await runFitScreening({ trigger: "cli", now, model: "qwen3:14b", fetchImpl: fakeOllama(chatOk) as unknown as typeof fetch });
    expect(missing).toMatchObject({ status: "failed", message: "Model qwen3:14b is not installed in Ollama; run: ollama pull qwen3:14b" });
    expect(prismaMock.jobScreen.create).not.toHaveBeenCalled();
  });

  it("skips without a run row when everything is already scored, or Ollama is turned off", async () => {
    prismaMock.jobScreen.findMany.mockResolvedValue(
      [1, 2, 3, 4].map((id) => ({ postingId: id, status: "ok", contentHash: `hash-${id}` })),
    );
    const done = await runFitScreening({ trigger: "cli", now, model: "qwen3:8b", fetchImpl: fakeOllama(chatOk) as unknown as typeof fetch });
    expect(done).toMatchObject({ status: "skipped", runId: null });
    vi.stubEnv("OLLAMA_ENABLED", "0");
    expect((await runFitScreening({ trigger: "cli", now })).status).toBe("skipped");
    expect(runsMock.startSourceRun).not.toHaveBeenCalled();
  });
});
