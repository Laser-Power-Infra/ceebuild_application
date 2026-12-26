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
    // Slow-query log (speed design 24-12-2026, docs/design/speed-and-scale.md): a statement slower than SLOW_QUERY_MS
    // (1500) is logged with the start of its SQL only – never the values – so indexes / loops can be found from live traffic.
    const t0 = Date.now();
    const p = run().finally(() => {
      const ms = Date.now() - t0;
      if (ms > (Number(process.env.SLOW_QUERY_MS) || 1500)) console.warn(`[db slow] ${ms} ms ${String(text).replace(/\s+/g, ' ').slice(0, 160)}`);
    });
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
  // TCP keep-alive helps the factory router / NAT keep a busy connection open. More connections on Neon (its pooler
  // takes thousands) because the pages now read side by side.
  // 23-12-2026 (logs full of "read retried after: Connection terminated unexpectedly" with 5 min): the factory router /
  // Neon drop an idle connection well before 5 min, and a WRITE on such a connection fails. Idle ones close after 20 s.
  idleTimeoutMillis: Number(process.env.DB_IDLE_MS) || 20_000,
  min: 0,
  keepAlive: true,
  keepAliveInitialDelayMillis: 10_000,
  max: Number(process.env.DB_POOL_MAX) > 0 ? Number(process.env.DB_POOL_MAX) : neon ? 20 : 10,
});
// An idle client dropped by a DB restart must not crash the process.
pool.on('error', (e) => console.warn(`[db] idle client error: ${e.message}`));

/**
 * Warm connections (Puja 26-12-2026, "pages very slow"): measured from the office, a NEW connection to Neon takes
 * 0.5-1.4 s (TCP + TLS + login to Singapore) while a query on an open one takes ~85 ms. Idle connections close after
 * 20 s (see above), so the first click after a short pause opened every connection again. A tiny `SELECT 1` on
 * DB_WARM_CONN (default 6 on Neon) connections every DB_WARM_MS (10 s) keeps them open and the router / NAT path alive.
 * Not during `next build`; DB_WARM_CONN=0 turns it off. A failed ping is ignored (the pool's retry handles real use).
 */
const warmConn = Number(process.env.DB_WARM_CONN ?? (neon ? 6 : 0));
const g = global as unknown as { __dbWarm?: NodeJS.Timeout };
if (warmConn > 0 && process.env.NEXT_PHASE !== 'phase-production-build' && !g.__dbWarm) {
  const ping = () => Promise.all(Array.from({ length: warmConn }, () => pool.query('SELECT 1').catch(() => null)));
  g.__dbWarm = setInterval(ping, Number(process.env.DB_WARM_MS) || 10_000);
  g.__dbWarm.unref();
  void ping();
}

export const prisma = globalForPrisma.prisma || new PrismaClient({ adapter: new PrismaPg(pool) });

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma;
