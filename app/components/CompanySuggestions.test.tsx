import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import CompanySuggestions from "./CompanySuggestions";

const list = {
  suggestions: [
    {
      id: 1,
      displayName: "Acme",
      status: "found",
      atsSlug: "acme",
      vendorLabel: "Lever",
      boardUrl: "https://jobs.lever.co/acme",
      alertCount: 2,
      detail: "2 of 2 alerted titles listed on the board",
      checkedAt: "2026-12-20T00:00:00Z",
    },
    {
      id: 2,
      displayName: "Maybe Co",
      status: "ambiguous",
      atsSlug: "maybeco",
      vendorLabel: "Ashby",
      boardUrl: "https://jobs.ashbyhq.com/maybeco",
      alertCount: 1,
      detail: null,
      checkedAt: "2026-12-20T00:00:00Z",
    },
  ],
  notFound: [{ id: 3, displayName: "Nowhere", alertCount: 1, tried: ["lever:nowhere"], checkedAt: "2026-12-20T00:00:00Z" }],
  dismissed: 0,
};

const patches: Array<{ id: string; body: unknown }> = [];

beforeEach(() => {
  patches.length = 0;
  vi.spyOn(window, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (init?.method === "PATCH") {
      patches.push({ id: url.split("/").pop()!, body: JSON.parse(String(init.body)) });
      return new Response(JSON.stringify({ ok: true, companyId: 5 }), { status: 200 });
    }
    return new Response(JSON.stringify(list), { status: 200 });
  });
});

describe("CompanySuggestions", () => {
  it("lists found and unconfirmed boards with links", async () => {
    render(<CompanySuggestions />);
    expect(await screen.findByText("Acme")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Lever · acme/ })).toHaveAttribute("href", "https://jobs.lever.co/acme");
    expect(screen.getByText("Unconfirmed")).toBeInTheDocument();
    expect(screen.getByText(/doesn't list your alerted titles/)).toBeInTheDocument();
  });

  it("watches a suggestion and tells the parent to refresh companies", async () => {
    const user = userEvent.setup();
    const onCompaniesChanged = vi.fn();
    render(<CompanySuggestions onCompaniesChanged={onCompaniesChanged} />);
    await screen.findByText("Acme");
    await user.click(screen.getAllByRole("button", { name: /Watch/ })[0]);
    await waitFor(() => expect(patches).toEqual([{ id: "1", body: { action: "watch" } }]));
    await waitFor(() => expect(onCompaniesChanged).toHaveBeenCalled());
  });

  it("dismisses, and offers a fresh look for companies with no board", async () => {
    const user = userEvent.setup();
    render(<CompanySuggestions />);
    await screen.findByText("Acme");
    await user.click(screen.getByRole("button", { name: "Dismiss Maybe Co" }));
    await user.click(screen.getByRole("button", { name: /1 alert company with no board found/ }));
    await user.click(screen.getByRole("button", { name: "Look up Nowhere again" }));
    await waitFor(() =>
      expect(patches).toEqual([
        { id: "2", body: { action: "dismiss" } },
        { id: "3", body: { action: "restore" } },
      ]),
    );
  });

  it("renders nothing when there is nothing to suggest", async () => {
    vi.mocked(window.fetch).mockResolvedValue(new Response(JSON.stringify({ suggestions: [], notFound: [], dismissed: 0 })));
    const { container } = render(<CompanySuggestions />);
    await waitFor(() => expect(window.fetch).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });
});
