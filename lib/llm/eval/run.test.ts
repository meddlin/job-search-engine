// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import type { ScreenablePosting, ScreenContext } from "@/lib/screening/screen";

import { loadLabels, sampleLabels, type LabeledPosting } from "./labels";
import { candidateModels, hasChatTemplate } from "./models";
import { formatMarkdown, formatSummary, formatTable } from "./report";
import { EvalError, runModelEval } from "./run";

const GB = 1e9;

function posting(id: number): ScreenablePosting {
  return {
    id,
    title: `Security Engineer ${id}`,
    companyName: "Acme",
    locationText: "Remote",
    remoteType: "remote",
    compMin: null,
    compMax: null,
    compCurrency: null,
    compInterval: null,
    matchedProfiles: ["appsec"],
    descriptionHtml: null,
    descriptionText: `Posting ${id}. 5+ years of application security experience. `.repeat(6),
  };
}

function label(id: number, positive: boolean): LabeledPosting {
  return { posting: posting(id), positive, reason: positive ? null : "stack", source: "triage" };
}

const context: ScreenContext = { bank: { bullets: [], roles: [] }, profiles: [], decisions: [] };

const TAGS = [
  { name: "qwen3:8b", size: 5.2 * GB, details: { family: "qwen3", parameter_size: "8.2B" } },
  { name: "qwen3:0.6b", size: 0.5 * GB, details: { family: "qwen3", parameter_size: "751.63M" } },
  { name: "nomic-embed-text:latest", size: 0.3 * GB, details: { family: "nomic-bert", parameter_size: "137M" } },
  { name: "qwen2.5-coder:1.5b-base", size: 1 * GB, details: { family: "qwen2", parameter_size: "1.5B" } },
  { name: "huge:70b", size: 40 * GB, details: { family: "llama", parameter_size: "70B" } },
];
const CHAT_TEMPLATE = "{{- range .Messages }}<|im_start|>{{ .Role }}{{ end }}";

/**
 * A fake Ollama. The 8b model scores fit postings (even ids) 85 and others
 * 20; the 0.6b model answers with the wrong scale half the time.
 */
function fakeOllama(onChat?: (model: string) => void) {
  const calls: string[] = [];
  const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    calls.push(`${url.replace("http://localhost:11434", "")} ${body.model ?? ""}`.trim());
    if (url.endsWith("/api/tags")) return new Response(JSON.stringify({ models: TAGS }));
    if (url.endsWith("/api/show")) {
      const capabilities = body.model.startsWith("nomic") ? ["embedding"] : ["completion"];
      const template = body.model.includes("-base") ? "{{ .Prompt }}" : CHAT_TEMPLATE;
      return new Response(JSON.stringify({ capabilities, template }));
    }
    if (url.endsWith("/api/generate")) return new Response("{}");
    if (url.endsWith("/api/chat")) {
      onChat?.(body.model);
      const prompt: string = body.messages[1].content;
      if (!prompt.includes("<job_posting>")) {
        return new Response(JSON.stringify({ message: { content: '{"ok":true}' }, load_duration: 2_000_000_000 }));
      }
      const id = Number(/Posting (\d+)\./.exec(prompt)?.[1]);
      const fit = id % 2 === 0;
      const broken = body.model === "qwen3:0.6b" && id % 4 === 1;
      const reply = {
        track: "appsec",
        mustHaves: [{ requirement: "5+ years of application security experience", met: fit ? "yes" : "no" }],
        whyFit: [],
        concerns: [],
        dealbreakers: [],
        oneLine: "x",
        fitScore: broken ? "8/10" : fit ? 85 : 20,
        verdict: fit ? "strong" : "no",
      };
      return new Response(JSON.stringify({ message: { content: JSON.stringify(reply) }, prompt_eval_count: 400, eval_count: 60 }));
    }
    return new Response("not found", { status: 404 });
  });
  return { fetchImpl: fetchImpl as unknown as typeof fetch, calls };
}

describe("hasChatTemplate", () => {
  it("tells chat models from base models", () => {
    expect(hasChatTemplate(CHAT_TEMPLATE)).toBe(true);
    expect(hasChatTemplate("{{ .Prompt }}")).toBe(false);
  });
});

describe("candidateModels", () => {
  it("skips embedding models, base models and models too big for memory, smallest first", async () => {
    const { fetchImpl } = fakeOllama();
    const { models, skipped } = await candidateModels({ totalMemoryBytes: 24 * GB, fetchImpl });
    expect(models.map((model) => model.name)).toEqual(["qwen3:0.6b", "qwen3:8b"]);
    expect(skipped).toEqual([
      { name: "nomic-embed-text:latest", reason: "embedding model" },
      { name: "qwen2.5-coder:1.5b-base", reason: "base model with no chat template" },
      { name: "huge:70b", reason: "too large for this machine's memory" },
    ]);
  });

  it("restricts to --models and names the ones that aren't installed", async () => {
    const { fetchImpl } = fakeOllama();
    const { models, skipped } = await candidateModels({ requested: ["qwen3:8b", "qwen3:14b"], totalMemoryBytes: 24 * GB, fetchImpl });
    expect(models.map((model) => model.name)).toEqual(["qwen3:8b"]);
    expect(skipped).toEqual([{ name: "qwen3:14b", reason: "not installed (ollama pull qwen3:14b)" }]);
  });
});

describe("sampleLabels", () => {
  const labels = [...Array.from({ length: 4 }, (_, index) => label(index * 2, true)), ...Array.from({ length: 20 }, (_, index) => label(index * 2 + 1, false))];

  it("balances the classes as far as the labels allow, and is repeatable for a seed", () => {
    const sample = sampleLabels(labels, 10, 7);
    expect(sample).toHaveLength(10);
    expect(sample.filter((entry) => entry.positive)).toHaveLength(4);
    expect(sampleLabels(labels, 10, 7).map((entry) => entry.posting.id)).toEqual(sample.map((entry) => entry.posting.id));
    expect(sampleLabels(labels, 10, 8).map((entry) => entry.posting.id)).not.toEqual(sample.map((entry) => entry.posting.id));
  });

  it("takes half of each when both are plentiful", () => {
    const many = [...labels, ...Array.from({ length: 20 }, (_, index) => label(100 + index * 2, true))];
    expect(sampleLabels(many, 10, 1).filter((entry) => entry.positive)).toHaveLength(5);
  });
});

describe("loadLabels", () => {
  it("uses triage decisions first, then Label-view labels, and drops postings too short to screen", async () => {
    const client = {
      jobPosting: {
        findMany: vi.fn(async () => [
          { ...posting(1), triage: "shortlisted", dismissReason: null },
          { ...posting(2), triage: "dismissed", dismissReason: "location" },
          { ...posting(9), descriptionText: "short", triage: "dismissed", dismissReason: null },
        ]),
      },
      evalLabel: {
        findMany: vi.fn(async () => [
          { label: "not_fit", reason: "salary", posting: posting(1) },
          { label: "fit", reason: null, posting: posting(3) },
        ]),
      },
    };
    const labels = await loadLabels(client as never);
    expect(labels.map((entry) => [entry.posting.id, entry.positive, entry.reason, entry.source])).toEqual([
      [1, true, null, "triage"],
      [2, false, "location", "triage"],
      [3, true, null, "label"],
    ]);
  });
});

describe("runModelEval", () => {
  const labels = Array.from({ length: 12 }, (_, index) => label(index, index % 2 === 0));

  it("screens the sample on each model, measures it, and recommends the reliable one", async () => {
    const { fetchImpl, calls } = fakeOllama();
    let time = 0;
    const report = await runModelEval({
      labels,
      context,
      fetchImpl,
      totalMemoryBytes: 24 * GB,
      sampleSize: 12,
      repeat: 3,
      clock: () => (time += 500),
    });

    expect(report.results.map((result) => result.model)).toEqual(["qwen3:0.6b", "qwen3:8b"]);
    const [small, large] = report.results;
    expect(large).toMatchObject({ attempted: 12, valid: 12, validRate: 1, auc: 1, precisionAtK: 1, loadSeconds: 2 });
    expect(large.agreement.accuracy).toBe(1);
    expect(large.consistency).toMatchObject({ pairs: 3, sameVerdict: 1, meanAbsScoreDiff: 0 });
    expect(large.secondsPerPosting).toBeCloseTo(0.5, 5);
    expect(small.failed).toBe(3);
    expect(small.validRate).toBe(0.75);
    expect(report.recommendation.model).toBe("qwen3:8b");
    expect(report.recommendation.notes[0]).toBe("qwen3:0.6b not recommended: only 75% of its replies passed validation.");
    expect(report.skippedModels.map((entry) => entry.name)).toEqual(["nomic-embed-text:latest", "qwen2.5-coder:1.5b-base", "huge:70b"]);
    // Each model is unloaded after its turn.
    expect(calls.filter((call) => call.startsWith("/api/generate"))).toEqual(["/api/generate qwen3:0.6b", "/api/generate qwen3:8b"]);
    expect(report.runs["qwen3:8b"].filter((run) => run.repeat)).toHaveLength(3);

    const table = formatTable(report.results);
    expect(table.split("\n")[0]).toMatch(/^Model\s+Params\s+Valid\s+Agree\s+Kappa\s+ROC AUC\s+P@k\s+Repeat\s+s\/posting\s+Load s$/);
    expect(table).toContain("12/12");
    expect(formatSummary(report)).toContain("Recommended: OLLAMA_MODEL=qwen3:8b");
    expect(formatMarkdown(report)).toContain("**OLLAMA_MODEL=qwen3:8b**");
  });

  it("splits the time budget across models and stops a model when its share runs out", async () => {
    let time = 0;
    // Every Ollama chat takes one minute of fake time.
    const { fetchImpl } = fakeOllama(() => {
      time += 60_000;
    });
    const report = await runModelEval({
      labels,
      context,
      fetchImpl,
      totalMemoryBytes: 24 * GB,
      models: ["qwen3:0.6b", "qwen3:8b"],
      budgetMinutes: 8,
      repeat: 0,
      clock: () => time,
    });
    // 8 minutes for two models: about 4 each, one of them spent loading.
    for (const result of report.results) {
      expect(result.stoppedByBudget).toBe(true);
      expect(result.attempted).toBeLessThanOrEqual(4);
      expect(result.attempted).toBeGreaterThanOrEqual(2);
    }
    expect(time).toBeLessThanOrEqual(10 * 60_000);
  });

  it("refuses to run without labels", async () => {
    const { fetchImpl } = fakeOllama();
    await expect(runModelEval({ labels: [], context, fetchImpl, totalMemoryBytes: 24 * GB })).rejects.toBeInstanceOf(EvalError);
  });
});
