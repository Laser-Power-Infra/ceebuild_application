import 'server-only';
import '@/lib/db/netTune';
import dns from 'node:dns';
import { Pool } from 'pg';

// 13-12-2026 (server logs "Neon not reachable" ETIMEDOUT / ENETUNREACH): Neon is in us-east-2 – connect + TLS from the
// factory link can take over 5 s, and an IPv6 address the container cannot route gives ENETUNREACH. IPv4 first, 20 s.
dns.setDefaultResultOrder('ipv4first');

/**
 * File store on Neon Postgres (Minmoy 08-12-2026: "use Neon instead of S3 / MinIO"). One table `app_files`
 * (key = the same storage key the app saved before, bytes in `body`). FILE_DB_URL comes from the environment only.
 */
const url = process.env.FILE_DB_URL;
export const fileDbConfigured = !!url;
/** Neon marked down (after a failed connect) – callers skip it quietly until the retry time. */
export const fileDbDown = () => Date.now() < downUntil;

let pool: Pool | null = null;
let ready: Promise<void> | null = null;

function db(): Pool {
  if (!url) throw new Error('FILE_DB_URL is not set.');
  if (!pool) {
    pool = new Pool({ connectionString: url, ssl: { rejectUnauthorized: false }, max: 4, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 20_000, keepAlive: true });
    pool.on('error', () => undefined);
  }
  return pool;
}

/**
 * 11-12-2026 (server logs full of ETIMEDOUT / ENETUNREACH to Neon, files slow): when Neon cannot be
 * reached, it is skipped for NEON_RETRY_MS and the callers fall back to MinIO / Drive at once; one log line.
 */
const NEON_RETRY_MS = 10 * 60_000;
let downUntil = 0;
const isConnectError = (e: unknown) => {
  const x = e as { code?: string; errors?: { code?: string }[]; message?: string };
  const codes = [x?.code, ...(x?.errors ?? []).map((y) => y?.code)];
  return codes.some((c) => c && /ETIMEDOUT|ENETUNREACH|ECONNREFUSED|EHOSTUNREACH|ENOTFOUND|EAI_AGAIN/.test(c)) || /timeout|terminated|connect/i.test(x?.message ?? '');
};

async function ensure(): Promise<Pool> {
  if (Date.now() < downUntil) throw new Error('Neon file store not reachable (skipped for a few minutes).');
  try {
    return await ensureOnce();
  } catch (e) {
    if (isConnectError(e)) {
      downUntil = Date.now() + NEON_RETRY_MS;
      console.error(`[file store] Neon not reachable (${(e as { code?: string }).code ?? (e as Error).message}); using MinIO / Drive for ${NEON_RETRY_MS / 60000} min.`);
    }
    throw e;
  }
}

/** A query that fails to connect also marks Neon down. */
async function guard<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (Date.now() >= downUntil && isConnectError(e)) downUntil = Date.now() + NEON_RETRY_MS;
    throw e;
  }
}

async function ensureOnce(): Promise<Pool> {
  const p = db();
  ready ??= p
    .query(
      `CREATE TABLE IF NOT EXISTS app_files (
         key          text PRIMARY KEY,
         content_type text NOT NULL DEFAULT 'application/octet-stream',
         size_bytes   bigint NOT NULL,
         body         bytea NOT NULL,
         created_at   timestamptz NOT NULL DEFAULT now(),
         updated_at   timestamptz NOT NULL DEFAULT now()
       )`,
    )
    .then(() => undefined)
    .catch((e) => {
      ready = null;
      throw e;
    });
  await ready;
  return p;
}

export async function fileDbPut(key: string, body: Buffer, contentType: string): Promise<void> {
  return guard(() => fileDbPutOnce(key, body, contentType));
}
async function fileDbPutOnce(key: string, body: Buffer, contentType: string): Promise<void> {
  const p = await ensure();
  await p.query(
    `INSERT INTO app_files (key, content_type, size_bytes, body) VALUES ($1, $2, $3, $4)
     ON CONFLICT (key) DO UPDATE SET content_type = EXCLUDED.content_type, size_bytes = EXCLUDED.size_bytes, body = EXCLUDED.body, updated_at = now()`,
    [key, contentType || 'application/octet-stream', body.length, body],
  );
}

export async function fileDbGet(key: string): Promise<{ body: Uint8Array; contentType: string } | null> {
  return guard(() => fileDbGetOnce(key));
}
async function fileDbGetOnce(key: string): Promise<{ body: Uint8Array; contentType: string } | null> {
  const p = await ensure();
  const r = await p.query<{ body: Buffer; content_type: string }>('SELECT body, content_type FROM app_files WHERE key = $1', [key]);
  const row = r.rows[0];
  return row ? { body: new Uint8Array(row.body), contentType: row.content_type } : null;
}

/** Keys already on Neon (for the copy job). */
export async function fileDbKeys(): Promise<Set<string>> {
  const p = await ensure();
  return new Set((await p.query<{ key: string }>('SELECT key FROM app_files')).rows.map((r) => r.key));
}

/** Files and bytes on Neon. */
export async function fileDbStats(): Promise<{ files: number; bytes: number }> {
  const p = await ensure();
  const r = await p.query<{ n: string; b: string | null }>('SELECT count(*) AS n, sum(size_bytes) AS b FROM app_files');
  return { files: Number(r.rows[0]?.n ?? 0), bytes: Number(r.rows[0]?.b ?? 0) };
}
