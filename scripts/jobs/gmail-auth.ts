/**
 * Authorizes the job-search tool to read Gmail (read-only) and stores the
 * refresh token locally. Prints only counts, never message content.
 *
 *   npm run gmail:auth            # consent flow in your browser
 *   npm run gmail:auth -- --check # refresh the token and confirm access
 *   npm run gmail:auth -- --revoke# revoke the token at Google and delete it
 */
import { spawn } from "node:child_process";

import { GmailClient } from "@/lib/jobs/gmail/client";
import { getClientFilePath, getTokenFilePath, loadClientConfig } from "@/lib/jobs/gmail/config";
import {
  deleteStoredToken,
  loadStoredToken,
  revokeToken,
  runLoopbackConsent,
  saveStoredToken,
  TokenProvider,
} from "@/lib/jobs/gmail/oauth";

function openInBrowser(url: string): void {
  if (process.platform !== "darwin") return;
  try {
    const child = spawn("open", [url], { stdio: "ignore", detached: true });
    child.on("error", () => {});
    child.unref();
  } catch {
    // Printing the URL is enough.
  }
}

async function confirmAccess(provider: TokenProvider): Promise<void> {
  const client = new GmailClient(provider);
  const ids = await client.listMessageIds("newer_than:30d", { maxPages: 1, maxResults: 1 });
  console.log(`Gmail access confirmed (read-only). Test query returned ${ids.length} message id(s).`);
}

async function main(): Promise<void> {
  const args = new Set(process.argv.slice(2));
  const tokenFile = getTokenFilePath();

  if (args.has("--help") || args.has("-h")) {
    console.log("Usage: npm run gmail:auth [-- --check | --revoke]");
    return;
  }

  if (args.has("--revoke")) {
    const token = loadStoredToken(tokenFile);
    if (!token) {
      console.log(`No token at ${tokenFile}; nothing to revoke.`);
      return;
    }
    await revokeToken(token.refresh_token);
    deleteStoredToken(tokenFile);
    console.log("Revoked the refresh token at Google and deleted the local token file.");
    return;
  }

  const config = loadClientConfig();

  if (args.has("--check")) {
    const token = loadStoredToken(tokenFile);
    if (!token) throw new Error(`No token at ${tokenFile}. Run: npm run gmail:auth`);
    const provider = new TokenProvider(config, token, { tokenFile });
    await provider.getAccessToken(true);
    await confirmAccess(provider);
    return;
  }

  console.log(`Using OAuth client: ${getClientFilePath()}`);
  console.log("Requesting scope: https://www.googleapis.com/auth/gmail.readonly (read-only)\n");
  const token = await runLoopbackConsent({ config, openUrl: openInBrowser });
  saveStoredToken(token, tokenFile);
  console.log(`\nSaved the refresh token to ${tokenFile} (permissions 0600).`);
  await confirmAccess(new TokenProvider(config, token, { tokenFile }));
  console.log("Next: npm run jobs:ingest -- --source gmail --dry-run");
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
