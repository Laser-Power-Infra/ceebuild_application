// Tally sync PostgreSQL (ceebuild_tally_data on 192.168.1.190, user 05-12-2026) -> the app's tl_* tables.
// Same mapping and importer as scripts/tally_from_sqlite.ts (append by GUID, nothing deleted, logged in tl_load_run).
// The sync DB is read read-only. DRY RUN by default.
//
//   TALLY_SYNC_DB_URL=postgresql://user:pass@192.168.1.190:5432/ceebuild_tally_data \
//   node --env-file=.env --conditions=react-server --import tsx scripts/tally_from_syncdb.ts [--apply] [--only T03,T12]

export {};

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const o = args[args.indexOf('--only') + 1];
  const only = args.includes('--only') && o ? new Set(o.toUpperCase().split(',')) : null;
  const { loadFromTallySyncDb } = await import('../src/modules/finance/server/tallySyncDb');
  const r = await loadFromTallySyncDb({ apply, only, byName: 'scripts/tally_from_syncdb.ts' });
  console.log(`Last successful sync: ${r.syncDate ?? '–'}${apply ? '' : '   (DRY RUN – nothing written)'}`);
  for (const x of r.reports)
    console.log(`${x.code.padEnd(5)} ${x.table.padEnd(22)} ${x.note}${x.rowsIn !== undefined ? ` | read ${x.rowsIn} | inserted ${x.inserted} | updated ${x.updated} | unchanged ${x.unchanged} | rejected ${x.rejected}` : ''}`);
  if (apply) {
    // Rule 243: the Tally mapping run right after the load (rules only, logged on Admin › Scheduler).
    const { runTallyMapping } = await import('../src/modules/finance/server/tallyMapping');
    console.log((await runTallyMapping({ trigger: 'scripts/tally_from_syncdb.ts', by: 'scripts/tally_from_syncdb.ts', ai: false })).line);
  }
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  },
);
