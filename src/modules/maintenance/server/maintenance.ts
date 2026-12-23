import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import { Client } from 'pg';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { reportBuffer, type JobCtx, type JobReport } from './jobTypes';
import { PBI_FILES, runPbiImport } from './jobPbi';
import { runLegacyIndents } from './jobLegacyIndents';
import { runSuppliedBackfill } from './jobBackfill';
import { matchMaintFile } from '@/lib/maintenance/fileName';
import { getObject, putObject, s3Configured } from '@/lib/s3';

/**
 * Maintenance files on Google Drive (Puja 23-12-2026: files in Drive, links in the database, no file bytes in Neon):
 * uploaded inputs, run files and run reports are saved under a fixed key and the bytea column keeps 0 bytes. When no
 * file store is reachable the bytes stay in the row, so a run never fails for it.
 */
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const maintKey = { file: (name: string) => `maintenance/files/${name}`, run: (id: number, name: string) => `maintenance/runs/${id}/${name}`, report: (id: number) => `maintenance/runs/${id}/report.xlsx` };
async function offload(key: string, bytes: Buffer, type: string): Promise<Buffer> {
  if (!s3Configured) return bytes;
  try {
    await putObject(key, bytes, type);
    return Buffer.alloc(0);
  } catch (e) {
    console.error('[maintenance] file not stored on Drive / MinIO, kept in the row:', key, (e as Error).message);
    return bytes;
  }
}
async function onload(key: string, bytes: Buffer | null): Promise<Buffer | null> {
  if (bytes?.length) return bytes;
  const o = await getObject(key).catch(() => null);
  return o ? Buffer.from(o.body) : null;
}
const mimeOf = (name: string) => (/\.xlsx$/i.test(name) ? XLSX : /\.pdf$/i.test(name) ? 'application/pdf' : /\.csv$/i.test(name) ? 'text/csv' : 'application/octet-stream');
import { GALV_FILES, runGalvMasters } from './jobGalvMasters';
import { runTallyHistory } from '@/modules/finance/server/tallyHistoryOrders';
import { runRoles7 } from './jobRoles7';
import { runOrderReport } from './jobOrderReport';
import { runOz26826Split } from './jobOz26826Split';
import { runPartDrawingsMarks } from './jobPartDrawingsMarks';
import { runNotMapped } from './jobNotMapped';
import { runBarSplitCheck } from './jobBarSplitCheck';
import { runScrapRebook } from './jobScrapRebook';
import { runSectionMachineHistory } from './jobSectionMachineHistory';
import { runLot1Priority } from './jobLot1Priority';
import { runPcSetItems } from './jobPcSetItems';
import { runHingeParts } from './jobHingeParts';
import { JW_LEGACY_FILES, runJwLegacyLoad } from './jobJwLegacy';
import { KANTA_LEGACY_FILES, runKantaLegacy } from './jobKantaLegacy';
import { ZINC_LEGACY_FILES, runZincLegacy } from './jobZincLegacy';
import { CONTRACTOR_BILL_FILES, runContractorBills } from './jobContractorBills';
import { CONTRACTOR_MASTER_FILES, runContractorMaster } from './jobContractorMaster';
import { GATE_INWARD_FILES, runGateInward } from './jobGateInward';
import { LEGACY_DAILY_OPS_FILES, runLegacyDailyOps } from './jobLegacyDailyOps';
import { LEGACY_ORDER_SHEET_FILES, runLegacyOrderSheets } from './jobLegacyOrderSheets';
import { runPurchaseOrderMap } from './jobPurchaseOrderMap';
import { runRmFix } from './jobRmFix';
import { runAilRemap } from './jobAilRemap';
import { runBomBackfill } from './jobBomBackfill';
import { REKEY_BACKUP, runSectionRekey } from './jobSectionRekey';
import { runLotAlloc } from './jobLotAlloc';
import { runIndentBalance, runStockToIndents } from './jobStockToIndents';
import { runStockAssignAuto } from './jobStockAssignAuto';
import { runFencingReady65 } from './jobFencingReady65';
import { runSasaramReady2012 } from './jobSasaramReady2012';
import { FLAT50X6_SURPLUS_LABEL, runFlat50x6Surplus } from './jobFlat50x6Surplus';
import { LCC_PLATES_LABEL, runLccPlatesStock, undoLccPlatesStock } from './jobLccPlatesStock';
import { AIL1340_INPUT_HELP, AIL1340_LABEL, runAil1340 } from './jobAil1340';
import { ORDER9_M1M2_LABEL, runOrder9M1M2 } from './jobOrder9M1M2';
import { BOM_TASKS_LABEL, runBomValidateTasks } from './jobBomValidateTasks';
import { MAIL_JOBCARDS_33_INPUT_HELP, MAIL_JOBCARDS_33_LABEL, runMailJobCards33 } from './jobMailJobCards33';
import { ORDER29_LABEL, runOrder29Drawings } from './jobOrder29Drawings';
import { APPROVED_DRG_INPUT_HELP, APPROVED_DRG_LABEL, APPROVED_DRG_TASK_SOURCE, runApprovedDrg1012 } from './jobApprovedDrg1012';
import { ZINC_MAP_LABEL, runZincMap } from './jobZincMap';
import { ABS_PARTS_INPUT_HELP, ABS_PARTS_LABEL, runAbsPartsReuse } from './jobAbsPartsReuse';
import { PART_DRAWINGS_INPUT_HELP, PART_DRAWINGS_LABEL, runPartDrawings1012 } from './jobPartDrawings1012';
import { BOM_UPDATE_INPUT_HELP, BOM_UPDATE_LABEL, runBomUpdate1012 } from './jobBomUpdate1012';
import { MC_BACKFILL_LABEL, runMcBackfill } from './jobMcBackfill';
import { STOCK_FIRST_LABEL, runStockFirst1012, undoStockFirst } from './jobStockFirst1012';
import { STAGE_REBOOK_LABEL, runStageRebook } from './jobStageRebook';
import { PART_DRG_COPY_INPUT_HELP, PART_DRG_COPY_LABEL, runPartDrawingCopy } from './jobPartDrawingCopy';
import { ASSAM_PIPE_INPUT_HELP, ASSAM_PIPE_LABEL, runAssamPipe1012 } from './jobAssamPipe1012';
import { PER_MARK_INPUT_HELP, PER_MARK_LABEL, runPerMarkDrawings } from './jobPerMarkDrawings';
import { ASSEMBLY_ANNEX_INPUT_HELP, ASSEMBLY_ANNEX_LABEL, runAssemblyAnnex1012 } from './jobAssemblyAnnex1012';
import { MAP_UNMAPPED_INPUT_HELP, MAP_UNMAPPED_LABEL, runMapUnmapped1012 } from './jobMapUnmapped1012';
import { HOLES_CAPTURE_INPUT_HELP, HOLES_CAPTURE_LABEL, runHolesCapture1012 } from './jobHolesCapture1012';
import { LANARSY_L50_INPUT_HELP, LANARSY_L50_LABEL, runLanarsyL50Holes1812 } from './jobLanarsyL50Holes1812';
import { BASE_CHNL_HINGE_LABEL, runBaseChnlHinge1912 } from './jobBaseChnlHinge1912';
import { WELD_ROUTE_INPUT_HELP, WELD_ROUTE_LABEL, runWeldRoute1012, undoWeldRoute } from './jobWeldRoute1012';
import { PD_FEATURES_INPUT_HELP, PD_FEATURES_LABEL, runPdFeatures1312, undoPdFeatures } from './jobPdFeatures1312';
import { MARKING_ROUTE_INPUT_HELP, MARKING_ROUTE_LABEL, runMarkingRoute1512, undoMarkingRoute } from './jobMarkingRoute1512';
import { LCC_R2_FILES, LCC_R2_LABEL, runLccR2, undoLccR2 } from './jobLccR2';
import { FENCING_PD_INPUT_HELP, FENCING_PD_LABEL, runFencingPd, undoFencingPd } from './jobFencingPd';
import { ASSAM_DRG_LABEL, runAssamDrg1412, undoAssamDrg } from './jobAssamDrg1412';
import { INSPECTION_BACKFILL_INPUT_HELP, INSPECTION_BACKFILL_LABEL, runInspectionBackfill, undoInspectionBackfill } from './jobInspectionBackfill';
import { BOM_SCOPE_INPUT_HELP, BOM_SCOPE_LABEL, runBomScope1112, undoBomScope } from './jobBomScope1112';
import { LOT_REMAP_INPUT_HELP, LOT_REMAP_LABEL, runLotRemap1112, undoLotRemap } from './jobLotRemap1112';
import { GALV_REUSE_FILES, GALV_REUSE_INPUT_HELP, GALV_REUSE_LABEL, runGalvReuse1112, undoGalvReuse } from './jobGalvReuse1112';
import { ORDER9_SPLIT_INPUT_HELP, ORDER9_SPLIT_LABEL, runOrder9Split1112, undoOrder9Split } from './jobOrder9Split1112';
import { MET_FROM_STOCK_LABEL, runMetFromStock1112, undoMetFromStock1112 } from './jobMetFromStock1112';
import { INDENT_ALL_OPEN_INPUT_HELP, INDENT_ALL_OPEN_LABEL, runIndentAllOpen1112, undoIndentAllOpen1112 } from './jobIndentAllOpen1112';
import { LASER_PURCHASE_FILES, LASER_PURCHASE_INPUT_HELP, LASER_PURCHASE_LABEL, runLaserPurchaseHist1112, undoLaserPurchaseHist } from './jobLaserPurchaseHist1112';
import { BOM_FILES_READ_BACKUP, BOM_FILES_READ_INPUT_HELP, BOM_FILES_READ_LABEL, runBomFilesRead1112, undoBomFilesRead } from './jobBomFilesRead1112';
import { DRAWING_PACK_INPUT_HELP, DRAWING_PACK_LABEL, runDrawingPack1112, undoDrawingPack } from './jobDrawingPack1112';
import { INDENT_REVISE_INPUT_HELP, INDENT_REVISE_LABEL, runIndentRevise1612, undoIndentRevise } from './jobIndentRevise1612';
import { RECEIPT_MOVE_INPUT_HELP, RECEIPT_MOVE_LABEL, runReceiptMove1612, undoReceiptMove } from './jobReceiptMove1612';
import { STOCK_ORIGIN_LABEL, runStockOrigin2112, undoStockOrigin } from './jobStockOrigin2112';
import { CUT_PIECE_KEYS_LABEL, runCutPieceKeys2112, undoCutPieceKeys } from './jobCutPieceKeys2112';
import { CUT_PIECE_HOLD_INPUT_HELP, CUT_PIECE_HOLD_LABEL, runCutPieceHold1612, undoCutPieceHold } from './jobCutPieceHold1612';
import { parseJobInput } from '@/lib/maintenance/jobInput';

/** Format of ORDER9_M1M2_0912's box (key=value). */
const ORDER9_M1M2_INPUT_HELP = 'fill=true – posts the balance to 225 M1 / 90 M2 dated today (or date=yyyy-mm-dd; M1=pcs; M2=pcs), row27=used / free (was entry #10 cut from store row #27), E<entry no.>=M1 / M2 (mark of a found entry), shift, operator, labour=inhouse, M1short / M2short. Empty = the dry run lists the balance and what is missing.';

/**
 * Admin maintenance (Puja 06-12-2026: "maintenance page bana do"): pending DB migrations and the legacy data jobs run
 * from the app (it already holds the DB connection), with an in-DB table backup before every apply and an Undo per
 * run. Tables are created here on first use (the page has to work before any migration). Every step is in edit_logs.
 */

/** First migration not yet on the server when the page was built (06-12-2026); older ones were applied by hand. */
export const MAINT_FROM_MIGRATION = '20261207210000';
const MIGRATIONS_DIR = () => path.join(process.cwd(), 'prisma', 'migrations');

export const JOBS = {
  PBI: { label: 'Power BI legacy files (progress / PO / indent) + old work entries', files: Object.values(PBI_FILES), run: runPbiImport, tag: 'pbi-0612' },
  LEGACY_INDENTS: { label: 'Old indents of closed contracts with a sale (LEGACY)', files: [] as string[], run: runLegacyIndents, tag: 'legacy-indents' },
  SUPPLIED_BACKFILL: { label: 'Supplied backfill (backward production entries, no scrap)', files: [] as string[], run: runSuppliedBackfill, tag: 'supplied-backfill' },
  GALV_MASTERS: { label: 'Galvanising masters – Solitare / Unique / DC Power / Sinha labour, zinc %, GI transport routes, UIC zinc rate (Satya 01-12-2026)', files: Object.values(GALV_FILES), run: runGalvMasters, tag: 'galv-masters', backup: ['vendor_rate_contracts'] },
  JW_LEGACY: { label: 'Job-work Bill Check legacy records – AD Report gate sheet (OUT / IN-OUT) and server 242 job-work challans (xlsx / csv, either or both), then re-run the legacy match', files: Object.values(JW_LEGACY_FILES), optional: true, run: runJwLegacyLoad, tag: 'jw-legacy', backup: ['jw_legacy_moves', 'fix_records'] },
  KANTA_LEGACY: { label: 'Kanta slips of old movements: actual weight per challan / galvaniser bill for the Job-work Bill Check', files: Object.values(KANTA_LEGACY_FILES), run: runKantaLegacy, tag: 'kanta-legacy', backup: ['kanta_legacy_lines'] },
  ZINC_LEGACY: { label: 'Old zinc register: zinc sent, used and due per galvaniser, mapped to the old challans (zinc account on Galvanising)', files: Object.values(ZINC_LEGACY_FILES), run: runZincLegacy, tag: 'zinc-legacy', backup: ['zinc_legacy_lines'] },
  PURCHASE_ORDER_MAP: { label: 'Purchases → orders through the indent: every Tally steel purchase line to its indent (our PO no. > CIND no. > oldest open indent of the section) and that indent\'s orders; apply rebuilds the map and re-runs the contractor bill checks (steel that came after a mark went out = no contractor work)', files: [] as string[], run: runPurchaseOrderMap, tag: 'purchase-order-map', backup: ['purchase_order_map'] },
  LEGACY_ORDER_SHEETS: { label: 'Old order sheets – ORDER BOOKING SHEET (client PO -> our Tally SO no., saved as order ref alias for the sales map) + SUPPLY HISTORY ORDER HISTORY 2004–2016 (reference only)', files: Object.values(LEGACY_ORDER_SHEET_FILES), run: runLegacyOrderSheets, tag: 'legacy-order-sheets', backup: ['order_ref_aliases', 'lg_old_order_history'] },
  LEGACY_DAILY_OPS: { label: 'Legacy daily operations 2025 – "Ceebuild – All Sheets" tab DAILY OPERATION ENTRY AGAINST PLANING (CSV): date-wise cutting … sale pcs + GI challans per planning line (history only)', files: Object.values(LEGACY_DAILY_OPS_FILES), run: runLegacyDailyOps, tag: 'legacy-daily-ops', backup: ['lg_daily_operation'] },
  GATE_INWARD: { label: 'Gate register – AD Report Ceebuild IN-OUT and OUT tabs (CSV / xlsx): arrivals with party, goods, qty, weight slip, for the contractor bill stock check (never stock)', files: Object.values(GATE_INWARD_FILES), run: runGateInward, tag: 'gate-inward', backup: ['gate_inward_lines'] },
  CONTRACTOR_MASTER: { label: 'Contractor master + rate chart (Maa Bhagabati, Shree Krishna – JSON of the 05-12-2026 mail): LOAD rates into the vendor rate contracts, HOLD rates wait; box: effective_from=YYYY-MM-DD', files: Object.values(CONTRACTOR_MASTER_FILES), run: runContractorMaster, tag: 'contractor-master', input: 'effective_from=2026-04-01 – date the chart rates apply from (the chart has none, OI-09)', backup: ['vendor_rate_contracts', 'contractor_workers', 'party_master', 'party_aliases'] },
  CONTRACTOR_BILLS: { label: 'Contractor bills (Maa Bhagabati TM nos.) + mark-wise statements: every line mapped to its order, bill kanta vs our GI-out kanta (Accounts › Contractor bills)', files: Object.values(CONTRACTOR_BILL_FILES), run: runContractorBills, tag: 'contractor-bills', backup: ['contractor_bill_docs', 'contractor_bill_marks'] },
  TALLY_HISTORY: { label: 'Tally sales ↔ orders: unlink wrong links, create supply-history orders per Tally order ref (Puja sheet 06-12-2026), re-run auto-link', files: [] as string[], run: runTallyHistory, tag: 'tally-history', backup: ['tl_order_links', 'order_ref_aliases'] },
  RM_FIX_0612: { label: 'RM fixes 06-12-2026: wrong receipt weights -> standard kg (vendor checks re-run without messages, unsent notes rebuilt), legacy indent bars; report of received MT by date, same invoice twice, receipts on Draft indents', files: [] as string[], run: runRmFix, tag: 'rm-fix-0612', backup: ['rm_receipt_lots', 'wa_outbox', 'vendor_notices'] },
  AIL_REMAP_0612: { label: 'Aanchal receipts 04/05-12 (inv AIL/P/26-27/1340, 1344): R-PO-138 4700 mm line for Badarpur, RCV-261205-191833 5000 mm × 84 moved to it (over length +300 mm, offcut pending vendor reply), 4270 mm × 1 to LCC 4P-6, Flat 50x8 5550 accepted, standard weights', files: [] as string[], run: runAilRemap, tag: 'ail-remap-0612', backup: ['rm_receipt_lots', 'rm_receipts', 'rm_indent_lines', 'rm_indents'] },
  BOM_BACKFILL_0612: { label: 'BOM backfill: every order gets a BOM (register > quotation > Tally sales, DRAFT – not validated) + LEGACY / DRAFT indent, and the old cycle of LEGACY indents closed: PO (Tally purchase) -> stock assigned -> sold (Tally sales); open cycles are extended after every Tally load too (rule 243) – needs migration 20261211210000_legacy_cycle_entries', files: [] as string[], run: runBomBackfill, tag: 'bom-backfill-0612', backup: ['bom_uploads', 'bom_pieces', 'register_lines', 'rm_indents', 'rm_indent_lines', 'legacy_cycle_entries'] },
  SECTION_REKEY_0612: { label: 'Section names the same everywhere: every stored section key re-keyed with the current key function (FT / FL decided by the section master), section master duplicates listed / merged, then receipt lot weights typed in MT -> standard kg; report of changed keys and sections that cannot be mapped', files: [] as string[], run: runSectionRekey, tag: 'section-rekey-0612', backup: REKEY_BACKUP },
  LOT_ALLOC_0612: { label: 'RM lots -> orders: every received lot (not rejected, no allocation yet) split over the indent line\'s order, then other live orders by priority (High > Normal > Low, due date), the rest Free stock – needs migration 20261211230000_rm_lot_allocations', files: [] as string[], run: runLotAlloc, tag: 'lot-alloc-0612', backup: ['rm_lot_allocations'] },
  ORDER9_REPORT_0912: { label: 'Order 9 (OZ26826-003, Assam DTR fencing) – REPORT ONLY (Dry run): every table row of order 9, rows anywhere naming OZ26826-003 / CEE-000538 / CEE-000542 / M926Y-101 / 133 set / LG-9-CIND164, BOM pieces (M1/M2), indent lines, stock-assign approvals, production entry #10, and what makes up the 36,220 kg "dispatched" (old dispatch register / Tally / app). Apply is refused.', files: [] as string[], run: runOrderReport, tag: 'order9-report' },
  OZ26826_SPLIT_0912: { label: 'Badarpur DTR fencing (Tally order OZ26826-003) – Puja 09-12-2026: Cachar / Rangia challans off OZ26826-003; OZ26826-003 = 100 sets (M1 / M2 short supply); 33-set revision rejected; new order "PO AWAITED – ADV-33SETS" for 33 sets @ Rs 25,500 (offer CEE-000542, BOM Rev 2 × 33, fresh PO applied there); pending stock-assign requests + allocated bars moved to it (not approved); Satya entry #10 split 20 M1 + 8 M2 and mapped. Cutting jobs of 08-12 listed for re-planning.', files: [] as string[], run: runOz26826Split, tag: 'oz26826-split', backup: ['orders', 'order_po_lines', 'order_lines', 'order_awaited_revisions', 'bom_uploads', 'bom_pieces', 'lg_dispatch', 'approval_requests', 'rm_lot_allocations', 'production_entry', 'production_entries'] },
  OZ26826_M1M2_DRAWINGS: { label: 'Part drawings for OZ26826-003 M1 / M2 (mesh clamp strips, Flat 75x6 × 1450, short supply) – own part drawing per mark although the assembly-level sheet CB/CEE-000538/PD lists them; holes not captured = standard IS end holes, FOR APPROVAL (Puja 09-12-2026)', files: [] as string[], run: runPartDrawingsMarks, tag: 'm1m2-drawings' },
  NOT_MAPPED_0912: { label: 'Drawings not mapped (backlog 1.6): every not-mapped mark by order and reason – approved sheet known (apply = generate the part drawing), sheet not on file (upload / chase), no drawing no. on the BOM line (tag manually); dry run = the list only', files: [] as string[], run: runNotMapped, tag: 'not-mapped' },
  BAR_SPLIT_CHECK_0912: { label: 'Bar card → orders split (backlog 3.4(d)) – REPORT ONLY (Dry run): every cutting save on a bar card – bars, input kg and pieces kg of the order · mark scrap rows must add up to the card; MISMATCH / NOT BOOKED / OVER CARD flagged. Apply is refused.', files: [] as string[], run: runBarSplitCheck, tag: 'bar-split-check' },
  SCRAP_REBOOK_0912: { label: 'Scrap for older stage entries (Puja 09-12-2026): every entry saved before the auto-scrap went live without a scrap row gets its row through the live entry path – cutting split per bar card save over order · marks, holing / notching from the drawing features (size missing never guessed), rejected pcs only if recorded; an entry already in a manual / "Book scrap from older cuts" row is reported and skipped (never two rows); dry run = report per entry + totals by stage / order, apply = rows (edit_logs), Undo deletes them; then BAR_SPLIT_CHECK_0912 shows them OK', files: [] as string[], run: runScrapRebook, tag: 'scrap-rebook', backup: ['scrap_entries'] },
  SECTION_MACHINE_FROM_ENTRIES: { label: 'Section → machine from the work done (Puja 09-12-2026): for each section + machine type, the machine on which most pieces were entered (tie = latest); fills only sections without a mapping, never changes one set by hand; dry run = proposal, apply = mapping (edit_logs)', files: [] as string[], run: runSectionMachineHistory, tag: 'section-machine-history' },
  LOT1_PRIORITY_PO112: { label: 'Lanarsy PO 112 – Lot 1: inspection call recorded (sent by hand 08-12-2026, no mail / reminders) + its marks = Priority 1, all stages (Puja 09-12-2026): the 58 lines of the inspection call letter of 08-12-2026 (drawing no. + mark + length) matched to the BOM marks; dry run = match list, apply = P1 (edit_logs); unmatched lines listed, never guessed', files: [] as string[], run: runLot1Priority, tag: 'lot1-priority' },
  PC_SET_ITEMS_0912: { label: 'Approved Drawing Library – per-piece sale items (Puja 09-12-2026): remark on CCPL/ES/01, CB/2025/COIL-ER-24, CCPL/EP/01 (+ letter 375 PDF awaited) and CB/2025/GI-PIP-ER-40x3M-24, and flag them PC / set item (set / nos – never bars / kg); existing remarks kept; needs migration 20261214160000', files: [] as string[], run: runPcSetItems, tag: 'pc-set-items' },
  HINGE_PARTS_OZ26826: { label: 'Assam DTR fencing – hinge parts added to the BOM (Satya planning 65, mail 03-12-2026): OZ26826-003 (100 sets, short supply) and "PO AWAITED – ADV-33SETS" (33 sets) get BOM Rev 3 = Rev 2 lines + A1-KIT2 (RD 20 × 90, 2/set), A1-KIT (Flat 50x6 × 50, 2/set), K1 (Flat 50x6 × 300, 2/set, length TO CONFIRM); standard weights, Rev 2 kept as history, Rev 3 DRAFT for Satya; then part drawings for the 3 marks (unvalidated, hinge hole Ø21–22 TO CONFIRM). No indent / card.', files: [] as string[], run: runHingeParts, tag: 'hinge-parts', backup: ['bom_uploads', 'bom_pieces', 'part_validations', 'drawing_files'] },
  STOCK_TO_INDENTS_0912: { label: 'Free stock against open indents (Puja 09-12-2026): open demand = indent lines of live orders not on a PO (app / Tally / ERP / mail POs incl. R-PO-138), supplied from offcuts, then free stock, then GI pipe 40 NB × 1200 × 248 (store Q) – same section or the order\'s approved substitution (section_substitutions), nested with the cutting optimizer, scrap above plan_settings.stock_match_max_scrap_pct (15 %) = option only; Flat 75x6 6000 × 7 kept for OZ26826-003. Dry run = report (per line, final indent to buy with supplier split, stock used / left, options, substitutions, legacy lines); apply = one stock-assign request per stock row → order (pending Puja) + the GI pipe row. Indents / POs not changed – needs migration 20261214200000_stock_to_indents for substitutions', files: [] as string[], run: runStockToIndents, tag: 'stock-to-indents', backup: ['approval_requests', 'rm_store_stock'] },
  INDENT_BALANCE_0912: { label: 'After Puja approves the STOCK_TO_INDENTS_0912 requests: new balance per indent line + PO amendments needed (per supplier, listed only – no mail); apply reduces only Draft / not-ordered indent lines to the balance (fully covered = From stock), edit_logs; Undo restores the lines', files: [] as string[], run: runIndentBalance, tag: 'indent-balance', backup: ['rm_indent_lines'] },
  STOCK_ASSIGN_AUTO_0912: { label: 'Stock assign requests – auto rule over the requests already pending (Puja 09-12-2026): dry run = decision per pending request with reasons (wastage > plan_settings.stock_assign_auto_max_scrap_pct (5 %), confusion – another order within stock_assign_tie_pct (1 pt) or another request on the row, over-assignment, substitution, kept row, draft BOM / not live / supply hold); apply = the clear ones approved through the same approve path by "Auto (rule)" (edit_logs, Puja\'s review: not OK = bars back to free), the rest stay pending with the reasons – needs migration 20261214210000_stock_assign_auto for the settings (else 5 % / 1 pt)', files: [] as string[], run: runStockAssignAuto, tag: 'stock-assign-auto', backup: ['approval_requests', 'rm_store_stock'] },
  SASARAM_READY_2012: { label: 'Bihar Sasaram PO UA26Y-00011 (Puja 20-12-2026): material already made, galvanised and lying ready at the works for inspection is created in stock – mark-wise from the order\'s galvanising IN challans (less dispatched), tagged [GALVANISED] [FINISHED] ready for inspection, standard kg from the BOM line; allocated to the order and approved at once by the rule (no approval, no WhatsApp check), so the marks count as made. Above the BOM open qty = free + flagged; marks with no IN or not on the BOM are not loaded. Box: order=<id> to point at another order.', files: [] as string[], run: runSasaramReady2012, tag: 'sasaram-ready-2012', backup: ['cut_piece_stock', 'stock_allocations', 'approval_requests', 'production_entries'] },
  FENCING_READY_65_0912: { label: 'Assam DTR fencing – Satya "Fencing - planning 65" finished parts (Cachar planning CPL0000065, PO OZ25120-001, mail 03-12-2026; Puja 09-12-2026): loaded mark-wise as finished-part stock (standard kg from the BOM line), allocated to "PO AWAITED – ADV-33SETS" through ONE stock-allocation request for Puja (B1 +14 free, L2 on hold – cut 50 mm vs BOM 65 mm, above the open qty = free + flagged; mark not on the BOM = not loaded); on approval the pieces count as done (daily plan, RM indent From stock). Dry run also compares Satya\'s "BOM Rev1 (2)" with the order\'s BOM Rev 2 mark by mark – flag only, not applied.', files: [] as string[], run: runFencingReady65, tag: 'fencing-ready-65', backup: ['cut_piece_stock', 'stock_allocations', 'approval_requests'] },
  ROLES_7: { label: 'Seven roles: Marketing / Execution logins move to Office (Execution+Purchase -> Office + Purchase)', files: [] as string[], run: runRoles7, tag: 'roles-7', backup: ['users'] },
  FLAT50X6_SURPLUS_0912: { label: FLAT50X6_SURPLUS_LABEL, files: [] as string[], run: runFlat50x6Surplus, tag: 'flat50x6-surplus', backup: ['approval_requests', 'rm_store_stock'] },
  LCC_PLATES_STOCK_0912: { label: LCC_PLATES_LABEL, files: [] as string[], run: runLccPlatesStock, tag: 'lcc-plates-stock', backup: ['approval_requests', 'rm_store_stock', 'section_substitutions', 'daily_plan', 'daily_plan_line', 'production_card', 'production_card_line', 'card_operation'] },
  AANCHAL_1340_0912: { label: AIL1340_LABEL, files: [] as string[], input: AIL1340_INPUT_HELP, run: runAil1340, tag: 'aanchal-1340', backup: ['rm_receipt_lots', 'rm_receipts', 'rm_indent_lines', 'rm_lot_allocations'] },
  BOM_VALIDATE_TASKS_0912: { label: BOM_TASKS_LABEL, files: [] as string[], run: runBomValidateTasks, tag: 'bom-validate-tasks', backup: ['admin_tasks', 'approval_requests', 'rm_store_stock'] },
  ORDER9_M1M2_0912: { label: ORDER9_M1M2_LABEL, files: [] as string[], run: runOrder9M1M2, tag: 'order9-m1m2', input: ORDER9_M1M2_INPUT_HELP, backup: ['bom_pieces', 'rm_store_stock', 'production_job_lines', 'daily_plan', 'daily_plan_line', 'production_card', 'production_card_line', 'card_operation', 'production_entry', 'scrap_entries', 'qa_fab_lot_releases'] },
  ZINC_MAP_0912: { label: ZINC_MAP_LABEL, files: [] as string[], run: runZincMap, tag: 'zinc-map', backup: ['zinc_issue_allocations'] },
  MC_BACKFILL_1012: { label: MC_BACKFILL_LABEL, files: [] as string[], run: runMcBackfill, tag: 'mc-backfill', backup: ['order_mfg_clearances'] },
  STAGE_REBOOK_1012: { label: STAGE_REBOOK_LABEL, files: [] as string[], run: runStageRebook, tag: 'stage-rebook', backup: ['production_entry', 'production_card_line', 'production_card', 'scrap_entries', 'daily_exceptions'] },
  ABS_PARTS_REUSE_0912: {
    label: ABS_PARTS_LABEL,
    files: [] as string[],
    run: runAbsPartsReuse,
    tag: 'abs-parts-reuse',
    input: ABS_PARTS_INPUT_HELP,
    backup: ['cut_piece_stock', 'stock_allocations', 'approval_requests', 'exec_plan_log', 'rework_items', 'production_job_lines', 'production_card_line', 'card_operation', 'production_card', 'qa_fab_lot_releases'],
  },
  MAIL_JOBCARDS_33SETS_0912: { label: MAIL_JOBCARDS_33_LABEL, files: [] as string[], run: runMailJobCards33, tag: 'mail-jobcards-33sets', input: MAIL_JOBCARDS_33_INPUT_HELP },
  ORDER29_DRAWINGS_0912: {
    label: ORDER29_LABEL,
    files: [] as string[],
    run: runOrder29Drawings,
    tag: 'order29-drawings',
    input: 'library=create – also make the Approved Drawing Library row RDSS/ASSAM/22 (APPROVED, sheet = the file found; only when the file is found; its line list / hole details are then entered from the sheet). Empty = file linked to both orders at order level only.',
    backup: ['drawing_files', 'bom_pieces', 'section_master', 'item_master', 'approved_drawings'],
  },
  APPROVED_DRG_1012: {
    label: APPROVED_DRG_LABEL,
    files: [] as string[],
    run: runApprovedDrg1012,
    tag: 'approved-drg-1012',
    input: APPROVED_DRG_INPUT_HELP,
    backup: ['drawing_files', 'bom_pieces', 'approved_drawings', 'admin_tasks', 'order_documents'],
  },
  PART_DRAWINGS_1012: {
    label: PART_DRAWINGS_LABEL,
    files: [] as string[],
    run: runPartDrawings1012,
    tag: 'part-drawings-1012',
    input: PART_DRAWINGS_INPUT_HELP,
    // drawing_validations / part_validations: per-mark sheets of marks on a combined drawing (rule 216) and their validations.
    backup: ['drawing_files', 'bom_pieces', 'admin_tasks', 'drawing_validations', 'part_validations'],
  },
  BOM_UPDATE_1012: { label: BOM_UPDATE_LABEL, files: [] as string[], run: runBomUpdate1012, tag: 'bom-update-1012', input: BOM_UPDATE_INPUT_HELP, backup: ['bom_uploads', 'bom_pieces', 'admin_tasks', 'register_lines'] },
  STOCK_FIRST_1012: {
    label: STOCK_FIRST_LABEL,
    files: [] as string[],
    run: runStockFirst1012,
    tag: 'stock-first-1012',
    backup: ['stock_allocations', 'approval_requests', 'exec_plan_log', 'production_job_lines', 'production_card_line', 'card_operation', 'production_card', 'rm_indent_lines'],
  },
  PART_DRG_COPY_1012: {
    label: PART_DRG_COPY_LABEL,
    files: [] as string[],
    run: runPartDrawingCopy,
    tag: 'part-drg-copy',
    input: PART_DRG_COPY_INPUT_HELP,
    backup: ['drawing_files', 'generated_drawings', 'drawing_validations', 'drawing_features', 'bom_pieces', 'admin_tasks'],
  },
  PER_MARK_DRAWINGS_1012: {
    label: PER_MARK_LABEL,
    files: [] as string[],
    run: runPerMarkDrawings,
    tag: 'per-mark-drawings',
    input: PER_MARK_INPUT_HELP,
    backup: ['drawing_files', 'drawing_validations', 'part_validations', 'admin_tasks'],
  },
  ASSAM_PIPE_REPORT_1012: { label: ASSAM_PIPE_LABEL, files: [] as string[], run: runAssamPipe1012, tag: 'assam-pipe-1012', input: ASSAM_PIPE_INPUT_HELP, backup: ['stock_allocations', 'approval_requests', 'enquiry_intakes'] },
  ASSEMBLY_ANNEX_1012: {
    label: ASSEMBLY_ANNEX_LABEL,
    files: [] as string[],
    run: runAssemblyAnnex1012,
    tag: 'assembly-annex',
    input: ASSEMBLY_ANNEX_INPUT_HELP,
    // drawing_files: ADs superseded by the run come back; bom_pieces: assembly prefix / part no. set by the run;
    // approval_register: entries of superseded ADs set "Superseded" come back.
    backup: ['drawing_files', 'bom_pieces', 'admin_tasks', 'approval_register'],
  },
  // Backlog 1.6 / rule 219: not-mapped marks by order + reason, auto-map by rules; bom_pieces: approved drawing no. set
  // on the lines of the mapped marks (Undo puts raw back from the copy).
  MAP_UNMAPPED_1012: { label: MAP_UNMAPPED_LABEL, files: [] as string[], run: runMapUnmapped1012, tag: 'map-unmapped-1012', input: MAP_UNMAPPED_INPUT_HELP, backup: ['bom_pieces'] },
  HOLES_CAPTURE_1012: {
    label: HOLES_CAPTURE_LABEL,
    files: [] as string[],
    run: runHolesCapture1012,
    tag: 'holes-capture',
    input: HOLES_CAPTURE_INPUT_HELP,
    // drawing_files: captured features on the client files (meta) + superseded per-mark sheets come back;
    // drawing_features: library-row features of the run; drawing_validations / part_validations / admin_tasks as rule 216.
    backup: ['drawing_files', 'drawing_features', 'drawing_validations', 'part_validations', 'admin_tasks'],
  },
  // Puja 18-12-2026: Lanarsy L50x50x6 part drawings re-made with the holes / slots / end cuts of the SBPDCL approved
  // drawings (checked by hand) – same tables as HOLES_CAPTURE_1012, same Undo.
  LANARSY_L50_HOLES_1812: {
    label: LANARSY_L50_LABEL,
    files: [] as string[],
    run: runLanarsyL50Holes1812,
    tag: 'lanarsy-l50-holes',
    input: LANARSY_L50_INPUT_HELP,
    backup: ['drawing_files', 'drawing_features', 'drawing_validations', 'part_validations', 'admin_tasks'],
  },
  // Puja 19-12-2026: UPCL base channels as per DP-6 / DP-4 + KESCo hinge pins (Ceebuild L-pin, For approval).
  BASE_CHNL_HINGE_1912: {
    label: BASE_CHNL_HINGE_LABEL,
    files: [] as string[],
    run: runBaseChnlHinge1912,
    tag: 'base-chnl-hinge',
    backup: ['drawing_files', 'drawing_features', 'drawing_validations', 'part_validations', 'admin_tasks'],
  },
  // Rule 221 (Puja 10-12-2026 "Welding stage data – why not showing?"): welded marks by rules -> WELDING on their route.
  WELD_ROUTE_1012: {
    label: WELD_ROUTE_LABEL,
    files: [] as string[],
    run: runWeldRoute1012,
    tag: 'weld-route-1012',
    input: WELD_ROUTE_INPUT_HELP,
    backup: ['mark_route_override', 'production_card_line', 'card_operation'],
  },
  // Puja 13-12-2026 (Lanarsy PO 112): holes / bends / welds of the part drawings uploaded on an order -> drawing_features
  // (To confirm) -> open card lines get the stages; BOM kg/m typo to standard.
  PD_FEATURES_1312: {
    label: PD_FEATURES_LABEL,
    files: [] as string[],
    run: runPdFeatures1312,
    tag: 'pd-features',
    input: PD_FEATURES_INPUT_HELP,
    backup: ['drawing_features', 'production_card_line', 'production_card', 'card_operation', 'bom_pieces', 'drawing_files'],
  },
  // Puja 15-12-2026 (Lanarsy PO 112 "marking me data kyu nahi aa raha"): marking / numbering at the end of every open card
  // line's route + a Marking operation on its card (new cards get it from orderRoute).
  MARKING_ROUTE_1512: {
    label: MARKING_ROUTE_LABEL,
    files: [] as string[],
    run: runMarkingRoute1512,
    tag: 'marking-route',
    input: MARKING_ROUTE_INPUT_HELP,
    backup: ['production_card_line', 'production_card', 'card_operation'],
  },
  // Rule 227 (Puja 11-12-2026, PO NC26Y-00008 call 01 inspected 19-09-2026): inspection call + backward trail + RM +
  // letter from the box; production_entries is copied by default (BACKUP_TABLES).
  // LCC PO 42008150 R2 drawings (Minmoy 11-12-2026): BOM to R2, part / assembly drawings filed, plan re-run, supplementary indent.
  LCC_R2_1112: { label: LCC_R2_LABEL, files: Object.values(LCC_R2_FILES), run: runLccR2, tag: 'lcc-r2', backup: ['bom_pieces', 'bom_uploads', 'drawing_files', 'production_jobs', 'production_job_lines'] },
  // Rule 248 (Puja 12-12-2026): fencing part drawings with production / assembly-stage guidelines (orders 9, 29, 26).
  FENCING_PD_1212: { label: FENCING_PD_LABEL, files: [] as string[], run: runFencingPd, tag: 'fencing-pd', input: FENCING_PD_INPUT_HELP, backup: ['drawing_files', 'drawing_validations', 'approval_requests'] },
  // Rule 252 (Puja 14-12-2026): Assam DTR fencing WO-29 / WO-9 BOM + production drawings as per approved drg RDSS/ASSAM/22.
  ASSAM_DRG_1412: {
    label: ASSAM_DRG_LABEL,
    files: [] as string[],
    run: runAssamDrg1412,
    tag: 'assam-drg-1412',
    backup: ['bom_uploads', 'bom_pieces', 'part_validations', 'drawing_files', 'generated_drawings', 'drawing_features', 'purchase_line_state', 'bo_indent_lines', 'stores_indents'],
  },
  INSPECTION_BACKFILL_1112: {
    label: INSPECTION_BACKFILL_LABEL,
    files: [] as string[],
    run: runInspectionBackfill,
    tag: 'inspection-backfill',
    input: INSPECTION_BACKFILL_INPUT_HELP,
    backup: ['inspection_calls', 'inspection_call_lines', 'inspections', 'galv_challans', 'galv_challan_lines', 'rm_receipts', 'rm_receipt_lots', 'rm_lot_allocations', 'bo_indent_lines', 'order_documents'],
  },
  // Rule 228 (Puja 11-12-2026): BOM rows removed – not in PO scope / Bought-out ↔ Fabricated / client supply without
  // reopening the ✓ Correct BOM (first use LCC PO 42008150 / CEE-000523); needs migration 20261218103000_bom_row_scope.
  BOM_SCOPE_1112: { label: BOM_SCOPE_LABEL, files: [] as string[], run: runBomScope1112, tag: 'bom-scope-1112', input: BOM_SCOPE_INPUT_HELP, backup: ['bom_pieces', 'bom_line_fixes'] },
  // Puja 11-12-2026: a received lot's bars mapped to an order (first use: Angle 75x75x6 5000 × 84, R-PO-138 → OZ26D08-001).
  LOT_REMAP_1112: { label: LOT_REMAP_LABEL, files: [] as string[], run: runLotRemap1112, tag: 'lot-remap-1112', input: LOT_REMAP_INPUT_HELP, backup: ['rm_lot_allocations'] },
  // Rule 234 (Puja 11-12-2026): GALV sheet → ready galvanised stock, reuse plan for orders 26 / 29 (requests to Puja),
  // cutting order Rev 1 as a DRAFT daily plan dated 11-12-2026.
  GALV_REUSE_1112: {
    label: GALV_REUSE_LABEL,
    files: GALV_REUSE_FILES,
    run: runGalvReuse1112,
    tag: 'galv-reuse-1112',
    input: GALV_REUSE_INPUT_HELP,
    backup: ['cut_piece_stock', 'stock_allocations', 'approval_requests', 'exec_plan_log', 'rework_items', 'daily_plan', 'daily_plan_line', 'production_card', 'production_card_line', 'card_operation'],
  },
  // Rule 236 (Puja 11-12-2026): OZ26826-003 = 100 sets (all marks but M1 / M2 recorded supplied in order_mark_supply – no
  // dispatch), M1 / M2 short supply; OZ26D08-001 BOM = 33 sets. Needs migration 20261219120000_order_mark_supply.
  // Step 3 (box step3=release|withdraw): cutting jobs / draft card lines / store rows / lot bars released, pending
  // allocations withdrawn – every table it touches is copied (Undo restores from the copy).
  ORDER9_SPLIT_1112: {
    label: ORDER9_SPLIT_LABEL,
    files: [] as string[],
    run: runOrder9Split1112,
    tag: 'order9-split-1112',
    input: ORDER9_SPLIT_INPUT_HELP,
    backup: ['bom_pieces', 'order_po_lines', 'order_lines', 'orders', 'order_mark_supply', 'production_jobs', 'production_job_lines', 'production_card_line', 'production_card', 'card_operation', 'daily_plan_line', 'rm_store_stock', 'rm_lot_allocations', 'stock_allocations', 'approval_requests', 'exec_plan_log'],
  },
  // Rule 237 (Puja 11-12-2026): met from stock on ISSUED indents – pending Start-from-stock requests decided by rule,
  // pieces put on production planning (cutting jobs + cards, released only through the gates).
  MET_FROM_STOCK_1112: {
    label: MET_FROM_STOCK_LABEL,
    files: [] as string[],
    run: runMetFromStock1112,
    tag: 'met-from-stock-1112',
    backup: ['stock_allocations', 'approval_requests', 'rm_store_stock', 'cut_piece_stock', 'production_jobs', 'production_job_lines', 'daily_plan', 'daily_plan_line', 'production_card', 'production_card_line', 'card_operation', 'exec_plan_log'],
  },
  // Puja 11-12-2026 "populate indent against all open orders": DRAFT primary indent per open order without one, through
  // the RM Indent tab's Generate (stock first, already cut, never issued); refresh=yes regenerates untouched drafts.
  // part_validations: lines the indent auto-approve accepts after the Generate (as the button does).
  STOCK_ORIGIN_2112: { label: STOCK_ORIGIN_LABEL, files: [] as string[], run: runStockOrigin2112, tag: 'stock-origin', backup: ['stock_origin'] },
  CUT_PIECE_KEYS_2112: { label: CUT_PIECE_KEYS_LABEL, files: [] as string[], run: runCutPieceKeys2112, tag: 'cut-piece-keys', backup: ['cut_piece_stock'] },
  CUT_PIECE_HOLD_1612: { label: CUT_PIECE_HOLD_LABEL, files: [] as string[], run: runCutPieceHold1612, tag: 'cut-piece-hold', input: CUT_PIECE_HOLD_INPUT_HELP, backup: ['cut_piece_stock'] },
  RECEIPT_MOVE_1612: { label: RECEIPT_MOVE_LABEL, files: [] as string[], run: runReceiptMove1612, tag: 'receipt-move', input: RECEIPT_MOVE_INPUT_HELP, backup: ['rm_receipts', 'rm_receipt_lots', 'rm_lot_allocations'] },
  INDENT_REVISE_1612: { label: INDENT_REVISE_LABEL, files: [] as string[], run: runIndentRevise1612, tag: 'indent-revise', input: INDENT_REVISE_INPUT_HELP, backup: ['rm_indents', 'rm_indent_lines', 'rm_store_stock'] },
  INDENT_ALL_OPEN_1112: {
    label: INDENT_ALL_OPEN_LABEL,
    files: [] as string[],
    run: runIndentAllOpen1112,
    tag: 'indent-all-open-1112',
    input: INDENT_ALL_OPEN_INPUT_HELP,
    backup: ['rm_indents', 'rm_indent_lines', 'stock_allocations', 'approval_requests', 'part_validations'],
  },
  // Rule 245 (Puja 11-12-2026): Laser's Power BI "Project Purchase Execution Tracking" sheet loaded as-is (one snapshot per
  // file, never deleted but by this Undo), PO nos. mapped to app orders by rules – page Sales › Project purchase history (Laser).
  LASER_PURCHASE_HIST_1112: { label: LASER_PURCHASE_LABEL, files: LASER_PURCHASE_FILES, run: runLaserPurchaseHist1112, tag: 'laser-purchase-hist', input: LASER_PURCHASE_INPUT_HELP },
  // Rule 242 (Puja 11-12-2026): every BOM file in the app read (AI once per file hash, capped by limit=<n>) and attached
  // to its docket (order → docket, mail thread → order → docket, enquiry attachment → docket); no BOM = DRAFT BOM + draft
  // indent, ✓ Correct BOM = revision check only.
  BOM_FILES_READ_1112: { label: BOM_FILES_READ_LABEL, files: [] as string[], run: runBomFilesRead1112, tag: 'bom-files-read-1112', input: BOM_FILES_READ_INPUT_HELP, backup: BOM_FILES_READ_BACKUP },
  // Rule 247 (Puja 11-12-2026): part drawings (full production-stage detailing) per open order · mark + shop assembly +
  // GA reference per order, LCC R1 / R2 layout. step=0 scope report; step=3 dry run = PDFs in the run's files; apply =
  // Draft – for approval + one DRAWING_PACK approval request per order (Puja's Approve releases, older revs superseded).
  // drawing_files / generated_drawings: what Puja's release superseded comes back on Undo; production_card_line: card
  // lines re-linked by the release get their earlier sheet back.
  DRAWING_PACK_1112: {
    label: DRAWING_PACK_LABEL,
    files: [] as string[],
    run: runDrawingPack1112,
    tag: 'drawing-pack-1112',
    input: DRAWING_PACK_INPUT_HELP,
    backup: ['drawing_files', 'generated_drawings', 'approval_requests', 'production_card_line'],
  },
} as const;
export type JobKey = keyof typeof JOBS;
export const JOB_KEYS = Object.keys(JOBS) as JobKey[];

/** Tables an apply can change (copied before the run; Undo restores changed register lines from the copy). */
const BACKUP_TABLES = ['register_lines', 'register_planning_lots', 'production_entries', 'rm_indents', 'rm_indent_lines', 'cost_rates'];

async function withPg<T>(fn: (c: Client) => Promise<T>): Promise<T> {
  const c = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 10_000 });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end().catch(() => undefined);
  }
}

let ensured = false;
export async function ensureMaintTables() {
  if (ensured) return;
  await withPg((c) =>
    c.query(`
      CREATE TABLE IF NOT EXISTS app_maintenance_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now(), applied_by text, how text);
      CREATE TABLE IF NOT EXISTS app_maintenance_files (name text PRIMARY KEY, bytes bytea NOT NULL, size int NOT NULL, uploaded_at timestamptz NOT NULL DEFAULT now(), uploaded_by text);
      CREATE TABLE IF NOT EXISTS app_maintenance_runs (
        id serial PRIMARY KEY, job text NOT NULL, mode text NOT NULL, status text NOT NULL, run_user text, by_name text,
        started_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz, summary jsonb, error text, report bytea,
        backup_tables text[] NOT NULL DEFAULT '{}', undone_at timestamptz, undone_by text, undo_note text, params jsonb);
      -- Rule 247: files a run produces for review (drawing-pack PDFs of a dry run), downloaded from the Runs list.
      CREATE TABLE IF NOT EXISTS app_maintenance_run_files (run_id int NOT NULL, name text NOT NULL, bytes bytea NOT NULL, size int NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (run_id, name));`),
  );
  ensured = true;
}

async function log(user: AuthUser, field: string, oldValue: string | null, newValue: unknown) {
  await prisma.editLog.create({ data: { tableName: 'app_maintenance', recordId: 0, fieldName: field.slice(0, 100), oldValue, newValue: JSON.stringify(newValue).slice(0, 4000), userId: user.id, userName: user.name } });
}

// ------------------------------------------------------------------ migrations
export interface MigrationRow {
  name: string;
  state: 'APPLIED' | 'PENDING';
  how: string | null;
  at: string | null;
}

export async function listMigrations(): Promise<MigrationRow[]> {
  await ensureMaintTables();
  const dir = MIGRATIONS_DIR();
  const names = fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => n >= MAINT_FROM_MIGRATION && fs.existsSync(path.join(dir, n, 'migration.sql'))).sort() : [];
  return withPg(async (c) => {
    const mine = new Map((await c.query<{ name: string; applied_at: Date; how: string | null; applied_by: string | null }>('SELECT name, applied_at, how, applied_by FROM app_maintenance_migrations')).rows.map((r) => [r.name, r]));
    const prismaDone = new Set<string>(
      (await c.query<{ migration_name: string }>('SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL').catch(() => ({ rows: [] as { migration_name: string }[] }))).rows.map((r) => r.migration_name),
    );
    return names.map((name) => {
      const m = mine.get(name);
      if (m) return { name, state: 'APPLIED' as const, how: `${m.how ?? 'applied'} by ${m.applied_by ?? '–'}`, at: m.applied_at.toISOString() };
      if (prismaDone.has(name)) return { name, state: 'APPLIED' as const, how: 'prisma migrate', at: null };
      return { name, state: 'PENDING' as const, how: null, at: null };
    });
  });
}

/** Applies one migration in a transaction (all are additive, IF NOT EXISTS / ON CONFLICT – safe to repeat). */
export async function applyMigration(name: string, user: AuthUser): Promise<string> {
  await ensureMaintTables();
  if (!/^\d{14}_[a-z0-9_]+$/.test(name) || name < MAINT_FROM_MIGRATION) throw new UserError('Unknown migration.');
  const file = path.join(MIGRATIONS_DIR(), name, 'migration.sql');
  if (!fs.existsSync(file)) throw new UserError(`Migration file not found: ${name}`);
  const sqlText = fs.readFileSync(file, 'utf8');
  await withPg(async (c) => {
    await c.query('BEGIN');
    try {
      await c.query(sqlText);
      await c.query(`INSERT INTO app_maintenance_migrations (name, applied_by, how) VALUES ($1, $2, 'Maintenance page') ON CONFLICT (name) DO UPDATE SET applied_at = now(), applied_by = EXCLUDED.applied_by, how = EXCLUDED.how`, [name, user.name]);
      await c.query('COMMIT');
    } catch (e) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw new UserError(`Migration ${name} failed and was rolled back: ${(e as Error).message}`);
    }
  });
  await log(user, `migration ${name}`, null, { applied: name });
  return `Migration ${name} applied.`;
}

/**
 * Server start (Puja 16-12-2026 "maintenance ka process hi hata do"): pending migrations are applied in order by the app
 * itself – nobody presses a button. Stops at the first one that fails (rolled back, logged); the app still starts.
 */
export async function applyPendingMigrations(): Promise<string[]> {
  const by = { id: 0, username: 'system', name: 'system (app start)', role: 'Admin' } as AuthUser;
  const done: string[] = [];
  for (const m of await listMigrations()) {
    if (m.state !== 'PENDING') continue;
    try {
      await applyMigration(m.name, by);
      done.push(m.name);
    } catch (e) {
      console.error('[migrations]', (e as Error).message);
      await log(by, `migration ${m.name}`, null, { failed: (e as Error).message }).catch(() => undefined);
      break;
    }
  }
  return done;
}

/** Records a migration already applied by hand (nothing is run). */
export async function markMigrationApplied(name: string, user: AuthUser): Promise<string> {
  await ensureMaintTables();
  if (!/^\d{14}_[a-z0-9_]+$/.test(name)) throw new UserError('Unknown migration.');
  await withPg((c) => c.query(`INSERT INTO app_maintenance_migrations (name, applied_by, how) VALUES ($1, $2, 'marked as applied by hand') ON CONFLICT (name) DO NOTHING`, [name, user.name]));
  await log(user, `migration ${name}`, null, { markedApplied: name });
  return `${name} marked as applied.`;
}

// ------------------------------------------------------------------ input files
export const MAX_FILE_BYTES = 20 * 1024 * 1024;
export const ALL_FILES: string[] = [...new Set(JOB_KEYS.flatMap((k) => [...JOBS[k].files]))];

export async function saveMaintFile(uploaded: string, bytes: Buffer, user: AuthUser, slot?: string | null): Promise<string> {
  await ensureMaintTables();
  // The box next to a file saves under that name; the common box matches by letters / digits ("GI master (1).xlsx").
  const name = slot && ALL_FILES.includes(slot) ? slot : matchMaintFile(uploaded, ALL_FILES);
  if (!name) throw new UserError(`${uploaded}: not one of the expected files (${ALL_FILES.join(', ')}). Use the upload box next to the file.`);
  if (!bytes.length || bytes.length > MAX_FILE_BYTES) throw new UserError(`${name}: empty or larger than 20 MB.`);
  const stored = await offload(maintKey.file(name), bytes, mimeOf(name));
  await withPg((c) => c.query(`INSERT INTO app_maintenance_files (name, bytes, size, uploaded_by) VALUES ($1, $2, $3, $4) ON CONFLICT (name) DO UPDATE SET bytes = EXCLUDED.bytes, size = EXCLUDED.size, uploaded_at = now(), uploaded_by = EXCLUDED.uploaded_by`, [name, stored, bytes.length, user.name]));
  await log(user, `file ${name}`, null, { uploaded: name, bytes: bytes.length });
  return `${name} uploaded${name === uploaded ? '' : ` (from ${uploaded})`} (${Math.round(bytes.length / 1024)} KB).`;
}

export async function listMaintFiles(): Promise<{ name: string; size: number; at: string; by: string | null }[]> {
  await ensureMaintTables();
  return withPg(async (c) => (await c.query<{ name: string; size: number; uploaded_at: Date; uploaded_by: string | null }>('SELECT name, size, uploaded_at, uploaded_by FROM app_maintenance_files ORDER BY name')).rows.map((r) => ({ name: r.name, size: r.size, at: r.uploaded_at.toISOString(), by: r.uploaded_by })));
}

/** Files of a job; optional = any one of them is enough (the job reads what is there). */
async function loadFiles(names: readonly string[], optional = false): Promise<Record<string, Buffer>> {
  if (!names.length) return {};
  const rows = await withPg(async (c) => (await c.query<{ name: string; bytes: Buffer }>('SELECT name, bytes FROM app_maintenance_files WHERE name = ANY($1)', [names])).rows);
  const out: Record<string, Buffer> = {};
  for (const r of rows) {
    const b = await onload(maintKey.file(r.name), r.bytes);
    if (b) out[r.name] = b;
  }
  const missing = names.filter((n) => !out[n]);
  if (optional ? missing.length === names.length : missing.length) throw new UserError(`Upload first: ${missing.join(optional ? ' or ' : ', ')}`);
  return out;
}

// ------------------------------------------------------------------ runs
export interface RunRow {
  id: number;
  job: JobKey;
  mode: 'DRY' | 'APPLY';
  status: 'RUNNING' | 'OK' | 'FAILED';
  byName: string | null;
  startedAt: string;
  finishedAt: string | null;
  summary: Record<string, unknown>[] | null;
  error: string | null;
  hasReport: boolean;
  backupTables: string[];
  undoneAt: string | null;
  undoNote: string | null;
  /** Files the run stored for review (app_maintenance_run_files), by name. */
  files: string[];
}

/** The jobs take seconds to a few minutes: a run still RUNNING after this was cut off (app restart / deploy). */
const STALE_MIN = 30;

export async function listRuns(limit = 30): Promise<RunRow[]> {
  await ensureMaintTables();
  // A deploy restarts the app; a run cut off that way stayed RUNNING and greyed out every Dry run / Apply button
  // (user 06-12-2026 "dry run is not working"). Such runs are closed as FAILED – an apply can be undone from its copy.
  await withPg((c) =>
    c.query(
      `UPDATE app_maintenance_runs SET status = 'FAILED', finished_at = now(), error = 'Stopped: the app restarted (deploy) during the run – run it again' WHERE status = 'RUNNING' AND started_at < now() - make_interval(mins => $1)`,
      [STALE_MIN],
    ),
  );
  return withPg(async (c) => {
    const rows = (
      await c.query(
        `SELECT id, job, mode, status, by_name, started_at, finished_at, summary, error, report IS NOT NULL AS has_report, backup_tables, undone_at, undo_note FROM app_maintenance_runs ORDER BY id DESC LIMIT $1`,
        [limit],
      )
    ).rows;
    const files = new Map<number, string[]>(
      rows.length
        ? (await c.query<{ run_id: number; names: string[] }>('SELECT run_id, array_agg(name ORDER BY name) AS names FROM app_maintenance_run_files WHERE run_id = ANY($1::int[]) GROUP BY run_id', [rows.map((r) => r.id)])).rows.map((r) => [r.run_id, r.names])
        : [],
    );
    return rows.map((r) => ({
      id: r.id, job: r.job, mode: r.mode, status: r.status, byName: r.by_name, startedAt: r.started_at.toISOString(), finishedAt: r.finished_at?.toISOString() ?? null,
      summary: r.summary, error: r.error, hasReport: r.has_report, backupTables: r.backup_tables ?? [], undoneAt: r.undone_at?.toISOString() ?? null, undoNote: r.undo_note,
      files: files.get(r.id) ?? [],
    }));
  });
}

/** One file a run stored for review (Admin download). */
export async function runFile(id: number, name: string): Promise<{ name: string; bytes: Buffer } | null> {
  await ensureMaintTables();
  const r = await withPg(async (c) => (await c.query<{ name: string; bytes: Buffer }>('SELECT name, bytes FROM app_maintenance_run_files WHERE run_id = $1 AND name = $2', [id, name])).rows[0]);
  const bytes = r ? await onload(maintKey.run(id, r.name), r.bytes) : null;
  return r && bytes ? { name: r.name, bytes } : null;
}

export async function runReport(id: number): Promise<{ name: string; bytes: Buffer } | null> {
  await ensureMaintTables();
  const r = await withPg(async (c) => (await c.query<{ job: string; mode: string; started_at: Date; report: Buffer | null }>('SELECT job, mode, started_at, report FROM app_maintenance_runs WHERE id = $1', [id])).rows[0]);
  if (!r || r.report === null) return null;
  const bytes = await onload(maintKey.report(id), r.report);
  if (!bytes) return null;
  return { name: `maintenance-${id}-${r.job.toLowerCase()}-${r.mode.toLowerCase()}-${r.started_at.toISOString().slice(0, 10)}.xlsx`, bytes };
}

/** Starts a job in the background (one at a time); the page shows its status. Apply copies the tables first. */
export async function startJob(job: JobKey, mode: 'DRY' | 'APPLY', user: AuthUser, from?: string | null, inputText?: string | null): Promise<string> {
  await ensureMaintTables();
  const def = JOBS[job];
  if (!def) throw new UserError('Unknown job.');
  // One optional input box per job that declares `input` (its format text): JSON when it starts with "{", else
  // key=value; … – checked here so a typing mistake is shown before the run starts; raw text + parsed value saved.
  const hasInput = !!(def as { input?: string }).input;
  const raw = hasInput ? String(inputText ?? '').trim() || null : null;
  const parsed = parseJobInput(raw);
  if (parsed.error) throw new UserError(parsed.error);
  const input = parsed.value;
  const files = await loadFiles(def.files, (def as { optional?: boolean }).optional === true);
  const id = await withPg(async (c) => {
    const busy = (await c.query(`SELECT id FROM app_maintenance_runs WHERE status = 'RUNNING' AND started_at > now() - make_interval(mins => ${STALE_MIN})`)).rows[0];
    if (busy) throw new UserError(`Run #${busy.id} is still running – wait for it to finish.`);
    return (await c.query<{ id: number }>(`INSERT INTO app_maintenance_runs (job, mode, status, by_name, params) VALUES ($1, $2, 'RUNNING', $3, $4) RETURNING id`, [job, mode, user.name, { from: from ?? null, input, inputText: raw }])).rows[0].id;
  });
  const runUser = mode === 'APPLY' ? { id: user.id, name: `system:maint#${id} ${def.tag} (${user.name})` } : null;
  await log(user, `run #${id} ${job} ${mode}`, null, { job, mode });
  void (async () => {
    try {
      const backups: string[] = [];
      if (mode === 'APPLY') {
        await withPg(async (c) => {
          await c.query('UPDATE app_maintenance_runs SET run_user = $2 WHERE id = $1', [id, runUser!.name]);
          const extra = ((def as { backup?: readonly string[] }).backup ?? []).filter((t) => /^[a-z_]+$/.test(t));
          const present = (await c.query<{ t: string }>(`SELECT unnest($1::text[]) AS t`, [extra])).rows.map((x) => x.t);
          const exists = present.length ? (await c.query<{ n: string }>(`SELECT relname AS n FROM pg_class WHERE relkind = 'r' AND relname = ANY($1)`, [present])).rows.map((x) => x.n) : [];
          for (const t of [...new Set([...BACKUP_TABLES, ...exists])]) {
            const bk = `bk_maint${id}_${t}`;
            await c.query(`CREATE TABLE IF NOT EXISTS ${bk} AS SELECT * FROM ${t}`);
            backups.push(bk);
          }
          await c.query('UPDATE app_maintenance_runs SET backup_tables = $2 WHERE id = $1', [id, backups]);
        });
      }
      const saveFile = async (name: string, bytes: Buffer) => {
        const n = name.replace(/[^\w.\-() ]+/g, '_').slice(0, 180);
        const stored = await offload(maintKey.run(id, n), bytes, mimeOf(n));
        await withPg((c) => c.query(`INSERT INTO app_maintenance_run_files (run_id, name, bytes, size) VALUES ($1, $2, $3, $4) ON CONFLICT (run_id, name) DO UPDATE SET bytes = EXCLUDED.bytes, size = EXCLUDED.size, created_at = now()`, [id, n, stored, bytes.length]));
      };
      const ctx: JobCtx = { apply: mode === 'APPLY', user: runUser, files, from: from ?? undefined, input, inputText: raw ?? undefined, runId: id, saveFile };
      const report: JobReport = await def.run(ctx);
      const rep = await offload(maintKey.report(id), reportBuffer(report), XLSX);
      await withPg((c) => c.query(`UPDATE app_maintenance_runs SET status = 'OK', finished_at = now(), summary = $2, report = $3 WHERE id = $1`, [id, JSON.stringify(report.Summary ?? []), rep]));
    } catch (e) {
      console.error(`[maintenance] run #${id} failed:`, e);
      await withPg((c) => c.query(`UPDATE app_maintenance_runs SET status = 'FAILED', finished_at = now(), error = $2 WHERE id = $1`, [id, String((e as Error)?.message ?? e).slice(0, 4000)])).catch(() => undefined);
    }
  })();
  return `Run #${id} started (${def.label}, ${mode === 'APPLY' ? 'APPLY' : 'dry run'}). Refresh to see the result.`;
}

/**
 * Rule 216 undo (PER_MARK_DRAWINGS_1012, PART_DRAWINGS_1012): the validations the run made on its per-mark sheets go;
 * BOM-line checks (part_validations drawing refs) and task texts it changed come back from the run's copy (ids from
 * its edit-logs).
 */
async function undoPerMarkRows(c: Client, runUser: string, bk: (t: string) => string | undefined): Promise<string> {
  const logged = async (t: string, field: string) =>
    (await c.query<{ id: number }>(`SELECT DISTINCT record_id AS id FROM "edit-logs" WHERE table_name = $1 AND user_name = $2 AND field_name = $3 AND old_value IS DISTINCT FROM 'NONE (New Record)'`, [t, runUser, field])).rows.map((x) => x.id);
  const dv = await c.query('DELETE FROM drawing_validations WHERE created_by_name = $1', [runUser]);
  const bpv = bk('part_validations');
  const pids = await logged('part_validations', 'drawing_refs');
  const pv = bpv && pids.length ? ((await c.query(`UPDATE part_validations x SET drawing_refs = b.drawing_refs FROM ${bpv} b WHERE x.id = b.id AND x.id = ANY($1::int[])`, [pids])).rowCount ?? 0) : 0;
  const bt = bk('admin_tasks');
  const tids = await logged('admin_tasks', 'details');
  const tr = bt && tids.length ? ((await c.query(`UPDATE admin_tasks x SET details = b.details FROM ${bt} b WHERE x.id = b.id AND x.id = ANY($1::int[])`, [tids])).rowCount ?? 0) : 0;
  return `${dv.rowCount ?? 0} validation(s) of the run deleted, ${pv} BOM-line check(s) back to their drawing refs, ${tr} task text(s) restored`;
}

/** Drawing files the run superseded (field status logged by the run user) get status / superseded-by back from its copy. */
async function undoSupersededSheets(c: Client, runUser: string, bk: (t: string) => string | undefined): Promise<number> {
  const bdf = bk('drawing_files');
  if (!bdf) return 0;
  const ids = (await c.query<{ id: number }>(`SELECT DISTINCT record_id AS id FROM "edit-logs" WHERE table_name = 'drawing_files' AND field_name = 'status' AND user_name = $1`, [runUser])).rows.map((x) => x.id);
  if (!ids.length) return 0;
  return (await c.query(`UPDATE drawing_files x SET status = b.status, superseded_by_id = b.superseded_by_id FROM ${bdf} b WHERE x.id = b.id AND x.id = ANY($1::int[])`, [ids])).rowCount ?? 0;
}

/** Undo of an apply run: rows made by the run are deleted, register lines it completed are restored from its copy. */
export async function undoRun(id: number, user: AuthUser): Promise<string> {
  await ensureMaintTables();
  const note = await withPg(async (c) => {
    const r = (await c.query(`SELECT job, mode, status, run_user, started_at, backup_tables, undone_at FROM app_maintenance_runs WHERE id = $1`, [id])).rows[0];
    if (!r) throw new UserError('Run not found.');
    if (r.mode !== 'APPLY') throw new UserError('Only an apply run can be undone.');
    if (r.status === 'RUNNING') throw new UserError('The run is still running.');
    if (r.undone_at) throw new UserError('This run was already undone.');
    if (!r.run_user) throw new UserError('The run made no changes (it failed before starting).');
    const bk = (t: string) => (r.backup_tables as string[]).find((x) => x === `bk_maint${id}_${t}`);
    const done: string[] = [];
    // LCC plates from stock: auto-approved bars back to free and the run's plans / cards deleted go through the app
    // first (same path as Puja's "not OK"); the rest below in the transaction.
    if (r.job === 'LCC_PLATES_STOCK_0912') done.push(...(await undoLccPlatesStock(r.run_user, user)));
    // Stock first (STOCK_FIRST_1012): plan reductions reversed from edit_logs, pending requests of the run deleted (app code).
    if (r.job === 'STOCK_FIRST_1012') done.push(...(await undoStockFirst(r.run_user, user)));
    // Met from stock (rule 237): the run's draft met-from-stock plans discarded (allocations: Puja's review per request).
    if (r.job === 'MET_FROM_STOCK_1112') done.push(...(await undoMetFromStock1112(r.run_user, user)));
    await c.query('BEGIN');
    try {
      const cr = await c.query('DELETE FROM cost_rates WHERE created_by_name = $1', [r.run_user]);
      if (cr.rowCount) done.push(`${cr.rowCount} Costing Master rows deleted`);
      const wd = await c.query('UPDATE cost_rates SET withdrawn_at = NULL, withdrawn_reason = NULL, withdrawn_by_name = NULL WHERE withdrawn_by_name = $1', [r.run_user]);
      if (wd.rowCount) done.push(`${wd.rowCount} withdrawn rates restored`);
      // GI master contract lines (GALV_MASTERS) and job-work legacy records + their auto links (JW_LEGACY).
      const vrc = await c.query('DELETE FROM vendor_rate_contracts WHERE created_by_name = $1', [r.run_user]);
      if (vrc.rowCount) done.push(`${vrc.rowCount} GI contract lines deleted`);
      if (r.job === 'JW_LEGACY') {
        const fx = await c.query("DELETE FROM fix_records WHERE list_key = 'jwbill' AND strpos(fixed_by_name, $1) > 0", [r.run_user]);
        const jm = await c.query('DELETE FROM jw_legacy_moves WHERE created_by_name = $1', [r.run_user]);
        done.push(`${jm.rowCount} legacy job-work movements and ${fx.rowCount} auto links deleted`);
      }
      if (r.job === 'KANTA_LEGACY') {
        const kl = await c.query('DELETE FROM kanta_legacy_lines WHERE created_by_name = $1', [r.run_user]);
        done.push(`${kl.rowCount} kanta slip lines deleted`);
      }
      if (r.job === 'PURCHASE_ORDER_MAP') {
        const pm = await c.query('DELETE FROM purchase_order_map WHERE created_by_name = $1', [r.run_user]);
        done.push(`${pm.rowCount} purchase → order map rows deleted`);
      }
      if (r.job === 'LEGACY_ORDER_SHEETS') {
        const a = await c.query("DELETE FROM order_ref_aliases WHERE source = 'LEGACY_BOOKING_SHEET' AND set_by_name = $1", [r.run_user]);
        const h = await c.query('DELETE FROM lg_old_order_history WHERE created_by_name = $1', [r.run_user]);
        done.push(`${a.rowCount} SO-no. order refs and ${h.rowCount} old order history rows deleted`);
      }
      if (r.job === 'LEGACY_DAILY_OPS') {
        const d = await c.query('DELETE FROM lg_daily_operation WHERE created_by_name = $1', [r.run_user]);
        done.push(`${d.rowCount} legacy daily operation rows deleted`);
      }
      if (r.job === 'GATE_INWARD') {
        const g = await c.query('DELETE FROM gate_inward_lines WHERE created_by_name = $1', [r.run_user]);
        done.push(`${g.rowCount} gate inward rows deleted`);
      }
      if (r.job === 'CONTRACTOR_MASTER') {
        const vr = await c.query('DELETE FROM vendor_rate_contracts WHERE created_by_name = $1', [r.run_user]);
        const cw = await c.query('DELETE FROM contractor_workers WHERE created_by_name = $1', [r.run_user]);
        done.push(`${vr.rowCount} contractor rates and ${cw.rowCount} workers deleted (parties kept)`);
      }
      if (r.job === 'CONTRACTOR_BILLS') {
        const cb = await c.query('DELETE FROM contractor_bill_docs WHERE created_by_name = $1', [r.run_user]);
        done.push(`${cb.rowCount} contractor bills (and their statement lines) deleted`);
      }
      if (r.job === 'ZINC_LEGACY') {
        const zl = await c.query('DELETE FROM zinc_legacy_lines WHERE created_by_name = $1', [r.run_user]);
        done.push(`${zl.rowCount} old zinc lines deleted`);
      }
      // BOM backfill: cycle entries, indent-line POs set by the cycle, register lines linked to the run's pieces (order /
      // piece / flags back from the copy), then the run's BOM uploads (pieces go with them). Indents go below.
      if (r.job === 'BOM_BACKFILL_0612') {
        if ((await c.query("SELECT to_regclass('legacy_cycle_entries') AS t")).rows[0]?.t) {
          // Open entries the run extended (rule 243, edit_logs field EXTENDED) get their values back from the run's copy.
          const bce = bk('legacy_cycle_entries');
          if (bce) {
            const ext = await c.query(
              `UPDATE legacy_cycle_entries x SET po_ref = b.po_ref, supplier = b.supplier, tl_purchase_ids = b.tl_purchase_ids, received_kg = b.received_kg, assigned_kg = b.assigned_kg, sold_kg = b.sold_kg,
                 tl_sales_ids = b.tl_sales_ids, po_status = b.po_status, status = b.status, candidates = b.candidates, note = b.note
               FROM ${bce} b WHERE x.id = b.id AND x.id IN (SELECT record_id FROM "edit-logs" WHERE table_name = 'legacy_cycle_entries' AND field_name = 'EXTENDED' AND user_name = $1)`,
              [r.run_user],
            );
            if (ext.rowCount) done.push(`${ext.rowCount} extended legacy cycle entries restored`);
          }
          const ce = await c.query('DELETE FROM legacy_cycle_entries WHERE created_by_name = $1', [r.run_user]);
          done.push(`${ce.rowCount} legacy cycle entries deleted`);
        }
        const bil = bk('rm_indent_lines');
        if (bil) {
          const po = await c.query(
            `UPDATE rm_indent_lines x SET ordered_to_kind = b.ordered_to_kind, ordered_to_name = b.ordered_to_name, order_ref = b.order_ref, order_rate = b.order_rate, order_date = b.order_date, order_note = b.order_note, ordered_by_name = b.ordered_by_name FROM ${bil} b WHERE x.id = b.id AND x.ordered_by_name = 'Legacy cycle (Tally purchase)' AND x.ordered_by_name IS DISTINCT FROM b.ordered_by_name`,
          );
          done.push(`${po.rowCount} indent-line POs restored`);
        }
        const ups = (await c.query<{ id: number }>('SELECT id FROM bom_uploads WHERE uploaded_by_name = $1', [r.run_user])).rows.map((x) => x.id);
        const blr = bk('register_lines');
        if (blr && ups.length) {
          const rl = await c.query(
            `UPDATE register_lines x SET order_id = b.order_id, bom_piece_id = b.bom_piece_id, flags = b.flags FROM ${blr} b WHERE x.id = b.id AND x.bom_piece_id IN (SELECT id FROM bom_pieces WHERE upload_id = ANY($1::int[]))`,
            [ups],
          );
          done.push(`${rl.rowCount} register lines restored (order / BOM piece / flags)`);
        }
        if (ups.length) {
          const du = await c.query('DELETE FROM bom_uploads WHERE id = ANY($1::int[])', [ups]);
          done.push(`${du.rowCount} BOM uploads (with their pieces) deleted`);
        }
      }
      // Hinge parts (HINGE_PARTS_OZ26826): the run's Rev 3 BOM uploads go (pieces with them, carried line validations
      // too) – Rev 2 is the latest BOM again. The generated part-drawing sheet stays on file (marks no longer on the BOM).
      if (r.job === 'HINGE_PARTS_OZ26826') {
        const ups = (await c.query<{ id: number }>('SELECT id FROM bom_uploads WHERE uploaded_by_name = $1', [r.run_user])).rows.map((x) => x.id);
        if (ups.length) {
          const pv = await c.query('DELETE FROM part_validations WHERE bom_upload_id = ANY($1::int[])', [ups]);
          const du = await c.query('DELETE FROM bom_uploads WHERE id = ANY($1::int[])', [ups]);
          done.push(`${du.rowCount} BOM Rev 3 upload(s) (with their pieces) and ${pv.rowCount} carried line validation(s) deleted`);
        }
      }
      // Order 29 drawings (ORDER29_DRAWINGS_0912): linked drawing rows / library row go; BOM lines, section master rows
      // and items it changed come back from the run's copy (ids from its edit-logs).
      if (r.job === 'ORDER29_DRAWINGS_0912') {
        const ids = async (t: string) => (await c.query<{ id: number }>(`SELECT DISTINCT record_id AS id FROM "edit-logs" WHERE table_name = $1 AND user_name = $2 AND old_value IS DISTINCT FROM 'NONE (New Record)'`, [t, r.run_user])).rows.map((x) => x.id);
        const df = await c.query('DELETE FROM drawing_files WHERE uploaded_by_name = $1', [r.run_user]);
        const ad = await c.query('DELETE FROM approved_drawings WHERE created_by_name = $1', [r.run_user]);
        const sn = await c.query('DELETE FROM section_master WHERE source = $1', [r.run_user]);
        let bp = 0;
        let sm = 0;
        let im = 0;
        const bbp = bk('bom_pieces');
        const pids = await ids('bom_pieces');
        if (bbp && pids.length) bp = (await c.query(`UPDATE bom_pieces x SET raw = b.raw, kg_per_m = b.kg_per_m, unit_wt_kg = b.unit_wt_kg, total_wt_kg = b.total_wt_kg FROM ${bbp} b WHERE x.id = b.id AND x.id = ANY($1::int[])`, [pids])).rowCount ?? 0;
        const bsm = bk('section_master');
        const sids = await ids('section_master');
        if (bsm && sids.length) sm = (await c.query(`UPDATE section_master x SET kg_per_m = b.kg_per_m, std_basis = b.std_basis, kg_locked = b.kg_locked, updated_at = now() FROM ${bsm} b WHERE x.id = b.id AND x.id = ANY($1::int[])`, [sids])).rowCount ?? 0;
        const bim = bk('item_master');
        const iids = await ids('item_master');
        if (bim && iids.length) im = (await c.query(`UPDATE item_master x SET status = b.status, section_key = b.section_key, confirmed_by = b.confirmed_by, confirmed_at = b.confirmed_at, updated_at = now() FROM ${bim} b WHERE x.id = b.id AND x.id = ANY($1::int[])`, [iids])).rowCount ?? 0;
        done.push(`${df.rowCount} linked drawing row(s) and ${ad.rowCount} library row(s) deleted; ${bp} BOM line(s), ${sm + (sn.rowCount ?? 0)} section master row(s) (${sn.rowCount} added deleted) and ${im} item(s) restored (BOM issue flags refresh on the next re-check / Correct BOM)`);
      }
      // Approved drawings (APPROVED_DRG_1012): the run's open tasks, added library rows, drawing files and mail documents
      // go; drawing files / library rows / BOM lines it changed come back from the run's copy (ids from its edit-logs;
      // rows written through a login-style helper carry "<run user> (maintenance)").
      if (r.job === 'APPROVED_DRG_1012') {
        const changed = async (t: string) =>
          (await c.query<{ id: number }>(`SELECT DISTINCT record_id AS id FROM "edit-logs" WHERE table_name = $1 AND (user_name = $2 OR user_name LIKE $2 || ' (%') AND old_value IS DISTINCT FROM 'NONE (New Record)'`, [t, r.run_user])).rows.map((x) => x.id);
        const tk = await c.query('DELETE FROM admin_tasks WHERE created_by_name = $1 AND status = $2 AND source = $3', [r.run_user, 'OPEN', APPROVED_DRG_TASK_SOURCE]);
        let bp = 0;
        let df = 0;
        let ad = 0;
        const bbp = bk('bom_pieces');
        const pids = await changed('bom_pieces');
        if (bbp && pids.length) bp = (await c.query(`UPDATE bom_pieces x SET raw = b.raw FROM ${bbp} b WHERE x.id = b.id AND x.id = ANY($1::int[])`, [pids])).rowCount ?? 0;
        const bdf = bk('drawing_files');
        const fids = await changed('drawing_files');
        if (bdf && fids.length)
          df = (await c.query(`UPDATE drawing_files x SET kind = b.kind, drawing_no = b.drawing_no, revision = b.revision, sheet = b.sheet, status = b.status, superseded_by_id = b.superseded_by_id, meta = b.meta FROM ${bdf} b WHERE x.id = b.id AND x.id = ANY($1::int[])`, [fids])).rowCount ?? 0;
        const bad = bk('approved_drawings');
        const aids = await changed('approved_drawings');
        if (bad && aids.length) ad = (await c.query(`UPDATE approved_drawings x SET status = b.status, approval_letter_no = b.approval_letter_no, approval_date = b.approval_date FROM ${bad} b WHERE x.id = b.id AND x.id = ANY($1::int[])`, [aids])).rowCount ?? 0;
        const nf = await c.query('DELETE FROM drawing_files WHERE uploaded_by_name = $1', [r.run_user]);
        const nl = await c.query('DELETE FROM approved_drawings WHERE created_by_name = $1', [r.run_user]);
        const nd = await c.query('DELETE FROM order_documents WHERE uploaded_by_name = $1', [r.run_user]);
        done.push(`${tk.rowCount} open task(s), ${nl.rowCount} library row(s), ${nf.rowCount} drawing file row(s) and ${nd.rowCount} mail document(s) of the run deleted; ${bp} BOM line(s), ${df} drawing file(s) and ${ad} library row(s) restored (AI review records of the run stay in the Fix list)`);
      }
      // Part drawings (PART_DRAWINGS_1012): drawing files the run made go (part-drawing sheets, assembly drawings + their
      // compressed copies; a row they superseded is CURRENT again from the run's copy); BOM line assembly prefix / part
      // no. / supply hold set by the assembly step come back from the copy; the run's open validation tasks go. The PDFs
      // stay in S3 (unlinked); validations made on the deleted sheets stay (audit).
      if (r.job === 'PART_DRAWINGS_1012') {
        const made = (await c.query<{ id: number }>("SELECT id FROM drawing_files WHERE uploaded_by_name = $1 AND source = 'GENERATED' AND kind IN ('PRODUCTION', 'ASSEMBLY', 'ASSEMBLY_LITE')", [r.run_user])).rows.map((x) => x.id);
        const bdf = bk('drawing_files');
        let back = 0;
        if (bdf && made.length)
          back = (await c.query(`UPDATE drawing_files x SET status = b.status, superseded_by_id = b.superseded_by_id FROM ${bdf} b WHERE x.id = b.id AND x.superseded_by_id = ANY($1::int[])`, [made])).rowCount ?? 0;
        const df = made.length ? await c.query('DELETE FROM drawing_files WHERE id = ANY($1::int[])', [made]) : { rowCount: 0 };
        const bbp = bk('bom_pieces');
        const pids = (await c.query<{ id: number }>(`SELECT DISTINCT record_id AS id FROM "edit-logs" WHERE table_name = 'bom_pieces' AND strpos(user_name, $1) = 1`, [r.run_user])).rows.map((x) => x.id);
        const bp = bbp && pids.length ? ((await c.query(`UPDATE bom_pieces x SET assembly_prefix = b.assembly_prefix, part_no = b.part_no, supply_hold = b.supply_hold, supply_hold_reason = b.supply_hold_reason FROM ${bbp} b WHERE x.id = b.id AND x.id = ANY($1::int[])`, [pids])).rowCount ?? 0) : 0;
        const tk = await c.query("DELETE FROM admin_tasks WHERE created_by_name = $1 AND status = 'OPEN' AND source = 'PART_DRAWING_VALIDATE'", [r.run_user]);
        done.push(`${df.rowCount} generated drawing file(s) deleted (${back} superseded row(s) current again), ${bp} BOM line(s) back to their assembly prefix / part no. / supply hold, ${tk.rowCount} open validation task(s) deleted (closed ones kept)`);
        // Rule 216: validations of the run's per-mark sheets, BOM-line checks moved to them, task lines added.
        done.push(await undoPerMarkRows(c, r.run_user, bk));
      }
      // Assembly drawing annexure (ASSEMBLY_ANNEX_1012, rule 217): the ADs the run made go (drawn / parts-list / AD-00 and
      // compressed copies; rows they superseded are CURRENT again from the run's copy, their register entries get their
      // status back); BOM line assembly prefix / part no. set by the run come back; the run's open AD tasks go, task texts
      // it refreshed come back. PDFs stay in S3 (unlinked).
      // Not-mapped auto-map (MAP_UNMAPPED_1012, rule 219): BOM lines it mapped get their raw back from the run's copy (ids
      // from its edit-logs).
      if (r.job === 'MAP_UNMAPPED_1012') {
        const bbp = bk('bom_pieces');
        const pids = (await c.query<{ id: number }>(`SELECT DISTINCT record_id AS id FROM "edit-logs" WHERE table_name = 'bom_pieces' AND field_name = 'raw.approvedDrawingNo' AND user_name = $1`, [r.run_user])).rows.map((x) => x.id);
        const bp = bbp && pids.length ? ((await c.query(`UPDATE bom_pieces x SET raw = b.raw FROM ${bbp} b WHERE x.id = b.id AND x.id = ANY($1::int[])`, [pids])).rowCount ?? 0) : 0;
        done.push(`${bp} BOM line(s) back to their drawing no. (auto-map undone)`);
      }
      if (r.job === 'ASSEMBLY_ANNEX_1012') {
        const made =(await c.query<{ id: number }>("SELECT id FROM drawing_files WHERE uploaded_by_name = $1 AND source = 'GENERATED' AND kind IN ('ASSEMBLY', 'ASSEMBLY_LITE')", [r.run_user])).rows.map((x) => x.id);
        const bdf = bk('drawing_files');
        let back = 0;
        if (bdf) {
          // Superseded by a new row of the run, or withdrawn by the run (status changed, logged by the run user).
          const withdrawn = (await c.query<{ id: number }>(`SELECT DISTINCT record_id AS id FROM "edit-logs" WHERE table_name = 'drawing_files' AND field_name = 'status' AND strpos(user_name, $1) = 1`, [r.run_user])).rows.map((x) => x.id);
          back = (await c.query(`UPDATE drawing_files x SET status = b.status, superseded_by_id = b.superseded_by_id FROM ${bdf} b WHERE x.id = b.id AND (x.superseded_by_id = ANY($1::int[]) OR x.id = ANY($2::int[]))`, [made, withdrawn])).rowCount ?? 0;
        }
        const bar = bk('approval_register');
        const rids = (await c.query<{ id: number }>(`SELECT DISTINCT record_id AS id FROM "edit-logs" WHERE table_name = 'approval_register' AND field_name = 'status' AND strpos(user_name, $1) = 1`, [r.run_user])).rows.map((x) => x.id);
        const ar = bar && rids.length ? ((await c.query(`UPDATE approval_register x SET status = b.status, superseded_by_id = b.superseded_by_id FROM ${bar} b WHERE x.id = b.id AND x.id = ANY($1::int[])`, [rids])).rowCount ?? 0) : 0;
        const df = made.length ? await c.query('DELETE FROM drawing_files WHERE id = ANY($1::int[])', [made]) : { rowCount: 0 };
        const bbp = bk('bom_pieces');
        const pids = (await c.query<{ id: number }>(`SELECT DISTINCT record_id AS id FROM "edit-logs" WHERE table_name = 'bom_pieces' AND strpos(user_name, $1) = 1`, [r.run_user])).rows.map((x) => x.id);
        const bp = bbp && pids.length ? ((await c.query(`UPDATE bom_pieces x SET assembly_prefix = b.assembly_prefix, part_no = b.part_no, supply_hold = b.supply_hold, supply_hold_reason = b.supply_hold_reason FROM ${bbp} b WHERE x.id = b.id AND x.id = ANY($1::int[])`, [pids])).rowCount ?? 0) : 0;
        const tk = await c.query("DELETE FROM admin_tasks WHERE created_by_name = $1 AND status = 'OPEN' AND source = 'ASSEMBLY_DRAWING_VALIDATE'", [r.run_user]);
        const bt = bk('admin_tasks');
        const tids = (await c.query<{ id: number }>(`SELECT DISTINCT record_id AS id FROM "edit-logs" WHERE table_name = 'admin_tasks' AND field_name = 'details' AND strpos(user_name, $1) = 1`, [r.run_user])).rows.map((x) => x.id);
        const tr = bt && tids.length ? ((await c.query(`UPDATE admin_tasks x SET title = b.title, details = b.details FROM ${bt} b WHERE x.id = b.id AND x.id = ANY($1::int[])`, [tids])).rowCount ?? 0) : 0;
        done.push(`${df.rowCount} assembly drawing file(s) of the run deleted (${back} earlier revision(s) current again, ${ar} register entr(ies) back to their status), ${bp} BOM line(s) back to their assembly prefix / part no., ${tk.rowCount} open task(s) deleted, ${tr} task text(s) restored`);
      }
      // Per-mark sheets (PER_MARK_DRAWINGS_1012, rule 216): the run's sheets and their validations go; BOM-line checks
      // get their drawing refs back, the run's open task goes or the task text it extended comes back. The combined
      // drawing and its validations were never changed. PDFs stay in S3 (unlinked).
      if (r.job === 'PER_MARK_DRAWINGS_1012') {
        const tk = await c.query("DELETE FROM admin_tasks WHERE created_by_name = $1 AND status = 'OPEN' AND source = 'PART_DRAWING_VALIDATE'", [r.run_user]);
        const rest = await undoPerMarkRows(c, r.run_user, bk);
        // HOLES_CAPTURE_1012 re-makes of the run: the per-mark sheets they superseded are current again.
        const back = await undoSupersededSheets(c, r.run_user, bk);
        const df = await c.query("DELETE FROM drawing_files WHERE uploaded_by_name = $1 AND source = 'GENERATED' AND kind = 'PRODUCTION'", [r.run_user]);
        done.push(`${df.rowCount} per-mark sheet(s) deleted (${back} superseded sheet(s) current again); ${rest}; ${tk.rowCount} task(s) of the run deleted`);
      }
      // Holes from the approved sheets (HOLES_CAPTURE_1012): the features the run captured go (library-row feature rows,
      // the client files' meta.sheetFeatures back from the copy), the re-made sheets and their validations go, the
      // sheets they superseded are current again, the run's task goes or the task text it extended comes back. The AI
      // readings stay cached (drawing_ai_extracts) and the PDFs stay in S3 (unlinked).
      if (r.job === 'HOLES_CAPTURE_1012' || r.job === 'LANARSY_L50_HOLES_1812') {
        const fe = await c.query('DELETE FROM drawing_features WHERE strpos(created_by_name, $1) = 1', [r.run_user]);
        const bdf = bk('drawing_files');
        const mids = (await c.query<{ id: number }>(`SELECT DISTINCT record_id AS id FROM "edit-logs" WHERE table_name = 'drawing_files' AND field_name = 'meta.sheetFeatures' AND user_name = $1`, [r.run_user])).rows.map((x) => x.id);
        const mt = bdf && mids.length ? ((await c.query(`UPDATE drawing_files x SET meta = b.meta FROM ${bdf} b WHERE x.id = b.id AND x.id = ANY($1::int[])`, [mids])).rowCount ?? 0) : 0;
        const tk = await c.query("DELETE FROM admin_tasks WHERE created_by_name = $1 AND status = 'OPEN' AND source = 'PART_DRAWING_VALIDATE'", [r.run_user]);
        const rest = await undoPerMarkRows(c, r.run_user, bk);
        const back = await undoSupersededSheets(c, r.run_user, bk);
        const df = await c.query("DELETE FROM drawing_files WHERE uploaded_by_name = $1 AND source = 'GENERATED' AND kind = 'PRODUCTION'", [r.run_user]);
        done.push(`${fe.rowCount} feature row(s) and the captured features of ${mt} approved file(s) removed; ${df.rowCount} re-made sheet(s) deleted (${back} superseded sheet(s) current again); ${rest}; ${tk.rowCount} task(s) of the run deleted`);
      }
      // Part drawing copies (PART_DRG_COPY_1012): drawing files / generated drawings / validations the run superseded
      // come back from its copy (ids from its edit-logs), then its validations, feature rows and copied drawing files go;
      // BOM lines it linked to the approved drawing get their raw back; its task goes, or the task text it extended
      // comes back. The copies' PDFs stay in S3 (unlinked).
      if (r.job === 'PART_DRG_COPY_1012') {
        const logged = async (t: string, field?: string) =>
          (await c.query<{ id: number }>(`SELECT DISTINCT record_id AS id FROM "edit-logs" WHERE table_name = $1 AND user_name = $2 AND ($3::text IS NULL OR field_name = $3) AND old_value IS DISTINCT FROM 'NONE (New Record)'`, [t, r.run_user, field ?? null])).rows.map((x) => x.id);
        const made = (await c.query<{ id: number }>("SELECT id FROM drawing_files WHERE uploaded_by_name = $1 AND source = 'GENERATED' AND kind = 'PRODUCTION'", [r.run_user])).rows.map((x) => x.id);
        let back = 0;
        const bdf = bk('drawing_files');
        const fids = await logged('drawing_files', 'status');
        if (bdf && fids.length) back += (await c.query(`UPDATE drawing_files x SET status = b.status, superseded_by_id = b.superseded_by_id FROM ${bdf} b WHERE x.id = b.id AND x.id = ANY($1::int[])`, [fids])).rowCount ?? 0;
        const bgd = bk('generated_drawings');
        const gids = await logged('generated_drawings', 'status');
        if (bgd && gids.length) back += (await c.query(`UPDATE generated_drawings x SET status = b.status, superseded_at = b.superseded_at FROM ${bgd} b WHERE x.id = b.id AND x.id = ANY($1::int[])`, [gids])).rowCount ?? 0;
        const dv = await c.query('DELETE FROM drawing_validations WHERE created_by_name = $1', [r.run_user]);
        const bdv = bk('drawing_validations');
        const vids = await logged('drawing_validations', 'status');
        if (bdv && vids.length) back += (await c.query(`UPDATE drawing_validations x SET status = b.status, updated_at = now() FROM ${bdv} b WHERE x.id = b.id AND x.id = ANY($1::int[])`, [vids])).rowCount ?? 0;
        const fe = await c.query('DELETE FROM drawing_features WHERE created_by_name = $1', [r.run_user]);
        const df = made.length ? await c.query('DELETE FROM drawing_files WHERE id = ANY($1::int[])', [made]) : { rowCount: 0 };
        const bbp = bk('bom_pieces');
        const pids = await logged('bom_pieces', 'raw.Drawing');
        const bp = bbp && pids.length ? ((await c.query(`UPDATE bom_pieces x SET raw = b.raw FROM ${bbp} b WHERE x.id = b.id AND x.id = ANY($1::int[])`, [pids])).rowCount ?? 0) : 0;
        const tk = await c.query("DELETE FROM admin_tasks WHERE created_by_name = $1 AND status = 'OPEN' AND source = 'PART_DRAWING_VALIDATE'", [r.run_user]);
        const bt = bk('admin_tasks');
        const tids = await logged('admin_tasks', 'details');
        const tr = bt && tids.length ? await c.query(`UPDATE admin_tasks x SET details = b.details FROM ${bt} b WHERE x.id = b.id AND x.id = ANY($1::int[])`, [tids]) : { rowCount: 0 };
        done.push(
          `${df.rowCount} copied part drawing(s), ${dv.rowCount} copy validation(s) and ${fe.rowCount} copied feature row(s) deleted; ${back} superseded drawing / validation row(s) current again; ${bp} BOM line(s) back to their drawing no.; ${tk.rowCount} task(s) deleted, ${tr.rowCount} task text(s) restored`,
        );
      }
      // RM lot allocation (LOT_ALLOC_0612): the rows the run wrote go (the lots fall back to their receipt's order).
      if (r.job === 'LOT_ALLOC_0612' && (await c.query("SELECT to_regclass('rm_lot_allocations') AS t")).rows[0]?.t) {
        const la = await c.query('DELETE FROM rm_lot_allocations WHERE created_by_name = $1', [r.run_user]);
        done.push(`${la.rowCount} lot allocation rows deleted`);
      }
      // Zinc issued -> lots (ZINC_MAP_0912): the run's AUTO rows go, the rows from before the run come back from the copy.
      if (r.job === 'ZINC_MAP_0912' && (await c.query("SELECT to_regclass('zinc_issue_allocations') AS t")).rows[0]?.t) {
        const za = await c.query('DELETE FROM zinc_issue_allocations WHERE created_by_name = $1', [r.run_user]);
        const bz = bk('zinc_issue_allocations');
        const back = bz
          ? await c.query(
              `INSERT INTO zinc_issue_allocations (id, zinc_issue_id, out_challan_id, party_id, kg, basis, reason, created_by_name, created_at)
               SELECT b.id, b.zinc_issue_id, b.out_challan_id, b.party_id, b.kg, b.basis, b.reason, b.created_by_name, b.created_at FROM ${bz} b
               WHERE NOT EXISTS (SELECT 1 FROM zinc_issue_allocations x WHERE x.id = b.id)
                 AND EXISTS (SELECT 1 FROM zinc_issues z WHERE z.id = b.zinc_issue_id) AND EXISTS (SELECT 1 FROM galv_challans g WHERE g.id = b.out_challan_id)`,
            )
          : { rowCount: 0 };
        done.push(`${za.rowCount} zinc allocation row(s) of the run deleted, ${back.rowCount} row(s) from before the run restored (the next zinc issue / OUT lot save re-maps that galvaniser again)`);
      }
      // BOM update (BOM_UPDATE_1012): the run's open tasks go, open tasks it re-wrote get their text back; lines it filled
      // (sets / total qty / weight / flags) come back from the run's copy; its draft BOMs go (pieces with them) and the
      // register lines linked to them get order / piece / flags back. Flags it only refreshed on other lines stay fresh.
      if (r.job === 'BOM_UPDATE_1012') {
        const logged = async (t: string, field: string) => (await c.query<{ id: number }>(`SELECT DISTINCT record_id AS id FROM "edit-logs" WHERE table_name = $1 AND field_name = $2 AND user_name = $3`, [t, field, r.run_user])).rows.map((x) => x.id);
        const tk = await c.query("DELETE FROM admin_tasks WHERE created_by_name = $1 AND status = 'OPEN' AND source = 'BOM_VALIDATE'", [r.run_user]);
        const bt = bk('admin_tasks');
        const tids = await logged('admin_tasks', 'details');
        const tr = bt && tids.length ? await c.query(`UPDATE admin_tasks x SET details = b.details FROM ${bt} b WHERE x.id = b.id AND x.id = ANY($1::int[])`, [tids]) : { rowCount: 0 };
        const bp = bk('bom_pieces');
        const pids = await logged('bom_pieces', 'sets');
        const pr =
          bp && pids.length
            ? await c.query(
                `UPDATE bom_pieces x SET sets = b.sets, total_qty = b.total_qty, total_wt_kg = b.total_wt_kg, flag_mark_length = b.flag_mark_length, flag_blank_qty = b.flag_blank_qty, flag_kgm = b.flag_kgm, flag_fractional_sets = b.flag_fractional_sets, flag_section = b.flag_section, issues = b.issues FROM ${bp} b WHERE x.id = b.id AND x.id = ANY($1::int[])`,
                [pids],
              )
            : { rowCount: 0 };
        const ups = (await c.query<{ id: number }>('SELECT id FROM bom_uploads WHERE uploaded_by_name = $1', [r.run_user])).rows.map((x) => x.id);
        const blr = bk('register_lines');
        const rl =
          blr && ups.length
            ? await c.query(`UPDATE register_lines x SET order_id = b.order_id, bom_piece_id = b.bom_piece_id, flags = b.flags FROM ${blr} b WHERE x.id = b.id AND x.bom_piece_id IN (SELECT id FROM bom_pieces WHERE upload_id = ANY($1::int[]))`, [ups])
            : { rowCount: 0 };
        const du = ups.length ? await c.query('DELETE FROM bom_uploads WHERE id = ANY($1::int[])', [ups]) : { rowCount: 0 };
        done.push(
          `${tk.rowCount} open BOM task(s) deleted, ${tr.rowCount} open task(s) given their text back; ${pr.rowCount} filled BOM line(s) restored (sets / total qty / weight / flags); ${du.rowCount} draft BOM(s) of the run deleted with their lines, ${rl.rowCount} register line(s) restored`,
        );
      }
      // MC register backfill (MC_BACKFILL_1012): the run's rows go, except the ones Puja confirmed / dismissed since.
      if (r.job === 'MC_BACKFILL_1012' && (await c.query("SELECT to_regclass('order_mfg_clearances') AS t")).rows[0]?.t) {
        const mc = await c.query('DELETE FROM order_mfg_clearances WHERE created_by_name = $1 AND confirmed_at IS NULL', [r.run_user]);
        const kept = await c.query('SELECT count(*)::int AS n FROM order_mfg_clearances WHERE created_by_name = $1', [r.run_user]);
        done.push(`${mc.rowCount} MC register row(s) of the run deleted${kept.rows[0]?.n ? `, ${kept.rows[0].n} kept (confirmed / dismissed by Puja since)` : ''}`);
      }
      // Stock to indents: the run's pending requests go, the GI pipe row it added goes when nothing was assigned from it.
      // BOM tasks for Satya: the run's open tasks and the pending requests of its stock re-match go (closed ones kept).
      if (r.job === 'BOM_VALIDATE_TASKS_0912') {
        const tk = await c.query("DELETE FROM admin_tasks WHERE created_by_name = $1 AND status = 'OPEN' AND source = 'BOM_VALIDATE'", [r.run_user]);
        const ar = await c.query("DELETE FROM approval_requests WHERE type = 'STOCK_ASSIGN' AND status = 'PENDING' AND requested_by_name = $1", [r.run_user]);
        done.push(`${tk.rowCount} open BOM task(s) and ${ar.rowCount} pending stock-assign request(s) deleted (closed tasks / decided requests kept; the re-match is not re-fired – run STOCK_TO_INDENTS_0912 if needed)`);
      }
      if (r.job === 'STOCK_TO_INDENTS_0912') {
        const ar = await c.query("DELETE FROM approval_requests WHERE type = 'STOCK_ASSIGN' AND status = 'PENDING' AND requested_by_name = $1", [r.run_user]);
        const sr = await c.query("DELETE FROM rm_store_stock s WHERE s.created_by_name = $1 AND s.reserved_indent_no IS NULL AND NOT EXISTS (SELECT 1 FROM approval_requests a WHERE a.ref_table = 'rm_store_stock' AND a.ref_id = s.id AND a.status <> 'PENDING')", [r.run_user]);
        done.push(`${ar.rowCount} pending stock-assign requests and ${sr.rowCount} added store row(s) deleted (approved / decided ones kept)`);
      }
      // Planning 65 finished parts: the pending request, its allocations and the stock rows go (an approved one is kept).
      if (r.job === 'FENCING_READY_65_0912' || r.job === 'SASARAM_READY_2012') {
        const ar = await c.query("DELETE FROM approval_requests WHERE type = 'STOCK_ALLOCATION' AND status = 'PENDING' AND requested_by_name = $1", [r.run_user]);
        const sa = await c.query("DELETE FROM stock_allocations WHERE created_by_name = $1 AND status IN ('PENDING', 'WITHDRAWN', 'REJECTED')", [r.run_user]);
        const cp = await c.query("DELETE FROM cut_piece_stock p WHERE p.created_by_name = $1 AND NOT EXISTS (SELECT 1 FROM stock_allocations a WHERE a.source_kind = 'CUT_PIECE' AND a.source_id = p.id)", [r.run_user]);
        const el = await c.query("DELETE FROM exec_plan_log WHERE created_by_name = $1 AND status = 'REQUESTED'", [r.run_user]);
        done.push(`${ar.rowCount} pending request(s), ${sa.rowCount} allocation(s), ${cp.rowCount} finished-part stock row(s), ${el.rowCount} plan log row(s) deleted (approved ones kept)`);
      }
      // Assam 300 NB pipe (ASSAM_PIPE_REPORT_1012): the pending "Puja decides" request, its allocation lines and plan log
      // go; the order the run booked goes too unless Puja approved the allocation since (or it has dispatches / other
      // requests) – then it is kept. An enquiry marked Won by the booking stays (logged; reopen by hand).
      if (r.job === 'ASSAM_PIPE_REPORT_1012') {
        const ar = await c.query("DELETE FROM approval_requests WHERE type = 'STOCK_ALLOCATION' AND status = 'PENDING' AND requested_by_name = $1", [r.run_user]);
        const sa = await c.query("DELETE FROM stock_allocations WHERE created_by_name = $1 AND status IN ('PENDING', 'WITHDRAWN', 'REJECTED')", [r.run_user]);
        const el = await c.query("DELETE FROM exec_plan_log WHERE created_by_name = $1 AND status = 'REQUESTED'", [r.run_user]);
        const made = (await c.query<{ id: number }>('SELECT id FROM orders WHERE created_by_name = $1', [r.run_user])).rows.map((x) => x.id);
        let del = 0;
        const kept: number[] = [];
        for (const oid of made) {
          const busy = (
            await c.query(
              `SELECT 1 FROM stock_allocations WHERE order_id = $1 UNION ALL SELECT 1 FROM dispatches WHERE order_id = $1 UNION ALL SELECT 1 FROM approval_requests WHERE order_id = $1 LIMIT 1`,
              [oid],
            )
          ).rowCount;
          if (busy) kept.push(oid);
          else del += (await c.query('DELETE FROM orders WHERE id = $1', [oid])).rowCount ?? 0;
        }
        done.push(`${ar.rowCount} pending stock-allocation request(s), ${sa.rowCount} allocation line(s), ${el.rowCount} plan log row(s) and ${del} booked order(s) deleted${kept.length ? `; order(s) #${kept.join(', #')} kept (allocation decided / dispatches / other requests)` : ''}; an enquiry marked Won by the booking stays`);
      }
      // Galvanised parts reuse (ABS_PARTS_REUSE_0912). First run: pending requests, their allocations, the store rows no
      // approved allocation uses, the plan log and the rework items of requests not approved go (an approved request =
      // Puja's decision, kept). Later run: job / card / Draft indent lines, card operations, cards and rework items it
      // changed come back from the run's copy; its 4.1 releases go.
      if (r.job === 'ABS_PARTS_REUSE_0912') {
        const ar = await c.query("DELETE FROM approval_requests WHERE type = 'STOCK_ALLOCATION' AND status = 'PENDING' AND requested_by_name = $1", [r.run_user]);
        const sa = await c.query("DELETE FROM stock_allocations WHERE created_by_name = $1 AND status IN ('PENDING', 'WITHDRAWN', 'REJECTED')", [r.run_user]);
        const cp = await c.query("DELETE FROM cut_piece_stock p WHERE p.created_by_name = $1 AND NOT EXISTS (SELECT 1 FROM stock_allocations a WHERE a.source_kind = 'CUT_PIECE' AND a.source_id = p.id)", [r.run_user]);
        const el = await c.query("DELETE FROM exec_plan_log WHERE created_by_name = $1 AND status IN ('REQUESTED', 'PLAN_REDUCED')", [r.run_user]);
        const rw = await c.query(
          "DELETE FROM rework_items w WHERE w.created_by_name = $1 AND NOT EXISTS (SELECT 1 FROM approval_requests a WHERE a.type = 'STOCK_ALLOCATION' AND a.status = 'APPROVED' AND strpos(w.description, 'request #' || a.id || '.') > 0)",
          [r.run_user],
        );
        const logged = async (t: string) => (await c.query<{ id: number }>(`SELECT DISTINCT record_id AS id FROM "edit-logs" WHERE table_name = $1 AND user_name = $2 AND old_value IS DISTINCT FROM 'NONE (New Record)'`, [t, r.run_user])).rows.map((x) => x.id);
        let back = 0;
        const restore = async (t: string, key: string, cols: string[]) => {
          const b = bk(t);
          const ids = await logged(t);
          if (!b || !ids.length) return;
          back += (await c.query(`UPDATE ${t} x SET ${cols.map((k) => `${k} = b.${k}`).join(', ')} FROM ${b} b WHERE x.${key} = b.${key} AND x.${key} = ANY($1::int[])`, [ids])).rowCount ?? 0;
        };
        await restore('production_job_lines', 'id', ['pieces_planned', 'hold_reason']);
        await restore('production_card_line', 'card_line_id', ['planned_pcs', 'priority_note', 'status', 'closed_at']);
        await restore('card_operation', 'id', ['planned_pcs', 'planned_kg']);
        await restore('production_card', 'card_id', ['pieces']);
        await restore('rework_items', 'id', ['status', 'approved_by_name']);
        await restore('rm_indent_lines', 'id', ['bars', 'wt_kg', 'ordered_to_kind', 'order_note']);
        // Stock first markers the run wrote (its allocations' plan reduced) are undone with the lines.
        await c.query(
          `INSERT INTO "edit-logs" (table_name, record_id, field_name, old_value, new_value, user_id, user_name)
           SELECT table_name, record_id, 'plan_reduce_undone', 'plan_reduced', $2, $3, $4 FROM "edit-logs" WHERE field_name = 'plan_reduced' AND user_name = $1`,
          [r.run_user, `Undo of run #${id} (lines restored from the copy)`, user.id, user.name],
        );
        const fr =(await c.query("SELECT to_regclass('qa_fab_lot_releases') AS t")).rows[0]?.t ? await c.query('DELETE FROM qa_fab_lot_releases WHERE released_by_name = $1', [r.run_user]) : { rowCount: 0 };
        done.push(
          `${ar.rowCount} pending request(s), ${sa.rowCount} allocation(s), ${cp.rowCount} galvanised store row(s), ${el.rowCount} plan log row(s), ${rw.rowCount} rework item(s) deleted (approved ones kept); ${back} job / card / operation / indent / rework row(s) restored from the copy; ${fr.rowCount} 4.1 release(s) deleted`,
        );
      }
      // Flat 50x6 surplus: the run's pending requests go (approved / decided ones kept); the regenerated KESCo draft goes
      // and the draft it replaced comes back from the run's copy (same id / number; line approvals of the old draft are
      // not restored – press Generate / approve again if needed).
      if (r.job === 'FLAT50X6_SURPLUS_0912') {
        const ar = await c.query("DELETE FROM approval_requests WHERE type = 'STOCK_ASSIGN' AND status = 'PENDING' AND requested_by_name = $1", [r.run_user]);
        const ni = await c.query("DELETE FROM rm_indents WHERE created_by_name = $1 AND status = 'DRAFT'", [r.run_user]);
        const bi = bk('rm_indents');
        const bl = bk('rm_indent_lines');
        let back = 0;
        if (bi && bl) {
          const ids = (await c.query<{ id: number }>("SELECT DISTINCT record_id AS id FROM \"edit-logs\" WHERE table_name = 'rm_indents' AND field_name = 'DELETED' AND strpos(user_name, $1) = 1", [r.run_user])).rows.map((x) => x.id);
          if (ids.length) {
            back = (await c.query(`INSERT INTO rm_indents SELECT b.* FROM ${bi} b WHERE b.id = ANY($1::int[]) AND NOT EXISTS (SELECT 1 FROM rm_indents x WHERE x.id = b.id OR x.indent_no = b.indent_no)`, [ids])).rowCount ?? 0;
            await c.query(`INSERT INTO rm_indent_lines SELECT b.* FROM ${bl} b WHERE b.indent_id = ANY($1::int[]) AND EXISTS (SELECT 1 FROM rm_indents x WHERE x.id = b.indent_id) AND NOT EXISTS (SELECT 1 FROM rm_indent_lines x WHERE x.id = b.id)`, [ids]);
          }
        }
        done.push(`${ar.rowCount} pending stock-assign request(s) deleted (decided ones kept), ${ni.rowCount} regenerated draft indent(s) deleted, ${back} old draft(s) restored from the copy`);
      }
      // LCC plates from stock: pending requests and the substitutions of the run go; IND-5-1 lines back from the copy.
      if (r.job === 'LCC_PLATES_STOCK_0912') {
        const ar = await c.query("DELETE FROM approval_requests WHERE type = 'STOCK_ASSIGN' AND status = 'PENDING' AND requested_by_name = $1", [r.run_user]);
        let subs = 0;
        if ((await c.query("SELECT to_regclass('section_substitutions') AS t")).rows[0]?.t) subs = (await c.query('DELETE FROM section_substitutions WHERE created_by_name = $1', [r.run_user])).rowCount ?? 0;
        const bil = bk('rm_indent_lines');
        let lines = 0;
        if (bil)
          lines =
            (
              await c.query(
                `UPDATE rm_indent_lines x SET bars = b.bars, wt_kg = b.wt_kg, ordered_to_kind = b.ordered_to_kind, order_note = b.order_note FROM ${bil} b WHERE x.id = b.id AND coalesce(x.order_note, '') LIKE '%LCC_PLATES_STOCK_0912%' AND (x.bars IS DISTINCT FROM b.bars OR x.ordered_to_kind IS DISTINCT FROM b.ordered_to_kind OR x.order_note IS DISTINCT FROM b.order_note)`,
              )
            ).rowCount ?? 0;
        // Plans of an earlier run whose cards this run updated (re-apply): lines / cards / operations back from the copy.
        let back = 0;
        const [bp, bpl, bc, bcl, bco] = ['daily_plan', 'daily_plan_line', 'production_card', 'production_card_line', 'card_operation'].map(bk);
        if (bp && bpl && bc && bcl && bco) {
          const ids = (await c.query<{ id: number }>(`SELECT DISTINCT record_id AS id FROM "edit-logs" WHERE table_name = 'daily_plan' AND field_name = 'cards updated (LCC_PLATES_STOCK_0912)' AND strpos(user_name, $1) = 1`, [r.run_user])).rows.map((x) => x.id);
          if (ids.length) {
            const booked = (await c.query(`SELECT 1 FROM production_entry e JOIN production_card k ON k.card_id = e.card_id WHERE k.plan_id = ANY($1::int[]) LIMIT 1`, [ids])).rowCount;
            if (booked) done.push('updated plan(s) kept – production entered on their cards');
            else {
              await c.query('DELETE FROM daily_plan_line WHERE plan_id = ANY($1::int[])', [ids]);
              await c.query(`UPDATE daily_plan x SET status = b.status, note = b.note, released_by = b.released_by, released_at = b.released_at FROM ${bp} b WHERE x.plan_id = b.plan_id AND x.plan_id = ANY($1::int[])`, [ids]);
              await c.query(`INSERT INTO daily_plan_line SELECT * FROM ${bpl} WHERE plan_id = ANY($1::int[])`, [ids]);
              await c.query(`INSERT INTO production_card SELECT * FROM ${bc} WHERE plan_id = ANY($1::int[])`, [ids]);
              await c.query(`INSERT INTO production_card_line SELECT * FROM ${bcl} WHERE card_id IN (SELECT card_id FROM ${bc} WHERE plan_id = ANY($1::int[]))`, [ids]);
              await c.query(`INSERT INTO card_operation SELECT * FROM ${bco} WHERE card_id IN (SELECT card_id FROM ${bc} WHERE plan_id = ANY($1::int[]))`, [ids]);
              back = ids.length;
            }
          }
        }
        done.push(`${ar.rowCount} pending stock-assign request(s) deleted, ${subs} substitution(s) deleted, ${lines} IND-5-1 line(s) restored, ${back} updated plan(s) restored with their earlier cards`);
      }
      // Aanchal invoice 1340: allocations of the run go (rows it switched off come back), the lots / receipts it made go,
      // lots of the touched orders (length, kg, decision, mapping) and the GRN headers / indent lines it changed come
      // back from the run's copy. Reservation: press Re-plan on the orders (listed in the note).
      if (r.job === 'AANCHAL_1340_0912') {
        const logged = async (table: string, like = '%') =>
          (await c.query<{ id: number }>("SELECT DISTINCT record_id AS id FROM \"edit-logs\" WHERE table_name = $1 AND field_name LIKE $2 AND strpos(user_name, $3) = 1", [table, like, r.run_user])).rows.map((x) => x.id);
        const touched = (await c.query<{ v: string }>("SELECT new_value AS v FROM \"edit-logs\" WHERE table_name = 'app_maintenance' AND field_name = 'AANCHAL_1340_0912 orders touched' AND user_name = $1", [r.run_user])).rows.flatMap((x) => (JSON.parse(x.v || '[]') as number[]));
        const bal = bk('rm_lot_allocations');
        if ((await c.query("SELECT to_regclass('rm_lot_allocations') AS t")).rows[0]?.t) {
          const del = await c.query('DELETE FROM rm_lot_allocations WHERE created_by_name = $1', [r.run_user]);
          const back = bal ? await c.query(`UPDATE rm_lot_allocations x SET active = b.active FROM ${bal} b WHERE x.id = b.id AND x.active IS DISTINCT FROM b.active`) : { rowCount: 0 };
          done.push(`${del.rowCount} lot allocation rows deleted, ${back.rowCount} restored`);
        }
        // Factory count task: made by the run = deleted, closed by the run = open again.
        const tk = await c.query('DELETE FROM admin_tasks WHERE created_by_name = $1', [r.run_user]);
        const tr = await c.query("UPDATE admin_tasks SET status = 'OPEN', closed_at = NULL, closed_by_name = NULL WHERE closed_by_name = $1", [r.run_user]);
        if (tk.rowCount || tr.rowCount) done.push(`${tk.rowCount} factory task(s) deleted, ${tr.rowCount} reopened`);
        const madeLots = await logged('rm_receipt_lots', 'created (AIL 1340%');
        const bl = bk('rm_receipt_lots');
        const dl = madeLots.length ? await c.query(`DELETE FROM rm_receipt_lots WHERE id = ANY($1::int[])${bl ? ` AND id NOT IN (SELECT id FROM ${bl})` : ''}`, [madeLots]) : { rowCount: 0 };
        const dr = await c.query('DELETE FROM rm_receipts WHERE created_by_name = $1', [r.run_user]);
        done.push(`${dl.rowCount} added lots and ${dr.rowCount} added receipts deleted`);
        if (bl && touched.length) {
          const cols = ['ordered_length_mm', 'measured_length_mm', 'nos', 'wt_kg', 'length_status', 'decision', 'auto_decision', 'decision_reason', 'override_remark', 'override_by_name', 'mapping', 'debit_kg', 'debit_amount', 'remarks', 'indent_line_id', 'heat_no'];
          if ((await c.query(`SELECT 1 FROM information_schema.columns WHERE table_name = $1 AND column_name = 'weighed_kg'`, [bl])).rowCount) cols.push('weighed_kg');
          const lr = await c.query(
            `UPDATE rm_receipt_lots x SET ${cols.map((k) => `${k} = b.${k}`).join(', ')} FROM ${bl} b WHERE x.id = b.id AND x.receipt_id IN (SELECT id FROM rm_receipts WHERE order_id = ANY($1::int[])) AND (${cols.map((k) => `x.${k}::text IS DISTINCT FROM b.${k}::text`).join(' OR ')})`,
            [touched],
          );
          done.push(`${lr.rowCount} lots restored (length / kg / decision / mapping)`);
        }
        const br = bk('rm_receipts');
        const recIds = await logged('rm_receipts');
        if (br && recIds.length) {
          const rr = await c.query(`UPDATE rm_receipts x SET invoice_no = b.invoice_no, vehicle_no = b.vehicle_no, invoice_rate = b.invoice_rate, remarks = b.remarks, receipt_date = b.receipt_date FROM ${br} b WHERE x.id = b.id AND x.id = ANY($1::int[])`, [recIds]);
          done.push(`${rr.rowCount} GRN headers restored`);
        }
        const bil = bk('rm_indent_lines');
        const lineIds = await logged('rm_indent_lines');
        if (bil && lineIds.length) {
          const il = await c.query(
            `UPDATE rm_indent_lines x SET order_ref = b.order_ref, ordered_to_kind = b.ordered_to_kind, ordered_to_name = b.ordered_to_name, vendor_id = b.vendor_id, order_date = b.order_date, ordered_bars = b.ordered_bars, order_note = b.order_note, ordered_by_name = b.ordered_by_name, ordered_at = b.ordered_at FROM ${bil} b WHERE x.id = b.id AND x.id = ANY($1::int[])`,
            [lineIds],
          );
          done.push(`${il.rowCount} indent lines back to not placed / old PO (orders ${touched.join(', ') || '–'}: press Re-plan for the bar reservation)`);
        }
      }
      // Indent balance: the lines it changed come back from the run's copy.
      if (r.job === 'INDENT_BALANCE_0912') {
        const bil = bk('rm_indent_lines');
        if (bil) {
          const w = await c.query(
            `UPDATE rm_indent_lines x SET bars = b.bars, wt_kg = b.wt_kg, ordered_to_kind = b.ordered_to_kind, order_note = b.order_note FROM ${bil} b WHERE x.id = b.id AND coalesce(x.order_note, '') LIKE '%INDENT_BALANCE_0912%' AND (x.bars IS DISTINCT FROM b.bars OR x.ordered_to_kind IS DISTINCT FROM b.ordered_to_kind OR x.order_note IS DISTINCT FROM b.order_note)`,
          );
          done.push(`${w.rowCount} indent lines restored`);
        }
      }
      // Scrap re-booked for older entries (SCRAP_REBOOK_0912): the run's STAGE_AUTO rows go (the entries show NOT BOOKED again).
      if (r.job === 'SCRAP_REBOOK_0912') {
        const sr = await c.query("DELETE FROM scrap_entries WHERE source = 'STAGE_AUTO' AND created_by_name = $1", [r.run_user]);
        done.push(`${sr.rowCount} re-booked scrap rows deleted`);
      }
      // Welding on the route (WELD_ROUTE_1012, rule 221): routes, card-line routes and card operations of the run back.
      if (r.job === 'WELD_ROUTE_1012') done.push(await undoWeldRoute(c, r.run_user, bk));
      // Part-drawing features (PD_FEATURES_1312): features of the run go, card lines / operations / BOM kg/m back.
      if (r.job === 'PD_FEATURES_1312') done.push(await undoPdFeatures(c, r.run_user, bk));
      // Marking on every card line (MARKING_ROUTE_1512): card lines / cards / operations of the run back.
      if (r.job === 'MARKING_ROUTE_1512') done.push(await undoMarkingRoute(c, r.run_user, bk));
      // Inspection backfill (rule 227): call / register row / galvanising lots / RM inward / lot shares / bought-out lines
      // / letter of the run go, the call / shares / lines it changed come back from the copy; its production entries go below.
      if (r.job === 'INSPECTION_BACKFILL_1112') done.push(await undoInspectionBackfill(c, r.run_user, bk));
      // BOM row scope (BOM_SCOPE_1112, rule 229): rows back from the run's copy, the run's history rows deleted.
      if (r.job === 'BOM_SCOPE_1112') done.push(await undoBomScope(c, r.run_user, bk));
      if (r.job === 'LOT_REMAP_1112') done.push(await undoLotRemap(c, r.run_user, bk));
      // Rule 242: BOM files read – documents / captures / BOM uploads / item BOMs / checks of the run go, the rest back.
      if (r.job === 'BOM_FILES_READ_1112') done.push(await undoBomFilesRead(c, r.run_user, bk));
      if (r.job === 'GALV_REUSE_1112') done.push(await undoGalvReuse(c, r.run_user, bk));
      // Rule 236: supply rows of the run deleted, BOM / PO / order lines and the remark back from the copy.
      if (r.job === 'ORDER9_SPLIT_1112') done.push(await undoOrder9Split(c, r.run_user, bk));
      if (r.job === 'LCC_R2_1112') done.push(await undoLccR2(c, r.run_user, bk));
      // Rule 247: the run's pack files and approval requests go; what Puja's release superseded is current again.
      if (r.job === 'DRAWING_PACK_1112') done.push(await undoDrawingPack(c, r.run_user, bk));
      if (r.job === 'CUT_PIECE_HOLD_1612') done.push(await undoCutPieceHold(c, r.run_user, bk));
      if (r.job === 'CUT_PIECE_KEYS_2112') done.push(await undoCutPieceKeys(c, r.run_user, bk));
      if (r.job === 'STOCK_ORIGIN_2112') done.push(await undoStockOrigin(c, r.run_user, bk));
      if (r.job === 'RECEIPT_MOVE_1612') done.push(await undoReceiptMove(c, r.run_user, bk));
      if (r.job === 'INDENT_REVISE_1612') done.push(await undoIndentRevise(c, r.run_user, bk));
      if (r.job === 'FENCING_PD_1212') done.push(await undoFencingPd(c, r.run_user));
      // Approved drg RDSS/ASSAM/22 (ASSAM_DRG_1412): BOM revisions / sheets / feature rows of the run go, the rest back.
      if (r.job === 'ASSAM_DRG_1412') done.push(await undoAssamDrg(c, r.run_user, bk));
      // Indent against every open order (INDENT_ALL_OPEN_1112): refused if one of its drafts was issued since; else its
      // drafts go, the drafts a refresh replaced come back from the copy, purchase-split releases back to Held.
      if (r.job === 'INDENT_ALL_OPEN_1112') done.push(await undoIndentAllOpen1112(c, r.run_user, bk));
      if (r.job === 'LASER_PURCHASE_HIST_1112') done.push(await undoLaserPurchaseHist(c, r.run_user));
      // Stage entry re-booking (STAGE_REBOOK_1012): its correction entries + scrap re-split rows go (their order / mark
      // bookings with the production_entries delete below); line / card status and OVERRUN flags back from the run's copy.
      if (r.job === 'STAGE_REBOOK_1012') {
        const se = await c.query('DELETE FROM scrap_entries WHERE created_by_name = $1', [r.run_user]);
        const ce = await c.query('DELETE FROM production_entry WHERE entered_by = $1', [r.run_user]);
        const ids = async (t: string) => (await c.query<{ id: number }>('SELECT DISTINCT record_id AS id FROM "edit-logs" WHERE table_name = $1 AND field_name = $2 AND user_name = $3', [t, 'status', r.run_user])).rows.map((x) => x.id);
        let back = 0;
        const bl = bk('production_card_line');
        if (bl) back += (await c.query(`UPDATE production_card_line x SET status = b.status, closed_at = b.closed_at FROM ${bl} b WHERE x.card_line_id = b.card_line_id AND x.card_line_id = ANY($1::int[])`, [await ids('production_card_line')])).rowCount ?? 0;
        const bc = bk('production_card');
        if (bc) back += (await c.query(`UPDATE production_card x SET status = b.status, closed_at = b.closed_at FROM ${bc} b WHERE x.card_id = b.card_id AND x.card_id = ANY($1::int[])`, [await ids('production_card')])).rowCount ?? 0;
        const bx = bk('daily_exceptions');
        if (bx) back += (await c.query(`UPDATE daily_exceptions x SET status = b.status, pieces = b.pieces, cleared_by_name = b.cleared_by_name, cleared_at = b.cleared_at, clear_note = b.clear_note FROM ${bx} b WHERE x.id = b.id AND x.cleared_by_name = $1`, [r.run_user])).rowCount ?? 0;
        done.push(`${ce.rowCount} correction entries and ${se.rowCount} scrap re-split rows deleted, ${back} line / card status / OVERRUN flag(s) restored`);
      }
      // OZ26826-003 M1 / M2 (ORDER9_M1M2_0912): entries the run made (new cutting / punching) + scrap rows, its plans (cards with
      // it), its 4.1 release go; store row #27, the M1 / M2 BOM drawing nos. and the old job lines come back from the copy.
      if (r.job === 'ORDER9_M1M2_0912') {
        const plans = (await c.query<{ id: number }>('SELECT plan_id AS id FROM daily_plan WHERE created_by = $1', [r.run_user])).rows.map((x) => x.id);
        const logged = async (table: string) => (await c.query<{ id: number }>('SELECT DISTINCT record_id AS id FROM "edit-logs" WHERE table_name = $1 AND user_name = $2', [table, r.run_user])).rows.map((x) => x.id);
        const se = await c.query('DELETE FROM scrap_entries WHERE created_by_name = $1', [r.run_user]);
        // Entries that existed before the run (entry #10, entries moved onto M1 / M2): every field back from the copy,
        // with the production rows the run removed; entries the run made (new cutting, punching) go.
        const bce = bk('production_entry');
        const bpe = bk('production_entries');
        let moved = 0;
        if (bce) {
          const ids = await logged('production_entry');
          const cols = (await c.query<{ c: string }>(`SELECT column_name AS c FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 AND column_name <> 'entry_id'`, [bce])).rows.map((x) => x.c);
          moved = (await c.query(`UPDATE production_entry x SET ${cols.map((k) => `"${k}" = b."${k}"`).join(', ')} FROM ${bce} b WHERE x.entry_id = b.entry_id AND x.entry_id = ANY($1::int[])`, [ids])).rowCount ?? 0;
          if (bpe) await c.query(`INSERT INTO production_entries SELECT p.* FROM ${bpe} p WHERE p.id IN (SELECT b.production_entries_id FROM ${bce} b WHERE b.entry_id = ANY($1::int[])) AND NOT EXISTS (SELECT 1 FROM production_entries x WHERE x.id = p.id)`, [ids]);
        }
        const ce = await c.query(`DELETE FROM production_entry WHERE (entered_by = $1 OR card_id IN (SELECT card_id FROM production_card WHERE plan_id = ANY($2::int[])))${bce ? ` AND entry_id NOT IN (SELECT entry_id FROM ${bce})` : ''}`, [r.run_user, plans]);
        const pe2 = await c.query('DELETE FROM production_entries WHERE created_by_name = $1', [r.run_user]);
        const dp = await c.query('DELETE FROM daily_plan WHERE plan_id = ANY($1::int[])', [plans]);
        const fr = (await c.query("SELECT to_regclass('qa_fab_lot_releases') AS t")).rows[0]?.t ? await c.query('DELETE FROM qa_fab_lot_releases WHERE released_by_name = $1', [r.run_user]) : { rowCount: 0 };
        let back = moved;
        const bs = bk('rm_store_stock');
        if (bs) back += (await c.query(`UPDATE rm_store_stock x SET qty = b.qty, active = b.active, reserved_indent_no = b.reserved_indent_no, for_piece_length_mm = b.for_piece_length_mm, note = b.note, updated_by_name = b.updated_by_name FROM ${bs} b WHERE x.id = b.id AND x.id = ANY($1::int[])`, [await logged('rm_store_stock')])).rowCount ?? 0;
        const bp = bk('bom_pieces');
        if (bp) back += (await c.query(`UPDATE bom_pieces x SET raw = b.raw FROM ${bp} b WHERE x.id = b.id AND x.id = ANY($1::int[])`, [await logged('bom_pieces')])).rowCount ?? 0;
        const bj = bk('production_job_lines');
        if (bj) back += (await c.query(`UPDATE production_job_lines x SET pieces_planned = b.pieces_planned, hold_reason = b.hold_reason FROM ${bj} b WHERE x.id = b.id AND x.id = ANY($1::int[])`, [await logged('production_job_lines')])).rowCount ?? 0;
        done.push(`${ce.rowCount} card entries, ${pe2.rowCount} production entries, ${se.rowCount} scrap rows, ${dp.rowCount} plan(s) with their card, ${fr.rowCount} 4.1 release(s) deleted; ${back} entry / store / BOM / job-line row(s) restored from the copy`);
      }
      const pe = await c.query('DELETE FROM production_entries WHERE created_by_name = $1', [r.run_user]);
      done.push(`${pe.rowCount} production entries deleted`);
      const ind = await c.query('DELETE FROM rm_indents WHERE created_by_name = $1', [r.run_user]);
      done.push(`${ind.rowCount} indents (with their lines) deleted`);
      const hasLink = (await c.query(`SELECT 1 FROM information_schema.columns WHERE table_name = 'register_lines' AND column_name = 'app_indent_line_id'`)).rowCount;
      if (hasLink) {
        const ul = await c.query('UPDATE register_lines SET app_indent_line_id = NULL WHERE app_indent_line_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM rm_indent_lines l WHERE l.id = register_lines.app_indent_line_id)');
        done.push(`${ul.rowCount} register links cleared`);
      }
      // Supply-history orders (TALLY_HISTORY): orders made by the run go (their links / aliases / PO lines with them),
      // the links and refs it removed or moved come back from the run's copy.
      if (r.job === 'TALLY_HISTORY') {
        const made = (await c.query<{ id: number }>('SELECT id FROM orders WHERE created_by_name = $1', [r.run_user])).rows.map((x) => x.id);
        // Orders made from Tally earlier and only tagged by the run (fix list 1): the tag comes off.
        const untag = await c.query<{ id: number }>(
          "UPDATE orders SET cancel_status = NULL, cancel_reason = NULL, cancel_note = NULL, cancel_date = NULL, cancelled_by_name = NULL WHERE cancel_status = 'SUPPLY_HISTORY' AND cancelled_by_name = $1 AND NOT (id = ANY($2::int[])) RETURNING id",
          [r.run_user, made],
        );
        if (untag.rowCount) {
          if ((await c.query("SELECT to_regclass('order_supply_history') AS t")).rows[0]?.t)
            await c.query('DELETE FROM order_supply_history WHERE order_id = ANY($1::int[])', [untag.rows.map((x) => x.id)]);
          done.push(`${untag.rowCount} orders made from Tally earlier: supply-history tag removed`);
        }
        const bLinks = bk('tl_order_links');
        const bAlias = bk('order_ref_aliases');
        if (made.length) {
          await c.query("DELETE FROM tl_order_links WHERE order_id = ANY($1)", [made]);
          if (bAlias) await c.query('DELETE FROM order_ref_aliases WHERE order_id = ANY($1)', [made]);
        }
        if (bLinks) {
          // Links of vouchers the run moved: back to the copy.
          const moved = await c.query(`DELETE FROM tl_order_links l WHERE EXISTS (SELECT 1 FROM ${bLinks} b WHERE b.tl_table = l.tl_table AND b.tl_row_id = l.tl_row_id AND b.order_id <> l.order_id)`);
          const back = await c.query(`INSERT INTO tl_order_links SELECT b.* FROM ${bLinks} b WHERE NOT EXISTS (SELECT 1 FROM tl_order_links l WHERE l.id = b.id) AND NOT EXISTS (SELECT 1 FROM tl_order_links l WHERE l.tl_table = b.tl_table AND l.tl_row_id = b.tl_row_id)`);
          done.push(`${moved.rowCount} moved Tally links removed, ${back.rowCount} links restored from the copy`);
        }
        if (bAlias) {
          const back = await c.query(`INSERT INTO order_ref_aliases SELECT b.* FROM ${bAlias} b WHERE NOT EXISTS (SELECT 1 FROM order_ref_aliases a WHERE a.id = b.id OR a.alias_key = b.alias_key)`);
          done.push(`${back.rowCount} order refs restored`);
        }
        if (made.length) {
          const del = await c.query('DELETE FROM orders WHERE id = ANY($1)', [made]);
          done.push(`${del.rowCount} supply-history orders deleted`);
        }
      }
      // RM fixes: lot weights, legacy bars / bar lengths and indent bar totals back from the run's copy.
      if (r.job === 'RM_FIX_0612') {
        const bl = bk('rm_receipt_lots');
        if (bl) {
          const w = await c.query(`UPDATE rm_receipt_lots x SET wt_kg = b.wt_kg FROM ${bl} b WHERE x.id = b.id AND x.wt_kg IS DISTINCT FROM b.wt_kg`);
          done.push(`${w.rowCount} receipt lot weights restored (vendor checks: press Re-check on the receipt)`);
        }
        const bil = bk('rm_indent_lines');
        if (bil) {
          const w = await c.query(`UPDATE rm_indent_lines x SET bars = b.bars, bar_length_mm = b.bar_length_mm FROM ${bil} b JOIN rm_indents i ON i.id = b.indent_id AND i.status = 'LEGACY' WHERE x.id = b.id AND (x.bars IS DISTINCT FROM b.bars OR x.bar_length_mm IS DISTINCT FROM b.bar_length_mm)`);
          done.push(`${w.rowCount} legacy indent lines restored`);
        }
        const bi = bk('rm_indents');
        if (bi) {
          const w = await c.query(`UPDATE rm_indents x SET total_bars = b.total_bars FROM ${bi} b WHERE x.id = b.id AND x.status = 'LEGACY' AND x.total_bars IS DISTINCT FROM b.total_bars`);
          done.push(`${w.rowCount} legacy indent bar totals restored`);
        }
      }
      // Section re-key: every *section_key (and master_versions.record_key, rm_purchase_items.active, section_master
      // .active if present) back from the run's copy by id; lot weights as RM_FIX_0612.
      if (r.job === 'SECTION_REKEY_0612') {
        let keys = 0;
        const skipped: string[] = [];
        for (const b of r.backup_tables as string[]) {
          const t = b.slice(`bk_maint${id}_`.length);
          if (!/^[a-z_][a-z0-9_]*$/.test(t)) continue;
          const cs = (await c.query<{ c: string }>(`SELECT column_name AS c FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 AND (column_name LIKE '%section_key' OR (table_name = 'master_versions' AND column_name = 'record_key') OR (table_name IN ('rm_purchase_items', 'section_master') AND column_name = 'active'))`, [t])).rows.map((x) => x.c);
          if (!cs.length) continue;
          const hasId = (await c.query(`SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 AND column_name = 'id'`, [t])).rowCount;
          if (!hasId) {
            skipped.push(t);
            continue;
          }
          for (const col of cs) {
            const u = await c.query(`UPDATE "${t}" x SET "${col}" = b."${col}" FROM ${b} b WHERE x.id = b.id AND x."${col}" IS DISTINCT FROM b."${col}"`);
            keys += u.rowCount ?? 0;
          }
        }
        done.push(`${keys} section keys / flags restored${skipped.length ? ` (no id column, not restored: ${skipped.join(', ')})` : ''}`);
        const bl = bk('rm_receipt_lots');
        if (bl) {
          const w = await c.query(`UPDATE rm_receipt_lots x SET wt_kg = b.wt_kg FROM ${bl} b WHERE x.id = b.id AND x.wt_kg IS DISTINCT FROM b.wt_kg`);
          done.push(`${w.rowCount} receipt lot weights restored (vendor checks: press Re-check on the receipt)`);
        }
      }
      // Seven roles: logins get their old role back from the run's copy (sessions renewed).
      const bu = bk('users');
      if (r.job === 'ROLES_7' && bu) {
        const back = await c.query(`UPDATE users u SET role = b.role, session_version = u.session_version + 1 FROM ${bu} b WHERE u.id = b.id AND u.role IS DISTINCT FROM b.role AND b.role LIKE '%Execution%'`);
        done.push(`${back.rowCount} logins back to their old role`);
      }
      const bl = bk('register_lines');
      if (r.job === 'PBI' && bl) {
        const nl = await c.query(`DELETE FROM register_lines WHERE source = 'PBI_0612' AND NOT EXISTS (SELECT 1 FROM ${bl} b WHERE b.id = register_lines.id)`);
        done.push(`${nl.rowCount} new register lines deleted`);
        const bp = bk('register_planning_lots');
        if (bp) {
          const lots = await c.query(`DELETE FROM register_planning_lots WHERE source = 'PBI_0612' AND NOT EXISTS (SELECT 1 FROM ${bp} b WHERE b.id = register_planning_lots.id)`);
          done.push(`${lots.rowCount} new planning lots deleted`);
        }
        const cols = ['rm_order_qty', 'rm_order_length_mm', 'rm_received_qty', 'job_allocated_date', 'job_actual_return_date', 'drawing_url', 'indent_kind', 'indent_no', 'indent_note', 'process_done', 'job_work', 'flags', 'corrected_at', 'correction'];
        const rs = await c.query(`UPDATE register_lines r SET ${cols.map((x) => `${x} = b.${x}`).join(', ')} FROM ${bl} b WHERE r.id = b.id AND r.corrected_at IS DISTINCT FROM b.corrected_at AND r.corrected_at >= $1`, [r.started_at]);
        done.push(`${rs.rowCount} completed register lines restored`);
      }
      const n = `${done.join('; ')}. Not undone: legacy store rows (append-only), supplied_trace / legacy_corrections (rebuilt on the next run), edit_logs (audit).`;
      await c.query(`UPDATE app_maintenance_runs SET undone_at = now(), undone_by = $2, undo_note = $3 WHERE id = $1`, [id, user.name, n]);
      await c.query('COMMIT');
      return n;
    } catch (e) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw new UserError(`Undo failed and was rolled back: ${(e as Error).message}`);
    }
  });
  await log(user, `undo run #${id}`, null, { undone: id, note });
  return `Run #${id} undone: ${note}`;
}
