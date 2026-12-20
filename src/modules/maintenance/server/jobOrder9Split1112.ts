// ORDER9_SPLIT_1112 (Puja 11-12-2026, rule 236): remove the duplicate open qty between OZ26826-003 (order 9, Badarpur
// DTR fencing, 100 sets – supplied and billed, M1 / M2 short) and OZ26D08-001 (order 29, the 33 balance sets, formerly
// "PO AWAITED – ADV-33SETS", BOM CPL0000108 Rev 2 / 3). Pure rules in src/lib/orders/order9Split.ts.
//  Dry run (Step 0 report – nothing written; apply only after Puja's "go"):
//   - per mark of both orders: BOM qty (sets × pcs per set), supplied (recorded), cut, ready (last stage of the mark's
//     route), in process, allocated (approved / pending), planned not cut, open now and after the apply;
//   - every row linked to order 9 (and order 29): store rows, cut pieces, stock allocations, approval requests, lot
//     allocations, cutting jobs, card lines, indents; the Tally invoices mapped to the orders; the BOM multiplier
//     history (edit_logs + the earlier jobs OZ26826_SPLIT_0912 / HINGE_PARTS_OZ26826 / ORDER9_M1M2_0912 /
//     AANCHAL_1340_0912 …);
//   - Step 3 (list only): cutting jobs / allocations / lot bars still on order 9 for marks now supplied – bars / kg
//     locked, pcs recorded, proposal "close as complete" / "release bars to free stock" (Puja decides; no change).
//  Apply:
//   1. order 9 = 100 sets: the set PO line / order line qty, the current BOM lines' multiplier (sets, total qty, kg);
//      every mark except the short marks (M1, M2) recorded SUPPLIED in order_mark_supply – 100 sets × pcs per set,
//      "Supplied – legacy dispatch (billed, invoices mapped)" with the mapped Tally invoices (a record: no dispatch,
//      challan or e-way bill, Tally untouched); M1 / M2 = SHORT_SUPPLY row (owed = 100 × pcs per set − supplied),
//      "Short supply – to be supplied against OZ26826-003", BOM line text labelled; remark "Part dispatched – M1/M2 short
//      supply pending" (status stays derived – never closed / short-closed);
//   2. order 29: BOM multiplier exactly 33 (old → new reported). Its open qty nets its own cut pieces / allocations /
//      cutting lines (report) – it never carries order 9's M1 / M2 shortage, order 9 never its 33 sets.
//  Undo: the run's order_mark_supply rows deleted (rows it switched off active again), BOM lines / PO lines / order
//  lines / order remark back from the run's copy (ids from its edit_logs). Needs migration 20261219120000_order_mark_supply.
//  Step 3 apply (box step3=release|withdraw, Puja 11-12-2026 "release the bars to free stock, withdraw the 4"): ONLY Step
//  3 (steps 1–2 applied before; the short marks are read from the supply records, nothing re-recorded); the Step 3 list
//  is recomputed exactly as the report does and only its "release bars to free stock" / "withdraw (pending – Puja
//  decides)" rows are applied (pure selection step3Action):
//   - cutting job (nothing cut / pulled, no started job card): every line planned → 0 with applyJobLineCut (the stock-first
//     plan reduction – a line at 0 is never deleted) + hold "Released – …", job bars → bars pulled (as markStockShort
//     reduces a job's bars) – the store row / lot bars it reserved are free of the job;
//   - card line on a DRAFT plan (card open, nothing entered): planned → 0, closed, card operations / pieces down with
//     applyCardReduction (the draft-card edit path of stock first); a card left with no open line is closed and its bars
//     come off the draft plan line (free on plans); a released / entered card is never touched (listed);
//   - store row reserved to the order: reservation cleared (free stock, as the met-from-stock undo does);
//   - lot bars that leave OZ26826-003 (a released "Received lot bars" row, or the bars a released job locked on a lot of
//     a section without short-supply need): placed by the allocation rule (sharesForFreedBars – other live orders by
//     priority, rest Free, never OZ26826-003) and written with reallocateLot (MANUAL rows, so the automatic rebuild does not
//     hand them back to the order's indent line), then the cutting plan of the orders that gained bars is re-run;
//   - pending stock allocation: WITHDRAWN (edit_logs, plan log); its request withdrawn with withdrawApprovalRequest when no
//     pending line is left; a pending stock-assign request: withdrawApprovalRequest.
//  Step 3 undo: rows back from the run's copy (ids from its edit_logs), the lots' allocation as before (undoLotRemap),
//  plan log rows of the run deleted, the re-run cutting plans of the gaining orders back from the copy.
import { Prisma } from '@prisma/client';
import { FACTORY_OWNER_NAME, OFFICE_OWNER_NAME } from '@/lib/people/owners';
import type { Client as PgClient } from 'pg';
import type { AuthUser } from '@/lib/auth/server';
import { needUser, type JobCtx, type JobReport } from './jobTypes';
import {
  OLD_SHORT_TEXT, ORDER29_PO_KEY, ORDER29_SETS, ORDER9_PO_KEY, ORDER9_SETS, PUJA_READY_29, SHORT_LABEL, STAGE_NOTE, STEP3_DEFAULT_REASON, STEP3_KEEP, STEP3_RELEASED, SUPPLIED_LABEL, SUPPLY_KIND, WRONG_SETS,
  compareFigures, isSetUnit, labelDescription, looseMark, lotBarsToFree, markBalance, markKey, markTotals, moveShares, multiplierFix, parseSplitInput, shortFromRecords, step3Action, step3Proposal, supplyPlan,
  type BomLine, type MarkTotal, type Step3Decision, type Step3In, type Step3Kind, type Step3Want,
} from '@/lib/orders/order9Split';
import { sameSection } from '@/lib/rm/lotRemap';

export const ORDER9_SPLIT_TAG = 'ORDER9_SPLIT_1112';
export const ORDER9_SPLIT_LABEL =
  'OZ26826-003 / OZ26D08-001 – no duplicate open qty (Puja 11-12-2026, rule 236): DRY RUN = Step 0 report per mark of both orders (BOM qty = sets × pcs per set, supplied, cut, ready, in process, allocated, open now / after), every stock row / cut piece / allocation / lot allocation / cutting job / card line / indent of order 9 (and 29), the mapped Tally invoices, the BOM multiplier history, and Step 3 (cutting jobs / allocations still on order 9 for supplied marks, proposal for Puja). APPLY (only after Puja\'s "go"): OZ26826-003 = 100 sets (PO / order line, BOM multiplier), every mark except M1 / M2 recorded "Supplied – legacy dispatch (billed, invoices mapped)" against the 2 mapped invoices (a record – no dispatch / challan / e-way bill), M1 / M2 "Short supply – to be supplied against OZ26826-003" (open = 100 × pcs per set − supplied), remark "Part dispatched – M1/M2 short supply pending" (never closed); OZ26D08-001 BOM multiplier exactly 33. STEP 3 (box step3=release|withdraw, after steps 1–2): only Step 3 – the list recomputed as the report does; "release bars to free stock" rows: cutting jobs → planned 0 + released (job bars freed), draft card lines → removed from the card (empty card closed, its bars off the draft plan), store rows reserved to the order freed, lot bars leaving the order placed by the allocation rule (other live orders by priority, rest Free); "withdraw" rows: pending allocations / requests withdrawn; "close as complete" / "keep for the short supply" never touched; the dry run lists what happens to each row. Undo restores. Needs migration 20261219120000_order_mark_supply.';
export const ORDER9_SPLIT_INPUT_HELP =
  'Empty = M1 / M2 short, nothing else typed (the normal run). Optional: short=M1|M2|K1 (marks that stay short on OZ26826-003 – e.g. the hinge parts if they were not supplied); supplied.M1=<pcs>; supplied.M2=<pcs>; reason=<text> (M1 / M2 pieces Puja confirms were supplied with the 100 sets – recorded supplied, open = owed − that). Step 3 only (after steps 1–2 were applied): step3=release|withdraw (one or both, "|" between); reason=<text without commas> (optional) – short / supplied are then read from the supply records (leave them out).';

type Row = Record<string, unknown>;
const num = (v: unknown) => (v == null || v === '' ? 0 : Number(v) || 0);
const numOrNull = (v: unknown) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const r2 = (v: number) => Math.round(v * 100) / 100;
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const CUT_OPS = ['CROPPING', 'SHEARING'];
const REV1_DAY = '2026-12-11';
/** Earlier jobs that set / used the 100 / 33 / 133 / 165-set figures (history sheet). */
const HISTORY_JOBS = ['ORDER9_REPORT_0912', 'OZ26826_SPLIT_0912', 'HINGE_PARTS_OZ26826', 'ORDER9_M1M2_0912', 'AANCHAL_1340_0912', 'FENCING_READY_65_0912', 'MAIL_JOBCARDS_33SETS_0912', 'ORDER29_DRAWINGS_0912', 'STOCK_TO_INDENTS_0912', 'LOT_REMAP_1112', 'ORDER9_SPLIT_1112'];

interface OrderData {
  id: number;
  po: string;
  sets: number;
  remarks: string | null;
  cancelStatus: string | null;
  upload: Row | null;
  lines: (BomLine & { row: Row })[];
  marks: MarkTotal[];
  cut: Map<string, number>;
  ready: Map<string, number>;
  route: Map<string, string>;
  approved: Map<string, number>;
  pending: Map<string, number>;
  readyAssigned: Map<string, number>;
  jobsNotCut: Map<string, number>;
  cardsNotCut: Map<string, number>;
  rev1: Map<string, number>;
  supplied: Map<string, number>;
  /** Marks with an active SHORT_SUPPLY row. */
  shortRec: Set<string>;
  linked: Row[];
  jobs: Row[];
  cardLines: Row[];
  allocs: Row[];
  requests: Row[];
  lotAllocs: Row[];
  storeRows: Row[];
}

export async function runOrder9Split1112(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const apply = ctx.apply && !!user;
  const input = parseSplitInput(ctx.inputText);
  const { prisma } = await import('@/lib/prisma');
  const q = <T = Row>(text: string, ...a: unknown[]) => prisma.$queryRawUnsafe<T[]>(text, ...a);
  const flags: Row[] = [];
  const flag = (order: string, what: string, note: string) => flags.push({ Order: order, What: what, Note: note });

  // ---------------------------------------------------------------- orders
  // By the PO no. (letters / digits); the 33-set order by its placeholder only while the fresh PO is not on it.
  const findOrder = async (key: string, alt?: string) => {
    const cols = `SELECT id, po_number, docket_no, cancel_status, remarks FROM orders`;
    let rows = await q(`${cols} WHERE regexp_replace(upper(po_number), '[^A-Z0-9]', '', 'g') = $1 ORDER BY id`, key);
    if (!rows.length && alt) rows = await q(`${cols} WHERE po_number = $1 ORDER BY id`, alt);
    if (rows.length !== 1) throw new Error(`${rows.length ? 'More than one order' : 'No order'} with PO ${key}${alt ? ` / ${alt}` : ''} – nothing done.`);
    return rows[0];
  };
  const o9 = await findOrder(ORDER9_PO_KEY);
  const o29 = await findOrder(ORDER29_PO_KEY, 'PO AWAITED – ADV-33SETS');
  if (Number(o9.id) !== 9) flag(String(o9.po_number), 'Order id', `order id ${o9.id} (Puja: order 9) – PO no. used`);
  if (Number(o29.id) !== 29) flag(String(o29.po_number), 'Order id', `order id ${o29.id} (Puja: order 29) – PO no. used`);
  for (const o of [o9, o29]) if (o.cancel_status) flag(String(o.po_number), 'Order status', `cancel_status ${o.cancel_status} – check before apply`);

  const hasCol = async (t: string, c: string) => (await q(`SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 AND column_name = $2`, t, c)).length > 0;
  const scopeCols = (await hasCol('bom_pieces', 'scope_removed')) && (await hasCol('bom_pieces', 'client_supply'));
  const supplyReady = !!(await q<{ t: string | null }>(`SELECT to_regclass('order_mark_supply')::text AS t`))[0]?.t;
  if (!supplyReady) flag('both', 'Migration', 'order_mark_supply not there yet – apply migration 20261219120000_order_mark_supply on Admin › Maintenance (DB backup first); the dry run shows what would be recorded');

  const { cutPiecesByMark } = await import('@/modules/production/server/cutSoFar');
  const { markRoutesFor } = await import('@/modules/production/server/markRoutes');
  const { offCardStageInput } = await import('@/lib/planning/prodStages');

  const load = async (o: Row, sets: number): Promise<OrderData> => {
    const id = Number(o.id);
    const po = String(o.po_number);
    const [upload] = await q(`SELECT id, file_name, status, created_at::text AS created_at, uploaded_by_name FROM bom_uploads WHERE order_id = $1 ORDER BY id DESC LIMIT 1`, id);
    const raw = upload
      ? await q(
          `SELECT id, row_no, mark_no, description, section, section_key, length_mm, qty_per_set, sets, total_qty, kg_per_m, unit_wt_kg, total_wt_kg, ${scopeCols ? 'scope_removed, client_supply' : 'false AS scope_removed, false AS client_supply'} FROM bom_pieces WHERE upload_id = $1 ORDER BY row_no, id`,
          upload.id,
        )
      : [];
    const lines = raw.map((p) => ({ id: Number(p.id), mark: (p.mark_no as string | null) ?? null, qtyPerSet: numOrNull(p.qty_per_set), sets: numOrNull(p.sets), totalQty: numOrNull(p.total_qty), unitWtKg: numOrNull(p.unit_wt_kg), totalWtKg: numOrNull(p.total_wt_kg), outOfScope: !!p.scope_removed || !!p.client_supply, row: p }));
    const marks = markTotals(lines, sets);
    const markSet = new Set(marks.map((m) => m.mark));
    const cut = new Map<string, number>();
    for (const c of await cutPiecesByMark(prisma, [id])) cut.set(c.mark, (cut.get(c.mark) ?? 0) + Number(c.pieces));
    // Pieces per stage (production entries) → ready = done at the last stage of the mark's route (cutting only = cut).
    const byOp = await q<{ mark: string; op: string; pcs: number }>(`SELECT upper(btrim(mark_no)) AS mark, operation AS op, coalesce(sum(pieces), 0)::int AS pcs FROM production_entries WHERE order_id = $1 GROUP BY 1, 2`, id);
    const routes = await markRoutesFor(id);
    const ready = new Map<string, number>();
    const route = new Map<string, string>();
    for (const m of new Set([...markSet, ...byOp.map((x) => x.mark)])) {
      const made: Record<string, number> = {};
      for (const x of byOp.filter((y) => y.mark === m)) made[x.op] = (made[x.op] ?? 0) + Number(x.pcs);
      const ops = routes.get(m)?.ops ?? ['CROPPING'];
      const st = offCardStageInput(ops, made);
      ready.set(m, st.made[ops[ops.length - 1]] ?? 0);
      route.set(m, ops.join(' > '));
    }
    const allocs = await q(
      `SELECT id, source_kind, source_id, section_key, source_length_mm, bars, upper(btrim(mark_no)) AS mark, cut_length_mm, pcs, kg, status, approval_request_id, reserved_stock_id, created_by_name, created_at::text AS created_at FROM stock_allocations WHERE order_id = $1 ORDER BY id`,
      id,
    ).catch(() => [] as Row[]);
    const approved = new Map<string, number>();
    const pending = new Map<string, number>();
    const readyAssigned = new Map<string, number>();
    const add = (m: Map<string, number>, k: string, n: number) => m.set(k, (m.get(k) ?? 0) + n);
    for (const a of allocs) {
      if (a.status === 'APPROVED') add(approved, String(a.mark), num(a.pcs));
      if (a.status === 'PENDING') add(pending, String(a.mark), num(a.pcs));
      if (a.source_kind === 'CUT_PIECE' && (a.status === 'APPROVED' || a.status === 'PENDING')) add(readyAssigned, String(a.mark), num(a.pcs));
    }
    const requests = await q(
      `SELECT id, type, status, summary, payload, requested_by_name, requested_at::text AS requested_at FROM approval_requests WHERE order_id = $1 AND status IN ('PENDING', 'APPLYING', 'APPROVED') ORDER BY id`,
      id,
    );
    // Stock-assign requests (one store row → order) carry their mark lines in the payload; allocation requests are the
    // stock_allocations rows above (not counted twice).
    for (const r of requests.filter((x) => x.type === 'STOCK_ASSIGN')) {
      const ls = ((r.payload as { lines?: { markNo?: string; pcs?: number }[] } | null)?.lines ?? []).filter((l) => l && l.markNo);
      for (const l of ls) add(r.status === 'APPROVED' ? approved : pending, markKey(l.markNo), num(l.pcs));
    }
    const lotAllocs = await q(
      `SELECT a.id, a.lot_id, a.bars, a.kg, a.basis, a.reason, a.created_by_name, a.created_at::text AS created_at, l.section_key, l.section_label, l.measured_length_mm, l.nos, l.decision, r.receipt_no, r.invoice_no, r.receipt_date::text AS receipt_date
       FROM rm_lot_allocations a JOIN rm_receipt_lots l ON l.id = a.lot_id JOIN rm_receipts r ON r.id = l.receipt_id WHERE a.order_id = $1 AND a.active ORDER BY a.id`,
      id,
    ).catch(() => [] as Row[]);
    const jobs = await q(
      `SELECT j.id AS job_id, j.job_no, j.source_type, j.source_id, j.source_ref, j.section_key, j.section_label, j.bar_length_mm, j.bars, j.bars_pulled, j.hold_reason, j.created_by_name, j.created_at::text AS created_at, (j.created_at + interval '330 minutes')::date::text AS created_day,
              l.id AS line_id, upper(btrim(l.mark_no)) AS mark, l.length_mm, l.pieces_planned, l.hold_reason AS line_hold,
              coalesce((SELECT sum(b.pieces_cut) FROM production_job_bookings b WHERE b.job_line_id = l.id), 0)::int AS booked_cut,
              coalesce((SELECT sum(e.pieces) FROM production_entries e WHERE e.job_line_id = l.id AND e.operation = ANY($2::text[])), 0)::int AS entry_cut,
              (SELECT count(*) FROM production_cards c WHERE c.job_id = j.id AND c.status <> 'CLOSED')::int AS open_cards
       FROM production_jobs j JOIN production_job_lines l ON l.job_id = j.id WHERE j.order_id = $1 ORDER BY j.id, l.id`,
      id,
      CUT_OPS,
    );
    const cardLines = await q(
      `SELECT l.card_line_id, l.card_id, l.card_no, upper(btrim(l.mark_no)) AS mark, l.cut_length_mm, l.planned_pcs, l.status, c.status AS card_status, c.section_key, c.bar_length_mm, c.bars_used, c.created_at::text AS created_at, (c.created_at + interval '330 minutes')::date::text AS created_day, p.plan_no, p.status AS plan_status, p.plan_date::text AS plan_date,
              coalesce((SELECT sum(e.qty_made) FROM production_entry e WHERE e.card_line_id = l.card_line_id AND e.operation = ANY($2::text[])), 0)::int AS cut,
              (SELECT count(*) FROM production_entry e WHERE e.card_id = c.card_id)::int AS card_entries
       FROM production_card_line l JOIN production_card c ON c.card_id = l.card_id JOIN daily_plan p ON p.plan_id = c.plan_id WHERE l.order_id = $1 ORDER BY l.card_line_id`,
      id,
      CUT_OPS,
    );
    const jobsNotCut = new Map<string, number>();
    const cardsNotCut = new Map<string, number>();
    const rev1 = new Map<string, number>();
    const isRev1 = (text: unknown, at: unknown) => /\bRev\s*\.?\s*1\b/i.test(String(text ?? '')) || String(at ?? '').slice(0, 10) === REV1_DAY;
    for (const j of jobs) {
      const left = Math.max(0, num(j.pieces_planned) - Math.max(num(j.booked_cut), num(j.entry_cut)));
      if (!j.hold_reason && !j.line_hold) add(jobsNotCut, String(j.mark), left);
      if (isRev1(j.source_ref, j.created_day)) add(rev1, String(j.mark), num(j.pieces_planned));
    }
    for (const c of cardLines) {
      const open = c.status === 'OPEN' && c.card_status !== 'CLOSED' && c.plan_status !== 'CLOSED';
      if (open) add(cardsNotCut, String(c.mark), Math.max(0, num(c.planned_pcs) - num(c.cut)));
      if (isRev1(c.plan_no, c.plan_date === REV1_DAY ? c.plan_date : c.created_day)) add(rev1, String(c.mark), num(c.planned_pcs));
    }
    // Requests naming "Cutting order Rev 1" (the 11-12-2026 cutting order, built by another job): their mark lines.
    for (const r of requests.filter((x) => /cutting order rev\s*1/i.test(String(x.summary ?? '')))) {
      for (const l of ((r.payload as { lines?: { markNo?: string; pcs?: number }[] } | null)?.lines ?? []).filter((x) => x?.markNo)) add(rev1, markKey(l.markNo), num(l.pcs));
    }
    // Store rows / cut pieces reserved to the order's indents or naming its PO no. (the 33-set order also by its
    // placeholder "ADV-33SETS").
    const names = [`%${po}%`, `%${po.replace(/[^A-Za-z0-9]/g, '')}%`, ...(id === Number(o29.id) ? ['%ADV-33SETS%'] : [])];
    const storeRows = await q(
      `SELECT id, section, section_key, length_mm, qty, kind, location, note, reserved_indent_no, not_to_cut, for_piece_length_mm FROM rm_store_stock
       WHERE active AND (reserved_indent_no LIKE $1 OR note ILIKE ANY($2::text[])) ORDER BY id`,
      `IND-${id}-%`,
      names,
    );
    const cutPieces = await q(
      `SELECT id, section_key, section_label, length_mm, pcs, mark_no, from_order_id, location, note FROM cut_piece_stock WHERE active AND (from_order_id = $1 OR note ILIKE ANY($2::text[]) OR id IN (SELECT source_id FROM stock_allocations WHERE order_id = $1 AND source_kind = 'CUT_PIECE')) ORDER BY id`,
      id,
      names,
    ).catch(() => [] as Row[]);
    // Lots received against the order's indents (wherever their bars are allocated now).
    const lots = await q(
      `SELECT l.id, l.section_key, l.section_label, l.measured_length_mm, l.nos, l.decision, r.receipt_no, r.invoice_no, r.receipt_date::text AS receipt_date,
              (SELECT string_agg(coalesce(o.po_number, 'Free') || ' ' || a.bars, ', ' ORDER BY a.id) FROM rm_lot_allocations a LEFT JOIN orders o ON o.id = a.order_id WHERE a.lot_id = l.id AND a.active) AS shares
       FROM rm_receipt_lots l JOIN rm_receipts r ON r.id = l.receipt_id WHERE r.order_id = $1 ORDER BY l.id`,
      id,
    ).catch(() => [] as Row[]);
    const indents = await q(
      `SELECT i.indent_no, i.kind, i.status, l.id AS line_id, l.section_label, l.section_key, l.bar_length_mm, l.line_type, l.for_mark, l.bars, l.wt_kg, l.ordered_to_kind, l.order_ref FROM rm_indents i JOIN rm_indent_lines l ON l.indent_id = i.id WHERE i.order_id = $1 ORDER BY i.id, l.id`,
      id,
    );
    const supplied = new Map<string, number>();
    const shortRec = new Set<string>();
    if (supplyReady)
      for (const s of await q(`SELECT upper(btrim(mark_no)) AS mark, kind, pcs FROM order_mark_supply WHERE order_id = $1 AND active`, id)) {
        if (s.kind === SUPPLY_KIND.SUPPLIED) add(supplied, String(s.mark), num(s.pcs));
        if (s.kind === SUPPLY_KIND.SHORT) shortRec.add(String(s.mark));
      }

    const linked: Row[] = [
      ...storeRows.map((s) => ({ Order: po, Kind: 'Store row', Id: `#${s.id}`, 'Mark / section': `${s.section} (${s.section_key})`, Qty: `${s.qty} bar(s) × ${s.length_mm} mm (${s.kind})`, Status: s.not_to_cut ? `Not to be cut: ${s.not_to_cut}` : (s.reserved_indent_no ?? 'not reserved'), Date: '', Note: String(s.note ?? '').slice(0, 200) })),
      ...cutPieces.map((c) => ({ Order: po, Kind: 'Cut piece / finished part', Id: `#${c.id}`, 'Mark / section': `${c.mark_no ?? '–'} ${c.section_label ?? c.section_key}`, Qty: `${c.pcs} pcs × ${c.length_mm} mm`, Status: c.location ?? '', Date: '', Note: String(c.note ?? '').slice(0, 200) })),
      ...allocs.map((a) => ({ Order: po, Kind: `Stock allocation (${a.source_kind})`, Id: `#${a.id}`, 'Mark / section': `${a.mark} ${a.section_key} ${a.cut_length_mm} mm`, Qty: `${a.pcs} pcs from ${a.bars} × ${a.source_length_mm} mm (source #${a.source_id})`, Status: `${a.status}${a.approval_request_id ? ` – request #${a.approval_request_id}` : ''}`, Date: String(a.created_at ?? '').slice(0, 10), Note: `by ${a.created_by_name ?? '–'}` })),
      ...requests.map((r) => ({ Order: po, Kind: `Approval request ${r.type}`, Id: `#${r.id}`, 'Mark / section': ((r.payload as { lines?: { markNo?: string; pcs?: number }[] } | null)?.lines ?? []).map((l) => `${l.markNo} ${l.pcs ?? ''}`).join(', '), Qty: '', Status: r.status, Date: String(r.requested_at ?? '').slice(0, 10), Note: String(r.summary ?? '').slice(0, 300) })),
      ...lots.map((l) => ({ Order: po, Kind: 'Received lot (receipt of this order)', Id: `lot #${l.id}`, 'Mark / section': `${l.section_label ?? l.section_key} × ${l.measured_length_mm} mm`, Qty: `${l.nos} bar(s)`, Status: `${l.decision} – allocated: ${l.shares ?? 'none'}`, Date: String(l.receipt_date ?? '').slice(0, 10), Note: `${l.receipt_no}${l.invoice_no ? ` / inv ${l.invoice_no}` : ''}` })),
      ...lotAllocs.map((a) => ({ Order: po, Kind: 'Received lot allocation', Id: `#${a.id} (lot #${a.lot_id})`, 'Mark / section': `${a.section_label ?? a.section_key} × ${a.measured_length_mm} mm`, Qty: `${a.bars} of ${a.nos} bar(s), ${num(a.kg)} kg`, Status: `${a.basis} – lot ${a.decision}`, Date: String(a.receipt_date ?? '').slice(0, 10), Note: `${a.receipt_no}${a.invoice_no ? ` / inv ${a.invoice_no}` : ''}${a.reason ? ` – ${String(a.reason).slice(0, 150)}` : ''}` })),
      ...jobs.map((j) => ({ Order: po, Kind: 'Cutting job line', Id: `${j.job_no} / line #${j.line_id}`, 'Mark / section': `${j.mark} ${j.section_label ?? j.section_key} ${j.length_mm ?? ''} mm`, Qty: `${j.pieces_planned} pcs planned, cut ${Math.max(num(j.booked_cut), num(j.entry_cut))}; job ${j.bars} × ${j.bar_length_mm ?? '–'} mm, pulled ${j.bars_pulled}`, Status: j.hold_reason || j.line_hold ? `HOLD: ${j.hold_reason ?? j.line_hold}` : `${j.open_cards} open card(s)`, Date: String(j.created_at ?? '').slice(0, 10), Note: `${j.source_type} ${String(j.source_ref ?? '').slice(0, 120)} – by ${j.created_by_name ?? '–'}` })),
      ...cardLines.map((c) => ({ Order: po, Kind: 'Production card line', Id: `${c.card_no} / #${c.card_line_id}`, 'Mark / section': `${c.mark} ${c.section_key} ${c.cut_length_mm} mm`, Qty: `${c.planned_pcs} planned, cut ${c.cut}`, Status: `${c.status} (card ${c.card_status}, plan ${c.plan_no} ${c.plan_status})`, Date: String(c.plan_date ?? '').slice(0, 10), Note: `bar ${c.bar_length_mm} mm × ${c.bars_used}` })),
      ...indents.map((l) => ({ Order: po, Kind: `Indent line (${l.kind} ${l.status})`, Id: `${l.indent_no} / #${l.line_id}`, 'Mark / section': `${l.for_mark ?? ''} ${l.section_label ?? l.section_key}`.trim(), Qty: `${l.bars} bar(s) × ${l.bar_length_mm} mm, ${num(l.wt_kg)} kg (${l.line_type})`, Status: `${l.ordered_to_kind}${l.order_ref ? ` ${l.order_ref}` : ''}`, Date: '', Note: '' })),
    ];
    return {
      id, po, sets, remarks: (o.remarks as string | null) ?? null, cancelStatus: (o.cancel_status as string | null) ?? null, upload: upload ?? null, lines, marks, cut, ready, route, approved, pending, readyAssigned, jobsNotCut, cardsNotCut, rev1, supplied, shortRec, linked, jobs, cardLines, allocs, requests, lotAllocs, storeRows,
    };
  };
  const d9 = await load(o9, ORDER9_SETS);
  const d29 = await load(o29, ORDER29_SETS);
  for (const d of [d9, d29]) if (!d.upload) throw new Error(`${d.po} has no BOM – nothing done.`);

  // ---------------------------------------------------------------- Tally invoices mapped (never changed)
  const inv = await q(
    `SELECT tl.order_id, tl.share::float AS share, ts.id, ts.voucher_no, ts.voucher_date::text AS d, ts.voucher_type, ts.party_name, ts.order_ref, ts.item_name, ts.qty::float AS qty, ts.uom, ts.taxable_value::float AS taxable, ts.voucher_total::float AS total, tl.linked_by_name
     FROM tl_order_links tl JOIN tl_sales ts ON ts.id = tl.tl_row_id WHERE tl.tl_table = 'tl_sales' AND tl.order_id = ANY($1::int[]) AND coalesce(ts.voucher_type, '') NOT ILIKE '%credit%' ORDER BY ts.voucher_date, ts.voucher_no, ts.id`,
    [d9.id, d29.id],
  );
  const inv9 = inv.filter((x) => Number(x.order_id) === d9.id);
  const invNos = [...new Set(inv9.map((x) => String(x.voucher_no ?? '').trim()).filter(Boolean))];
  const invIds = inv9.map((x) => String(x.id));
  const totals = new Map<string, number>();
  for (const x of inv9) totals.set(String(x.voucher_no), Math.max(totals.get(String(x.voucher_no)) ?? 0, num(x.total)));
  const invTotal = r2([...totals.values()].reduce((a, b) => a + b, 0));
  const invTaxable = r2(inv9.reduce((a, x) => a + num(x.taxable) * (num(x.share) || 1), 0));
  if (!invNos.length) flag(d9.po, 'Tally invoices', 'NO Tally sales invoice mapped to the order (tl_order_links) – apply refused; map them on Accounts › Sales map first');
  else if (invNos.length !== 2) flag(d9.po, 'Tally invoices', `${invNos.length} invoice(s) mapped (${invNos.join(', ')}) – Puja said 2; the supplied rows name every mapped invoice`);
  if (invNos.length && Math.abs(invTotal - 1_900_000) > 100_000) flag(d9.po, 'Tally invoices', `invoice total Rs ${invTotal.toLocaleString('en-IN')} (Puja: Rs 19.0 L) – check`);
  if (inv.some((x) => Number(x.order_id) === d29.id)) flag(d29.po, 'Tally invoices', `${new Set(inv.filter((x) => Number(x.order_id) === d29.id).map((x) => x.voucher_no)).size} invoice(s) mapped to OZ26D08-001 – nothing recorded supplied for it by this job`);

  // ---------------------------------------------------------------- Step 1 / 2 plans
  const fix9 = multiplierFix(d9.lines, ORDER9_SETS);
  const fix29 = multiplierFix(d29.lines, ORDER29_SETS);
  // Step 3 only (step3=): the short marks as recorded by the earlier apply (SHORT_SUPPLY rows / owed not recorded supplied).
  const shortMarks = input.step3 ? shortFromRecords(d9.marks, d9.supplied, d9.shortRec) : input.short;
  const plan = supplyPlan(d9.marks, shortMarks, d9.supplied, input.step3 ? {} : input.supplied);
  for (const e of input.errors) flag(d9.po, 'Box', e);
  for (const p of plan.filter((x) => x.error)) flag(d9.po, `Mark ${p.mark}`, p.error!);
  const shortSet = new Set(shortMarks.map(looseMark));
  const missingShort = shortMarks.filter((m) => !d9.marks.some((x) => looseMark(x.mark) === looseMark(m)));
  if (input.step3 && !d9.supplied.size) flag(d9.po, 'Step 3', 'no supply recorded on OZ26826-003 yet – apply steps 1–2 first (box without step3=); Step 3 apply is refused');
  if (missingShort.length) flag(d9.po, 'Short marks', `${missingShort.join(', ')} not on the current BOM – check the mark names`);
  for (const l of [...d9.lines, ...d29.lines]) if (l.sets !== null && WRONG_SETS.includes(l.sets)) flag(d9.lines.includes(l) ? d9.po : d29.po, `BOM line #${l.id} ${markKey(l.mark)}`, `${l.sets}-set multiplier on the current BOM – set to ${d9.lines.includes(l) ? ORDER9_SETS : ORDER29_SETS}`);
  // Earlier short-supply figure (ORDER9_M1M2_0912, Rangia store list 24-11-2026) vs owed now.
  for (const m of d9.marks.filter((x) => shortSet.has(looseMark(x.mark)))) {
    const rec = { M1: 225, M2: 90 }[m.mark as 'M1' | 'M2'];
    if (rec !== undefined && rec !== m.bomQty) flag(d9.po, `Mark ${m.mark}`, `owed ${m.bomQty} pcs (100 sets × ${m.qtyPerSet}/set) – the earlier short-supply record (Rangia store 24-11-2026, job ORDER9_M1M2_0912) said ${rec}; if ${m.bomQty - rec} pcs went with the 100 sets, give supplied.${m.mark}=${m.bomQty - rec}; reason=… in the box (nothing recorded otherwise)`);
  }
  for (const l of d9.lines.filter((x) => String(x.row.description ?? '').includes(OLD_SHORT_TEXT) && !shortSet.has(looseMark(x.mark))))
    flag(d9.po, `Mark ${markKey(l.mark)}`, `BOM text said "${OLD_SHORT_TEXT}" (hinge parts, 09-12-2026) – recorded SUPPLIED by Puja's rule 11-12-2026; if not supplied, add it to short= in the box`);
  const outScope = d9.marks.filter((m) => m.outOfScopeLines);
  for (const m of outScope) flag(d9.po, `Mark ${m.mark}`, `${m.outOfScopeLines} line(s) removed from scope / client supply – not recorded supplied`);

  // Order qty = 100 sets (set PO line / order line); order 29's PO qty only reported.
  const poLines9 = await q(`SELECT id, line_no, description, unit, qty::float AS qty, unit_rate::float AS rate, line_value::float AS value FROM order_po_lines WHERE order_id = $1 ORDER BY line_no, id`, d9.id);
  const ordLines9 = await q(`SELECT id, item_name, uom, qty FROM order_lines WHERE order_id = $1 ORDER BY id`, d9.id);
  const poLines29 = await q(`SELECT id, line_no, unit, qty::float AS qty FROM order_po_lines WHERE order_id = $1 ORDER BY line_no, id`, d29.id);
  const setPo = poLines9.filter((l) => isSetUnit(l.unit as string));
  const setOl = ordLines9.filter((l) => isSetUnit(l.uom as string));
  const qtyRows: Row[] = [];
  const poFix = setPo.length === 1 && num(setPo[0].qty) !== ORDER9_SETS ? setPo[0] : null;
  const olFix = setOl.length === 1 && num(setOl[0].qty) !== ORDER9_SETS ? setOl[0] : null;
  for (const l of poLines9) qtyRows.push({ Order: d9.po, Line: `PO line ${l.line_no}`, Unit: l.unit, Old: l.qty, New: poFix && l.id === poFix.id ? ORDER9_SETS : l.qty, Value: poFix && l.id === poFix.id ? `${l.value} → ${l.rate ? r2(num(l.rate) * ORDER9_SETS) : l.value}` : l.value, Note: isSetUnit(l.unit as string) ? (setPo.length > 1 ? 'several set lines – not changed, check' : '') : 'not a set line – not changed' });
  for (const l of ordLines9) qtyRows.push({ Order: d9.po, Line: `Order line #${l.id}`, Unit: l.uom, Old: l.qty, New: olFix && l.id === olFix.id ? ORDER9_SETS : l.qty, Value: '', Note: isSetUnit(l.uom as string) ? (setOl.length > 1 ? 'several set lines – not changed, check' : '') : 'not a set line – not changed' });
  for (const l of poLines29) {
    qtyRows.push({ Order: d29.po, Line: `PO line ${l.line_no}`, Unit: l.unit, Old: l.qty, New: l.qty, Value: '', Note: 'reported only (the PO decides)' });
    if (isSetUnit(l.unit as string) && num(l.qty) !== ORDER29_SETS) flag(d29.po, `PO line ${l.line_no}`, `${l.qty} ${l.unit} on the PO line (Puja: 33 sets) – not changed by this job`);
  }
  if (!setPo.length) flag(d9.po, 'PO line', 'no PO line in sets – order qty not changed');

  // ---------------------------------------------------------------- per-mark sheets
  const planOf = new Map(plan.map((p) => [p.mark, p]));
  const sheet9: Row[] = d9.marks.map((m) => {
    const p = planOf.get(m.mark);
    const recorded = d9.supplied.get(m.mark) ?? 0;
    const after = recorded + (p?.toRecord ?? 0);
    const base = { cut: d9.cut.get(m.mark) ?? 0, ready: d9.ready.get(m.mark) ?? 0, approvedAlloc: d9.approved.get(m.mark) ?? 0, pendingAlloc: d9.pending.get(m.mark) ?? 0, plannedNotCut: (d9.jobsNotCut.get(m.mark) ?? 0) + (d9.cardsNotCut.get(m.mark) ?? 0) };
    const now = markBalance({ ...base, bomQty: m.storedQty, supplied: recorded });
    const aft = markBalance({ ...base, bomQty: m.bomQty, supplied: after });
    return {
      Mark: m.mark, 'BOM lines': m.lineIds.length, 'Pcs / set': m.qtyPerSet, 'Sets on BOM now': [...new Set(d9.lines.filter((l) => markKey(l.mark) === m.mark).map((l) => l.sets))].join(' / '), 'BOM qty now': m.storedQty, [`BOM qty @${ORDER9_SETS} sets`]: m.bomQty,
      'Supplied recorded': recorded, 'Supplied after apply': after, Cut: base.cut, Route: d9.route.get(m.mark) ?? 'CROPPING', 'Ready (last stage)': base.ready, 'In process': aft.inProcess,
      'Allocated – approved': base.approvedAlloc, 'Allocated – pending': base.pendingAlloc, 'Planned not cut (jobs + cards)': base.plannedNotCut,
      'Open now': now.open, 'Open after apply': aft.open, 'Surplus after apply (cut / allocated beyond owed)': aft.over,
      Label: p?.kind === 'SHORT_SUPPLY' ? `${SHORT_LABEL} – owed ${p.openAfter}` : p ? SUPPLIED_LABEL : m.outOfScopeLines ? 'out of scope / client supply' : '',
    };
  });
  const figures = compareFigures(PUJA_READY_29, d29.readyAssigned, d29.marks.map((m) => m.mark));
  for (const f of figures.filter((x) => !x.match)) flag(d29.po, `Mark ${f.mark}`, `Puja's ready figure ${f.puja}: ${f.note}`);
  const fig = new Map(figures.map((f) => [looseMark(f.mark), f.puja]));
  const sheet29: Row[] = d29.marks.map((m) => {
    const recorded = d29.supplied.get(m.mark) ?? 0;
    const base = { cut: d29.cut.get(m.mark) ?? 0, ready: d29.ready.get(m.mark) ?? 0, approvedAlloc: d29.approved.get(m.mark) ?? 0, pendingAlloc: d29.pending.get(m.mark) ?? 0, plannedNotCut: (d29.jobsNotCut.get(m.mark) ?? 0) + (d29.cardsNotCut.get(m.mark) ?? 0) };
    const b = markBalance({ ...base, bomQty: m.bomQty, supplied: recorded });
    return {
      Mark: m.mark, 'Pcs / set': m.qtyPerSet, 'Sets on BOM now': [...new Set(d29.lines.filter((l) => markKey(l.mark) === m.mark).map((l) => l.sets))].join(' / '), 'BOM qty now': m.storedQty, [`BOM qty @${ORDER29_SETS} sets`]: m.bomQty,
      'Supplied recorded': recorded, Cut: base.cut, Route: d29.route.get(m.mark) ?? 'CROPPING', 'Ready (last stage)': base.ready, 'In process': b.inProcess,
      'Ready assigned (cut pieces / finished parts allocated)': d29.readyAssigned.get(m.mark) ?? 0, "Puja's ready figure": fig.get(looseMark(m.mark)) ?? '',
      'Allocated – approved': base.approvedAlloc, 'Allocated – pending': base.pendingAlloc, 'On cutting jobs (not cut)': d29.jobsNotCut.get(m.mark) ?? 0, 'On card lines (not cut)': d29.cardsNotCut.get(m.mark) ?? 0, 'Rev 1 cutting order lines (11-12-2026)': d29.rev1.get(m.mark) ?? 0,
      'Open (after cut / approved)': b.open, 'Open after pending allocations': b.openAfterPending, 'Still to plan': b.toPlan, Surplus: b.over,
    };
  });
  if (d29.supplied.size) flag(d29.po, 'Supply records', `order_mark_supply rows on OZ26D08-001 (${[...d29.supplied].map(([k, v]) => `${k} ${v}`).join(', ')}) – check: the 33 sets are not supplied`);
  // Order 29 never carries order 9's M1 / M2 shortage: an order-29 row naming OZ26826-003 for M1 / M2 is listed.
  for (const a of d29.allocs.filter((x) => ['M1', 'M2'].includes(String(x.mark)) && x.status !== 'REJECTED' && x.status !== 'WITHDRAWN')) flag(d29.po, `Allocation #${a.id} ${a.mark}`, `${a.pcs} pcs ${a.status} on OZ26D08-001 – counts against its own 33-set ${a.mark} (${d29.marks.find((m) => m.mark === a.mark)?.bomQty ?? '?'}), never OZ26826-003's short supply`);
  for (const r of d9.requests.filter((x) => /ADV-33SETS|33\s*SETS|OZ26D08/i.test(String(x.summary ?? '')))) flag(d9.po, `Request #${r.id}`, `${r.type} ${r.status} on OZ26826-003 names the 33 sets: "${String(r.summary).slice(0, 120)}" – move / decide (not changed)`);

  // ---------------------------------------------------------------- Step 3 (list only)
  const markSupplied = (m: string) => !shortSet.has(looseMark(m)) && d9.marks.some((x) => x.mark === m);
  const kgm = new Map<string, number>();
  for (const l of d9.lines) if (numOrNull(l.row.kg_per_m)) kgm.set(markKey(l.mark), num(l.row.kg_per_m));
  const open9AfterBySection: { section: string; open: number }[] = d9.marks
    .filter((m) => shortSet.has(looseMark(m.mark)))
    .map((m) => {
      const ln = d9.lines.find((l) => markKey(l.mark) === m.mark);
      return { section: String(ln?.row.section ?? ln?.row.section_key ?? ''), open: Math.max(0, m.bomQty - (d9.supplied.get(m.mark) ?? 0) - (planOf.get(m.mark)?.toRecord ?? 0)) };
    });
  const sectionNeed = (sec: string) => open9AfterBySection.filter((x) => x.section && sameSection(x.section, sec)).reduce((a, x) => a + x.open, 0);
  const step3: Row[] = [];
  // Structured rows for the Step 3 apply (same order as the sheet).
  const s3: S3Item[] = [];
  const push3 = (kind: Step3Kind, id: number, row: Row, data: Row, lines: Row[] = []) => {
    s3.push({ kind, id, row, data, lines });
    step3.push(row);
  };
  const jobsById = new Map<number, Row[]>();
  for (const j of d9.jobs) jobsById.set(Number(j.job_id), [...(jobsById.get(Number(j.job_id)) ?? []), j]);
  for (const [, ls] of jobsById) {
    const j = ls[0];
    const supplied = ls.every((l) => markSupplied(String(l.mark)));
    const pcs = ls.reduce((a, l) => a + Math.max(num(l.booked_cut), num(l.entry_cut)), 0);
    const k = kgm.get(String(ls[0].mark)) ?? null;
    const kg = k && j.bar_length_mm ? r3(num(j.bars) * (num(j.bar_length_mm) / 1000) * k) : null;
    push3('JOB', Number(j.job_id), {
      Kind: 'Cutting job', Ref: j.job_no, Section: `${j.section_label ?? j.section_key} × ${j.bar_length_mm ?? '–'} mm`, Marks: ls.map((l) => `${l.mark} × ${l.pieces_planned}`).join(', '), 'Bars locked': num(j.bars) - num(j.bars_pulled), 'Bars pulled': j.bars_pulled, 'kg locked': kg ?? '–',
      'Pcs recorded': pcs, 'Marks supplied?': supplied ? 'yes – all' : ls.some((l) => markSupplied(String(l.mark))) ? 'part' : 'no (short supply)', Proposal: step3Proposal({ markSupplied: supplied, pcsRecorded: pcs, barsPulled: num(j.bars_pulled) }), Note: `${String(j.source_ref ?? '').slice(0, 100)} – made ${String(j.created_at).slice(0, 10)} by ${j.created_by_name ?? '–'}`,
    }, j, ls);
  }
  for (const c of d9.cardLines.filter((x) => x.status === 'OPEN' && x.card_status !== 'CLOSED')) {
    const sup = markSupplied(String(c.mark));
    push3('CARD_LINE', Number(c.card_line_id), { Kind: 'Production card line', Ref: `${c.card_no} #${c.card_line_id}`, Section: `${c.section_key} × ${c.bar_length_mm} mm`, Marks: `${c.mark} × ${c.planned_pcs}`, 'Bars locked': c.bars_used, 'Bars pulled': '', 'kg locked': '–', 'Pcs recorded': c.cut, 'Marks supplied?': sup ? 'yes' : 'no (short supply)', Proposal: step3Proposal({ markSupplied: sup, pcsRecorded: num(c.cut) }), Note: `plan ${c.plan_no} ${c.plan_status}` }, c);
  }
  for (const a of d9.allocs.filter((x) => x.status === 'APPROVED' || x.status === 'PENDING')) {
    const sup = markSupplied(String(a.mark));
    push3('ALLOCATION', Number(a.id), { Kind: `Stock allocation (${a.source_kind})`, Ref: `#${a.id}`, Section: `${a.section_key} × ${a.source_length_mm} mm`, Marks: `${a.mark} × ${a.pcs}`, 'Bars locked': a.bars, 'Bars pulled': '', 'kg locked': num(a.kg) || '–', 'Pcs recorded': a.source_kind === 'CUT_PIECE' && a.status === 'APPROVED' ? a.pcs : 0, 'Marks supplied?': sup ? 'yes' : 'no (short supply)', Proposal: step3Proposal({ markSupplied: sup, pcsRecorded: 0, pending: a.status === 'PENDING' }), Note: a.status }, a);
  }
  for (const r of d9.requests.filter((x) => x.type === 'STOCK_ASSIGN')) {
    const ls = ((r.payload as { lines?: { markNo?: string; pcs?: number }[] } | null)?.lines ?? []).filter((l) => l?.markNo);
    const sup = ls.length > 0 && ls.every((l) => markSupplied(markKey(l.markNo)));
    push3('STOCK_ASSIGN', Number(r.id), { Kind: 'Stock-assign request', Ref: `#${r.id}`, Section: '', Marks: ls.map((l) => `${markKey(l.markNo)} × ${l.pcs ?? ''}`).join(', ') || '(no mark lines)', 'Bars locked': num((r.payload as Row | null)?.pcs) || '', 'Bars pulled': '', 'kg locked': '–', 'Pcs recorded': 0, 'Marks supplied?': ls.length ? (sup ? 'yes' : 'no / part') : '?', Proposal: ls.length ? step3Proposal({ markSupplied: sup, pcsRecorded: 0, pending: r.status !== 'APPROVED' }) : 'Puja decides', Note: `${r.status} – ${String(r.summary ?? '').slice(0, 150)}` }, r);
  }
  for (const a of d9.lotAllocs) {
    const sec = String(a.section_label ?? a.section_key ?? '');
    const need = sectionNeed(sec);
    push3('LOT_SHARE', Number(a.id), { Kind: 'Received lot bars', Ref: `allocation #${a.id} (lot #${a.lot_id})`, Section: `${sec} × ${a.measured_length_mm} mm`, Marks: need ? `short supply open ${need} pcs of this section` : 'no open need of this section on OZ26826-003', 'Bars locked': a.bars, 'Bars pulled': '', 'kg locked': num(a.kg), 'Pcs recorded': '', 'Marks supplied?': need ? 'no (short supply)' : 'yes', Proposal: need ? 'keep for the short supply' : 'release bars to free stock', Note: `${a.receipt_no}${a.invoice_no ? ` / inv ${a.invoice_no}` : ''} – ${a.basis}` }, a);
  }
  for (const s of d9.storeRows.filter((x) => String(x.reserved_indent_no ?? '').startsWith(`IND-${d9.id}-`))) {
    const need = sectionNeed(String(s.section ?? s.section_key));
    push3('STORE_ROW', Number(s.id), { Kind: 'Store row reserved', Ref: `#${s.id} (${s.reserved_indent_no})`, Section: `${s.section} × ${s.length_mm} mm`, Marks: need ? `short supply open ${need} pcs of this section` : 'no open need of this section on OZ26826-003', 'Bars locked': s.qty, 'Bars pulled': '', 'kg locked': '–', 'Pcs recorded': '', 'Marks supplied?': need ? 'no (short supply)' : 'yes', Proposal: need ? 'keep for the short supply' : 'release bars to free stock', Note: String(s.note ?? '').slice(0, 150) }, s);
  }

  // ---------------------------------------------------------------- history of the multiplier
  const pieceIds = (await q<{ id: number }>(`SELECT id FROM bom_pieces WHERE order_id = ANY($1::int[])`, [d9.id, d29.id])).map((x) => Number(x.id));
  const lineIds = (await q<{ id: number; t: string }>(`SELECT id, 'order_po_lines' AS t FROM order_po_lines WHERE order_id = ANY($1::int[]) UNION ALL SELECT id, 'order_lines' FROM order_lines WHERE order_id = ANY($1::int[])`, [d9.id, d29.id]));
  const logs = await q(
    `SELECT created_at::text AS at, table_name, record_id, field_name, old_value, new_value, user_name FROM "edit-logs"
     WHERE ((table_name = 'bom_pieces' AND record_id = ANY($1::int[]) AND (field_name ILIKE '%sets%' OR field_name ILIKE '%qty%'))
        OR (table_name = 'order_po_lines' AND record_id = ANY($2::int[])) OR (table_name = 'order_lines' AND record_id = ANY($3::int[]))
        OR (table_name = 'bom_uploads' AND record_id IN (SELECT id FROM bom_uploads WHERE order_id = ANY($4::int[]))))
     ORDER BY id`,
    pieceIds,
    lineIds.filter((x) => x.t === 'order_po_lines').map((x) => Number(x.id)),
    lineIds.filter((x) => x.t === 'order_lines').map((x) => Number(x.id)),
    [d9.id, d29.id],
  );
  const uploads = await q(`SELECT u.order_id, u.id, u.file_name, u.status, u.created_at::text AS at, u.uploaded_by_name, (SELECT string_agg(DISTINCT p.sets::text, ' / ') FROM bom_pieces p WHERE p.upload_id = u.id) AS sets FROM bom_uploads u WHERE u.order_id = ANY($1::int[]) ORDER BY u.id`, [d9.id, d29.id]);
  const runs = await q(`SELECT id, job, mode, status, by_name, started_at::text AS at, undone_at::text AS undone FROM app_maintenance_runs WHERE job = ANY($1::text[]) ORDER BY id`, HISTORY_JOBS).catch(() => [] as Row[]);
  const history: Row[] = [
    ...uploads.map((u) => ({ When: String(u.at).slice(0, 16), Source: `BOM upload #${u.id} (${Number(u.order_id) === d9.id ? d9.po : d29.po})`, What: `${String(u.file_name ?? '').slice(0, 120)} – ${u.status}`, 'Sets on its lines': u.sets ?? '–', By: u.uploaded_by_name ?? '–' })),
    ...runs.map((r) => ({ When: String(r.at).slice(0, 16), Source: `Maintenance run #${r.id}`, What: `${r.job} ${r.mode} ${r.status}${r.undone ? ` – UNDONE ${String(r.undone).slice(0, 10)}` : ''}`, 'Sets on its lines': '', By: r.by_name ?? '–' })),
    ...logs.map((l) => ({ When: String(l.at).slice(0, 16), Source: `edit_logs ${l.table_name} #${l.record_id}`, What: `${l.field_name}: ${String(l.old_value ?? '').slice(0, 120)} → ${String(l.new_value ?? '').slice(0, 200)}`, 'Sets on its lines': '', By: l.user_name ?? '–' })),
  ].sort((a, b) => String(a.When).localeCompare(String(b.When)));

  // ---------------------------------------------------------------- derived status (never typed)
  let statusText = '–';
  try {
    const { ORDER_STATS, STATUS_SQL } = await import('@/modules/orders/server/query');
    const st = await prisma.$queryRaw<{ id: number; status: string; tally_kg: number | null; bom_wt: number | null }[]>(
      Prisma.sql`SELECT o.id, ${STATUS_SQL} AS status, s.tally_kg::float AS tally_kg, s.bom_wt::float AS bom_wt FROM orders o ${ORDER_STATS} WHERE o.id IN (${Prisma.join([d9.id, d29.id])})`,
    );
    statusText = st.map((x) => `${x.id === d9.id ? d9.po : d29.po}: ${x.status} (Tally ${r3(num(x.tally_kg))} kg / BOM ${r3(num(x.bom_wt))} kg)`).join(' · ');
    const s9 = st.find((x) => x.id === d9.id);
    if (s9 && ['Dispatched', 'Billed', 'Closed'].includes(s9.status)) flag(d9.po, 'Status', `derived status reads "${s9.status}" although M1 / M2 are short – it is derived from Tally kg vs BOM kg (not typed); the remark "${STAGE_NOTE}" is added`);
  } catch (e) {
    statusText = `not read: ${(e as Error).message}`;
  }

  // Dispatched at order level (dispatch records carry no marks): app dispatches, old dispatch register, Tally kg above.
  const appDisp = await q<{ order_id: number; n: number; kg: number | null }>(`SELECT order_id, count(*)::int AS n, sum(wt_kg)::float AS kg FROM dispatches WHERE order_id = ANY($1::int[]) GROUP BY 1`, [d9.id, d29.id]);
  const lgDisp = await q<{ order_id: number; n: number; kg: number | null; challans: string | null }>(
    `SELECT eff_order_id AS order_id, count(*)::int AS n, sum(coalesce(kg_std, kg_legacy))::float AS kg, string_agg(DISTINCT challan_no, ', ') AS challans FROM lg_v_dispatch WHERE eff_order_id = ANY($1::int[]) GROUP BY 1`,
    [d9.id, d29.id],
  ).catch(() => [] as { order_id: number; n: number; kg: number | null; challans: string | null }[]);
  const dispText = [d9, d29]
    .map((d) => {
      const a = appDisp.find((x) => Number(x.order_id) === d.id);
      const l = lgDisp.find((x) => Number(x.order_id) === d.id);
      return `${d.po}: app ${a ? `${a.n} dispatch(es) ${r3(num(a.kg))} kg` : 'none'}; old register ${l ? `${l.n} row(s) ${r3(num(l.kg))} kg (${l.challans ?? '–'})` : 'none'}`;
    })
    .join(' · ');

  // ---------------------------------------------------------------- report
  const toRecord = plan.filter((p) => p.toRecord > 0);
  const shortRows = plan.filter((p) => p.kind === 'SHORT_SUPPLY');
  const fixRows = (d: OrderData, fx: ReturnType<typeof multiplierFix>) =>
    fx.map((f) => ({ Order: d.po, 'BOM line': `#${f.id}`, Mark: f.mark, 'Sets old': f.old.sets ?? '–', 'Sets new': f.next.sets, 'Total qty old': f.old.totalQty ?? '–', 'Total qty new': f.next.totalQty, 'kg old': f.old.totalWtKg ?? '–', 'kg new': f.next.totalWtKg ?? '–', Change: f.changed ? 'YES' : f.note ?? 'no' }));
  const summary: Row[] = [
    {
      Item: 'Mode',
      Value: input.step3
        ? `${apply ? 'APPLY' : 'DRY RUN – nothing written'} – Step 3 only (step3=${[input.step3.release && 'release', input.step3.withdraw && 'withdraw'].filter(Boolean).join('|')}); steps 1–2 are not run again, short marks read from the supply records (${shortMarks.join(', ') || 'none'})`
        : apply
          ? 'APPLY'
          : 'DRY RUN – nothing written (Step 0 report; apply only after Puja replies "go")',
    },
    { Item: 'Box', Value: ctx.inputText?.trim() || '(empty – M1 / M2 short, nothing typed)' },
    { Item: 'Orders', Value: `${d9.po} (order ${d9.id}, BOM upload #${d9.upload?.id}) · ${d29.po} (order ${d29.id}, BOM upload #${d29.upload?.id})` },
    { Item: 'Status now (derived)', Value: statusText },
    { Item: 'Dispatched (order level – dispatch records carry no marks; never changed)', Value: dispText },
    { Item: `Step 1 – ${d9.po} order qty`, Value: poFix || olFix ? `${poFix ? `PO line ${poFix.line_no} ${poFix.qty} → ${ORDER9_SETS}` : ''}${poFix && olFix ? '; ' : ''}${olFix ? `order line #${olFix.id} ${olFix.qty} → ${ORDER9_SETS}` : ''}` : `already ${ORDER9_SETS} sets (or not a single set line – see Order qty)` },
    { Item: `Step 1 – ${d9.po} BOM multiplier`, Value: `${fix9.filter((f) => f.changed).length} of ${fix9.length} line(s) → ${ORDER9_SETS} sets` },
    { Item: `Step 1 – recorded supplied (${SUPPLIED_LABEL})`, Value: `${toRecord.filter((p) => p.kind === 'SUPPLIED').length} mark(s), ${toRecord.filter((p) => p.kind === 'SUPPLIED').reduce((a, p) => a + p.toRecord, 0)} pcs – invoices ${invNos.join(', ') || 'NONE'} (Rs ${invTotal.toLocaleString('en-IN')} incl. tax, taxable Rs ${invTaxable.toLocaleString('en-IN')})` },
    { Item: `Step 1 – short supply (${SHORT_LABEL})`, Value: shortRows.map((p) => `${p.mark} owed ${p.openAfter} (= ${p.bomQty} − supplied ${p.recorded + p.toRecord})`).join(' · ') || 'none' },
    { Item: 'Step 1 – stage', Value: `remark "${STAGE_NOTE}" on ${d9.po}; status stays derived (Part dispatched) – not closed / short-closed` },
    { Item: `Step 2 – ${d29.po} BOM multiplier`, Value: `${fix29.filter((f) => f.changed).length} of ${fix29.length} line(s) → ${ORDER29_SETS} sets${fix29.some((f) => f.changed) ? ` (old ${[...new Set(fix29.filter((f) => f.changed).map((f) => f.old.sets))].join(' / ')})` : ''}` },
    { Item: `Step 2 – ${d29.po} open`, Value: `${sheet29.reduce((a, r) => a + num(r['Open (after cut / approved)']), 0)} pcs open after cut / approved, ${sheet29.reduce((a, r) => a + num(r['Open after pending allocations']), 0)} after pending allocations, ${sheet29.reduce((a, r) => a + num(r['Still to plan']), 0)} still to plan` },
    { Item: "Step 2 – Puja's ready figures", Value: figures.map((f) => `${f.mark} ${f.puja}: ${f.note}`).join(' · ') },
    { Item: input.step3 ? 'Step 3 – list (recomputed as the report does)' : 'Step 3 – listed for Puja (no change)', Value: `${step3.length} row(s): ${['close as complete', 'release bars to free stock', 'withdraw (pending – Puja decides)', 'keep for the short supply'].map((p) => `${step3.filter((r) => r.Proposal === p).length} ${p}`).join(', ')}` },
    { Item: 'Where the supply rows live', Value: 'order_mark_supply (kind SUPPLIED / SHORT_SUPPLY, invoice_refs) – read with markSupplyByOrder (src/modules/orders/server/markSupply.ts)' },
    { Item: 'Flags', Value: flags.length },
  ];
  const report: JobReport = {
    Summary: summary,
    [`${d9.po} marks`]: sheet9,
    [`${d29.po} marks`]: sheet29,
    'Supply to record': plan.map((p) => ({ Mark: p.mark, Kind: p.kind, 'Owed (BOM)': p.bomQty, 'Recorded before': p.recorded, 'Recorded by the run': p.toRecord, 'Owed after (short)': p.openAfter, Source: p.source ?? '–', Label: p.kind === 'SHORT_SUPPLY' ? SHORT_LABEL : SUPPLIED_LABEL, Invoices: p.toRecord > 0 && p.kind === 'SUPPLIED' ? invNos.join(', ') : '', Error: p.error ?? '' })),
    'Step 3 – to decide': step3,
    [`${d9.po} linked rows`]: d9.linked,
    [`${d29.po} linked rows`]: d29.linked,
    'Tally invoices': inv.map((x) => ({ Order: Number(x.order_id) === d9.id ? d9.po : d29.po, Invoice: x.voucher_no, Date: x.d, Type: x.voucher_type, Party: x.party_name, 'Order ref': x.order_ref, Item: x.item_name, Qty: x.qty, Unit: x.uom, Taxable: x.taxable, 'Voucher total': x.total, Share: x.share, 'Linked by': x.linked_by_name })),
    'BOM multiplier': [...fixRows(d9, fix9), ...fixRows(d29, fix29)],
    'Order qty': qtyRows,
    'Multiplier history': history,
    Flags: flags,
  };

  // ---------------------------------------------------------------- Step 3 apply (step3= in the box) – ONLY step 3
  if (input.step3) {
    const sc: S3Ctx = { d9, items: s3, want: input.step3, sectionNeed, reason: input.reason ?? STEP3_DEFAULT_REASON };
    const sp = await step3Plan(sc);
    summary.splice(2, 0, ...sp.summary);
    const { Summary, ...rest } = report;
    const out: JobReport = { Summary, 'Step 3 – apply': sp.rows, 'Step 3 – lot bars': sp.lotRows, ...rest };
    if (!apply) return out;
    if (input.errors.length) throw new Error(`Box: ${input.errors.join('; ')}`);
    if (!supplyReady || !d9.supplied.size) throw new Error('Step 3 needs steps 1–2 applied first (no supply recorded on OZ26826-003) – nothing done.');
    const [cur] = await q<{ id: number }>(`SELECT id FROM bom_uploads WHERE order_id = $1 ORDER BY id DESC LIMIT 1`, d9.id);
    if (Number(cur?.id) !== Number(d9.upload?.id)) throw new Error(`${d9.po}: the BOM changed since the report (latest upload #${cur?.id}) – run the dry run again.`);
    return { ...out, Applied: await applyStep3(sc, sp, user!) };
  }
  if (!apply) return report;

  // ---------------------------------------------------------------- apply
  if (!supplyReady) throw new Error('Apply needs migration 20261219120000_order_mark_supply – apply it first on this page (DB backup first).');
  if (input.errors.length) throw new Error(`Box: ${input.errors.join('; ')}`);
  if (plan.some((p) => p.error)) throw new Error(`Supply plan: ${plan.filter((p) => p.error).map((p) => `${p.mark}: ${p.error}`).join('; ')}`);
  if (!invNos.length) throw new Error(`No Tally sales invoice mapped to ${d9.po} – nothing recorded (map them on Accounts › Sales map first).`);
  const by = user!.name;
  const done: Row[] = [];
  await prisma.$transaction(
    async (tx) => {
      const log = (table: string, id: number, field: string, from: unknown, to: unknown) =>
        tx.editLog.create({ data: { tableName: table, recordId: id, fieldName: field, oldValue: String(from ?? '').slice(0, 5000), newValue: String(to ?? '').slice(0, 5000), userId: user!.id, userName: by } });
      // BOM not changed since the report.
      for (const d of [d9, d29]) {
        const [cur] = await tx.$queryRawUnsafe<{ id: number }[]>(`SELECT id FROM bom_uploads WHERE order_id = $1 ORDER BY id DESC LIMIT 1`, d.id);
        if (Number(cur?.id) !== Number(d.upload?.id)) throw new Error(`${d.po}: the BOM changed since the report (latest upload #${cur?.id}) – run the dry run again.`);
      }
      // 1a. order qty = 100 sets
      if (poFix) {
        const value = poFix.rate ? r2(num(poFix.rate) * ORDER9_SETS) : poFix.value;
        await tx.$executeRawUnsafe(`UPDATE order_po_lines SET qty = $2, line_value = $3 WHERE id = $1`, poFix.id, ORDER9_SETS, value);
        await log('order_po_lines', Number(poFix.id), 'qty / line_value', `${poFix.qty} / ${poFix.value}`, `${ORDER9_SETS} / ${value} – ${ORDER9_SPLIT_TAG} (Puja 11-12-2026: OZ26826-003 = 100 sets)`);
        done.push({ Step: '1 Order qty', Record: `PO line ${poFix.line_no}`, Result: `${poFix.qty} → ${ORDER9_SETS}` });
      }
      if (olFix) {
        await tx.$executeRawUnsafe(`UPDATE order_lines SET qty = $2 WHERE id = $1`, olFix.id, String(ORDER9_SETS));
        await log('order_lines', Number(olFix.id), 'qty', olFix.qty, `${ORDER9_SETS} – ${ORDER9_SPLIT_TAG}`);
        done.push({ Step: '1 Order qty', Record: `order line #${olFix.id}`, Result: `${olFix.qty} → ${ORDER9_SETS}` });
      }
      // 1b / 2. BOM multiplier
      for (const [d, fx] of [[d9, fix9], [d29, fix29]] as const) {
        for (const f of fx.filter((x) => x.changed)) {
          await tx.$executeRawUnsafe(`UPDATE bom_pieces SET sets = $2, total_qty = $3, total_wt_kg = $4 WHERE id = $1`, f.id, f.next.sets, f.next.totalQty, f.next.totalWtKg);
          await log('bom_pieces', f.id, 'sets / total_qty / total_wt_kg', `${f.old.sets} / ${f.old.totalQty} / ${f.old.totalWtKg}`, `${f.next.sets} / ${f.next.totalQty} / ${f.next.totalWtKg} – ${ORDER9_SPLIT_TAG} (${d.po} = ${d.sets} sets)`);
        }
        done.push({ Step: d === d9 ? '1 BOM multiplier' : '2 BOM multiplier', Record: `${d.po} upload #${d.upload?.id}`, Result: `${fx.filter((x) => x.changed).length} line(s) → ${d.sets} sets` });
      }
      // 1c. BOM line text: short marks labelled, the 09-12 "added later – short supply" text on supplied marks replaced.
      for (const l of d9.lines) {
        const short = shortSet.has(looseMark(l.mark));
        const old = String(l.row.description ?? '');
        if (!short && !old.includes(OLD_SHORT_TEXT)) continue;
        const next = labelDescription(old, short ? SHORT_LABEL : SUPPLIED_LABEL);
        if (next === old) continue;
        await tx.$executeRawUnsafe(`UPDATE bom_pieces SET description = $2 WHERE id = $1`, l.id, next);
        await log('bom_pieces', l.id, 'description', old, next);
      }
      // 1d. supply rows (a record – no dispatch / challan / e-way bill; Tally untouched)
      const firstLine = (m: string) => d9.lines.find((l) => markKey(l.mark) === m && !l.outOfScope)?.id ?? null;
      const mt = new Map(d9.marks.map((m) => [m.mark, m]));
      for (const p of plan.filter((x) => x.toRecord > 0)) {
        const m = mt.get(p.mark)!;
        const typed = p.kind === 'SHORT_SUPPLY';
        const label = typed ? `Supplied with the 100 sets – confirmed by Puja (${input.reason})` : SUPPLIED_LABEL;
        const note = typed
          ? `${ORDER9_SPLIT_TAG}: ${p.toRecord} pcs of the short-supply mark confirmed supplied (box) – reason: ${input.reason}`
          : `${ORDER9_SPLIT_TAG} (Puja 11-12-2026): ${ORDER9_SETS} sets × ${m.qtyPerSet}/set supplied and billed – invoices ${invNos.join(', ')} mapped to ${d9.po}; recorded, not dispatched again`;
        const [row] = await tx.$queryRawUnsafe<{ id: number }[]>(
          `INSERT INTO order_mark_supply (order_id, mark_no, bom_piece_id, kind, pcs, sets, kg, source, label, invoice_refs, tl_sales_ids, note, created_by_name)
           VALUES ($1, $2, $3, 'SUPPLIED', $4, $5, $6, $7, $8, $9::text[], $10::bigint[], $11, $12) RETURNING id`,
          d9.id, p.mark, firstLine(p.mark), p.toRecord, m.qtyPerSet ? r3(p.toRecord / m.qtyPerSet) : null, m.unitWtKg !== null ? r3(m.unitWtKg * p.toRecord) : null, p.source, label, invNos, invIds, note, by,
        );
        await log('order_mark_supply', Number(row.id), 'ALL_FIELDS', 'NONE (New Record)', JSON.stringify({ order: d9.po, mark: p.mark, kind: 'SUPPLIED', pcs: p.toRecord, invoices: invNos, label }));
      }
      const shortActive = await tx.$queryRawUnsafe<{ id: number; mark: string; pcs: number }[]>(`SELECT id, upper(btrim(mark_no)) AS mark, pcs FROM order_mark_supply WHERE order_id = $1 AND kind = 'SHORT_SUPPLY' AND active`, d9.id);
      for (const p of plan.filter((x) => x.kind === 'SHORT_SUPPLY')) {
        const cur = shortActive.filter((s) => s.mark === p.mark);
        if (cur.length === 1 && Number(cur[0].pcs) === Math.round(p.openAfter)) continue;
        for (const s of cur) {
          await tx.$executeRawUnsafe(`UPDATE order_mark_supply SET active = false WHERE id = $1`, s.id);
          await log('order_mark_supply', Number(s.id), 'active', 'true', `false – replaced by ${ORDER9_SPLIT_TAG}`);
        }
        if (Math.round(p.openAfter) <= 0) continue;
        const m = mt.get(p.mark)!;
        const [row] = await tx.$queryRawUnsafe<{ id: number }[]>(
          `INSERT INTO order_mark_supply (order_id, mark_no, bom_piece_id, kind, pcs, sets, kg, source, label, note, created_by_name) VALUES ($1, $2, $3, 'SHORT_SUPPLY', $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
          d9.id, p.mark, firstLine(p.mark), Math.round(p.openAfter), m.qtyPerSet ? r3(p.openAfter / m.qtyPerSet) : null, m.unitWtKg !== null ? r3(m.unitWtKg * p.openAfter) : null, ORDER9_SPLIT_TAG, SHORT_LABEL,
          `Owed on ${d9.po}: ${ORDER9_SETS} sets × ${m.qtyPerSet}/set = ${p.bomQty} − supplied ${p.recorded + p.toRecord} (Puja 11-12-2026) – supplied against ${d9.po} only, never against ${d29.po}`, by,
        );
        await log('order_mark_supply', Number(row.id), 'ALL_FIELDS', 'NONE (New Record)', JSON.stringify({ order: d9.po, mark: p.mark, kind: 'SHORT_SUPPLY', pcs: p.openAfter, label: SHORT_LABEL }));
      }
      done.push({ Step: '1 Supply recorded', Record: d9.po, Result: `${toRecord.filter((p) => p.kind === 'SUPPLIED').length} mark(s) supplied (${invNos.join(', ')}); short: ${shortRows.map((p) => `${p.mark} owed ${p.openAfter}`).join(', ') || 'none'}` });
      // 1e. stage remark (status stays derived; the order is not closed / short-closed)
      if (!String(d9.remarks ?? '').includes(STAGE_NOTE)) {
        const note = `11-12-2026 (Puja): ${STAGE_NOTE} – ${ORDER9_SETS} sets; every mark except ${shortRows.map((p) => p.mark).join(' / ') || 'M1 / M2'} supplied and billed (${invNos.join(', ')}); ${shortRows.map((p) => `${p.mark} ${p.openAfter}`).join(', ')} pcs to be supplied against ${d9.po} only. The 33 balance sets = ${d29.po}.`;
        await tx.$executeRawUnsafe(`UPDATE orders SET remarks = concat_ws(' | ', nullif(remarks, ''), $2::text), updated_at = now() WHERE id = $1`, d9.id, note);
        await log('orders', d9.id, 'remarks', d9.remarks ?? '', note);
        done.push({ Step: '1 Stage', Record: d9.po, Result: STAGE_NOTE });
      }
    },
    { timeout: 120_000, maxWait: 15_000 },
  );
  return { ...report, Applied: done };
}

// ==================================================================== Step 3 apply (step3=release|withdraw)

/** One row of the Step 3 sheet with what the apply needs (cutting job: its first line row + every line). */
interface S3Item {
  kind: Step3Kind;
  id: number;
  row: Row;
  data: Row;
  lines: Row[];
}

interface S3Ctx {
  d9: OrderData;
  items: S3Item[];
  want: Step3Want;
  /** Open short-supply pcs of OZ26826-003 in a section (same test as the report). */
  sectionNeed: (section: string) => number;
  reason: string;
}

interface LotMove {
  lotId: number;
  label: string;
  free: number;
  why: string;
  placed: { orderId: number | null; bars: number; basis: string }[];
  cur: { orderId: number | null; bars: number }[];
  next: { orderId: number | null; bars: number }[] | null;
}

interface CardPlan {
  cardId: number;
  cardNo: string;
  planNo: string;
  bars: number;
  lineIds: number[];
  /** No open line left on the card after the release (its bars come off the draft plan line). */
  empty: boolean;
  others: number;
}

interface S3Plan {
  decisions: { it: S3Item; d: Step3Decision; what: string }[];
  lots: LotMove[];
  cards: CardPlan[];
  /** Approval requests withdrawn after the lines (allocation requests with no pending line left, stock-assign requests). */
  requests: number[];
  rows: Row[];
  lotRows: Row[];
  summary: Row[];
}

const routeOps = (v: unknown) => (Array.isArray(v) ? (v as { op?: string }[]) : []).map((r) => String(r?.op ?? '')).filter(Boolean);
const lockedOf = (j: Row) => Math.max(0, num(j.bars) - num(j.bars_pulled));

/** Step 3 recomputed → what the apply does with each row (dry run shows it; apply does exactly this). Read only. */
async function step3Plan(c: S3Ctx): Promise<S3Plan> {
  const { prisma } = await import('@/lib/prisma');
  const q = <T = Row>(text: string, ...a: unknown[]) => prisma.$queryRawUnsafe<T[]>(text, ...a);
  const o9 = c.d9.id;
  const approvedByRow = new Map<number, number>();
  for (const a of c.d9.allocs) if (a.status === 'APPROVED' && a.reserved_stock_id) approvedByRow.set(Number(a.reserved_stock_id), Number(a.id));
  const inOf = (it: S3Item): Step3In => {
    const proposal = String(it.row.Proposal ?? '');
    if (it.kind === 'JOB') return { kind: it.kind, proposal, pcsRecorded: num(it.row['Pcs recorded']), barsPulled: num(it.data.bars_pulled), openJobCards: num(it.data.open_cards), released: String(it.data.hold_reason ?? '').includes(STEP3_RELEASED) };
    if (it.kind === 'CARD_LINE') return { kind: it.kind, proposal, pcsRecorded: num(it.data.cut), planStatus: String(it.data.plan_status ?? ''), cardStatus: String(it.data.card_status ?? ''), cardEntries: num(it.data.card_entries) };
    if (it.kind === 'ALLOCATION' || it.kind === 'STOCK_ASSIGN') return { kind: it.kind, proposal, status: String(it.data.status ?? '') };
    if (it.kind === 'STORE_ROW') return { kind: it.kind, proposal, approvedAlloc: approvedByRow.get(it.id) ?? null };
    return { kind: it.kind, proposal };
  };
  const dec = c.items.map((it) => ({ it, d: step3Action(inOf(it), c.want), what: '' }));
  const is = (kind: Step3Kind, action: Step3Decision['action']) => dec.filter((x) => x.it.kind === kind && x.d.action === action);

  // ---- lot bars leaving OZ26826-003 (released lot rows + bars locked by released jobs on received lots)
  const jobRows = [...new Map(c.d9.jobs.map((j) => [Number(j.job_id), j])).values()];
  const relJobIds = new Set(is('JOB', 'RELEASE').map((x) => x.it.id));
  const lotRel = is('LOT_SHARE', 'RELEASE');
  const lotIds = [...new Set([...is('JOB', 'RELEASE').filter((x) => x.it.data.source_type === 'RECEIPT' && x.it.data.source_id).map((x) => Number(x.it.data.source_id)), ...lotRel.map((x) => Number(x.it.data.lot_id))])];
  const { lotShares, consumedBars, consumedOf } = await import('@/modules/rm/server/lotAllocationRead');
  const { sharesForFreedBars } = await import('@/modules/rm/server/lotAllocations');
  const [shares, consumed, lotInfo] = await Promise.all([
    lotShares(lotIds),
    consumedBars(lotIds),
    lotIds.length
      ? q(`SELECT l.id, l.section_key, l.section_label, l.measured_length_mm, l.nos, l.decision, r.receipt_no FROM rm_receipt_lots l JOIN rm_receipts r ON r.id = l.receipt_id WHERE l.id = ANY($1::int[])`, lotIds)
      : Promise.resolve([] as Row[]),
  ]);
  const lots: LotMove[] = [];
  const lotRows: Row[] = [];
  const poOf = new Map<number, string>([[o9, c.d9.po]]);
  // kg of a section already placed from an earlier lot of this run (the rule never gives an order its demand twice).
  const given = new Map<string, Map<number, number>>();
  for (const id of lotIds) {
    const info = lotInfo.find((l) => Number(l.id) === id);
    const on = jobRows.filter((j) => j.source_type === 'RECEIPT' && Number(j.source_id) === id);
    const cur = (shares.get(id) ?? []).map((s) => ({ orderId: s.orderId, bars: s.bars }));
    const share = cur.filter((s) => s.orderId === o9).reduce((a, s) => a + s.bars, 0);
    const sec = String(info?.section_label ?? info?.section_key ?? on[0]?.section_label ?? on[0]?.section_key ?? '');
    const rowKeep = dec.some((x) => x.it.kind === 'LOT_SHARE' && Number(x.it.data.lot_id) === id && x.it.row.Proposal === STEP3_KEEP);
    const pulled = on.reduce((a, j) => a + num(j.bars_pulled), 0);
    const lockedKept = on.filter((j) => !relJobIds.has(Number(j.job_id))).reduce((a, j) => a + lockedOf(j), 0);
    const lockedReleased = on.filter((j) => relJobIds.has(Number(j.job_id))).reduce((a, j) => a + lockedOf(j), 0);
    let { free, why } = lotBarsToFree({ share, pulled, lockedKept, lockedReleased, rowRelease: lotRel.some((x) => Number(x.it.data.lot_id) === id), rowKeep, sectionNeed: c.sectionNeed(sec) });
    if (free && consumedOf(consumed, id) > 0) [free, why] = [0, 'bars of this lot used up by an inspection backfill – re-allocate the lot by hand'];
    if (free && ['REJECTED', 'DELETED'].includes(String(info?.decision ?? ''))) [free, why] = [0, `lot ${String(info?.decision).toLowerCase()} – not stock`];
    const sk = String(info?.section_key ?? '');
    const raw = free ? await sharesForFreedBars(id, free, [o9], given.get(sk)) : [];
    const placed = raw.map((s) => ({ orderId: s.orderId, bars: s.bars, basis: s.basis }));
    const next = free ? moveShares(cur, o9, free, placed) : null;
    if (free && !next) [free, why] = [0, `OZ26826-003 holds ${share} bar(s) on the lot – the shares do not add up, re-allocate the lot by hand`];
    else for (const s of raw) if (s.orderId !== null) given.set(sk, (given.get(sk) ?? new Map<number, number>()).set(s.orderId, (given.get(sk)?.get(s.orderId) ?? 0) + s.kg));
    lots.push({ lotId: id, label: `lot #${id} ${sec} × ${info?.measured_length_mm ?? '–'} mm`, free, why, placed: free ? placed : [], cur, next: free ? next : null });
  }
  const ids = [...new Set(lots.flatMap((l) => [...l.cur, ...l.placed].map((s) => s.orderId)).filter((x): x is number => x !== null && !poOf.has(x)))];
  if (ids.length) for (const o of await q(`SELECT id, po_number FROM orders WHERE id = ANY($1::int[])`, ids)) poOf.set(Number(o.id), String(o.po_number));
  const po = (id: number | null) => (id === null ? 'Free' : (poOf.get(id) ?? `order #${id}`));
  const sharesText = (l: { orderId: number | null; bars: number }[]) => l.filter((s) => s.bars > 0).map((s) => `${po(s.orderId)} ${s.bars}`).join(', ') || '–';
  const placedText = (l: LotMove) => l.placed.filter((s) => s.bars > 0).map((s) => `${po(s.orderId)} ${s.bars}${s.orderId === null ? '' : ' (priority)'}`).join(', ');
  for (const l of lots) {
    const info = lotInfo.find((x) => Number(x.id) === l.lotId);
    const on = jobRows.filter((j) => j.source_type === 'RECEIPT' && Number(j.source_id) === l.lotId);
    lotRows.push({
      Lot: l.label, Receipt: info?.receipt_no ?? '–', 'Lot bars': info?.nos ?? '–', 'OZ26826-003 share': l.cur.filter((s) => s.orderId === o9).reduce((a, s) => a + s.bars, 0),
      'Pulled (cut) on its jobs': on.reduce((a, j) => a + num(j.bars_pulled), 0), 'Locked by its jobs kept': on.filter((j) => !relJobIds.has(Number(j.job_id))).reduce((a, j) => a + lockedOf(j), 0), 'Locked by released jobs': on.filter((j) => relJobIds.has(Number(j.job_id))).reduce((a, j) => a + lockedOf(j), 0),
      'Bars leaving OZ26826-003': l.free, 'Go to (allocation rule)': l.free ? placedText(l) : '–', 'Shares now': sharesText(l.cur), 'Shares after': l.next ? sharesText(l.next) : 'unchanged', Note: l.why,
    });
  }

  // ---- draft cards: a card with no open line left after the release is closed and its bars come off the plan line
  const relCards = is('CARD_LINE', 'RELEASE');
  const cardIds = [...new Set(relCards.map((x) => Number(x.it.data.card_id)))];
  const relLineIds = new Set(relCards.map((x) => x.it.id));
  const [allLines, cardInfo] = cardIds.length
    ? await Promise.all([
        q(`SELECT card_line_id, card_id, planned_pcs, status FROM production_card_line WHERE card_id = ANY($1::int[])`, cardIds),
        q(`SELECT c.card_id, c.card_no, c.bars_used, p.plan_no FROM production_card c JOIN daily_plan p ON p.plan_id = c.plan_id WHERE c.card_id = ANY($1::int[])`, cardIds),
      ])
    : [[] as Row[], [] as Row[]];
  const cards: CardPlan[] = cardIds.map((id) => {
    const left = allLines.filter((l) => Number(l.card_id) === id && l.status === 'OPEN' && num(l.planned_pcs) > 0 && !relLineIds.has(Number(l.card_line_id)));
    const ci = cardInfo.find((x) => Number(x.card_id) === id);
    return { cardId: id, cardNo: String(ci?.card_no ?? `#${id}`), planNo: String(ci?.plan_no ?? ''), bars: num(ci?.bars_used), lineIds: relCards.filter((x) => Number(x.it.data.card_id) === id).map((x) => x.it.id), empty: left.length === 0, others: left.length };
  });

  // ---- withdraw: lines, then the request when no pending line of it is left; stock-assign requests
  const wAlloc = is('ALLOCATION', 'WITHDRAW');
  const wIds = new Set(wAlloc.map((x) => x.it.id));
  const reqIds = [...new Set(wAlloc.map((x) => Number(x.it.data.approval_request_id)).filter((n) => n > 0))];
  const [pend, reqSt] = reqIds.length
    ? await Promise.all([
        q(`SELECT approval_request_id AS r, id FROM stock_allocations WHERE approval_request_id = ANY($1::int[]) AND status = 'PENDING'`, reqIds),
        q(`SELECT id, status FROM approval_requests WHERE id = ANY($1::int[])`, reqIds),
      ])
    : [[] as Row[], [] as Row[]];
  const reqWithdraw = reqIds.filter((r) => !pend.some((p) => Number(p.r) === r && !wIds.has(Number(p.id))) && reqSt.find((s) => Number(s.id) === r)?.status === 'PENDING');
  const requests = [...reqWithdraw, ...is('STOCK_ASSIGN', 'WITHDRAW').map((x) => x.it.id)];

  // ---- what happens to each row
  const storeDec = new Map(dec.filter((x) => x.it.kind === 'STORE_ROW').map((x) => [x.it.id, x]));
  for (const x of dec) {
    const it = x.it;
    if (x.d.action === 'SKIP') {
      x.what = x.d.why;
      continue;
    }
    if (it.kind === 'JOB') {
      const j = it.data;
      const sid = Number(j.source_id);
      let src = 'no bars reserved (material to come)';
      if (j.source_type === 'STOCK') {
        const s = storeDec.get(sid);
        src = !s ? `store row #${sid} – free stock` : s.d.action === 'RELEASE' ? `store row #${sid} – free stock (its reservation ${s.it.data.reserved_indent_no} is released too)` : `store row #${sid} stays reserved ${s.it.data.reserved_indent_no} (${s.d.why})`;
      } else if (j.source_type === 'RECEIPT') {
        const l = lots.find((y) => y.lotId === sid);
        src = l?.free ? `lot #${sid}: ${l.free} bar(s) leave OZ26826-003 → ${placedText(l)} (sheet "Step 3 – lot bars")` : `lot #${sid}: bars stay on OZ26826-003's share – ${l?.why ?? 'no share'}`;
      }
      x.what = `${it.lines.length} line(s) ${it.lines.map((l) => `${l.mark} ${num(l.pieces_planned)}`).join(', ')} planned → 0, job on hold "${STEP3_RELEASED}"; job bars ${num(j.bars)} → ${num(j.bars_pulled)} (${lockedOf(j)} bar(s) off the job) – ${src}`;
    } else if (it.kind === 'CARD_LINE') {
      const cp = cards.find((y) => y.cardId === Number(it.data.card_id));
      x.what = `${num(it.data.planned_pcs)} pcs → 0, line closed; card operations / pieces down (draft-card edit of stock first)${cp ? (cp.empty ? `; ${cp.cardNo} has no open line left → card closed, its ${cp.bars} bar(s) come off draft plan ${cp.planNo} (free on plans)` : `; ${cp.cardNo} keeps ${cp.others} open line(s) and its ${cp.bars} bar(s) (not re-nested)`) : ''}`;
    } else if (it.kind === 'STORE_ROW') x.what = `reservation ${it.data.reserved_indent_no} cleared – ${num(it.data.qty)} bar(s) × ${it.data.length_mm} mm free stock`;
    else if (it.kind === 'LOT_SHARE') {
      const l = lots.find((y) => y.lotId === Number(it.data.lot_id));
      x.what = l?.free ? `${l.free} bar(s) leave OZ26826-003 → ${placedText(l)} (MANUAL re-allocation of the lot; shares after: ${sharesText(l.next ?? [])})` : `nothing moves – ${l?.why ?? 'lot not found'}`;
    } else if (it.kind === 'ALLOCATION') {
      const r = Number(it.data.approval_request_id);
      x.what = `PENDING → WITHDRAWN (${it.data.mark} × ${num(it.data.pcs)} – the ${it.data.source_kind === 'CUT_PIECE' ? 'cut pieces' : 'bars'} stay free)${r ? (reqWithdraw.includes(r) ? `; request #${r} withdrawn (no pending line left)` : `; request #${r} stays pending for its other line(s)`) : ''}`;
    } else if (it.kind === 'STOCK_ASSIGN') x.what = `request #${it.id} PENDING → WITHDRAWN (the store row is no longer held)`;
  }
  const rows = dec.map((x) => ({ Kind: x.it.row.Kind, Ref: x.it.row.Ref, Section: x.it.row.Section, Marks: x.it.row.Marks, Proposal: x.it.row.Proposal, Apply: x.d.action === 'SKIP' ? 'no change' : x.d.action, 'What happens': x.what }));

  const n = (a: Step3Decision['action']) => dec.filter((x) => x.d.action === a).length;
  const gain = new Map<string, number>();
  for (const l of lots) for (const s of l.placed) gain.set(po(s.orderId), (gain.get(po(s.orderId)) ?? 0) + s.bars);
  const relJobsBars = is('JOB', 'RELEASE').reduce((a, x) => a + lockedOf(x.it.data), 0);
  const emptyCards = cards.filter((cp) => cp.empty);
  const storeRel = is('STORE_ROW', 'RELEASE');
  const summary: Row[] = [
    { Item: `Step 3 apply (step3=${[c.want.release && 'release', c.want.withdraw && 'withdraw'].filter(Boolean).join('|')})`, Value: `${n('RELEASE')} row(s) released, ${n('WITHDRAW')} withdrawn, ${n('SKIP')} no change (keep for the short supply / close as complete / skipped – reason per row on sheet "Step 3 – apply") · reason: ${c.reason}` },
    {
      Item: 'Step 3 – bars freed',
      Value: `cutting jobs: ${relJobsBars} bar(s) off ${relJobIds.size} job(s); draft cards: ${emptyCards.reduce((a, cp) => a + cp.bars, 0)} bar(s) off ${emptyCards.length} card(s) left empty (${cards.length - emptyCards.length} card(s) keep other lines); store rows unreserved: ${storeRel.length} (${storeRel.reduce((a, x) => a + num(x.it.data.qty), 0)} bar(s)); lot bars leaving OZ26826-003: ${lots.reduce((a, l) => a + l.free, 0)}${gain.size ? ` → ${[...gain].map(([k, v]) => `${k} ${v}`).join(', ')}` : ''} (sheet "Step 3 – lot bars")`,
    },
    { Item: 'Step 3 – withdrawn', Value: `${wAlloc.length} pending allocation(s)${reqWithdraw.length ? `, request(s) ${reqWithdraw.map((r) => `#${r}`).join(', ')} withdrawn (no pending line left)` : ''}${is('STOCK_ASSIGN', 'WITHDRAW').length ? `, ${is('STOCK_ASSIGN', 'WITHDRAW').length} stock-assign request(s)` : ''}` },
    { Item: 'Step 3 – not done by this job', Value: `OZ26826-003's own cutting plan / draft cards are not re-run: its BOM still owes 100 sets there (the supply records are not netted in Generate plan / draft-card generation / the automatic lot allocation) – do not press Generate plan or regenerate the draft cards for OZ26826-003; lot bars are written as a MANUAL re-allocation so the automatic rebuild does not hand them back` },
  ];
  return { decisions: dec, lots, cards, requests, rows, lotRows, summary };
}

/** Apply exactly the plan: one transaction for jobs / cards / store rows / allocation lines, then requests, lots, plans of the gaining orders. */
async function applyStep3(c: S3Ctx, p: S3Plan, user: { id: number; name: string }): Promise<Row[]> {
  const { prisma } = await import('@/lib/prisma');
  const sp = await import('@/modules/production/server/stockPlanReduce');
  const { planCardReduction } = await import('@/lib/production/stockPlanReduce');
  const { lockPlans } = await import('@/modules/production/server/dailyPlan');
  const o9 = c.d9.id;
  const actor = { id: user.id, name: user.name };
  const au = { id: user.id, name: user.name, username: 'maintenance', role: 'Admin' } as AuthUser;
  const tag = `${STEP3_RELEASED} – ${c.reason}`.slice(0, 400);
  const done: Row[] = [];
  const res = (it: S3Item, result: string) => done.push({ Kind: it.row.Kind, Ref: it.row.Ref, Result: result });
  const of = (kind: Step3Kind, action: Step3Decision['action']) => p.decisions.filter((x) => x.it.kind === kind && x.d.action === action).map((x) => x.it);
  const parts: string[] = [];
  await prisma.$transaction(
    async (tx) => {
      const tq = <T = Row>(text: string, ...a: unknown[]) => tx.$queryRawUnsafe<T[]>(text, ...a);
      const log = (table: string, id: number, field: string, from: unknown, to: unknown) =>
        tx.editLog.create({ data: { tableName: table, recordId: id, fieldName: field, oldValue: String(from ?? '').slice(0, 5000), newValue: String(to ?? '').slice(0, 5000), userId: user.id, userName: user.name } });
      // Cutting jobs: every line planned → 0 (stock-first plan reduction, never deleted) + hold; job bars → bars pulled.
      for (const it of of('JOB', 'RELEASE')) {
        const [j] = await tq(`SELECT j.id, j.job_no, j.bars, j.bars_pulled, j.hold_reason, (SELECT count(*) FROM production_cards c WHERE c.job_id = j.id AND c.status <> 'CLOSED')::int AS open_cards FROM production_jobs j WHERE j.id = $1 FOR UPDATE OF j`, it.id);
        const ls = await tq(
          `SELECT l.id, upper(btrim(l.mark_no)) AS mark, l.pieces_planned, l.hold_reason,
                  greatest(coalesce((SELECT sum(b.pieces_cut) FROM production_job_bookings b WHERE b.job_line_id = l.id), 0), coalesce((SELECT sum(e.pieces) FROM production_entries e WHERE e.job_line_id = l.id AND e.operation = ANY($2::text[])), 0))::int AS cut
             FROM production_job_lines l WHERE l.job_id = $1 ORDER BY l.id`,
          it.id,
          CUT_OPS,
        );
        const cut = ls.reduce((a, l) => a + num(l.cut), 0);
        if (!j) res(it, 'skipped – job no longer there');
        else if (cut > 0 || num(j.bars_pulled) > 0) res(it, `skipped – ${cut} pcs recorded / ${num(j.bars_pulled)} bar(s) pulled since the report`);
        else if (num(j.open_cards) > 0) res(it, `skipped – ${j.open_cards} job card(s) started`);
        else if (String(j.hold_reason ?? '').includes(STEP3_RELEASED)) res(it, 'skipped – already released');
        else {
          for (const l of ls) {
            if (num(l.pieces_planned) > 0) await sp.applyJobLineCut(tx, { id: Number(l.id), oldPlanned: num(l.pieces_planned), newPlanned: 0 }, actor, `0 – ${tag} (${l.mark} −${num(l.pieces_planned)})`);
            await tx.$executeRawUnsafe(`UPDATE production_job_lines SET hold_reason = concat_ws(' | ', nullif(hold_reason, ''), $2::text) WHERE id = $1`, Number(l.id), tag);
            await log('production_job_lines', Number(l.id), 'hold_reason', l.hold_reason ?? '', tag);
          }
          await tx.$executeRawUnsafe(`UPDATE production_jobs SET bars = bars_pulled, hold_reason = concat_ws(' | ', nullif(hold_reason, ''), $2::text) WHERE id = $1`, it.id, tag);
          await log('production_jobs', it.id, 'bars', j.bars, `${num(j.bars_pulled)} – ${lockedOf(j)} bar(s) of ${j.job_no} released – ${tag}`);
          await log('production_jobs', it.id, 'hold_reason', j.hold_reason ?? '', tag);
          parts.push(`${j.job_no} ${ls.map((l) => `${l.mark} ${num(l.pieces_planned)}→0`).join(', ')}, ${lockedOf(j)} bar(s) off`);
          res(it, `released – ${ls.length} line(s) planned → 0, ${lockedOf(j)} bar(s) off the job`);
        }
      }
      // Draft cards: lines planned → 0 / closed with the stock-first draft-card edit (applyCardReduction); an empty card closed,
      // its bars off the draft plan line.
      if (p.cards.length) await lockPlans(tx);
      for (const cp of p.cards) {
        const items = of('CARD_LINE', 'RELEASE').filter((it) => cp.lineIds.includes(it.id));
        const [h] = await tq(
          `SELECT c.card_id, c.card_no, c.status, c.bars_used, c.plan_line_id, p.plan_no, p.status AS plan_status, (SELECT count(*) FROM production_entry e WHERE e.card_id = c.card_id)::int AS entries
             FROM production_card c JOIN daily_plan p ON p.plan_id = c.plan_id WHERE c.card_id = $1 FOR UPDATE OF c`,
          cp.cardId,
        );
        const why = !h ? 'card no longer there' : h.plan_status !== 'DRAFT' ? `plan ${String(h.plan_status).toLowerCase()} since the report – never touched` : h.status !== 'OPEN' ? `card ${String(h.status).toLowerCase()} – never touched` : num(h.entries) > 0 ? 'production entered on the card since the report – never touched' : null;
        if (why) {
          for (const it of items) res(it, `skipped – ${why}`);
          continue;
        }
        const ls = await tq(`SELECT card_line_id AS id, card_no, order_id, upper(btrim(mark_no)) AS mark, planned_pcs, status, process_route, unit_wt_kg::float AS unit_kg FROM production_card_line WHERE card_id = $1 ORDER BY card_line_id`, cp.cardId);
        let ops = await sp.loadCardOps([cp.cardId], tx);
        for (const it of items) {
          const l = ls.find((x) => Number(x.id) === it.id);
          if (!l || l.status !== 'OPEN' || num(l.planned_pcs) <= 0 || Number(l.order_id) !== o9) {
            res(it, `skipped – line ${l ? `${String(l.status).toLowerCase()}, ${num(l.planned_pcs)} pcs` : 'gone'}`);
            continue;
          }
          const red = planCardReduction([{ id: it.id, cardId: cp.cardId, cardNo: String(l.card_no), planned: num(l.planned_pcs), made: 0, ops: routeOps(l.process_route), unitKg: numOrNull(l.unit_kg) }], ops, num(l.planned_pcs));
          await sp.applyCardReduction(tx, red, `${ORDER9_SPLIT_TAG} Step 3 (${c.reason})`.slice(0, 200), String(l.mark), actor, parts, (n) => `[${ORDER9_SPLIT_TAG} Step 3 −${n}]`, STEP3_RELEASED);
          ops = ops.map((o) => {
            const r = red.ops.find((x) => x.id === o.id);
            return r ? { ...o, planned: r.newPlanned, plannedKg: r.newKg } : o;
          });
          res(it, `removed from ${cp.cardNo} – ${num(l.planned_pcs)} pcs → 0, line closed`);
        }
        const [left] = await tq<{ n: number }>(`SELECT count(*)::int AS n FROM production_card_line WHERE card_id = $1 AND status = 'OPEN' AND planned_pcs > 0`, cp.cardId);
        if (num(left?.n) > 0) continue;
        await tx.$executeRawUnsafe(`UPDATE production_card SET status = 'CLOSED', closed_at = now() WHERE card_id = $1`, cp.cardId);
        await log('production_card', cp.cardId, 'status', h!.status, `CLOSED – no open line left on ${h!.card_no} – ${tag}`);
        let barsText = '';
        if (h!.plan_line_id && num(h!.bars_used) > 0) {
          const [pl] = await tq(`SELECT line_id, qty_bars, qty_kg::float AS qty_kg FROM daily_plan_line WHERE line_id = $1 FOR UPDATE`, h!.plan_line_id);
          if (pl) {
            const nb = Math.max(0, num(pl.qty_bars) - num(h!.bars_used));
            const nk = pl.qty_kg == null || !num(pl.qty_bars) ? pl.qty_kg : r3((num(pl.qty_kg) * nb) / num(pl.qty_bars));
            await tx.$executeRawUnsafe(`UPDATE daily_plan_line SET qty_bars = $2, qty_kg = $3 WHERE line_id = $1`, Number(pl.line_id), nb, nk);
            await log('daily_plan_line', Number(pl.line_id), 'qty_bars', pl.qty_bars, `${nb} – ${num(pl.qty_bars) - nb} bar(s) of card ${h!.card_no} off draft plan ${h!.plan_no} (free) – ${tag}`);
            barsText = `, ${num(pl.qty_bars) - nb} bar(s) off ${h!.plan_no}`;
          }
        }
        parts.push(`card ${h!.card_no} closed${barsText}`);
        done.push({ Kind: 'Production card', Ref: h!.card_no, Result: `closed – no open line left${barsText}` });
      }
      // Store rows reserved to the order: reservation cleared (free stock).
      for (const it of of('STORE_ROW', 'RELEASE')) {
        const [s] = await tq(`SELECT id, reserved_indent_no FROM rm_store_stock WHERE id = $1 FOR UPDATE`, it.id);
        if (!s || s.reserved_indent_no !== it.data.reserved_indent_no) {
          res(it, `skipped – reservation now ${s?.reserved_indent_no ?? 'gone'}`);
          continue;
        }
        await tx.rmStoreStock.update({ where: { id: it.id }, data: { reservedIndentNo: null, forPieceLengthMm: null, updatedByName: user.name } });
        await log('rm_store_stock', it.id, 'reserved_indent_no', s.reserved_indent_no, `NULL (free) – ${tag}`);
        parts.push(`store row #${it.id} free`);
        res(it, `reservation ${s.reserved_indent_no} cleared – free stock`);
      }
      // Pending stock allocations: WITHDRAWN.
      const wd: string[] = [];
      for (const it of of('ALLOCATION', 'WITHDRAW')) {
        const u = await tx.stockAllocation.updateMany({ where: { id: it.id, orderId: o9, status: 'PENDING' }, data: { status: 'WITHDRAWN', decidedAt: new Date() } });
        if (!u.count) {
          res(it, 'skipped – no longer pending');
          continue;
        }
        await log('stock_allocations', it.id, 'status', 'PENDING', `WITHDRAWN – ${c.reason} (${ORDER9_SPLIT_TAG} Step 3)`);
        wd.push(`#${it.id} ${it.data.mark} × ${num(it.data.pcs)}`);
        res(it, 'WITHDRAWN');
      }
      if (parts.length) await sp.planReducedLog(tx, o9, null, `${STEP3_RELEASED} (${c.reason}): ${parts.join('; ')}`, actor);
      if (wd.length) await tx.execPlanLog.create({ data: { orderId: o9, kind: 'ALLOCATION', status: 'WITHDRAWN', recipient: FACTORY_OWNER_NAME, message: `Stock allocation(s) withdrawn – ${c.reason} (${ORDER9_SPLIT_TAG} Step 3): ${wd.join(', ')}`.slice(0, 1000), createdByName: user.name } });
    },
    { timeout: 120_000, maxWait: 15_000 },
  );

  // Requests: withdrawn with the app's function (allocation request only when no pending line is left).
  const { withdrawApprovalRequest } = await import('@/modules/approvalRequests/server');
  for (const r of p.requests) {
    const left = await prisma.stockAllocation.count({ where: { approvalRequestId: r, status: 'PENDING' } });
    if (left > 0) {
      done.push({ Kind: 'Approval request', Ref: `#${r}`, Result: `stays pending – ${left} pending line(s)` });
      continue;
    }
    try {
      await withdrawApprovalRequest(r, au);
      done.push({ Kind: 'Approval request', Ref: `#${r}`, Result: 'WITHDRAWN' });
    } catch (e) {
      done.push({ Kind: 'Approval request', Ref: `#${r}`, Result: `not withdrawn – ${(e as Error).message}` });
    }
  }

  // Lot bars leaving OZ26826-003: the Re-allocate function (MANUAL rows) with the rule's placement; plans of the gainers.
  const { reallocateLot, reserveOrders } = await import('@/modules/rm/server/lotAllocations');
  const { lotShares } = await import('@/modules/rm/server/lotAllocationRead');
  const gainers = new Set<number>();
  const key = (l: { orderId: number | null; bars: number }[]) => {
    const m = new Map<string, number>();
    for (const s of l) m.set(String(s.orderId ?? 'F'), (m.get(String(s.orderId ?? 'F')) ?? 0) + s.bars);
    return [...m].filter(([, b]) => b > 0).sort().map(([k, b]) => `${k}:${b}`).join(',');
  };
  for (const l of p.lots.filter((x) => x.free > 0 && x.next)) {
    const now = ((await lotShares([l.lotId])).get(l.lotId) ?? []).map((s) => ({ orderId: s.orderId, bars: s.bars }));
    if (key(now) !== key(l.cur)) {
      done.push({ Kind: 'Received lot', Ref: l.label, Result: 'skipped – its allocation changed since the report' });
      continue;
    }
    try {
      await reallocateLot(l.lotId, l.next!, `${c.reason} – ${ORDER9_SPLIT_TAG} Step 3: ${l.free} bar(s) released from OZ26826-003, placed by the allocation rule (other live orders by priority, rest Free)`.slice(0, 500), au, { quiet: true });
      for (const s of l.placed) if (s.orderId !== null && s.orderId !== o9 && s.bars > 0) gainers.add(s.orderId);
      done.push({ Kind: 'Received lot', Ref: l.label, Result: `${l.free} bar(s) left OZ26826-003 → ${l.placed.map((s) => `${s.orderId === null ? 'Free' : `order #${s.orderId}`} ${s.bars}`).join(', ')}` });
    } catch (e) {
      done.push({ Kind: 'Received lot', Ref: l.label, Result: `not moved – ${(e as Error).message}` });
    }
  }
  if (gainers.size) {
    const notes = await reserveOrders([...gainers], au, [o9]);
    done.push({ Kind: 'Cutting plan', Ref: [...gainers].map((g) => `order #${g}`).join(', '), Result: notes.length ? `re-run with notes: ${notes.join('; ')}` : 'cutting plan re-run (bars reserved to BOM items) – OZ26826-003 not re-run' });
  }
  return done;
}

/**
 * Step 3 undo: the rows it changed back from the run's copy (ids from its edit_logs), lots' allocation as before, plan
 * log rows of the run deleted, the cutting plans it re-ran for the gaining orders back (new jobs deleted, dropped ones
 * restored with their lines). Nothing when the run was steps 1–2.
 */
async function undoStep3(c: PgClient, runUser: string, bk: (t: string) => string | undefined): Promise<string> {
  const ids = async (table: string, fields: string[]) =>
    (await c.query<{ id: number }>(`SELECT DISTINCT record_id AS id FROM "edit-logs" WHERE table_name = $1 AND field_name = ANY($2::text[]) AND (user_name = $3 OR strpos(user_name, $3 || ' (') = 1)`, [table, fields, runUser])).rows.map((x) => Number(x.id));
  const back = async (table: string, key: string, cols: string[], fields: string[]) => {
    const b = bk(table);
    const list = await ids(table, fields);
    if (!b || !list.length) return 0;
    return (await c.query(`UPDATE ${table} x SET ${cols.map((k) => `${k} = b.${k}`).join(', ')} FROM ${b} b WHERE x.${key} = b.${key} AND x.${key} = ANY($1::int[])`, [list])).rowCount ?? 0;
  };
  const out: string[] = [];
  // Cutting plans re-run for the orders that gained lot bars (generateProductionPlan logs "PLAN GENERATED" per order).
  const planOrders = await ids('production_jobs', ['PLAN GENERATED']);
  const nj = await c.query('DELETE FROM production_jobs WHERE created_by_name = $1', [runUser]);
  let rj = 0;
  const bj = bk('production_jobs');
  const bjl = bk('production_job_lines');
  if (planOrders.length && bj) {
    const ins = await c.query<{ id: number }>(`INSERT INTO production_jobs SELECT b.* FROM ${bj} b WHERE b.order_id = ANY($1::int[]) AND NOT EXISTS (SELECT 1 FROM production_jobs x WHERE x.id = b.id) RETURNING id`, [planOrders]);
    rj = ins.rowCount ?? 0;
    if (bjl && rj) await c.query(`INSERT INTO production_job_lines SELECT b.* FROM ${bjl} b WHERE b.job_id = ANY($1::int[]) AND NOT EXISTS (SELECT 1 FROM production_job_lines x WHERE x.id = b.id)`, [ins.rows.map((r) => Number(r.id))]);
  }
  const jobs = await back('production_jobs', 'id', ['bars', 'hold_reason'], ['bars', 'hold_reason']);
  const jl = await back('production_job_lines', 'id', ['pieces_planned', 'hold_reason'], ['pieces_planned', 'hold_reason']);
  const cl = await back('production_card_line', 'card_line_id', ['planned_pcs', 'priority_note', 'status', 'closed_at'], ['planned_pcs']);
  const co = await back('card_operation', 'id', ['planned_pcs', 'planned_kg'], ['planned_pcs', 'planned_kg']);
  const pc = await back('production_card', 'card_id', ['pieces', 'status', 'closed_at'], ['pieces', 'status']);
  const dl = await back('daily_plan_line', 'line_id', ['qty_bars', 'qty_kg'], ['qty_bars']);
  const st = await back('rm_store_stock', 'id', ['reserved_indent_no', 'for_piece_length_mm'], ['reserved_indent_no']);
  const sa = await back('stock_allocations', 'id', ['status', 'decided_at'], ['status']);
  const ar = await back('approval_requests', 'id', ['status', 'decided_by_id', 'decided_by_name', 'decided_at'], ['status']);
  const pl = await c.query('DELETE FROM exec_plan_log WHERE created_by_name = $1', [runUser]);
  const touched = jobs + jl + cl + co + pc + dl + st + sa + ar + (pl.rowCount ?? 0) + (nj.rowCount ?? 0) + rj;
  if (!touched && !(await ids('rm_receipt_lots', ['allocation (re-allocated by hand)'])).length) return '';
  out.push(`Step 3: ${jobs} cutting job(s) / ${jl} job line(s), ${cl} card line(s), ${co} card operation(s), ${pc} card(s), ${dl} draft plan line(s), ${st} store row(s), ${sa} allocation(s), ${ar} request(s) back from the copy; ${pl.rowCount ?? 0} plan log row(s) deleted; re-run plans: ${nj.rowCount ?? 0} new job(s) deleted, ${rj} job(s) restored`);
  const { undoLotRemap } = await import('./jobLotRemap1112');
  out.push(await undoLotRemap(c, runUser, bk));
  return out.join('; ');
}

/** Undo: the run's supply rows go (rows it switched off active again); BOM lines / PO / order lines / remark back from the copy. */
export async function undoOrder9Split(c: PgClient, runUser: string, bk: (t: string) => string | undefined): Promise<string> {
  const out: string[] = [];
  const logged = async (table: string, field?: string) =>
    (await c.query<{ id: number }>(`SELECT DISTINCT record_id AS id FROM "edit-logs" WHERE table_name = $1 AND user_name = $2 ${field ? 'AND field_name = $3' : ''} AND old_value IS DISTINCT FROM 'NONE (New Record)'`, field ? [table, runUser, field] : [table, runUser])).rows.map((x) => Number(x.id));
  if ((await c.query("SELECT to_regclass('order_mark_supply') AS t")).rows[0]?.t) {
    const del = await c.query('DELETE FROM order_mark_supply WHERE created_by_name = $1', [runUser]);
    const ids = await logged('order_mark_supply', 'active');
    const back = ids.length ? await c.query('UPDATE order_mark_supply SET active = true WHERE id = ANY($1::int[])', [ids]) : { rowCount: 0 };
    out.push(`${del.rowCount} supply row(s) deleted, ${back.rowCount} earlier row(s) active again`);
  }
  const restore = async (table: string, cols: string[], key = 'id') => {
    const b = bk(table);
    const ids = await logged(table);
    if (!b || !ids.length) return 0;
    return (await c.query(`UPDATE ${table} x SET ${cols.map((k) => `${k} = b.${k}`).join(', ')} FROM ${b} b WHERE x.${key} = b.${key} AND x.${key} = ANY($1::int[])`, [ids])).rowCount ?? 0;
  };
  const bp = await restore('bom_pieces', ['sets', 'total_qty', 'total_wt_kg', 'description']);
  const pl = await restore('order_po_lines', ['qty', 'line_value']);
  const ol = await restore('order_lines', ['qty']);
  const or = await restore('orders', ['remarks']);
  out.push(`${bp} BOM line(s), ${pl} PO line(s), ${ol} order line(s), ${or} order remark(s) restored`);
  const s3 = await undoStep3(c, runUser, bk);
  if (s3) out.push(s3);
  return out.join('; ');
}
