import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import ReviewInbox, { type ReviewListItem } from "./ReviewInbox";

function item(id: number, title: string, overrides: Partial<ReviewListItem> = {}): ReviewListItem {
  return {
    id,
    title,
    normTitle: title.toLowerCase(),
    companyName: "Acme",
    locationText: "Remote, United States",
    remoteType: "remote",
    compMin: 180000,
    compMax: 220000,
    compCurrency: "USD",
    compInterval: "year",
    postedAt: new Date().toISOString(),
    firstSeenAt: new Date().toISOString(),
    closedAt: null,
    triage: "new",
    dismissReason: null,
    snoozedUntil: null,
    matchedProfiles: ["appsec"],
    url: `https://jobs.lever.co/acme/${id}`,
    sightings: [{ source: "lever", url: `https://jobs.lever.co/acme/${id}` }],
    application: null,
    ...overrides,
  };
}

let postings: ReviewListItem[];
const patches: Array<{ id: number; body: Record<string, unknown> }> = [];

function json(body: unknown, status = 200) {
  return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));
}

beforeEach(() => {
  patches.length = 0;
  postings = [
    item(1, "Senior Application Security Engineer"),
    item(2, "Product Security Engineer"),
    item(3, "Product Security Engineer", { locationText: "New York, NY" }),
  ];
  vi.spyOn(window, "fetch").mockImplementation((input, init) => {
    const url = String(input);
    if (url.startsWith("/api/postings?")) {
      return json({
        postings,
        counts: { new: postings.length, shortlisted: 0, dismissed: 0 },
        profiles: [
          { key: "swe", name: "Senior Software Engineer", enabled: true },
          { key: "appsec", name: "Application Security Engineer", enabled: true },
        ],
      });
    }
    if (url === "/api/ingest") return json({ sources: [] });
    const match = /^\/api\/postings\/(\d+)$/.exec(url);
    if (match && init?.method === "PATCH") {
      const id = Number(match[1]);
      patches.push({ id, body: JSON.parse(String(init.body)) });
      postings = postings.filter((posting) => posting.id !== id);
      return json({ id, triage: "dismissed" });
    }
    if (match) return json({ ...postings.find((posting) => posting.id === Number(match[1])), descriptionHtml: "<p>Own the AppSec program.</p>", applyUrl: null, company: null });
    return json({ error: "unexpected" }, 500);
  });
});

describe("ReviewInbox", () => {
  it("lists postings, grouping the same role across locations", async () => {
    render(<ReviewInbox />);
    expect(await screen.findByRole("option", { name: /Senior Application Security Engineer/ })).toBeInTheDocument();
    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(2);
    expect(options[1]).toHaveTextContent("+1 more");
    expect(await screen.findByText("Own the AppSec program.")).toBeInTheDocument();
  });

  it("shortlists with the s key", async () => {
    const user = userEvent.setup();
    render(<ReviewInbox />);
    await screen.findByRole("option", { name: /Senior Application Security Engineer/ });
    await user.keyboard("s");
    await waitFor(() => expect(patches).toEqual([{ id: 1, body: { action: "shortlist" } }]));
    expect(await screen.findByText(/Shortlisted and added to the Kanban board/)).toBeInTheDocument();
  });

  it("dismisses every location of a grouped role with d and a reason number", async () => {
    const user = userEvent.setup();
    render(<ReviewInbox />);
    await screen.findByRole("option", { name: /Senior Application Security Engineer/ });
    await user.keyboard("j");
    expect(screen.getAllByRole("option")[1]).toHaveAttribute("aria-selected", "true");
    await user.keyboard("d");
    expect(screen.getByLabelText("Dismiss reason")).toBeInTheDocument();
    await user.keyboard("2");
    await waitFor(() =>
      expect(patches).toEqual([
        { id: 2, body: { action: "dismiss", reason: "location" } },
        { id: 3, body: { action: "dismiss", reason: "location" } },
      ]),
    );
  });

  it("undoes the last action with u", async () => {
    const user = userEvent.setup();
    render(<ReviewInbox />);
    await screen.findByRole("option", { name: /Senior Application Security Engineer/ });
    await user.keyboard("z");
    await waitFor(() => expect(patches).toHaveLength(1));
    await act(async () => {
      await user.keyboard("u");
    });
    await waitFor(() => expect(patches.at(-1)).toEqual({ id: 1, body: { action: "restore" } }));
  });

  it("ignores shortcuts while typing in a field", async () => {
    const user = userEvent.setup();
    render(
      <>
        <input aria-label="notes" />
        <ReviewInbox />
      </>,
    );
    await screen.findByRole("option", { name: /Senior Application Security Engineer/ });
    await user.click(screen.getByLabelText("notes"));
    await user.keyboard("s");
    expect(patches).toEqual([]);
  });
});
