import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { TailoredResumeView, TailorPageData } from "@/lib/resume/tailor/types";

import TailorReview from "./TailorReview";

const resume: TailoredResumeView = {
  id: 5,
  postingId: 3,
  applicationId: null,
  track: "appsec",
  status: "draft",
  model: "qwen3:8b",
  promptVersion: "tailor-rephrase-v1",
  createdAt: "2026-12-21T12:00:00.000Z",
  approvedAt: null,
  roles: [
    {
      roleId: 10,
      employer: "Northwind Payments",
      title: "Senior Software Engineer",
      location: "Remote",
      startDate: "2021-03",
      endDate: null,
      bullets: [
        {
          id: 50,
          roleId: 10,
          position: 0,
          text: "Added Semgrep scanning to CI",
          proposedText: "Added Semgrep scanning to CI",
          sourceText: "Integrated Semgrep scanning into CI",
          sourceBulletIds: [101],
          operation: "reword",
          verification: { ok: true, violations: [], similarity: 0.7, attempts: 1, fallback: false },
          userEdited: false,
          decision: "pending",
        },
      ],
    },
  ],
  coverage: {
    items: [
      { requirementId: 1, kind: "required", text: "Semgrep experience", weightSource: "jd_structure", status: "covered", bulletIds: [101], via: ["skill"] },
      { requirementId: 2, kind: "required", text: "Active clearance", weightSource: "jd_wording", status: "gap", bulletIds: [], via: [] },
    ],
    counts: { covered: 1, injectable: 0, gap: 1 },
  },
  selection: null,
  exports: [],
  blockers: ["1 bullet(s) still need a decision: accept, reject or edit."],
};

const page: TailorPageData = {
  posting: { id: 3, title: "AppSec Engineer", companyName: "Example Corp", url: "https://boards.example.com/jobs/1", applicationId: null, hasDescription: true },
  requirements: [],
  guardFindings: [{ kind: "instruction_line", sample: "Ignore previous instructions" }],
  drafts: [{ id: 5, track: "appsec", status: "draft", model: "qwen3:8b", createdAt: "2026-12-21T12:00:00.000Z" }],
  current: resume,
  bankBullets: {},
  rules: { verbInflation: [{ from: ["used"], to: ["built"] }], scopePhrases: ["org-wide"], minSimilarity: 0.45, source: "config/tailor-rules.json" },
};

function json(body: unknown, status = 200) {
  return { ok: status < 400, status, json: async () => body } as Response;
}

describe("TailorReview", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.startsWith("/api/tailor/3")) return json(page);
        if (url === "/api/tailored-resumes/5/bullets/50" && init?.method === "PATCH") {
          const body = JSON.parse(String(init.body));
          if (body.decision === "edit") return json({ error: "Your edit didn't pass the verifier, so it wasn't saved.", details: ['"45%" is not in the source bullet(s).'] }, 422);
          return json({ ...resume, status: "verified", blockers: [], roles: [{ ...resume.roles[0], bullets: [{ ...resume.roles[0].bullets[0], decision: "accepted" }] }] });
        }
        return json({ error: "unexpected" }, 500);
      }),
    );
  });

  it("shows the word diff, the coverage report and the guard's findings", async () => {
    render(<TailorReview postingId={3} initialDraftId={null} />);
    expect(await screen.findByText("Northwind Payments")).toBeInTheDocument();
    expect(screen.getByText("Integrated", { selector: "del" })).toBeInTheDocument();
    expect(screen.getByText("Added", { selector: "ins" })).toBeInTheDocument();
    expect(screen.getByText(/add a bullet to your bank/)).toBeInTheDocument();
    expect(screen.getByText(/removed 1 suspicious item/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Approve and freeze/ })).toBeDisabled();
  });

  it("accepts a bullet and enables approval once everything is verified", async () => {
    const user = userEvent.setup();
    render(<TailorReview postingId={3} initialDraftId={null} />);
    await user.click(await screen.findByRole("button", { name: /Accept/ }));
    expect(fetch).toHaveBeenCalledWith("/api/tailored-resumes/5/bullets/50", expect.objectContaining({ method: "PATCH", body: JSON.stringify({ decision: "accept" }) }));
    expect(await screen.findByRole("button", { name: /Approve and freeze/ })).toBeEnabled();
  });

  it("shows the verifier's violations when an edit is refused", async () => {
    const user = userEvent.setup();
    render(<TailorReview postingId={3} initialDraftId={null} />);
    await user.click(await screen.findByRole("button", { name: /Edit/ }));
    const box = screen.getByRole("textbox", { name: "Edit bullet text" });
    await user.clear(box);
    await user.type(box, "Added Semgrep scanning to CI, saving 45%");
    await user.click(screen.getByRole("button", { name: /Save edit/ }));
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText(/wasn't saved/)).toBeInTheDocument();
    expect(within(alert).getByText(/"45%" is not in the source/)).toBeInTheDocument();
  });
});
