// Tally sync SQLite (ceebuild_tally_sync, Puja 02-12-2026) -> the app's tl_* tables, through the same importer
// as Tally export files (append by GUID, voucher from 01-04-2025, snapshots by as-on date, masters by name,
// logged in tl_load_run, nothing deleted). All 18 reports (20 tables incl. the PO / SO outstanding views);
// the table -> code map is in src/lib/finance/tallySyncMap.ts (the tool's T01 = purchase, the app's T01 = sales).
// Cancelled vouchers are skipped; bank ledger / instrument / UTR / account fields are never read.
// The SQLite file is opened read-only. An empty sync table is still logged (0-row run) so the coverage page
// shows it was checked.
//
//   node --env-file=.env --conditions=react-server --import tsx scripts/tally_from_sqlite.ts <path/to/ceebuild_tally.db> [--apply] [--only T13,T18]
import { DatabaseSync } from 'node:sqlite';
import path from 'path';
import { SYNC_MAP, lastSyncDate, mapSyncRows, type SyncRow } from '../src/lib/finance/tallySyncMap';

async function main() {
  const args = process.argv.slice(2);
  const file = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--only');
  if (!file) throw new Error('Give the path to ceebuild_tally.db');
  const apply = args.includes('--apply');
  const onlyArg = args[args.indexOf('--only') + 1];
  const only = args.includes('--only') && onlyArg ? new Set(onlyArg.toUpperCase().split(',')) : null;
  const { importTallyRows } = await import('../src/modules/finance/server/tallyImport');
  const db = new DatabaseSync(file, { readOnly: true });
  const exists = (name: string) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type IN ('table','view') AND name=?").get(name);
  const syncDate = exists('tl_sync_log') ? lastSyncDate(db.prepare('SELECT status, finished_at FROM tl_sync_log').all() as SyncRow[]) : null;
  for (const m of SYNC_MAP) {
    if (only && !only.has(m.code)) continue;
    if (!exists(m.table)) {
      console.log(`${m.code}: ${m.table} not in the sync DB – skipped`);
      continue;
    }
    if (m.needsAsOn && !syncDate) {
      console.log(`${m.code}: ${m.table} – no successful run in tl_sync_log, as-on date unknown – skipped`);
      continue;
    }
    const rows = mapSyncRows(m, db.prepare(`SELECT * FROM ${m.table}`).all() as SyncRow[]);
    if (rows.length === 0) console.log(`${m.code}: ${m.table} empty in the sync DB${apply ? ' – logged as a 0-row run' : ''}`);
    const res = await importTallyRows(m.code, rows, { source: 'FILE', fileName: path.basename(file), asOnDate: m.needsAsOn ? syncDate : null, dryRun: !apply, byName: 'scripts/tally_from_sqlite.ts' });
    console.log(
      `${m.code} ${m.table} -> ${res.table}${apply ? ` (run ${res.runId})` : ' (DRY RUN)'}: read ${res.rowsIn} | inserted ${res.inserted} | updated ${res.updated} | unchanged ${res.unchanged} | before 01-04-2025 ${res.skippedBeforeFrom} | rejected ${res.rejected}`,
    );
    for (const e of res.errors.slice(0, 5)) console.log(`    row ${e.row}: ${e.error}`);
  }
  db.close();
  if (apply) {
    // Rule 243: the Tally mapping run right after the load (rules only, logged on Admin › Scheduler).
    const { runTallyMapping } = await import('../src/modules/finance/server/tallyMapping');
    console.log((await runTallyMapping({ trigger: 'scripts/tally_from_sqlite.ts', by: 'scripts/tally_from_sqlite.ts', ai: false })).line);
  }
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  },
);
