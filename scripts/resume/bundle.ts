/**
 * Writes a Claude Code "polish bundle" for one posting's tailored draft into
 * .secrets/tailoring/<postingId>/ (gitignored). No API is called: you open
 * the folder in Claude Code on your subscription, edit draft.json, and read
 * it back with `npm run resume:import-draft`.
 *
 *   npm run resume:bundle -- --posting 42
 *   npm run resume:bundle -- --posting 42 --draft 7   # a specific draft
 */
import { parseArgs } from "node:util";

import { prisma } from "@/lib/prisma";
import { writeBundle } from "@/lib/resume/tailor/bundle";

function positiveInt(value: string | undefined, flag: string): number | undefined {
  if (value === undefined) return undefined;
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0) throw new Error(`${flag} must be a positive integer`);
  return number;
}

async function main() {
  const { values } = parseArgs({ options: { posting: { type: "string" }, draft: { type: "string" } } });
  const postingId = positiveInt(values.posting, "--posting");
  if (!postingId) throw new Error("Usage: npm run resume:bundle -- --posting <postingId> [--draft <draftId>]");
  const result = await writeBundle(prisma, postingId, { draftId: positiveInt(values.draft, "--draft") });
  console.log(`Wrote the polish bundle for draft #${result.draftId} to ${result.dir}:`);
  for (const file of result.files) console.log(`  ${file}`);
  console.log("\nOpen that folder in Claude Code, follow RULES.md, edit draft.json, then run:");
  console.log(`  npm run resume:import-draft -- --posting ${postingId}`);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => {
    // The Prisma pool keeps the event loop alive; exit once work is done.
    setTimeout(() => process.exit(), 50).unref();
  });
