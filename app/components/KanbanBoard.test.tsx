import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import KanbanBoard from "./KanbanBoard";

vi.mock("@hello-pangea/dnd", () => ({
  DragDropContext: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Droppable: ({
    children,
  }: {
    children: (provided: {
      innerRef: () => void;
      droppableProps: Record<string, never>;
      placeholder: null;
    }, snapshot: { isDraggingOver: boolean }) => React.ReactNode;
  }) => (
    <div>
      {children(
        {
          innerRef: vi.fn(),
          droppableProps: {},
          placeholder: null,
        },
        { isDraggingOver: false },
      )}
    </div>
  ),
  Draggable: ({
    children,
  }: {
    children: (provided: {
      innerRef: () => void;
      draggableProps: Record<string, never>;
      dragHandleProps: Record<string, never>;
    }, snapshot: { isDragging: boolean }) => React.ReactNode;
  }) => (
    <div>
      {children(
        {
          innerRef: vi.fn(),
          draggableProps: {},
          dragHandleProps: {},
        },
        { isDragging: false },
      )}
    </div>
  ),
}));

describe("KanbanBoard", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
  });

  it("shows a loading state before jobs are loaded", () => {
    vi.mocked(fetch).mockReturnValue(new Promise(() => {}) as Promise<Response>);

    render(<KanbanBoard />);

    expect(screen.getByText("Loading...")).toBeInTheDocument();
  });

  it("renders jobs returned by the API in their status columns", async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      json: async () => [
        {
          id: 1,
          companyName: "Acme",
          positionTitle: "Frontend Engineer",
          status: "interviewing",
          remote: "hybrid",
          applied: true,
          notes: null,
          jobUrl: null,
          jobDescription: null,
          recruiterName: "Sam Recruiter",
          recruitingAgency: null,
          recruiterEmail: null,
          recruiterPhone: null,
          recruiterLinkedin: null,
          dateAdded: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
        {
          id: 2,
          companyName: "Globex",
          positionTitle: "Backend Engineer",
          status: "rejected",
          remote: "yes",
          applied: true,
          notes: null,
          jobUrl: null,
          jobDescription: null,
          recruiterName: null,
          recruitingAgency: null,
          recruiterEmail: null,
          recruiterPhone: null,
          recruiterLinkedin: null,
          dateAdded: "2026-01-02T00:00:00.000Z",
          updatedAt: "2026-01-02T00:00:00.000Z",
        },
      ],
    } as Response);

    render(<KanbanBoard />);

    expect(await screen.findByText("Frontend Engineer")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 3, name: /Rejected/ })).toBeInTheDocument();
    expect(screen.getByText("Backend Engineer")).toBeInTheDocument();
    expect(screen.getByText("Acme")).toBeInTheDocument();
    expect(screen.getByText("Globex")).toBeInTheDocument();
    expect(screen.getByText("Hybrid")).toBeInTheDocument();
    expect(screen.getAllByText("Applied")).toHaveLength(2);
    expect(screen.getByText("Recruiter: Sam Recruiter")).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith("/api/jobs");
  });
  it("links cards from a posting to tailoring and to exported files", async () => {
    vi.mocked(fetch).mockImplementation(async (input) => {
      if (String(input).startsWith("/api/tailored-resumes")) {
        return {
          ok: true,
          json: async () => ({ resumes: [{ id: 5, postingId: 42, status: "exported", exports: [{ id: 8, format: "pdf" }, { id: 9, format: "docx" }] }] }),
        } as Response;
      }
      return {
        ok: true,
        json: async () => [
          {
            id: 1,
            companyName: "Acme",
            positionTitle: "AppSec Engineer",
            status: "apply",
            remote: "yes",
            applied: false,
            notes: null,
            jobUrl: null,
            jobDescription: null,
            recruiterName: null,
            recruitingAgency: null,
            recruiterEmail: null,
            recruiterPhone: null,
            recruiterLinkedin: null,
            jobPostingId: 42,
            dateAdded: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-01T00:00:00.000Z",
          },
          {
            id: 2,
            companyName: "Globex",
            positionTitle: "Manual card",
            status: "apply",
            remote: null,
            applied: false,
            notes: null,
            jobUrl: null,
            jobDescription: null,
            recruiterName: null,
            recruitingAgency: null,
            recruiterEmail: null,
            recruiterPhone: null,
            recruiterLinkedin: null,
            jobPostingId: null,
            dateAdded: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-01T00:00:00.000Z",
          },
        ],
      } as Response;
    });

    render(<KanbanBoard />);

    const link = await screen.findByRole("link", { name: "Tailored resume" });
    expect(link).toHaveAttribute("href", "/tailor/42");
    expect(screen.getByRole("link", { name: "PDF" })).toHaveAttribute("href", "/api/resume-exports/8");
    expect(screen.getByRole("link", { name: "DOCX" })).toHaveAttribute("href", "/api/resume-exports/9");
    // Only the card linked to a posting gets a tailoring link.
    expect(screen.getAllByRole("link", { name: /Tailor/ })).toHaveLength(1);
    expect(fetch).toHaveBeenCalledWith("/api/tailored-resumes?postingIds=42");
  });
});
