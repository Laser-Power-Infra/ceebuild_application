/**
 * Transient database errors (Puja 06-12-2026, after "the database system is in recovery mode" on login).
 * PostgreSQL restarting / recovering, too many connections or the server not reachable are temporary: the app
 * retries the CONNECTION (never a query that already ran) and shows "Database restarting – retrying" instead of
 * the raw error. Pure module.
 */

/** PostgreSQL SQLSTATEs that mean "not available right now" (raised while connecting, before any SQL runs). */
export const TRANSIENT_SQLSTATES = new Set([
  '57P03', // cannot_connect_now – the database system is starting up / in recovery mode
  '57P01', // admin_shutdown
  '57P02', // crash_shutdown
  '53300', // too_many_connections
  '08000', // connection_exception
  '08001', // sqlclient_unable_to_establish_sqlconnection
  '08004', // sqlserver_rejected_establishment_of_sqlconnection
  '08006', // connection_failure
]);

/** Node / pg / Prisma codes for a server that cannot be reached. */
export const TRANSIENT_NET_CODES = new Set(['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH', 'EAI_AGAIN', 'P1001', 'P1002', 'P1017']);

const TRANSIENT_TEXT = /in recovery mode|is starting up|is shutting down|too many (clients|connections)|terminating connection due to administrator command|Connection terminated|timeout expired|connect ECONNREFUSED|Can't reach database server|57P0[123]/i;

function codesOf(e: unknown, depth = 0): string[] {
  if (!e || typeof e !== 'object' || depth > 4) return [];
  const o = e as Record<string, unknown>;
  const out: string[] = [];
  for (const k of ['code', 'errno', 'originalCode']) if (typeof o[k] === 'string') out.push(o[k] as string);
  for (const k of ['cause', 'meta', 'originalError', 'error']) if (o[k]) out.push(...codesOf(o[k], depth + 1));
  return out;
}

function textOf(e: unknown): string {
  if (!e) return '';
  if (typeof e === 'string') return e;
  const o = e as { message?: unknown; cause?: unknown };
  return `${typeof o.message === 'string' ? o.message : ''} ${o.cause ? textOf(o.cause) : ''}`;
}

/** True when the error means the database is temporarily unavailable (restart / recovery / overload / unreachable). */
export function isTransientDbError(e: unknown): boolean {
  if (codesOf(e).some((c) => TRANSIENT_SQLSTATES.has(c) || TRANSIENT_NET_CODES.has(c))) return true;
  return TRANSIENT_TEXT.test(textOf(e));
}

/** Plain message for users. */
export const DB_UNAVAILABLE_MSG = 'The database is restarting. It usually recovers by itself within 1–2 minutes – this page will retry.';
/** Short code passed in URLs (/login?error=DbUnavailable). */
export const DB_UNAVAILABLE_CODE = 'DbUnavailable';

/** Waits before connection retry n (0-based): 0.5 s, 1 s, 2 s, 4 s, 8 s … capped, within a total budget. */
export function retryDelays(totalMs: number, firstMs = 500, maxMs = 8000): number[] {
  const out: number[] = [];
  let sum = 0;
  for (let d = firstMs; sum + d <= totalMs; d = Math.min(d * 2, maxMs)) {
    out.push(d);
    sum += d;
  }
  return out;
}

/**
 * Runs `connect` and retries it while the error is transient, waiting `delays` between tries.
 * Only for opening a connection: nothing has run on the server yet, so a retry can never repeat a write.
 */
export async function withConnectRetry<T>(connect: () => Promise<T>, delays: number[], sleep = (ms: number) => new Promise((r) => setTimeout(r, ms)), onRetry?: (e: unknown, n: number) => void): Promise<T> {
  for (let n = 0; ; n++) {
    try {
      return await connect();
    } catch (e) {
      if (n >= delays.length || !isTransientDbError(e)) throw e;
      onRetry?.(e, n + 1);
      await sleep(delays[n]);
    }
  }
}

/**
 * True for SQL that only reads (SELECT, or WITH … whose body has no INSERT / UPDATE / DELETE / MERGE, no FOR UPDATE,
 * no function call that could write is assumed in a plain SELECT). Such a query may be run again after a dropped
 * connection. Pure.
 */
export function isReadOnlySql(sql: string): boolean {
  const t = sql.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, ' ').trim();
  if (!/^(SELECT|WITH)\b/i.test(t)) return false;
  if (/\b(INSERT|UPDATE|DELETE|MERGE|TRUNCATE|DROP|ALTER|CREATE|GRANT|COPY|CALL|NEXTVAL|SETVAL|PG_ADVISORY|FOR\s+(NO\s+KEY\s+)?UPDATE|FOR\s+SHARE)\b/i.test(t)) return false;
  return true;
}
