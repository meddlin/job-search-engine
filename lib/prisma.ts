import { PrismaClient } from '@prisma/client';
import pg from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';

const { Pool } = pg;

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

function createPrismaClient() {
  const connectionString = process.env.DATABASE_URL;

  if (!connectionString) {
    throw new Error('DATABASE_URL environment variable is not set');
  }

  const pool = new Pool({ connectionString });
  const adapter = new PrismaPg(pool);

  return new PrismaClient({ adapter });
}

function hasCurrentPrismaDelegates(client: PrismaClient | undefined) {
  return Boolean(
    client &&
      "companyOsintScan" in client &&
      "companyOsintFinding" in client &&
      "jobPosting" in client &&
      "sourceRun" in client &&
      "resumeDocument" in client &&
      "jobScreen" in client,
  );
}

let client: PrismaClient | undefined;

function getPrismaClient(): PrismaClient {
  if (client) return client;

  client = hasCurrentPrismaDelegates(globalForPrisma.prisma)
    ? globalForPrisma.prisma!
    : createPrismaClient();

  if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = client;

  return client;
}

// The client is created on first use, not at import time, so `next build`
// can load route modules without DATABASE_URL being set.
export const prisma = new Proxy({} as PrismaClient, {
  get(_target, prop) {
    const instance = getPrismaClient();
    const value = Reflect.get(instance, prop, instance);
    return typeof value === 'function' ? value.bind(instance) : value;
  },
  has(_target, prop) {
    return Reflect.has(getPrismaClient(), prop);
  },
});
