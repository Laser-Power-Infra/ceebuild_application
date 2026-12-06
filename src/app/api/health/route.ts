import { prisma } from '@/lib/prisma';
import { isTransientDbError } from '@/lib/db/transient';

/**
 * Health check (public; the deploy job needs a 200). `?db=1` also tries the database once with a short limit and
 * reports db: 'ok' | 'restarting' | 'error' – the login page and the error screen poll it while the DB recovers.
 * The status code stays 200 so the deploy check is never blocked by a database restart.
 */
export async function GET(req: Request) {
  const base = { status: 'ok', uptime: process.uptime(), timestamp: new Date().toISOString() };
  let db: 'ok' | 'restarting' | 'error' | undefined;
  if (new URL(req.url).searchParams.get('db') === '1') {
    try {
      await Promise.race([prisma.$queryRawUnsafe('SELECT 1'), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout expired')), 20_000))]);
      db = 'ok';
    } catch (e) {
      db = isTransientDbError(e) ? 'restarting' : 'error';
    }
  }
  return Response.json(db ? { ...base, db } : base, { headers: { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' } });
}
