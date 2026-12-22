/**
 * Which installed Ollama models the evaluation tries: chat models that fit
 * in this machine's memory, optionally narrowed with --models.
 */
import { listOllamaModels, showOllamaModel, type OllamaModelSummary } from "@/lib/ollama/client";

/** A model larger than this share of memory would push the machine into swap. */
export const MAX_MODEL_MEMORY_SHARE = 0.75;

export interface CandidateModel extends OllamaModelSummary {
  capabilities: string[];
}

export interface SkippedModel {
  name: string;
  reason: string;
}

/** Base models have a template that ignores chat messages, so the system prompt would be dropped. */
export function hasChatTemplate(template: string): boolean {
  return template.includes(".Messages") || template.includes(".System");
}

function matches(requested: string, name: string): boolean {
  return name === requested || name === `${requested}:latest`;
}

export async function candidateModels(options: {
  requested?: string[];
  totalMemoryBytes: number;
  fetchImpl?: typeof fetch;
}): Promise<{ models: CandidateModel[]; skipped: SkippedModel[]; installed: OllamaModelSummary[] }> {
  const installed = await listOllamaModels({ fetchImpl: options.fetchImpl });
  const skipped: SkippedModel[] = [];
  const requested = options.requested?.filter(Boolean) ?? [];

  for (const name of requested) {
    if (!installed.some((model) => matches(name, model.name))) {
      skipped.push({ name, reason: `not installed (ollama pull ${name})` });
    }
  }
  const pool = requested.length
    ? installed.filter((model) => requested.some((name) => matches(name, model.name)))
    : installed;

  const models: CandidateModel[] = [];
  for (const model of [...pool].sort((a, b) => a.sizeBytes - b.sizeBytes || a.name.localeCompare(b.name))) {
    const details = await showOllamaModel(model.name, { fetchImpl: options.fetchImpl });
    if (!details.capabilities.includes("completion")) {
      skipped.push({ name: model.name, reason: details.capabilities.includes("embedding") ? "embedding model" : "can't generate text" });
    } else if (!hasChatTemplate(details.template)) {
      skipped.push({ name: model.name, reason: "base model with no chat template" });
    } else if (options.totalMemoryBytes > 0 && model.sizeBytes > options.totalMemoryBytes * MAX_MODEL_MEMORY_SHARE) {
      skipped.push({ name: model.name, reason: "too large for this machine's memory" });
    } else {
      models.push({ ...model, capabilities: details.capabilities });
    }
  }
  return { models, skipped, installed };
}
