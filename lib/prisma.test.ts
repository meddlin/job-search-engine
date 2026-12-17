import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const prismaClientConstructor = vi.fn();

vi.mock("@prisma/client", () => ({
  PrismaClient: class {
    person = { findMany: vi.fn() };
    companyOsintScan = {};
    companyOsintFinding = {};
    constructor(options: unknown) {
      prismaClientConstructor(options);
    }
  },
}));

vi.mock("pg", () => ({
  default: { Pool: class {} },
}));

vi.mock("@prisma/adapter-pg", () => ({
  PrismaPg: class {},
}));

describe("lib/prisma", () => {
  const originalUrl = process.env.DATABASE_URL;

  beforeEach(() => {
    vi.resetModules();
    prismaClientConstructor.mockClear();
    delete (globalThis as { prisma?: unknown }).prisma;
  });

  afterEach(() => {
    if (originalUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalUrl;
  });

  it("can be imported without DATABASE_URL", async () => {
    delete process.env.DATABASE_URL;

    const { prisma } = await import("./prisma");

    expect(prisma).toBeDefined();
    expect(prismaClientConstructor).not.toHaveBeenCalled();
  });

  it("throws on first use when DATABASE_URL is missing", async () => {
    delete process.env.DATABASE_URL;

    const { prisma } = await import("./prisma");

    expect(() => prisma.person).toThrow("DATABASE_URL environment variable is not set");
  });

  it("creates the client once, on first use", async () => {
    process.env.DATABASE_URL = "postgres://user:pass@localhost:5432/db";

    const { prisma } = await import("./prisma");

    expect(prismaClientConstructor).not.toHaveBeenCalled();
    expect(prisma.person.findMany).toBeTypeOf("function");
    expect(prisma.person).toBe(prisma.person);
    expect(prismaClientConstructor).toHaveBeenCalledTimes(1);
  });
});
