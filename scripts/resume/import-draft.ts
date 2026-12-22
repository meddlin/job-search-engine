/**
 * Reads an edited polish-bundle draft back into the app as a NEW draft for
 * review, through the same deterministic verifier the local model's output
 * goes through. Bullets that fail fall back to their source text verbatim.
 *
 *   npm run resume:import-draft -- --posting 42
 *   npm run resume:import-draft -- --posting 42 --file path/to/draft.json
 */
import { parseArgs } from "node:util";

import { prisma } from "@/lib/prisma";
import { importDraft, readDraftFile } from "@/lib/resume/tailor/bundle";

async function main() {
  const { values } = parseArgs({ options: { posting: { type: "string" }, file: { type: "string" } } });
  const postingId = Number(values.posting);
  if (!Number.isInteger(postingId) || postingId <= 0) {
    throw new Error("Usage: npm run resume:import-draft -- --posting <postingId> [--file <draft.json>]");
  }
  const raw = await readDraftFile(postingId, values.file);
  const result = await importDraft(prisma, postingId, raw);
  console.log(`Imported as draft #${result.id} (based on draft #${result.baseDraftId}): ${result.passed} bullet(s) passed the verifier, ${result.fellBack} fell back to the source text.`);
  for (const failure of result.failures) {
    console.log(`\n✗ ${failure.text}`);
    for (const violation of failure.violations) console.log(`    - ${violation}`);
  }
  for (const warning of result.warnings) console.log(`! ${warning}`);
  console.log(`\nReview it at /tailor/${postingId}?draft=${result.id}`);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    if (error && typeof error === "object" && Array.isArray((error as { details?: unknown }).details)) {
      for (const detail of (error as { details: string[] }).details) console.error(`  - ${detail}`);
    }
    process.exitCode = 1;
  })
  .finally(() => {
    setTimeout(() => process.exit(), 50).unref();
  });
