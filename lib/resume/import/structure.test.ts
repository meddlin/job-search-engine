// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

import { SYNTHETIC_RESUME_LINES } from "./__fixtures__/synthetic";
import { buildImportDraft, checkBullet, countFlags } from "./draft";
import { MAX_MODEL_TEXT_CHARS, RESUME_PROMPT_VERSION, structureResumeText, validateStructuredResume } from "./structure";

const RESUME_TEXT = SYNTHETIC_RESUME_LINES.join("\n");
const NOW = new Date("2026-12-17T00:00:00Z");

/** What a well-behaved model returns for the synthetic resume. */
function goodReply() {
  return {
    basics: {
      name: "Jordan Example",
      email: "jordan.example@example.com",
      phone: "(555) 010-4477",
      location: "Springfield, IL",
      links: ["github.com/jordan-example"],
    },
    work: [
      {
        employer: "Contoso Robotics",
        title: "Senior Software Engineer",
        location: "Remote",
        startDate: "Jan 2021",
        endDate: "Present",
        highlights: [
          "Led migration of 40 services from VMs to k8s, cutting deploy time by 60%",
          "Built a threat modeling program adopted by 12 product teams",
          "Added SAST with Semgrep to CI/CD for every repository",
        ],
      },
      {
        employer: "Fabrikam Payments",
        title: "Software Engineer",
        location: "Austin, TX",
        startDate: "06/2017",
        endDate: "12/2020",
        highlights: [
          "Designed a Python service that reconciled $2M in daily card transactions",
          "Reduced p99 API latency from 900 ms to 250 ms with Redis caching",
        ],
      },
    ],
    education: [{ institution: "State University", studyType: "B.S.", area: "Computer Science", startDate: "", endDate: "2017" }],
    certificates: [{ name: "OSCP", issuer: "Offensive Security", date: "2022" }],
    skills: ["Python", "Go", "Kubernetes", "Terraform", "AWS", "Threat Modeling", "Burp Suite"],
    uncertain: [],
  };
}

function ollamaReply(content: unknown, status = 200) {
  return vi.fn(async () =>
    new Response(JSON.stringify({ message: { content: typeof content === "string" ? content : JSON.stringify(content) } }), { status }),
  );
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("structureResumeText (mocked Ollama)", () => {
  it("sends the resume as delimited data with a JSON schema, thinking off and a large context", async () => {
    const fetchImpl = ollamaReply(goodReply());
    const result = await structureResumeText(RESUME_TEXT, { fetchImpl, model: "qwen3:8b" });

    expect(result.model).toBe("qwen3:8b");
    expect(result.promptVersion).toBe(RESUME_PROMPT_VERSION);
    expect(result.resume.work).toHaveLength(2);
    expect(result.warnings).toEqual([]);

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://localhost:11434/api/chat");
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({ model: "qwen3:8b", stream: false, think: false, options: { temperature: 0, num_ctx: 16384 } });
    expect(body.format.required).toContain("work");
    expect(body.messages[0].content).toContain("verbatim");
    expect(body.messages[1].content).toBe(`<resume>\n${RESUME_TEXT}\n</resume>`);
  });

  it("only sends the first part of a very long text, and says so", async () => {
    const fetchImpl = ollamaReply(goodReply());
    const result = await structureResumeText("x".repeat(MAX_MODEL_TEXT_CHARS + 50), { fetchImpl });
    const body = JSON.parse(String((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(body.messages[1].content.length).toBeLessThan(MAX_MODEL_TEXT_CHARS + 30);
    expect(result.warnings[0]).toContain("Only the first");
  });

  it("fails clearly when the reply isn't JSON or the server errors", async () => {
    await expect(structureResumeText(RESUME_TEXT, { fetchImpl: ollamaReply("not json {") })).rejects.toThrow("not valid JSON");
    await expect(structureResumeText(RESUME_TEXT, { fetchImpl: ollamaReply({}, 500) })).rejects.toThrow("HTTP 500");
  });

  it("refuses to call the model when Ollama is turned off", async () => {
    vi.stubEnv("OLLAMA_ENABLED", "0");
    const fetchImpl = ollamaReply(goodReply());
    await expect(structureResumeText(RESUME_TEXT, { fetchImpl })).rejects.toThrow("disabled");
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("validateStructuredResume", () => {
  it("drops wrong types, trims strings and caps lists", () => {
    const { resume, warnings } = validateStructuredResume({
      basics: { name: "  Jordan   Example ", email: 42, links: "github.com/x" },
      work: [
        { employer: "Contoso", title: "Engineer", startDate: "2019", endDate: "", highlights: ["  One  ", 7, null, ""] },
        { employer: "", title: "", highlights: [] },
        "garbage",
      ],
      education: [{ institution: "" }, { institution: "State University", studyType: ["B.S."] }],
      certificates: "OSCP",
      skills: Array.from({ length: 200 }, (_, index) => `Skill ${index % 160}`),
      uncertain: [{ path: "work[0].startDate", reason: "guessed" }, { reason: "no path" }],
    });

    expect(resume.basics).toEqual({ name: "Jordan Example", email: "", phone: "", location: "", links: [] });
    expect(resume.work).toEqual([{ employer: "Contoso", title: "Engineer", location: "", startDate: "2019", endDate: "", highlights: ["One"] }]);
    expect(resume.education).toEqual([{ institution: "State University", studyType: "", area: "", startDate: "", endDate: "" }]);
    expect(resume.certificates).toEqual([]);
    expect(resume.skills).toHaveLength(150);
    expect(resume.uncertain).toEqual([{ path: "work[0].startDate", reason: "guessed" }]);
    expect(warnings).toEqual(
      expect.arrayContaining([expect.stringContaining("links"), expect.stringContaining("certifications"), expect.stringContaining("200 skills")]),
    );
  });

  it("survives a reply that isn't an object", () => {
    const { resume, warnings } = validateStructuredResume(["nope"]);
    expect(resume.work).toEqual([]);
    expect(warnings[0]).toContain("not a JSON object");
  });
});

describe("buildImportDraft", () => {
  it("accepts a faithful extraction with no flags", () => {
    const { resume } = validateStructuredResume(goodReply());
    const draft = buildImportDraft(resume, RESUME_TEXT, [], NOW);

    expect(countFlags(draft)).toBe(0);
    expect(draft.roles[0]).toMatchObject({ start: "2021-01", end: "", current: true });
    expect(draft.roles[1]).toMatchObject({ start: "2017-06", end: "2020-12", current: false });
    expect(draft.roles[0].bullets.every((bullet) => bullet.match === "verbatim" && bullet.include)).toBe(true);
    expect(draft.roles[0].bullets[0].sourceSpan).toBe("Led migration of 40 services from VMs to k8s, cutting deploy time by 60%");
    expect(draft.education[0]).toMatchObject({ end: "2017", include: true });
    expect(draft.certificates[0]).toMatchObject({ date: "2022", include: true });
  });

  it("catches a model that rewords bullets, invents one, and changes a number", () => {
    const reply = goodReply();
    reply.work[0].highlights = [
      "Spearheaded the migration of 40 services from VMs to k8s, cutting deploy time by 60%",
      "Won the company hackathon three years running",
      "Built a threat modeling program adopted by 15 product teams",
    ];
    const { resume } = validateStructuredResume(reply);
    const [near, invented, changed] = buildImportDraft(resume, RESUME_TEXT, [], NOW).roles[0].bullets;

    expect(near).toMatchObject({ match: "near", include: true });
    // The proposed text is the resume's wording, not the model's.
    expect(near.text).toBe("Led migration of 40 services from VMs to k8s, cutting deploy time by 60%");
    expect(near.modelText).toContain("Spearheaded");

    expect(invented).toMatchObject({ match: "missing", include: false, sourceSpan: null });

    expect(changed.match).toBe("near");
    expect(changed.text).toBe("Built a threat modeling program adopted by 12 product teams");
    expect(changed.novelNumbers).toEqual(["15"]);
  });

  it("blanks contact details the resume doesn't contain and flags unsupported facts", () => {
    const reply = goodReply();
    reply.basics.email = "someone.else@example.org";
    reply.basics.phone = "555-999-0000";
    reply.basics.links = ["https://linkedin.com/in/invented", "github.com/jordan-example", "javascript:alert(1)"];
    reply.work[1].employer = "Fabrikam Payments Corporation";
    const { resume } = validateStructuredResume(reply);
    const draft = buildImportDraft(resume, RESUME_TEXT, [], NOW);

    expect(draft.basics).toMatchObject({ email: "", phone: "", links: ["github.com/jordan-example"] });
    expect(draft.basics.flags.map((flag) => flag.field)).toEqual(["email", "phone", "links", "links"]);
    expect(draft.roles[1].flags).toEqual([expect.objectContaining({ field: "employer", message: expect.stringContaining("isn't in the resume") })]);
  });

  it("normalizes dates without inventing precision, and flags what it can't read", () => {
    const reply = goodReply();
    reply.work[0].startDate = "Spring 2021";
    reply.work[0].endDate = "";
    reply.work[1].startDate = "06/2017 – 12/2020";
    reply.work[1].endDate = "";
    const { resume } = validateStructuredResume(reply);
    const [first, second] = buildImportDraft(resume, RESUME_TEXT, [], NOW).roles;

    expect(first).toMatchObject({ start: "2021", end: "", current: false });
    expect(first.flags.map((flag) => flag.field)).toEqual(["start", "start", "end"]);
    // A range left in the start field is split.
    expect(second).toMatchObject({ startRaw: "06/2017", endRaw: "12/2020", start: "2017-06", end: "2020-12" });
  });

  it("attaches the model's own uncertainty to the field it names", () => {
    const reply = goodReply();
    reply.uncertain = [
      { path: "work[1].startDate", reason: "month unclear" } as never,
      { path: "basics.location", reason: "may be outdated" } as never,
      { path: "awards", reason: "skipped a section" } as never,
    ];
    const { resume } = validateStructuredResume(reply);
    const draft = buildImportDraft(resume, RESUME_TEXT, [], NOW);
    expect(draft.roles[1].flags).toEqual([{ field: "start", message: "Model unsure: month unclear", source: "model" }]);
    expect(draft.basics.flags).toEqual([{ field: "location", message: "Model unsure: may be outdated", source: "model" }]);
    expect(draft.uncertain).toEqual([{ path: "awards", reason: "skipped a section" }]);
  });

  it("unticks skills that aren't in the resume", () => {
    const reply = goodReply();
    reply.skills = ["Python", "COBOL"];
    const { resume } = validateStructuredResume(reply);
    expect(buildImportDraft(resume, RESUME_TEXT, [], NOW).skills).toEqual([
      { name: "Python", include: true, flags: [] },
      { name: "COBOL", include: false, flags: [expect.objectContaining({ field: "name" })] },
    ]);
  });
});

describe("checkBullet", () => {
  it("treats different bullet glyphs and spacing as verbatim", () => {
    expect(checkBullet("●  Added SAST with Semgrep to CI/CD for every   repository", RESUME_TEXT)).toMatchObject({
      match: "verbatim",
      text: "Added SAST with Semgrep to CI/CD for every repository",
    });
  });
});
