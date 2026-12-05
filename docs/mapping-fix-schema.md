# Mapping fix (R93–R96) – schema map

Puja 05-12-2026, "Mapping fix for all unmapped / short-supply entries". Script: `scripts/mapping_fix.ts` (dry run by default; `--apply --by <admin>` only after Puja approves the report). Pure rules: `src/lib/planning/mappingFix.ts`, `src/lib/rm/indentCheck.ts` (tests `tests/mappingFix.test.ts`).

## Tables and columns used

| What | Table (Prisma model) | Columns that matter |
|---|---|---|
| Factory / production entries (phone, per card) | `production_entry` (`CardEntry`) | `entry_id`, `card_line_id` (null = not on a card), `order_id`, `manual_mark_no`, `section_key`, `length_mm`, `qty_made`, `operation`, `remark`, `map_status` (MANUAL = to be mapped / MAPPED), `mapped_bom_line_id`, `production_entries_id`, `map_note`; **new** `addl_lot_line_id`, `map_source` |
| "Other (not planned)" remark | `production_entry.remark` | starts with `Other (not planned)` (`saveOther`), flag row in `daily_exceptions` kind UNPLANNED |
| Order-level production (stage sums) | `production_entries` (`ProductionEntry`) | `order_id`, `mark_no`, `pieces`, `operation`, `section_key`, `length_mm` |
| Daily entries (BOM / plan basis) | `daily_production_entries` | `status` MANUAL / MAPPED, `manual_mark_no`, `remarks` (old-stock 01-12 lines: "Old stock already cut 01-12-2026 … locked") |
| Orders | `orders` | `id`, `po_number`, `delivery_due` (earliest-due rule), `cancel_status` (null = open), `state` |
| BOM lines (marks) | `bom_pieces` (latest `bom_uploads` per order) | `mark_no`, `section_key`, `length_mm`, `qty_per_set`, `sets`, `total_qty`, `raw` (bought-out, drawing no.) |
| Indents / indent lines | `rm_indents`, `rm_indent_lines` | `plan.patterns[].cuts[]` (mark + length per bar, `count` bars) = indent pieces per mark; `bom_upload_id`; `status` DRAFT / ISSUED |
| Stock (4 boxes, R44) | `rm_store_stock` (bars / offcuts), `cut_piece_stock`, `stock_allocations` (stock reuse plan, R94) | `stock_allocations`: `order_id`, `mark_no`, `cut_length_mm`, `pcs`, `status` |
| Drawings (approved marks) | `drawing_captures` | `bom.lines[].mark` of the latest VALIDATED / RELEASED, not superseded capture |
| Order mail threads | `order_mail_threads` | `subject` (short-supply / instruction words), `last_date`, `thread_id` |
| Additional-supply lots (**new**) | `additional_supply_lots`, `additional_supply_lot_lines`, `additional_supply_cost_lines` | lot on the original order: PO / MC / invoice ref, cause, BOM rev, indent root cause (prepared / approved by); lines = marks + qty short; loss lines (material, cutting, galvanising, freight) |
| Puja's approval list | `approval_requests` | new types `ENTRY_MAPPING` ("Which order / mark?") and `INDENT_CHECK` (R96) |
| Audit | `edit_logs` | user = `system:mapping-fix (<admin>)`, before → after, rule tag (R93 / R95 / R96) |

## Rules as built

- **Selection:** `map_status` MANUAL, or no card line and no order / mark, or remark "Other (not planned)", or an instruction in the remark ("verbal instruction", "as per mail", "puja mam"). Never deleted. Lines locked under the 02-12 rule are skipped.
- **R95 match**, in order, first source with a match wins: a) open BOM lines of open orders (section + cut length +0 / +20 mm + pending ≥ pcs) and additional-supply lot lines; b) stock reuse plan (`stock_allocations`); c) HO instruction mails and d) short-supply mails are **listed** in the report for reading – they map only through a lot in `scripts/data/shortages.json` (no AI call in the script). One match = mapped (source kept in `map_source`); several = earliest due date, others listed; none = approval request to Puja with the pick-list. An entry already on an order is matched only within that order.
- **R93:** each shortage in `shortages.json` → one lot on the original order (resolved by the original invoice, else the PO). Lot pieces are booked as `<mark>/<lot no>`, so they never count against the order's own BOM balance (Assam balance 33 sets: no double count). Loss lines at Costing Master rates of the day (missing rate = "–", never a constant); shown on the order's cost (category Rework / loss). The corrected BOM revision is **listed** per order (balance sets + other open orders with the same drawing) – the BOM upload itself goes through the normal BOM check.
- **R96:** `issueIndent` runs the check on a primary indent; any miss blocks the issue and creates an `INDENT_CHECK` approval request; Puja's Approve issues it with the override logged. A drawing not yet captured skips the drawing part (noted on the issue log), it does not block.
