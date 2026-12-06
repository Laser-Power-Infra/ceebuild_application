// Power BI export files of 06-12-2026 (Puja: "same jo humne legacy data ka kia iska bhi krna h, ensure koi data agr
// already legacy data m tha to overlook krna, duplicate ni"; "jo entries app m entry krne se complete hota h app ka data
// usko entry krk complete kro lekin remark m legacy mark krdena"; "job card phle ni tha … jo scrap hua ho gya").
//
//   powerbi_po_details.xlsx       -> legacy reference only (S11 "Power BI PO details"); "erp ni h only tally": purchases,
//                                    GRN and stock come from Tally; never written to erp_*. Rows already in the app
//                                    (25-11 seed) skipped; the same PO line with other GRN figures listed, not loaded
//   powerbi_indent_details.xlsx   -> legacy reference only (S11 "Power BI indent details"), same rules
//   powerbi_progress_report.xlsx  -> job-card lines already in the migrated register (planning no + BOM sl no + mark):
//                                    not loaded again; the register line only gets what it lacks (blank / TBC), flag
//                                    LEGACY_PBI_0612, old values kept in register_lines.correction + edit_logs
//                                 -> lines not in the register: legacy store S11 "Progress Report" (as-is, by key) and
//                                    new register lines (source PBI_0612, flag LEGACY_PBI_0612), so the app's planning
//                                    register / backfill read them. A line with no job issue date = before job cards
//                                    ("random process"): flag NO_JOB_CARD, no job / scrap figures are made up.
//   old work (Puja 06-12-2026)    -> production entries by backward mapping (register process nos − app nos per order +
//                                    mark): job card = its return date; before job cards = the order's first dispatch
//                                    date with labour LEGACY (no contractor labour cost). No scrap is declared: RM − pieces
//                                    made stays as accumulated stock in the Tally book stock.
//
// DRY RUN (default) – writes NOTHING, makes reports/pbi-0612-reconciliation-<date>.xlsx:
//   node --env-file=.env --conditions=react-server --import tsx scripts/m14_import_pbi_0612.ts [dir]
// APPLY – only after Puja approves the report, after the DB backup:
//   ... [dir] --apply --by <admin username>
// Default dir: legacy_import (gitignored). A re-run adds nothing. Logic: src/modules/maintenance/server/jobPbi.ts
// (also run from /admin/maintenance).
import { runCli } from './_jobcli';
import { PBI_FILES, runPbiImport } from '../src/modules/maintenance/server/jobPbi';

runCli({ tag: 'pbi-0612', reportName: 'pbi-0612-reconciliation', files: Object.values(PBI_FILES), job: runPbiImport }).catch((e) => {
  console.error(e);
  process.exit(1);
});
