import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { retryDelays, withConnectRetry } from '@/lib/db/transient';

const globalForPrisma = global as unknown as { prisma: PrismaClient };

/**
 * Connection retry (Puja 06-12-2026, "the database system is in recovery mode" on login): while PostgreSQL restarts /
 * recovers, is overloaded or not reachable, opening a connection is retried (0.5 s, 1 s, 2 s, 4 s, 8 s … within
 * DB_CONNECT_RETRY_MS, default 15 s). Only the connect step is retried – no SQL has run yet, so a write is never
 * repeated. After the budget the error goes to the page, which shows "Database restarting" and retries.
 */
const RETRY_DELAYS = retryDelays(Number(process.env.DB_CONNECT_RETRY_MS) || 15_000);

type ConnectCb = (err: Error | undefined, client?: pg.PoolClient, done?: (release?: unknown) => void) => void;

class RetryingPool extends pg.Pool {
  // pg-pool's query() calls connect(cb); Prisma's transactions call connect() – both go through the retry.
  connect(): Promise<pg.PoolClient>;
  connect(cb: ConnectCb): void;
  connect(cb?: ConnectCb): Promise<pg.PoolClient> | void {
    const p = withConnectRetry(
      () => super.connect(),
      RETRY_DELAYS,
      undefined,
      (e, n) => console.warn(`[db] connect retry ${n}/${RETRY_DELAYS.length}: ${(e as Error)?.message ?? e}`),
    );
    if (!cb) return p;
    p.then(
      (client) => cb(undefined, client, (release?: unknown) => client.release(release as Error | boolean | undefined)),
      (err: Error) => cb(err),
    );
  }
}

const pool = new RetryingPool({
  connectionString: process.env.DATABASE_URL,
  // pg waits forever by default; keep Prisma 6's 5s connect timeout
  connectionTimeoutMillis: 5_000,
});
// An idle client dropped by a DB restart must not crash the process.
pool.on('error', (e) => console.warn(`[db] idle client error: ${e.message}`));

export const prisma = globalForPrisma.prisma || new PrismaClient({ adapter: new PrismaPg(pool) });

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma;
