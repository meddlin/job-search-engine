// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { GET } from "./route";

const { service } = vi.hoisted(() => ({ service: { listTailoredResumes: vi.fn() } }));

vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/resume/tailor/service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/resume/tailor/service")>()),
  listTailoredResumes: service.listTailoredResumes,
}));

describe("GET /api/tailored-resumes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    service.listTailoredResumes.mockResolvedValue([]);
  });

  it("lists the newest resume per posting for Kanban cards", async () => {
    const response = await GET(new Request("http://localhost:3000/api/tailored-resumes?postingIds=3,4"));
    expect(response.status).toBe(200);
    expect(service.listTailoredResumes).toHaveBeenCalledWith({}, { postingIds: [3, 4] });
  });

  it("rejects malformed IDs", async () => {
    expect((await GET(new Request("http://localhost:3000/api/tailored-resumes?postingIds=3,abc"))).status).toBe(400);
    expect(service.listTailoredResumes).not.toHaveBeenCalled();
  });

  it("lists recent ones without a query", async () => {
    await GET(new Request("http://localhost:3000/api/tailored-resumes"));
    expect(service.listTailoredResumes).toHaveBeenCalledWith({}, { limit: 10 });
  });
});
