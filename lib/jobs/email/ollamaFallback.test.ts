// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

import { fixture } from "./__fixtures__/gmailMessage";
import { extractJobsWithOllama, renderEmailForModel, trimTitle, validateModelJobs } from "./ollamaFallback";
import { SENDER_RULES } from "./senders";

const builtin = SENDER_RULES.find((rule) => rule.board === "builtin")!;
const linkedin = SENDER_RULES.find((rule) => rule.board === "linkedin")!;

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("renderEmailForModel", () => {
  it("replaces links with markers the model can point at", () => {
    const email = renderEmailForModel(fixture("builtin-unusual.html"), null);
    expect(email.text).toContain("Senior Platform Engineer");
    expect(email.text).toContain("Read more [link L1]");
    expect(email.text).not.toContain("https://");
    expect(email.links.get("L1")).toBe("https://click.builtin.example/ls/click?upn=AbC123");
    expect(email.linkTexts.get("L3")).toBe("Unsubscribe");
  });

  it("escapes link text instead of re-parsing it as HTML", () => {
    const email = renderEmailForModel('<a href="https://x.example/1">&lt;img src=x onerror=alert(1)&gt;</a>', null);
    expect(email.text).toContain("<img src=x onerror=alert(1)> [link L1]");
  });

  it("falls back to the text part and truncates", () => {
    const email = renderEmailForModel(null, "Job A https://a.example/1\nJob B https://a.example/2", 20);
    expect(email.links.size).toBe(2);
    expect(email.text.length).toBeLessThanOrEqual(20);
  });
});

describe("validateModelJobs", () => {
  const email = renderEmailForModel(fixture("builtin-unusual.html"), null);

  it("keeps jobs whose title and link are in the email", () => {
    const [posting] = validateModelJobs(
      [{ title: "Senior Platform Engineer", company: "Margie's Travel", location: "Remote, United States", link: "L1" }],
      email,
      builtin,
    );
    expect(posting).toMatchObject({
      source: "email_alert",
      title: "Senior Platform Engineer",
      companyName: "Margie's Travel",
      locationText: "Remote, United States",
      remoteType: "remote",
      url: "https://click.builtin.example/ls/click?upn=AbC123",
      authoritative: false,
      raw: { board: "builtin", parser: "ollama" },
    });
    expect(posting.externalId).toMatch(/^builtin:/);
  });

  it("drops invented titles, unknown markers, unsubscribe links and duplicates", () => {
    const postings = validateModelJobs(
      [
        { title: "Principal Wizard", company: "", location: "", link: "L1" },
        { title: "Senior Platform Engineer", company: "", location: "", link: "L99" },
        { title: "Application Security Lead", company: "Coho Winery", location: "Chicago, IL", link: "L3" },
        { title: "Application Security Lead", company: "Coho Winery", location: "Chicago, IL", link: "L2" },
        { title: "Application Security Lead", company: "Coho Winery", location: "Chicago, IL", link: "L2" },
      ],
      email,
      builtin,
    );
    expect(postings).toHaveLength(1);
    expect(postings[0]).toMatchObject({ title: "Application Security Lead", url: "https://click.builtin.example/ls/click?upn=DeF456" });
  });

  it("blanks a company or location the email doesn't contain", () => {
    const [posting] = validateModelJobs(
      [{ title: "Senior Platform Engineer", company: "Totally Real Corp", location: "Mars", link: "L1" }],
      email,
      builtin,
    );
    expect(posting).toMatchObject({ companyName: "", locationText: null });
  });

  it("strips company and location the model folded into the title", () => {
    const [posting] = validateModelJobs(
      [{ title: "Senior Platform Engineer at Margie's Travel (Remote, United States)", company: "Margie's Travel", location: "", link: "L1" }],
      email,
      builtin,
    );
    expect(posting).toMatchObject({
      title: "Senior Platform Engineer",
      companyName: "Margie's Travel",
      locationText: "Remote, United States",
      remoteType: "remote",
    });
  });

  it("uses the LinkedIn job id when the chosen link carries one", () => {
    const linked = renderEmailForModel(
      '<p>Security Engineer at Acme <a href="https://www.linkedin.com/comm/jobs/view/555666777/?trackingId=z">View</a></p>',
      null,
    );
    const [posting] = validateModelJobs([{ title: "Security Engineer", company: "Acme", location: "", link: "L1" }], linked, linkedin);
    expect(posting).toMatchObject({ externalId: "555666777", url: "https://www.linkedin.com/jobs/view/555666777/" });
  });
});

describe("trimTitle", () => {
  it("removes trailing company and location", () => {
    expect(trimTitle("Security Engineer at Acme (Chicago, IL)", "Acme", "Chicago, IL")).toBe("Security Engineer");
    expect(trimTitle("Security Engineer - Acme", "Acme", "")).toBe("Security Engineer");
    expect(trimTitle("Security Engineer (Remote)", "", "")).toBe("Security Engineer");
    expect(trimTitle("Acme Security Engineer", "Acme", "")).toBe("Acme Security Engineer");
  });
});

describe("extractJobsWithOllama", () => {
  it("sends the rendered email to the local model and validates the reply", async () => {
    vi.stubEnv("OLLAMA_BASE_URL", "http://localhost:11434");
    const fetchImpl = vi.fn(async () =>
      new Response(
        JSON.stringify({
          message: {
            content: JSON.stringify({
              jobs: [
                { title: "Senior Platform Engineer", company: "Margie's Travel", location: "Remote, United States", link: "L1" },
                { title: "Invented Job", company: "Nope", location: "", link: "L2" },
              ],
            }),
          },
        }),
      ),
    );

    const postings = await extractJobsWithOllama({
      html: fixture("builtin-unusual.html"),
      text: null,
      subject: "This week's picks",
      rule: builtin,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(postings.map((posting) => posting.title)).toEqual(["Senior Platform Engineer"]);
    const body = JSON.parse(String((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(body.messages[1].content).toContain("<email>");
    expect(body.messages[1].content).not.toContain("https://");
    expect(body.format.properties.jobs.items.required).toEqual(["title", "company", "location", "link"]);
  });

  it("does not call the model when the email has no links", async () => {
    const fetchImpl = vi.fn();
    await expect(
      extractJobsWithOllama({ html: "<p>No links at all</p>", text: null, subject: null, rule: builtin, fetchImpl: fetchImpl as unknown as typeof fetch }),
    ).resolves.toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
