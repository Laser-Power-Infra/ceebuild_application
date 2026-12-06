// Backward record of everything already supplied (user 05-12-2026): last 2 years by default.
// For every supplied order (app dispatches + legacy dispatches lg_v_dispatch with an app order) and each of its register
// marks (register_lines, repeated lines ignored): BOM line, indent (ERP CIND → app indent / old stock), purchase in
// (ERP PO / GRN lines of the indent, Tally purchase by PO no.), production per process – app entries are backfilled
// where the register shows more done (never where it says #N/A), so the order's progress and cost read from the app.
//
// DRY RUN (default) – writes NOTHING, makes reports/supplied-backfill-<date>.xlsx:
//   node --env-file=.env --conditions=react-server --import tsx scripts/backfill_supplied.ts [--from 2024-12-05] [--out x.xlsx]
// APPLY – only after Puja approves the report, after the DB backup:
//   ... --apply --by <admin username>
// Writes: production_entries (remark "Backfill – supplied (legacy register) … locked, never re-mapped"), supplied_trace
// (one row per register line, updated on re-run), edit_logs. Never deletes or changes legacy rows; a re-run adds nothing.
// Logic: src/modules/maintenance/server/jobBackfill.ts (also run from /admin/maintenance).
import { runCli } from './_jobcli';
import { runSuppliedBackfill } from '../src/modules/maintenance/server/jobBackfill';

runCli({ tag: 'supplied-backfill', reportName: 'supplied-backfill', job: runSuppliedBackfill })
  .then(() => process.exit(0))
  .catch((e) => {
    console.error((e as Error).message);
    process.exit(1);
  });
