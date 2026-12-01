# Planning register migration (REGISTER_2811)

Puja, 28-11-2026: move Samrat's "CEEBUILD ORDER TO EXECUTION" / BOM AGAINST PLANING into the app DB. The sheet is then
retired: no link, sync or import from it after this. Source: snapshot `1ERTIcO4Ogm9VsWoSGYnmVt1hsJq7-0W4hdTGx6Xx5vA`
(3,440 rows x 113 columns, header row 3).

## Run

1. Save the sheet values as JSON `{header: string[113], rows: [{row, values: string[]}]}` (done 30-11 with the Google
   Sheets connector: `scratch/register_2811_raw.json`, not committed).
2. `node --env-file=.env --conditions=react-server --import tsx scripts/m14_import_register_2811.ts <raw.json> [--po=A,B] [--dry] [--report=<dir>]`
   - `--po` loads only those POs (UPCL Rishikesh was loaded first: `--po=NC26Y-00008,NC26Y-00016,O226Y-00051`).
   - `--report=<dir>` writes `register_reconciliation.md` / `.xlsx` (sheet vs imported by PO, rejected and flagged rows).
   - `--report-only` writes the report without importing.
3. Samrat's corrections: export the corrected sheet the same way and run with `--correction --label="Samrat 30-11"`.
   Rows are matched on planning no | PO | BOM sl no | mark, updated in place, and the old values are kept in
   `register_lines.correction`. Nothing is deleted.

## Where the data goes

| Sheet | App |
|---|---|
| PLANING NO, dates, qty, MC no/date/qty, REQUIRE DATE (per PO) | `register_planning_lots` |
| One row per mark per lot: PO header fields, party (master name), project + State, BOM (section, length, unit wt, cut length, prod unit wt, qty/set, sets, required nos/kg, RM indent wt), indent no or "From stock", RM order/receipt, kg/m vs IS, route, job allocation, done per process (snapshot), job work out/in, inspection/DI, drawing link | `register_lines` (`source = REGISTER_2811`) |
| Order in the app with a BOM (e.g. OZ26826-003, AJ26Y-00002, AH26Y-00002, BB26Y-00017) | BOM kept; register marks linked to its pieces on PO + mark (`bom_piece_id`, flag MERGED_APP_BOM / MARK_NOT_IN_APP_BOM). No second entry. |
| Order in the app with no BOM | DRAFT `bom_uploads` (`source = REGISTER_2811`), one piece per mark, lots added up; rebuilt on each run while still a draft, left alone once confirmed |
| Order project / state blank | filled from the register (edit log) |
| Each run | `register_import_runs` |

Not imported (Puja's rules): blank formula rows; FINAL SFG_DONE / BAL_TO_* / FINAL_FG_DONE / WIP_SFG (the app computes
done and pending). `#N/A` / `#REF!` cells are flagged "To be confirmed" (`tbc_fields`), never stored as zero.
Multi-PO cells become one row per PO; the qty is split only when the sheet says how (sets per project in DEL ADDRESS),
else the combined qty is kept and the row is flagged "Qty split unclear". No `production_entries` or `galv_challans`
are created: the sheet has running totals, not dated entries, and the job-work out/in columns are all `#N/A`.

## Screens

- Order page → "Planning register" (`/orders/[id]/register`): read-only lots + BOM lines with the flags.
- Orders & Planning → Planning Register (migrated) (`/planning/register`): every PO / planning ref, also the ones with
  no order in the app (`?po=`).

Pure transform and its tests: `src/lib/register/transform.ts`, `tests/register.test.ts`.

## Clean-up (Puja 01-12-2026)

- Formula-residue rows and rows with no PLANING NO are excluded (872 + 2 = 874 of the 3,440 sheet rows): the importer
  drops them before the transform, the legacy load flags them in `lg_row_flags` (lg_row stays read-only).
- Repeated lines (same planning no + PO + mark + item + member + section + length + qty per set + sets + required nos,
  BOM SL NO ignored) are kept but marked `register_lines.duplicate_of_id` (first line kept). Screens, draft BOMs and the
  pending / stage figures ignore them. Re-mark at any time: `scripts/legacy_clean_planning.ts --apply`.
