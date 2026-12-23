import '@/lib/db/netTune';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { isReadOnlySql, isTransientDbError, retryDelays, withConnectRetry } from '@/lib/db/transient';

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
  /**
   * "Connection terminated unexpectedly" (server logs 23-12-2026): a pooled connection the network dropped while idle
   * fails on its next query. A READ (SELECT / WITH … SELECT, nothing written) is run once more on a fresh connection;
   * a write is never repeated. Prisma's non-transaction queries come here as query(config) → Promise.
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  query(...args: any[]): any {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const run = () => (super.query as (...a: any[]) => any).apply(this, args);
    if (typeof args[args.length - 1] === 'function') return run();
    const text = typeof args[0] === 'string' ? args[0] : (args[0]?.text ?? '');
    const p = run();
    if (!isReadOnlySql(text)) return p;
    return p.catch((e: unknown) => {
      if (!isTransientDbError(e)) throw e;
      console.warn(`[db] read retried after: ${(e as Error)?.message || (e as { code?: string })?.code || e}`);
      return new Promise((r) => setTimeout(r, 300)).then(run);
    });
  }

  connect(): Promise<pg.PoolClient>;
  connect(cb: ConnectCb): void;
  connect(cb?: ConnectCb): Promise<pg.PoolClient> | void {
    const p = withConnectRetry(
      () => super.connect(),
      RETRY_DELAYS,
      undefined,
      (e, n) => console.warn(`[db] connect retry ${n}/${RETRY_DELAYS.length}: ${(e as Error)?.message || (e as { code?: string })?.code || e}`),
    );
    if (!cb) return p;
    p.then(
      (client) => cb(undefined, client, (release?: unknown) => client.release(release as Error | boolean | undefined)),
      (err: Error) => cb(err),
    );
  }
}

// Live DB on Neon since 23-12-2026 (DATABASE_URL = Neon pooler host).
const neon = /@[^/@]*\.neon\.tech(?::\d+)?\//i.test(process.env.DATABASE_URL ?? '');
const pool = new RetryingPool({
  connectionString: process.env.DATABASE_URL,
  // pg waits forever by default; keep Prisma 6's 5s connect timeout (Neon over the internet: 20 s)
  connectionTimeoutMillis: neon ? 20_000 : 5_000,
  // Speed + "Connection terminated unexpectedly" (server logs 23-12-2026): a new Neon connection costs ~0.7 s (TLS over
  // the internet), so idle connections are kept 5 min (pg's default closed them after 10 s) and 2 stay open; TCP
  // keep-alive stops the factory router / NAT from silently dropping an idle one. More connections on Neon (its
  // pooler takes thousands) because the pages now read side by side.
  idleTimeoutMillis: Number(process.env.DB_IDLE_MS) || (neon ? 300_000 : 30_000),
  min: neon ? 2 : 0,
  keepAlive: true,
  keepAliveInitialDelayMillis: 10_000,
  max: Number(process.env.DB_POOL_MAX) > 0 ? Number(process.env.DB_POOL_MAX) : neon ? 20 : 10,
});
// An idle client dropped by a DB restart must not crash the process.
pool.on('error', (e) => console.warn(`[db] idle client error: ${e.message}`));

export const prisma = globalForPrisma.prisma || new PrismaClient({ adapter: new PrismaPg(pool) });

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma;
