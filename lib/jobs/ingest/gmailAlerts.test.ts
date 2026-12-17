// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  fixture,
  fullMessage,
  GMAIL_DMARC_FAIL,
  GMAIL_DMARC_PASS,
  metadataMessage,
  type SyntheticMessage,
} from "../email/__fixtures__/gmailMessage";
import type { NormalizedPosting } from "../types";
import { runGmailAlertIngest } from "./gmailAlerts";

const { prismaMock, storeMock, runsMock } = vi.hoisted(() => ({
  prismaMock: {
    ingestedEmail: {
      count: vi.fn(),
      findMany: vi.fn(),
      upsert: vi.fn(),
    },
  },
  storeMock: {
    loadProfiles: vi.fn(),
    upsertPosting: vi.fn(),
  },
  runsMock: {
    startSourceRun: vi.fn(),
    heartbeatSourceRun: vi.fn(),
    completeSourceRun: vi.fn(),
    failSourceRun: vi.fn(),
  },
}));

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("../store", () => storeMock);
vi.mock("../runs", () => runsMock);

const messages: Record<string, SyntheticMessage> = {
  linkedin: {
    id: "m-linkedin",
    from: "LinkedIn Job Alerts <jobalerts-noreply@linkedin.com>",
    subject: "application security engineer: Northwind Security and more",
    authenticationResults: GMAIL_DMARC_PASS("linkedin.com"),
    html: fixture("linkedin-alert.html"),
    text: fixture("linkedin-alert.txt"),
  },
  spoofed: {
    id: "m-spoofed",
    from: "LinkedIn Job Alerts <jobalerts-noreply@linkedin.com>",
    subject: "Urgent: new jobs for you",
    authenticationResults: GMAIL_DMARC_FAIL("linkedin.com"),
    html: fixture("linkedin-alert.html"),
  },
  personal: {
    id: "m-personal",
    from: "LinkedIn <messages-noreply@linkedin.com>",
    subject: "Pat sent you a private message",
    authenticationResults: GMAIL_DMARC_PASS("linkedin.com"),
    html: "<p>private</p>",
  },
  builtin: {
    id: "m-builtin",
    from: "Built In <hello@builtin.com>",
    subject: "New jobs picked for you",
    authenticationResults: GMAIL_DMARC_PASS("builtin.com"),
    html: fixture("builtin-unusual.html"),
  },
};

function fakeClient(ids: string[]) {
  const client = {
    requestCount: 0,
    listMessageIds: vi.fn(async () => {
      client.requestCount += 1;
      return ids;
    }),
    getMessageMetadata: vi.fn(async (id: string) => {
      client.requestCount += 1;
      return metadataMessage(Object.values(messages).find((message) => message.id === id)!);
    }),
    getMessageFull: vi.fn(async (id: string) => {
      client.requestCount += 1;
      return fullMessage(Object.values(messages).find((message) => message.id === id)!);
    }),
  };
  return client;
}

const configured = () => ({ configured: true });

const ollamaPosting: NormalizedPosting = {
  source: "email_alert",
  externalId: "builtin:abc",
  companyName: "Margie's Travel",
  title: "Senior Platform Engineer",
  locationText: "Remote, United States",
  country: null,
  remoteType: "remote",
  compMin: null,
  compMax: null,
  compCurrency: null,
  compInterval: null,
  descriptionHtml: null,
  url: "https://click.builtin.example/ls/click?upn=AbC123",
  applyUrl: null,
  postedAt: null,
  authoritative: false,
  raw: { board: "builtin", parser: "ollama" },
};

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.ingestedEmail.count.mockResolvedValue(0);
  prismaMock.ingestedEmail.findMany.mockResolvedValue([]);
  prismaMock.ingestedEmail.upsert.mockResolvedValue({});
  storeMock.loadProfiles.mockResolvedValue([]);
  storeMock.upsertPosting.mockResolvedValue({ postingId: 1, outcome: "created" });
  runsMock.startSourceRun.mockResolvedValue(42);
});

describe("runGmailAlertIngest", () => {
  it("is skipped when Gmail isn't configured", async () => {
    const summary = await runGmailAlertIngest(
      { trigger: "cli" },
      { isConfigured: () => ({ configured: false, reason: "Not authorized yet: run npm run gmail:auth" }) },
    );
    expect(summary).toMatchObject({ status: "skipped", runId: null, message: expect.stringContaining("gmail:auth") });
    expect(runsMock.startSourceRun).not.toHaveBeenCalled();
  });

  it("ingests alerts, rejects spoofs, ignores personal mail and uses Ollama only as a fallback", async () => {
    const client = fakeClient(["m-builtin", "m-personal", "m-spoofed", "m-linkedin"]);
    const extractWithOllama = vi.fn(async () => [ollamaPosting]);

    const summary = await runGmailAlertIngest(
      { trigger: "schedule" },
      { client, isConfigured: configured, ollamaAvailable: async () => true, extractWithOllama },
    );

    expect(summary.status).toBe("completed");
    expect(runsMock.startSourceRun).toHaveBeenCalledWith("gmail_alerts", "schedule");
    expect(client.listMessageIds).toHaveBeenCalledWith(expect.stringMatching(/newer_than:14d$/), { maxPages: 10 });

    // The personal message and the spoof are never fetched in full.
    expect(client.getMessageFull.mock.calls.map(([id]) => id).sort()).toEqual(["m-builtin", "m-linkedin"]);

    // Three LinkedIn jobs (deterministic) + one Built In job (Ollama).
    const upserted = storeMock.upsertPosting.mock.calls.map(([posting]) => posting as NormalizedPosting);
    expect(upserted.map((posting) => posting.title)).toEqual([
      "Senior Application Security Engineer",
      "Staff Software Engineer, Platform",
      "Product Security Engineer",
      "Senior Platform Engineer",
    ]);
    expect(upserted[0].raw).toMatchObject({ parser: "deterministic", gmailMessageId: "m-linkedin" });
    expect(extractWithOllama).toHaveBeenCalledTimes(1);

    const records = Object.fromEntries(
      prismaMock.ingestedEmail.upsert.mock.calls.map(([args]) => [args.create.gmailMessageId, args.create]),
    );
    expect(records["m-linkedin"]).toMatchObject({ status: "parsed", parser: "deterministic", jobsFound: 3, sourceKey: "linkedin_alert" });
    expect(records["m-spoofed"]).toMatchObject({ status: "rejected_auth", errorMessage: "dmarc=fail", jobsFound: 0 });
    expect(records["m-personal"]).toMatchObject({ status: "not_job", subject: null, sourceKey: "ignored" });
    expect(records["m-builtin"]).toMatchObject({ status: "parsed", parser: "ollama", jobsFound: 1 });

    expect(summary.stats).toMatchObject({ fetchedCount: 4, createdCount: 4, requestCount: 7 });
    expect(runsMock.completeSourceRun).toHaveBeenCalledWith(42, summary.stats, expect.objectContaining({ rejectedAuth: 1, ollamaUsed: 1 }));
  });

  it("skips messages it has already processed and uses the short lookback", async () => {
    prismaMock.ingestedEmail.count.mockResolvedValue(5);
    prismaMock.ingestedEmail.findMany.mockResolvedValue([{ gmailMessageId: "m-linkedin" }]);
    const client = fakeClient(["m-linkedin"]);

    const summary = await runGmailAlertIngest({ trigger: "cli" }, { client, isConfigured: configured });

    expect(client.listMessageIds).toHaveBeenCalledWith(expect.stringMatching(/newer_than:3d$/), { maxPages: 10 });
    expect(client.getMessageMetadata).not.toHaveBeenCalled();
    expect(summary.details).toMatchObject({ alreadyProcessed: 1, processed: 0 });
  });

  it("writes nothing to the database in a dry run", async () => {
    const client = fakeClient(["m-linkedin"]);
    const log = vi.fn();

    const summary = await runGmailAlertIngest({ trigger: "cli", dryRun: true, log }, { client, isConfigured: configured });

    expect(summary).toMatchObject({ status: "completed", runId: null });
    expect(runsMock.startSourceRun).not.toHaveBeenCalled();
    expect(storeMock.loadProfiles).not.toHaveBeenCalled();
    expect(storeMock.upsertPosting).not.toHaveBeenCalled();
    expect(prismaMock.ingestedEmail.upsert).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(expect.stringContaining("[dry-run] linkedin_alert: Senior Application Security Engineer at Northwind Security"));
  });

  it("records no_jobs when neither parser finds anything and Ollama is down", async () => {
    const client = fakeClient(["m-builtin"]);
    const extractWithOllama = vi.fn();

    await runGmailAlertIngest({ trigger: "cli" }, { client, isConfigured: configured, ollamaAvailable: async () => false, extractWithOllama });

    expect(extractWithOllama).not.toHaveBeenCalled();
    expect(prismaMock.ingestedEmail.upsert.mock.calls[0][0].create).toMatchObject({ status: "no_jobs" });
  });

  it("fails the run when Gmail access has been revoked", async () => {
    const { GmailReauthRequiredError } = await import("../gmail/oauth");
    const client = fakeClient(["m-linkedin"]);
    client.getMessageMetadata.mockRejectedValueOnce(new GmailReauthRequiredError("HTTP 401"));

    const summary = await runGmailAlertIngest({ trigger: "cli" }, { client, isConfigured: configured });

    expect(summary).toMatchObject({ status: "failed", message: expect.stringContaining("npm run gmail:auth") });
    expect(runsMock.failSourceRun).toHaveBeenCalledWith(42, expect.any(GmailReauthRequiredError), expect.anything(), expect.anything());
  });
});
