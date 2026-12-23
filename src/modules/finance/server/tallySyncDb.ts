import 'server-only';
import { Pool, types } from 'pg';
import { SYNC_MAP, lastSyncDate, mapSyncRows, syncAge, tallySyncUrl, type SyncRow } from '@/lib/finance/tallySyncMap';

// Tally sync PostgreSQL (user 05-12-2026): the Tally sync tool now writes to the database `ceebuild_tally_data` on
// 192.168.1.190 (same tables as its old SQLite file). This reads it READ-ONLY and loads every report into the app's
// tl_* tables through the same importer (append by GUID, from 01-04-2025, snapshots by as-on date, nothing deleted,
// each report logged in tl_load_run). URL in TALLY_SYNC_DB_URL (server .env.production – never in the repo).
// Daily job 'tally-sync-load'; by hand: scripts/tally_from_syncdb.ts [--apply]. Both run the Tally mapping chain after
// an applied load (rule 243, src/modules/finance/server/tallyMapping.ts).

const url = () => tallySyncUrl();
export const tallySyncDbConfigured = () => !!url();

export interface SyncDbReport {
  code: string;
  table: string;
  note: string;
  rowsIn?: number;
  inserted?: number;
  updated?: number;
  unchanged?: number;
  rejected?: number;
}

export async function loadFromTallySyncDb(opts: { apply: boolean; only?: Set<string> | null; byName?: string }): Promise<{ syncDate: string | null; reports: SyncDbReport[] }> {
  if (!url()) throw new Error('Tally sync DB not configured: set TALLY_SYNC_DB_URL (or DATABASE_URL on the same server).');
  // Dates / timestamps as text, like the old SQLite file (the importer parses text dates).
  const asText = (v: string) => v;
  const pool = new Pool({ connectionString: url(), max: 2, statement_timeout: 120_000, types: { getTypeParser: (oid: number, fmt?: 'text' | 'binary') => ([1082, 1114, 1184].includes(oid) ? asText : types.getTypeParser(oid, fmt as 'text')) } as never });
  const { importTallyRows } = await import('./tallyImport');
  const reports: SyncDbReport[] = [];
  try {
    await pool.query('SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY');
    const tables = new Set((await pool.query<{ name: string }>("SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public'")).rows.map((r) => r.name));
    const log = tables.has('tl_sync_log') ? ((await pool.query('SELECT status, finished_at FROM tl_sync_log')).rows as SyncRow[]) : null;
    const syncDate = log ? lastSyncDate(log) : null;
    // A copy the sync tool no longer writes to is refused before anything is imported (19–21 Dec 2026 the app read the
    // old copy and reported OK with 0 rows; its old ledgers / items would also overwrite newer ones). Limit: Accounts
    // setting TALLY_SYNC_STALE_HOURS (the tool runs every 2 hours, Sundays too).
    const age = log && opts.apply ? syncAge(log) : null;
    if (age) {
      const { prisma } = await import('@/lib/prisma');
      const limit = Number((await prisma.accSetting.findUnique({ where: { key: 'TALLY_SYNC_STALE_HOURS' } }).catch(() => null))?.numValue ?? 24);
      if (age.hours > limit)
        throw new Error(
          `Tally sync data is old: the sync tool last finished a run on ${age.at.slice(8, 10)}-${age.at.slice(5, 7)}-${age.at.slice(0, 4)} ${age.at.slice(11)} (${Math.floor(age.hours)} h ago, limit ${limit} h) – nothing loaded. Check that the sync tool is running and that TALLY_SYNC_DB_URL is the database it writes to.`,
        );
    }
    for (const m of SYNC_MAP) {
      if (opts.only && !opts.only.has(m.code)) continue;
      if (!tables.has(m.table)) {
        reports.push({ code: m.code, table: m.table, note: 'not in the sync DB – skipped' });
        continue;
      }
      if (m.needsAsOn && !syncDate) {
        reports.push({ code: m.code, table: m.table, note: 'no successful run in tl_sync_log, as-on date unknown – skipped' });
        continue;
      }
      const rows = mapSyncRows(m, (await pool.query(`SELECT * FROM ${m.table}`)).rows as SyncRow[]);
      // The importer takes at most 50,000 rows per call; snapshots are loaded in one call (one as-on run).
      const size = m.kind === 'SNAPSHOT' ? Math.max(rows.length, 1) : 40_000;
      const tot = { rowsIn: 0, inserted: 0, updated: 0, unchanged: 0, rejected: 0 };
      for (let i = 0; i === 0 || i < rows.length; i += size) {
        const res = await importTallyRows(m.code, rows.slice(i, i + size), { source: 'FILE', fileName: 'ceebuild_tally_data (PostgreSQL)', asOnDate: m.needsAsOn ? syncDate : null, dryRun: !opts.apply, byName: opts.byName ?? 'tally sync DB' });
        tot.rowsIn += res.rowsIn;
        tot.inserted += res.inserted;
        tot.updated += res.updated;
        tot.unchanged += res.unchanged;
        tot.rejected += res.rejected;
      }
      reports.push({ code: m.code, table: m.table, note: rows.length ? (opts.apply ? 'loaded' : 'dry run') : 'empty in the sync DB', ...tot });
    }
    return { syncDate, reports };
  } finally {
    await pool.end();
  }
}

/** Daily job: load everything new from the Tally sync DB, then the Tally mapping run (rule 243). */
export async function tallySyncLoadJob() {
  // Not configured = the job FAILS (it used to report OK with "skipped" and the app silently stayed on old Tally data).
  let r: Awaited<ReturnType<typeof loadFromTallySyncDb>> | null = null;
  let loadError: Error | null = null;
  if (!tallySyncDbConfigured()) loadError = new Error('Tally sync DB not configured (TALLY_SYNC_DB_URL / DATABASE_URL) – Tally data not loaded.');
  else
    try {
      r = await loadFromTallySyncDb({ apply: true, byName: 'job: tally-sync-load' });
    } catch (e) {
      loadError = e as Error;
    }
  // Rule 243 (Puja 11-12-2026): every rule-based Tally mapping right after the load – also when the load failed, so
  // anything missed is still mapped (rules only, no AI; saved links kept). Its own line on Admin › Scheduler.
  const mapping = await (await import('./tallyMapping')).runTallyMapping({ trigger: 'tally-sync-load', by: 'job: tally-sync-load', ai: false });
  if (loadError) throw loadError;
  return { mapping: mapping.line, syncDate: r!.syncDate, inserted: r!.reports.reduce((t, x) => t + (x.inserted ?? 0), 0), updated: r!.reports.reduce((t, x) => t + (x.updated ?? 0), 0), empty: r!.reports.filter((x) => x.note !== 'loaded').map((x) => `${x.code} ${x.note}`) };
}
