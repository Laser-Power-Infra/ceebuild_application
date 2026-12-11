export {};
// Tally export file -> tl_* table (Puja Agarwal, 01-12-2026). Generic importer: one report per file.
// Never connects to Tally; it only reads a file exported from Tally (XML, Excel or CSV).
//
//   node --env-file=.env --conditions=react-server --import tsx scripts/tally_import.ts <T01|T05|T06|T09|T10|T11|T14> <file> [--as-on 2026-12-01] [--sheet "Sheet1"] [--dry-run]
//
// Rules: data as-is (read-only in the app), voucher GUID kept, only vouchers from 01-04-2025, append by
// GUID (a voucher re-exported with a higher ALTERID updates its row), nothing is ever deleted. T10 / T11
// are bills-outstanding snapshots: give --as-on (the report date) unless the file has an "As on" column.
// P&L, balance sheet, costing, quotations, payroll and bank details are refused / dropped.
// Always run with --dry-run first: it prints the reconciliation (rows read, would load, rejected + why).
import fs from 'fs';
import path from 'path';

const arg = (k: string) => {
  const i = process.argv.indexOf(k);
  return i > 0 ? process.argv[i + 1] : undefined;
};

async function main() {
  const args = process.argv.slice(2);
  const [code, file] = args.filter((a, i) => !a.startsWith('--') && !['--as-on', '--sheet'].includes(args[i - 1] ?? ''));
  if (!code || !file) {
    console.error('Usage: tally_import.ts <T01|T05|T06|T09|T10|T11|T14> <file.xml|.xlsx|.xls|.csv> [--as-on YYYY-MM-DD] [--sheet name] [--dry-run]');
    process.exit(2);
  }
  const { parseCsv, parseTallyXml, TALLY_REPORTS } = await import('../src/lib/finance/tally');
  const { importTallyRows } = await import('../src/modules/finance/server/tallyImport');
  if (!TALLY_REPORTS[code.toUpperCase()]) throw new Error(`Unknown report ${code}. Allowed: ${Object.keys(TALLY_REPORTS).join(', ')}`);
  const ext = path.extname(file).toLowerCase();
  let rows: Record<string, unknown>[];
  if (ext === '.xml') rows = parseTallyXml(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
  else if (ext === '.csv' || ext === '.txt') rows = parseCsv(fs.readFileSync(file, 'utf8'));
  else if (ext === '.xlsx' || ext === '.xls') {
    const XLSX = await import('xlsx');
    const wb = XLSX.read(fs.readFileSync(file), { type: 'buffer', cellDates: true });
    const sheet = wb.Sheets[arg('--sheet') ?? wb.SheetNames[0]];
    if (!sheet) throw new Error(`Sheet not found. Sheets: ${wb.SheetNames.join(', ')}`);
    // Tally Excel exports carry a title block above the header: take the first row with 3+ filled cells as the header.
    const grid = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: '' });
    const h = grid.findIndex((r) => r.filter((x) => String(x ?? '').trim() !== '').length >= 3);
    const head = (grid[h] ?? []).map((x) => String(x ?? '').trim());
    rows = grid.slice(h + 1).filter((r) => r.some((x) => String(x ?? '').trim() !== '')).map((r) => Object.fromEntries(head.map((k, i) => [k || `col${i + 1}`, r[i]])));
  } else throw new Error(`Unsupported file type ${ext} (XML, XLSX, XLS or CSV).`);

  const dryRun = process.argv.includes('--dry-run');
  const res = await importTallyRows(code.toUpperCase(), rows, { source: 'FILE', fileName: path.basename(file), asOnDate: arg('--as-on') ?? null, dryRun, byName: 'scripts/tally_import.ts' });
  console.log(`${res.report} -> ${res.table}${dryRun ? ' (DRY RUN, nothing written)' : ` (run ${res.runId})`}`);
  console.log(`rows read ${res.rowsIn} | inserted ${res.inserted} | updated ${res.updated} | unchanged ${res.unchanged} | before 01-04-2025 ${res.skippedBeforeFrom} | rejected ${res.rejected}`);
  if (dryRun) console.log(`would load ${res.rowsIn - res.skippedBeforeFrom - res.rejected} rows`);
  for (const e of res.errors.slice(0, 30)) console.log(`  row ${e.row}: ${e.error}`);
  if (!dryRun) {
    // Rule 243: the Tally mapping run right after the load (recon links, sales / receipts / notes / job-work bills ->
    // orders, steel sizes, unbilled dispatch, galvanising challans, legacy cycle) – rules only, logged on Admin › Scheduler.
    const { runTallyMapping } = await import('../src/modules/finance/server/tallyMapping');
    const m = await runTallyMapping({ trigger: `scripts/tally_import.ts ${res.report}`, by: 'scripts/tally_import.ts', ai: false });
    console.log(m.line);
  }
  process.exit(0);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
