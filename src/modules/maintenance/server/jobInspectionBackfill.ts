// INSPECTION_BACKFILL_1112 (Puja 11-12-2026, backfill sheet for PO NC26Y-00008 / CEE-000414, UPCL RDSS Rishikesh:
// "inspection call 01 was done on 19-09-2026 – mark it, backfill the trail, reserve the RM, leave only dispatch pending,
// DI awaited, attach the call letter"). Generic: the box names the order, the call, the date and the sheet lines.
//  Rules  = src/lib/inspection/inspectionBackfill.ts (tests/inspectionBackfill.test.ts): sheet line -> exactly one PO line
//           (item text with a key word in common + unit, KM = 1000 MTR / SET = NOS converted into the PO unit) -> its
//           BOM mark(s) + whole pieces (a SET line = every mark of the set); no BOM mark + bought-out / sale item by the
//           BOM or the sale-item master = inward only against the PO line ("PO LINE n"); none / several / not whole =
//           "To confirm" listing the candidate marks, nothing written for the line. Lines not listed are never touched.
//  Dry run = report: Summary, Lines (outcome text for the sheet's "Terminal result" column), Inspection, Trail (added vs
//           already there), Stock (order / free lots / backfilled inward per section), Not done (why).
//  Apply  = (1) ONE inspection call with the call no. as on the letter (made, or the existing one updated – never a
//           second): status ACCEPTED (inspected / passed on the date), a line per mark with the listed pieces accepted,
//           result "IR / MDCC no. not on the letter · <note>", its Inspection register row (DI / dispatch / packing read
//           it; order status "Inspected", next step "Get the DI"). A mark already covered by another call = nothing new.
//           (2) backward trail dated on / before the inspection date, only the balance not recorded by then:
//           fabricated = RM in -> cutting / route stages (production entries, labour LEGACY, no scrap) -> galvanising
//           OUT + IN (one backfill lot each, galvaniser / challan no. not known); bought-out = inward only (bought-out
//           line received qty, or an RM lot for a steel sale item). (3) RM per section: the order's own lots received by
//           the date, then FREE shares of lots received by the date re-allocated to the order (reallocateLot, reason), only
//           the rest a backfilled inward (standard kg, no invoice / heat / TC). (4) dispatch left pending: no DI, no
//           dispatch – the note goes on the call result and the Inspection register row. (5) the call letter linked in the
//           order's documents (folder 08 Inspection calls, IR / MDCC) – Drive copy stored when the server can read it.
//           Every row carries the tag "Backfill – inspection call 01 (Puja 11-12-2026)" and created_by_name
//           system:maint#<run>; edit_logs per change.
//  Guards = backfilled rows are kept out of live checks: see BACKFILL_GUARDS below and the CHANGELOG entry.
//  Undo   = undoInspectionBackfill (maintenance.ts undoRun): everything the run made is deleted, the call / lot
//           allocations / bought-out lines it changed come back from its copy.
import type { Client as PgClient } from 'pg';
import type { AuthUser } from '@/lib/auth/server';
import { needUser, type JobCtx, type JobReport } from './jobTypes';
import {
  BACKFILL_NO_PREFIX,
  BACKFILL_PREFIX,
  INSPECTION_BACKFILL_JOB,
  NO_IR_TEXT,
  backfillNo,
  balance,
  boughtOutPoLine,
  callQty,
  consumedReason,
  makeOf,
  marksForLine,
  matchPoLine,
  outcomeText,
  parseBackfillInput,
  poLineMark,
  qtyInUnit,
  rmCover,
  round3,
  tokens,
  unitFactor,
  unitKey,
  type BackfillInput,
  type BackfillLineIn,
  type BomRowIn,
  type MarkPick,
  type PoLineIn,
} from '@/lib/inspection/inspectionBackfill';
import { poNoKey, poNoKeySql } from '@/lib/orders/poNumber';
import { isBoughtOut, isNotFabricated } from '@/lib/bom/checks';
import { fabOverrideOf } from '@/lib/bom/fabOverride';
import { drawingNoOfRaw, saleItemsInBom } from '@/lib/bom/saleItems';
import { rmTypeOf } from '@/lib/inspection/core';
import { sectionKey } from '@/lib/bom/parse';
import { itemStandardKgm } from '@/lib/bom/itemStdWeight';
import { keyStandard } from '@/lib/legacy/sectionWeights';
import { cutStep } from '@/lib/planning/jobSteps';
import { OPERATION_LABELS, type Operation } from '@/lib/planning/machines';
import { STAGE_QC_NOTE } from '@/lib/qa/stageQcStatement';

export { INSPECTION_BACKFILL_JOB };
export const INSPECTION_BACKFILL_LABEL =
  'Inspection call backfill (Puja 11-12-2026, PO NC26Y-00008 call 01 inspected 19-09-2026): the box names the order, the call no. as on the letter, the inspection date, the note (DI awaited), the letter (Drive link) and the sheet lines (item, unit, qty). Each line -> exactly one PO line (item text with at least one key word in common – never on size / voltage alone – and unit; KM = 1000 MTR, SET = NOS, qty converted into the PO unit) -> its BOM marks and whole pieces (a SET line takes every mark of the set); a PO line the BOM has no mark for that is a bought-out / sale item by the BOM or the sale-item master = inward only against the PO line (call line "PO LINE n", qty in the PO unit); else "To confirm" listing the candidate marks, nothing written. Dry run = report (Summary, Lines with the "Terminal result" text, Inspection, Trail, Stock, Not done). Apply = ONE inspection call (made or updated, never a second) ACCEPTED on the date with the pieces, its Inspection register row; backward trail on / before the date for the balance only – fabricated: RM in -> cutting / route stages (labour LEGACY, no scrap) -> galvanising OUT / IN, bought-out: inward only; RM per section: order lots, then FREE lot shares re-allocated (reason), the rest a backfilled inward (standard kg, no invoice / heat / TC); no DI / dispatch (dispatch pending, note on the call and the register row); the letter linked in folder 08. Rows tagged "Backfill – inspection call …", kept out of live checks. Undo removes / restores everything the run did. "ready": true (19-12-2026, PO UA26Y-00011 made before the app, inspection still to come) = trail only, dated the ready-by date: no call, no Inspection register row; RM in -> route stages -> in-house stage inspection of those pieces on Puja\'s statement of 16-12-2026 -> galvanising OUT / IN, so the pieces show Ready and the call is raised from the app (heat no. / TC stays to be arranged)';
export const INSPECTION_BACKFILL_INPUT_HELP =
  'JSON: {"po":"NC26Y-00008","call":"CCPL NC26Y-00008 / 01 / 2026-27","date":"2026-09-19","note":"DI awaited","letter":"<Drive link or id>","lines":[{"line":1,"item":"GI PIPE 150MM DIA CLASS-B","uom":"KM","qty":1.302}, …]}. Per line optional: "desc" (sheet description – breaks a tie between PO lines), "poLine" (PO line no.), "marks" ({"<BOM mark>": pcs}), "make" ("FAB" / "BOUGHT"); top level optional "callDate", "tag". key=value also works: po=…; call=…; date=…; l1=item|uom|qty[|PO line]; … Apply writes only the lines the dry run shows as ready. Inspection not done yet: "ready": true with "date" = ready-by date and no "call" – trail up to galvanising IN only.';

/** Where each backfilled row is kept out of live checks (report sheet "Guards"; rule 227). */
export const BACKFILL_GUARDS: { what: string; how: string }[] = [
  { what: 'Production plan (jobs), not-to-be-cut list, daily-plan bar stock, stock check (uncut bars)', how: `Lot shares used up by the backfill (MANUAL, reason "${BACKFILL_PREFIX}… [order <id>]") are never stock and never planned / cut again – consumedBars (lotAllocationRead.ts)` },
  { what: 'Cutting plan of the order from received lots', how: `Backfilled receipts (no. ${BACKFILL_NO_PREFIX}…) are not usable lots (receipts.ts usableLots)` },
  { what: 'Tally ↔ app flow gaps (GRN, job-work OUT) → Accounts daily mail / Fix "flow" / Purchase enter tab', how: `${BACKFILL_NO_PREFIX}… receipts and galvanising lots are left out (flowGaps.ts)` },
  { what: 'Accounts daily mail "received, not booked in Tally", steel recon / gap register', how: 'already before STEEL_STOCK_FROM (receipt dated the inspection date) = "Before app – for information", no gap' },
  { what: 'Finance reconciliation T06 (movement with no Tally charge)', how: `${BACKFILL_NO_PREFIX}… galvanising lots left out (finance/server/reconcile.ts)` },
  { what: 'Zinc due / zinc mapping, job-work bill legacy match, job-work bill → order, unbilled dispatch, black steel at galvaniser, takeover / backward profit', how: 'galvanising lots carry no black / galvanised kg (the existing "no kg = legacy" rule); galvanising lots page leaves them out (galvLots.ts)' },
  { what: 'QA "TO BE ARRANGED" flags (TC / NABL on RM lots, process / DPT / Preece on fab / GI lots)', how: `${BACKFILL_NO_PREFIX}… receipts and lots are not QA lots (qa/server/service.ts orderLots)` },
  { what: 'Inspection call checklist "heat no. missing"', how: `${BACKFILL_NO_PREFIX}… lots left out (inspection/server/calls.ts)` },
  { what: 'Factory RM inward due tags (no TC / no heat / checklist open)', how: 'no tags on a backfill receipt (factory/rm-inward page)' },
  { what: 'Vendor checks / notices / receipt note / NABL / lot reviews', how: 'never called for the backfill receipt (no supplier, no message)' },
  { what: 'Galvanising turnaround (cockpit forecast), missing-copy list, Satya POST_GALV / post-galvanising WIP', how: `${BACKFILL_NO_PREFIX}… lots left out; their IN pieces count as post-galv checked (Satya facts) so the pieces show Ready` },
  { what: 'Stage queues (pieces waiting at the next stage)', how: 'backfilled pieces count as done at every later stage (liftBackfilled in dailyPlan cutWaiting)' },
  { what: 'Contractor labour cost / profit labour', how: 'production entries labour LEGACY (no contractor labour)' },
  { what: 'Weekly chemical / mechanical test lots, machine kg (assets), steel recon cut kg', how: 'production entries without a section key' },
  { what: 'Scrap, OVERRUN / UNPLANNED exceptions, "to be mapped"', how: 'old production table only (production_entries, auto-mapped, locked) – no card entry, no scrap row' },
  { what: 'Lot auto allocation (LOT_ALLOC_0612 / every receipt)', how: 'MANUAL shares – never moved to Free stock' },
];

type Row = Record<string, unknown>;
type DbUser = { id: number; name: string };
const n = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const up = (s: string | null | undefined) => String(s ?? '').trim().toUpperCase();
const ist = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const dmy = (ymd: string) => ymd.split('-').reverse().join('-');
const keyOfCall = (s: string | null | undefined) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

interface BomFull extends BomRowIn {
  id: number;
  raw: unknown;
  kgPerM: number | null;
  supplyHold: boolean;
  /** Bought-out / sale item only by the sale-item master on the row's text (not tagged on the BOM). */
  saleMaster: string | null;
}

interface LinePlan {
  sheet: BackfillLineIn;
  poLine: PoLineIn | null;
  poNote: string;
  /** Sheet qty in the PO unit ("1.302 KM = 1302 MTR"), null when the unit is the same. */
  conv: string | null;
  marks: MarkPick[];
  marksNote: string;
  /** Candidate marks of a To confirm line (section, cut length, unit kg). */
  candidates: string[];
  /** A PO-line item with no BOM mark, bought-out (inward only against the PO line): call line mark "PO LINE n". */
  poItem: { mark: string; qty: number; uom: string; row: BomFull | null } | null;
  make: 'FAB' | 'BOUGHT' | null;
  makeWhy: string;
  reason: string | null;
  /** Marks already covered by another call (nothing new for the line). */
  already: boolean;
  steps: string[];
}

/** Standard kg/m of a BOM row: section master > formula (flat / round / square / plate) > IS 1239 by class; null = not known. */
function stdKgm(r: { sectionKey: string | null; section: string | null; description: string | null }, master: Map<string, number>): { kgm: number | null; basis: string } {
  const key = up(r.sectionKey) || up(sectionKey(r.section));
  if (key && master.has(key)) return { kgm: master.get(key)!, basis: `section master ${key}` };
  const std = itemStandardKgm(key || null, [r.section, r.description]);
  if (std.kgPerM) {
    if (std.key && master.has(std.key)) return { kgm: master.get(std.key)!, basis: `section master ${std.key}` };
    return { kgm: std.kgPerM, basis: std.basis };
  }
  return { kgm: null, basis: std.flag ?? `no standard kg/m for ${key || r.section || '–'}` };
}

export async function runInspectionBackfill(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const today = ist();
  const parsed = parseBackfillInput(ctx.input ?? null, today);
  if (!parsed.input) throw new Error(`Box: ${parsed.errors.join('; ')}`);
  const inp = parsed.input;
  const { prisma } = await import('@/lib/prisma');

  // ---------------------------------------------------------------- the order
  const orders = await prisma.$queryRawUnsafe<{ id: number; po_number: string; docket_no: string | null; client: string | null; cancel_status: string | null }[]>(
    `SELECT id, po_number, docket_no, client, cancel_status FROM orders WHERE ${poNoKeySql('po_number')} = $1`,
    poNoKey(inp.po),
  );
  if (orders.length !== 1) throw new Error(orders.length ? `PO ${inp.po} matches ${orders.length} orders – give the exact PO no.` : `PO ${inp.po} not found.`);
  const o = orders[0];
  if (o.cancel_status && o.cancel_status !== 'SUPPLY_HISTORY') throw new Error(`Order ${o.po_number} is ${o.cancel_status} – nothing backfilled.`);

  // ---------------------------------------------------------------- PO lines (as printed, else the quotation lines)
  const poRows = await prisma.orderPoLine.findMany({ where: { orderId: o.id }, orderBy: { lineNo: 'asc' }, select: { lineNo: true, description: true, unit: true, qty: true } });
  let poSource = 'PO lines (order_po_lines)';
  let po: PoLineIn[] = poRows.map((p) => ({ lineNo: p.lineNo, description: p.description, unit: p.unit, qty: n(p.qty) }));
  if (!po.length) {
    const ol = await prisma.orderLine.findMany({ where: { orderId: o.id }, orderBy: { id: 'asc' }, select: { itemName: true, ourItemName: true, uom: true, qty: true } });
    po = ol.map((l, i) => ({ lineNo: i + 1, description: l.itemName || l.ourItemName || '', unit: l.uom, qty: n(String(l.qty ?? '').replace(/,/g, '')) }));
    poSource = po.length ? 'order lines (no PO lines read from the PO copy – line no. = order line position)' : 'none';
  }

  // ---------------------------------------------------------------- BOM (latest upload) + standard weights
  const upload = await prisma.bomUpload.findFirst({ where: { orderId: o.id }, orderBy: { id: 'desc' }, select: { id: true, status: true, fileName: true } });
  const pieces = upload
    ? await prisma.bomPiece.findMany({
        where: { uploadId: upload.id },
        orderBy: { rowNo: 'asc' },
        select: { id: true, markNo: true, description: true, section: true, sectionKey: true, lengthMm: true, qtyPerSet: true, sets: true, totalQty: true, unitWtKg: true, kgPerM: true, raw: true, supplyHold: true, assemblyPrefix: true },
      })
    : [];
  // Sale-item master (sale_item_categories / library sale units) on each row, as the BOM upload tags them (tagSalePieces):
  // a row it names is a sale item – not fabricated, inward only – even when this upload was not tagged (Puja 11-12-2026).
  const { loadSaleItemRules } = await import('@/modules/bom/server/saleItems');
  const saleRules = await loadSaleItemRules(prisma);
  const saleHits = saleItemsInBom(pieces, (p) => ({ drawingNo: drawingNoOfRaw(p.raw), description: p.description, lengthMm: p.lengthMm }), saleRules);
  const bom: BomFull[] = pieces.map((p, i) => ({
    id: p.id,
    markNo: p.markNo,
    description: p.description,
    section: p.section,
    sectionKey: p.sectionKey,
    lengthMm: p.lengthMm,
    qtyPerSet: n(p.qtyPerSet),
    sets: n(p.sets),
    totalQty: n(p.totalQty),
    unitWtKg: n(p.unitWtKg),
    kgPerM: n(p.kgPerM),
    raw: p.raw,
    supplyHold: p.supplyHold,
    assemblyPrefix: p.assemblyPrefix,
    // The row's Bought-out / Fabricated switch (rule 228) is read first – it wins over the sale-item master too.
    notFabricated: isNotFabricated(p.raw) || (!fabOverrideOf(p.raw) && saleHits.has(i)),
    saleMaster: !isNotFabricated(p.raw) && !fabOverrideOf(p.raw) && saleHits.has(i) ? saleHits.get(i)!.reason : null,
  }));
  const master = new Map((await prisma.sectionMaster.findMany({ select: { sectionKey: true, kgPerM: true } })).map((s) => [up(s.sectionKey), s.kgPerM.toNumber()]));
  const rowsOfMark = (m: string) => bom.filter((b) => up(b.markNo) === up(m));
  const unitKgOf = (r: { sectionKey: string | null; section: string | null; description: string | null; lengthMm: number | null }) => {
    const k = stdKgm(r, master);
    return k.kgm && r.lengthMm ? round3((k.kgm * r.lengthMm) / 1000) : null;
  };

  // ---------------------------------------------------------------- existing records of the order
  const calls = await prisma.inspectionCall.findMany({ where: { orderId: o.id }, include: { lines: true }, orderBy: { id: 'asc' } });
  const sameNo = await prisma.$queryRawUnsafe<{ id: number; order_id: number; call_no: string; status: string }[]>(
    `SELECT id, order_id, call_no, status FROM inspection_calls WHERE regexp_replace(upper(coalesce(call_no, '')), '[^A-Z0-9]', '', 'g') = $1`,
    keyOfCall(inp.call),
  );
  const otherOrderCall = sameNo.find((c) => c.order_id !== o.id);
  if (otherOrderCall) throw new Error(`Call no. ${inp.call} is already on another order (call #${otherOrderCall.id}) – check the call no.`);
  const theCall = calls.find((c) => sameNo.some((s) => s.id === c.id)) ?? null;
  if (theCall?.status === 'CANCELLED') throw new Error(`Call ${theCall.callNo} (#${theCall.id}) is CANCELLED – reopen / check it by hand first.`);
  // Pieces already offered / accepted per mark in the order's OTHER calls (not cancelled), and dated by the inspection date.
  const otherCalled = new Map<string, number>();
  const otherByDate = new Map<string, number>();
  for (const c of calls) {
    if (c.status === 'CANCELLED' || c.id === theCall?.id) continue;
    // Ready only: the lot is still to be inspected – a call without a result (draft / raised) is this same lot, not another one.
    if (inp.readyOnly && !['INSPECTED', 'ACCEPTED', 'REWORK', 'MICC_RECEIVED'].includes(c.status)) continue;
    const d = (c.inspectedDate ?? c.scheduledDate ?? c.callDate)?.toISOString().slice(0, 10) ?? null;
    for (const l of c.lines) {
      const q = l.acceptedQty ?? l.inspQty;
      otherCalled.set(up(l.markNo), (otherCalled.get(up(l.markNo)) ?? 0) + q);
      if (d && d <= inp.date) otherByDate.set(up(l.markNo), (otherByDate.get(up(l.markNo)) ?? 0) + q);
    }
  }
  const prodRows = await prisma.$queryRawUnsafe<{ mark: string; op: string; pcs: number }[]>(
    `SELECT upper(btrim(mark_no)) AS mark, operation AS op, coalesce(sum(pieces), 0)::int AS pcs FROM production_entries WHERE order_id = $1 AND entry_date <= $2::date GROUP BY 1, 2`,
    o.id,
    inp.date,
  );
  const prodDone = new Map(prodRows.map((r) => [`${r.mark}|${r.op}`, r.pcs]));
  const galvRows = await prisma.$queryRawUnsafe<{ mark: string; dir: string; pcs: number }[]>(
    `SELECT upper(btrim(l.mark_no)) AS mark, c.direction AS dir, coalesce(sum(l.pieces), 0)::int AS pcs FROM galv_challan_lines l JOIN galv_challans c ON c.id = l.challan_id
      WHERE c.order_id = $1 AND c.challan_date <= $2::date GROUP BY 1, 2`,
    o.id,
    inp.date,
  );
  const galvDone = new Map(galvRows.map((r) => [`${r.mark}|${r.dir}`, r.pcs]));
  const machines = await prisma.machine.findMany({ where: { active: true }, orderBy: { code: 'asc' }, select: { id: true, code: true, operation: true } });
  const machineFor = (op: string) => machines.find((m) => m.operation === op) ?? (op === 'CROPPING' ? machines.find((m) => m.operation === 'SHEARING') : op === 'SHEARING' ? machines.find((m) => m.operation === 'CROPPING') : undefined);
  const { markRoutesFor } = await import('@/modules/production/server/markRoutes');
  const routes = await markRoutesFor(o.id);
  const routeOf = (m: MarkPick): { ops: Operation[]; source: string } => {
    const r = routes.get(up(m.mark));
    if (r) return { ops: r.ops, source: r.source === 'EDITED' ? 'edited route' : r.source === 'DRAWING' ? 'production card route' : 'register route' };
    return { ops: [cutStep(m.sectionKey ?? '').op], source: 'cutting only (no route recorded)' };
  };

  // ---------------------------------------------------------------- per sheet line: PO line, marks, make
  const plans: LinePlan[] = [];
  const markOwner = new Map<string, number>();
  for (const s of inp.lines) {
    const p: LinePlan = { sheet: s, poLine: null, poNote: '', conv: null, marks: [], marksNote: '', candidates: [], poItem: null, make: null, makeWhy: '', reason: null, already: false, steps: [] };
    plans.push(p);
    if (unitKey(s.uom) === null) {
      p.reason = 'unit missing';
      continue;
    }
    const m = matchPoLine(s, po);
    p.poNote = m.note;
    if (m.lineNo === null) {
      p.reason = `PO line: ${m.note}`;
      continue;
    }
    const pl = po.find((x) => x.lineNo === m.lineNo)!;
    p.poLine = pl;
    // The qty in the PO line's unit (KM = 1000 MTR, SET = NOS); everything after works in it.
    const cv = qtyInUnit(s.qty, s.uom, pl.unit ?? s.uom);
    if (!cv) {
      p.reason = `PO line ${pl.lineNo} is in ${pl.unit ?? 'no unit'}, the sheet says ${s.uom} – not the same quantity`;
      continue;
    }
    p.conv = cv.text;
    const sq: BackfillLineIn = { ...s, uom: cv.uom, qty: cv.qty };
    if (pl.qty !== null && sq.qty > pl.qty * 1.0001) {
      p.reason = `inspected ${p.conv ?? `${s.qty} ${s.uom}`} is more than PO line ${pl.lineNo} qty ${pl.qty} ${pl.unit ?? ''}`.trim();
      continue;
    }
    const mk = marksForLine(sq, pl.description, bom, (r) => unitKgOf(r));
    p.marksNote = mk.note;
    p.candidates = mk.candidates;
    if (!mk.ok && mk.noMark) {
      // No BOM mark: a bought-out / sale item by the BOM or the masters = inward only against the PO line (qty in its unit).
      const bo = boughtOutPoLine(sq, pl.description, bom, saleRules);
      if (!bo.ok) {
        p.reason = `BOM marks: ${mk.note.replace(/ – name the marks with "marks"$/, '')}; ${bo.why}`;
        continue;
      }
      const cq = callQty(sq.qty, sq.uom);
      if (!cq) {
        p.reason = `PO line ${pl.lineNo} is a bought-out / sale item (${bo.why}), but ${sq.qty} ${sq.uom} is not a whole number for the call line – give the qty in a smaller unit`;
        continue;
      }
      const mark = poLineMark(pl.lineNo);
      if (markOwner.has(mark)) {
        p.reason = `PO line ${pl.lineNo} is also on sheet line ${markOwner.get(mark)} – one PO line, one sheet line`;
        continue;
      }
      markOwner.set(mark, s.line);
      p.poItem = { mark, qty: cq.qty, uom: cq.uom, row: bo.rows[0] ?? null };
      p.make = 'BOUGHT';
      p.makeWhy = `no BOM mark – ${bo.why}; inward only, against PO line ${pl.lineNo}`;
      p.marksNote = `${mk.note.replace(/ – name the marks with "marks"$/, '')} → PO line ${pl.lineNo} item: call line "${mark}" × ${cq.qty} ${cq.uom}${cq.uom !== sq.uom ? ` (${sq.qty} ${sq.uom})` : ''}`;
      p.already = (otherCalled.get(mark) ?? 0) >= cq.qty;
      continue;
    }
    if (!mk.ok) {
      p.reason = `BOM marks: ${mk.note}`;
      continue;
    }
    const clash = mk.marks.find((x) => markOwner.has(x.mark));
    if (clash) {
      p.reason = `mark ${clash.mark} is also on sheet line ${markOwner.get(clash.mark)} – one mark, one sheet line`;
      continue;
    }
    const held = mk.marks.filter((x) => rowsOfMark(x.mark).some((r) => r.supplyHold));
    if (held.length) {
      p.reason = `mark(s) ${held.map((x) => x.mark).join(', ')} on supply hold (client confirmation pending)`;
      continue;
    }
    for (const x of mk.marks) markOwner.set(x.mark, s.line);
    p.marks = mk.marks;
    const mk2 = makeOf(s, mk.marks);
    p.make = mk2.make;
    const viaMaster = s.make ? [] : mk.marks.flatMap((x) => rowsOfMark(x.mark).filter((r) => r.saleMaster).slice(0, 1).map((r) => `${x.mark}: ${r.saleMaster}`));
    p.makeWhy = `${mk2.why}${viaMaster.length ? ` (sale-item master – ${viaMaster.join('; ')})` : ''}`;
    p.already = mk.marks.every((x) => (otherCalled.get(x.mark) ?? 0) >= x.pcs);
  }
  const ready = plans.filter((p) => !p.reason);

  // ---------------------------------------------------------------- trail + stock plan (balances by the date)
  type TrailRow = { line: number; mark: string; step: string; wanted: number; recorded: number; add: number; note: string };
  const trail: TrailRow[] = [];
  type ProdAdd = { line: number; mark: string; op: Operation; pcs: number; sectionKey: string | null; lengthMm: number | null; machineId: number };
  const prodAdds: ProdAdd[] = [];
  type GalvAdd = { line: number; mark: string; pcs: number; kg: number | null };
  const galvOut: GalvAdd[] = [];
  const galvIn: GalvAdd[] = [];
  // RM need per section (kg) from the pieces whose cutting is backfilled (fabricated) or that come in (steel bought-out).
  type Need = { line: number; mark: string; sectionKey: string; lengthMm: number; pcs: number; kgm: number | null; kg: number | null; basis: string; kind: 'CUT' | 'BOUGHT' };
  const needs: Need[] = [];
  // Bought-out line: existing (boId) = received qty set to pcs (in its unit); else made for the BOM row (pieceId) with
  // the unit / qty given (marks: Nos and the BOM qty; a PO-line item: the PO unit and the PO line qty).
  type BoAdd = { line: number; mark: string; pieceId: number | null; boId: number | null; pcs: number; recorded: number; unit: string; lineQty: number | null };
  const boAdds: BoAdd[] = [];
  type BoRow = { id: number; bom_piece_id: number; received_qty: number; description: string | null; spec: string | null; unit: string | null; superseded: boolean };
  const boRows = await prisma.$queryRawUnsafe<BoRow[]>(
    `SELECT id, bom_piece_id, received_qty::float AS received_qty, description, spec, unit, superseded FROM bo_indent_lines WHERE order_id = $1`,
    o.id,
  ).catch(() => null);
  const boByPiece = new Map((boRows ?? []).map((r) => [r.bom_piece_id, r]));
  // The order's bought-out line naming the item (every size figure + key word of the sheet item), exactly one.
  const boLineOfItem = (item: string): BoRow[] => {
    const t = tokens(item);
    const kw = [...t.words].filter((w) => !/^\d+(\.\d+)?KV$/.test(w));
    if (!kw.length) return [];
    return (boRows ?? []).filter((r) => {
      const bt = tokens(`${r.description ?? ''} ${r.spec ?? ''}`);
      return kw.every((w) => bt.words.has(w)) && [...t.nums].every((x) => bt.nums.has(x));
    });
  };
  for (const p of ready) {
    if (p.already) {
      p.steps.push('already inspected in another call – nothing new');
      continue;
    }
    if (p.poItem && p.poLine) {
      // PO-line item without a BOM mark: inward only, in the call unit, against the PO line's bought-out line.
      const it = p.poItem;
      const need = it.qty + (otherByDate.get(it.mark) ?? 0);
      const lineQty = p.poLine.qty === null ? null : (() => { const f = unitFactor(p.poLine!.unit, it.uom); return f === null ? null : round3(p.poLine!.qty! * f); })();
      const step = `Inward (PO line ${p.poLine.lineNo}, bought-out line received qty, ${it.uom})`;
      if (boRows === null) {
        trail.push({ line: p.sheet.line, mark: it.mark, step, wanted: need, recorded: 0, add: 0, note: 'bought-out lines not set up (migration 20261207090000) – not recorded' });
        continue;
      }
      const byRow = it.row ? boByPiece.get(it.row.id) ?? null : null;
      const byText = it.row ? [] : boLineOfItem(p.sheet.item);
      const bo = byRow ?? (byText.length === 1 ? byText[0] : null);
      if (!bo && !it.row) {
        trail.push({ line: p.sheet.line, mark: it.mark, step, wanted: need, recorded: 0, add: 0, note: byText.length > 1 ? `${byText.length} bought-out lines of the order name the item (#${byText.map((b) => b.id).join(', #')}) – inward not recorded; enter it on the right line` : 'no BOM row / bought-out line of the order for the item – inward not recorded (the inspection is); enter the receipt on Purchase when the line exists' });
        continue;
      }
      if (bo) {
        const f = unitFactor(it.uom, bo.unit ?? 'Nos');
        if (f === null) {
          trail.push({ line: p.sheet.line, mark: it.mark, step, wanted: need, recorded: bo.received_qty, add: 0, note: `bought-out line #${bo.id} is in ${bo.unit ?? 'Nos'}, the PO line in ${it.uom} – received qty not changed` });
          continue;
        }
        const want = round3(need * f);
        const add = round3(Math.max(0, want - Math.max(0, bo.received_qty)));
        trail.push({ line: p.sheet.line, mark: it.mark, step, wanted: want, recorded: bo.received_qty, add, note: `bought-out line #${bo.id}${byRow ? ' (BOM row without a mark)' : ' (named the item)'}` });
        if (add > 0) boAdds.push({ line: p.sheet.line, mark: it.mark, pieceId: bo.bom_piece_id, boId: bo.id, pcs: want, recorded: bo.received_qty, unit: bo.unit ?? 'Nos', lineQty: null });
        continue;
      }
      trail.push({ line: p.sheet.line, mark: it.mark, step, wanted: need, recorded: 0, add: need, note: 'bought-out line made for the BOM row of the item (no mark no.)' });
      boAdds.push({ line: p.sheet.line, mark: it.mark, pieceId: it.row!.id, boId: null, pcs: need, recorded: 0, unit: it.uom, lineQty });
      continue;
    }
    for (const m of p.marks) {
      // Pieces needed by the date for this mark: this call + other calls inspected by then.
      const need = m.pcs + (otherByDate.get(m.mark) ?? 0);
      const r0 = rowsOfMark(m.mark)[0];
      const kg = stdKgm(r0, master);
      const steelKey = up(r0.sectionKey) || up(sectionKey(r0.section));
      const steel = !!steelKey && (master.has(steelKey) || !!keyStandard(steelKey));
      if (p.make === 'BOUGHT' || m.notFabricated) {
        if (isBoughtOut(r0.raw) || !steel || !m.lengthMm) {
          const bo = boByPiece.get(r0.id);
          const rec = bo?.received_qty ?? 0;
          const add = balance(need, rec);
          trail.push({ line: p.sheet.line, mark: m.mark, step: 'Inward (bought-out line received qty)', wanted: need, recorded: rec, add, note: boRows === null ? 'bought-out lines not set up (migration 20261207090000) – not recorded' : bo ? '' : 'bought-out line made for the BOM row' });
          if (add > 0 && boRows !== null) boAdds.push({ line: p.sheet.line, mark: m.mark, pieceId: r0.id, boId: bo?.id ?? null, pcs: need, recorded: rec, unit: 'Nos', lineQty: null });
        } else {
          needs.push({ line: p.sheet.line, mark: m.mark, sectionKey: steelKey, lengthMm: m.lengthMm, pcs: m.pcs, kgm: kg.kgm, kg: kg.kgm ? round3((kg.kgm * m.lengthMm * m.pcs) / 1000) : null, basis: kg.basis, kind: 'BOUGHT' });
        }
        continue;
      }
      // Fabricated: route stages, then galvanising OUT / IN.
      const route = routeOf(m);
      let cutAdd = 0;
      for (const op of route.ops) {
        const rec = prodDone.get(`${m.mark}|${op}`) ?? 0;
        const add = balance(need, rec);
        const mc = machineFor(op);
        trail.push({ line: p.sheet.line, mark: m.mark, step: `Production – ${op}`, wanted: need, recorded: rec, add: mc ? add : 0, note: `${route.source}${!mc && add ? ' · no active machine for the operation – not recorded' : ''}` });
        if (add > 0 && mc) prodAdds.push({ line: p.sheet.line, mark: m.mark, op, pcs: add, sectionKey: m.sectionKey, lengthMm: m.lengthMm, machineId: mc.id });
        if (op === route.ops[0]) cutAdd = add;
      }
      const unit = unitKgOf(r0);
      for (const [dir, list] of [['OUT', galvOut], ['IN', galvIn]] as const) {
        const rec = galvDone.get(`${m.mark}|${dir}`) ?? 0;
        const add = balance(need, rec);
        trail.push({ line: p.sheet.line, mark: m.mark, step: `Galvanising ${dir}`, wanted: need, recorded: rec, add, note: '' });
        if (add > 0) list.push({ line: p.sheet.line, mark: m.mark, pcs: add, kg: unit === null ? null : round3(unit * add) });
      }
      if (cutAdd > 0) {
        if (!m.lengthMm || !steelKey) trail.push({ line: p.sheet.line, mark: m.mark, step: 'RM in', wanted: cutAdd, recorded: 0, add: 0, note: `no section / cut length on the BOM row – RM not backfilled` });
        else needs.push({ line: p.sheet.line, mark: m.mark, sectionKey: steelKey, lengthMm: m.lengthMm, pcs: cutAdd, kgm: kg.kgm, kg: kg.kgm ? round3((kg.kgm * m.lengthMm * cutAdd) / 1000) : null, basis: kg.basis, kind: 'CUT' });
      }
    }
  }

  // ---------------------------------------------------------------- RM per section: order lots, free lots, inward
  const sections = [...new Set(needs.map((x) => x.sectionKey))];
  type LotRow = { id: number; receipt_id: number; receipt_no: string; receipt_date: Date; order_id: number; section_key: string; measured_length_mm: number; nos: number; wt_kg: number | null; kgm: number | null };
  const lots = sections.length
    ? await prisma.$queryRawUnsafe<LotRow[]>(
        `SELECT l.id, l.receipt_id, r.receipt_no, r.receipt_date, r.order_id, l.section_key, l.measured_length_mm, l.nos, l.wt_kg::float AS wt_kg, s.kg_per_m::float AS kgm
           FROM rm_receipt_lots l JOIN rm_receipts r ON r.id = l.receipt_id LEFT JOIN section_master s ON s.section_key = l.section_key
          WHERE upper(l.section_key) = ANY($1::text[]) AND l.decision <> 'REJECTED' AND r.receipt_date <= $2::date ORDER BY r.receipt_date, l.id`,
        sections,
        inp.date,
      )
    : [];
  const allocTable = !!(await prisma.$queryRawUnsafe<{ ok: boolean }[]>(`SELECT to_regclass('rm_lot_allocations') IS NOT NULL AS ok`))[0]?.ok;
  const shares = allocTable && lots.length
    ? await prisma.$queryRawUnsafe<{ lot_id: number; order_id: number | null; bars: number; basis: string }[]>(`SELECT lot_id, order_id, bars, basis FROM rm_lot_allocations WHERE active AND lot_id = ANY($1::int[])`, lots.map((l) => l.id))
    : [];
  const kgPerBar = (l: LotRow) => (l.wt_kg && l.nos > 0 ? l.wt_kg / l.nos : l.kgm ? (l.measured_length_mm / 1000) * l.kgm : 0);
  const sharesOf = (lotId: number) => shares.filter((s) => s.lot_id === lotId);
  // A section is compared in kg when its standard kg/m is known, else in metres (bar length × bars) – never guessed.
  const byKg = (key: string) => !needs.some((x) => x.sectionKey === key && x.kg === null);
  const barQty = (l: LotRow, kg: boolean) => (kg ? kgPerBar(l) : l.measured_length_mm / 1000);
  // Order qty of a section: lots received against the order (no allocation rows) + allocation shares to the order.
  const orderQtyOf = (key: string) =>
    lots
      .filter((l) => up(l.section_key) === key)
      .reduce((t, l) => {
        const sh = sharesOf(l.id);
        const bars = sh.length ? sh.filter((s) => s.order_id === o.id).reduce((a, s) => a + s.bars, 0) : l.order_id === o.id ? l.nos : 0;
        return t + bars * barQty(l, byKg(key));
      }, 0);
  // Qty of the section already cut for the order by the date (any mark, listed ones included – those pieces used the
  // order's RM first; only the pieces still to cut need cover).
  const usedOther = new Map<string, number>();
  for (const r of prodRows) {
    const b = rowsOfMark(r.mark)[0];
    if (!b) continue;
    const key = up(b.sectionKey) || up(sectionKey(b.section));
    if (!sections.includes(key) || (r.op !== 'CROPPING' && r.op !== 'SHEARING')) continue;
    const u = byKg(key) ? unitKgOf(b) : b.lengthMm ? b.lengthMm / 1000 : null;
    if (u) usedOther.set(key, (usedOther.get(key) ?? 0) + u * r.pcs);
  }
  type FreeTake = { lot: LotRow; bars: number; kg: number };
  const stock: Row[] = [];
  const freeTakes: FreeTake[] = [];
  type Inward = { sectionKey: string; lengthMm: number; nos: number; kg: number | null; basis: string; lines: number[]; marks: string[] };
  const inwards: Inward[] = [];
  for (const key of sections) {
    const ns = needs.filter((x) => x.sectionKey === key);
    const kgUnit = byKg(key);
    const unitName = kgUnit ? 'kg' : 'm';
    const pieceQty = (x: Need) => (kgUnit ? (x.kgm! * x.lengthMm) / 1000 : x.lengthMm / 1000);
    const needQty = ns.reduce((t, x) => t + x.pcs * pieceQty(x), 0);
    const orderQty = Math.max(0, orderQtyOf(key) - (usedOther.get(key) ?? 0));
    // FREE shares of lots received by the date (a lot that already has a share of this order is left alone: its share
    // would mix bars used up for the backfill with bars still to cut).
    const free = lots
      .filter((l) => up(l.section_key) === key && !sharesOf(l.id).some((s) => s.order_id === o.id))
      .map((l) => ({ l, bars: sharesOf(l.id).filter((s) => s.order_id === null).reduce((a, s) => a + s.bars, 0) }))
      .filter((x) => x.bars > 0);
    const freeQty = free.reduce((t, x) => t + x.bars * barQty(x.l, kgUnit), 0);
    const cover = rmCover(needQty, orderQty, freeQty);
    // Free shares to take: whole bars, oldest lot first, up to the qty to cover.
    let left = cover.fromFree;
    const takes: FreeTake[] = [];
    for (const f of free) {
      if (left <= 0.001) break;
      const q = barQty(f.l, kgUnit);
      if (q <= 0) continue;
      const bars = Math.min(f.bars, Math.ceil(left / q - 1e-9));
      takes.push({ lot: f.l, bars, kg: round3(bars * kgPerBar(f.l)) });
      left -= bars * q;
    }
    freeTakes.push(...takes);
    // Inward for the rest: the pieces themselves (cut length × nos), standard kg (else "–") – RM bar lengths are not known.
    let toCover = cover.inward;
    for (const x of [...ns].reverse()) {
      if (toCover <= 0.001) break;
      const q = pieceQty(x);
      if (q <= 0) continue;
      const pcs = Math.min(x.pcs, Math.ceil(toCover / q - 1e-9));
      inwards.push({ sectionKey: key, lengthMm: x.lengthMm, nos: pcs, kg: kgUnit ? round3((pcs * x.kgm! * x.lengthMm) / 1000) : null, basis: x.basis, lines: [x.line], marks: [x.mark] });
      toCover -= pcs * q;
    }
    stock.push({
      Section: key,
      'Sheet lines': [...new Set(ns.map((x) => x.line))].join(', '),
      Marks: [...new Set(ns.map((x) => x.mark))].join(', '),
      Unit: unitName,
      'Need (std)': round3(needQty),
      'Std kg/m basis': [...new Set(ns.map((x) => x.basis))].join('; '),
      'Order lots by the date (less already cut)': round3(orderQty),
      'From the order': cover.fromOrder,
      'Free lots by the date': round3(freeQty),
      'Free bars re-allocated': takes.map((t) => `${t.lot.receipt_no} lot #${t.lot.id}: ${t.bars} bars (${t.kg} kg)`).join('; ') || '–',
      'Backfilled inward': inwards.filter((i) => i.sectionKey === key).map((i) => `${i.nos} × ${i.lengthMm} mm${i.kg === null ? ' (kg –)' : ` = ${i.kg} kg`}`).join('; ') || '–',
      Note: kgUnit ? '' : 'standard kg/m not known – compared in metres, weight "–" (not invented)',
    });
  }

  // ---------------------------------------------------------------- report (dry run) / apply
  const callLines = ready
    .filter((p) => !p.already)
    .flatMap((p) =>
      p.marks.map((m) => {
        const r0 = rowsOfMark(m.mark)[0];
        const unit = unitKgOf(r0) ?? r0.unitWtKg;
        const bomQty = rowsOfMark(m.mark).reduce((t, r) => t + (r.totalQty ?? 0), 0);
        return {
          line: p.sheet.line,
          markNo: r0.markNo!.trim(),
          drawingNo: drawingNoOfRaw(r0.raw),
          section: r0.section,
          sectionKey: r0.sectionKey,
          rmType: rmTypeOf(r0.section) || null,
          lengthMm: r0.lengthMm,
          unitWtKg: unit,
          bomQty: bomQty > 0 ? Math.round(bomQty) : null,
          bomKg: unit !== null && bomQty > 0 ? round3(unit * bomQty) : null,
          inspQty: m.pcs,
          inspKg: unit !== null ? round3(unit * m.pcs) : null,
        };
      }),
    )
    // PO-line items without a BOM mark (bought-out): one line "PO LINE n", qty in the PO unit (KM → MTR when not whole).
    .concat(
      ready
        .filter((p) => !p.already && p.poItem && p.poLine)
        .map((p) => {
          const it = p.poItem!;
          const f = p.poLine!.qty === null ? null : unitFactor(p.poLine!.unit, it.uom);
          const bq = f === null ? null : p.poLine!.qty! * f;
          return {
            line: p.sheet.line,
            markNo: it.mark,
            drawingNo: null,
            section: `${p.poLine!.description}`.slice(0, 240) + ` – qty in ${it.uom}`,
            sectionKey: null,
            rmType: null,
            lengthMm: null,
            unitWtKg: null,
            bomQty: bq !== null && Number.isInteger(round3(bq)) ? round3(bq) : null,
            bomKg: null,
            inspQty: it.qty,
            inspKg: null,
          };
        }),
    );
  const applied: Row[] = [];
  let callId: number | null = theCall?.id ?? null;
  const callAction = !callLines.length ? 'nothing to record' : theCall ? `update call #${theCall.id} (${theCall.status})` : 'make the call';
  if (ctx.apply && user && callLines.length) {
    const res = await applyAll({ prisma, user, inp, orderId: o.id, theCall, callLines, prodAdds, galvOut, galvIn, inwards, freeTakes, boAdds, bom });
    callId = res.callId;
    applied.push(...res.applied);
    for (const p of ready) if (!p.already) p.steps.push(...res.stepsOf(p.sheet.line));
  } else {
    for (const p of ready) {
      if (p.already) continue;
      const t = trail.filter((x) => x.line === p.sheet.line && x.add > 0);
      p.steps.push(...t.map((x) => `${x.step} ${x.mark} +${x.add}`));
      const inw = inwards.filter((i) => i.lines.includes(p.sheet.line));
      if (inw.length) p.steps.push(...inw.map((i) => `RM in ${i.sectionKey} ${i.nos} × ${i.lengthMm} mm`));
    }
  }
  const letter = await letterStep({ prisma, user, apply: ctx.apply, inp, orderId: o.id, callId });
  applied.push(...letter.applied);

  const status = (p: LinePlan) => (p.reason ? 'TO_CONFIRM' : p.already ? 'ALREADY' : ctx.apply ? 'DONE' : 'DRY');
  const lineRows = plans.map((p) => ({
    'Sheet line': p.sheet.line,
    Item: p.sheet.item,
    UoM: p.sheet.uom,
    'Inspected qty': p.sheet.qty,
    'Qty in the PO unit': p.conv ?? (p.poLine ? 'same unit' : '–'),
    'PO line': p.poLine?.lineNo ?? '–',
    'PO line text': p.poLine ? `${p.poLine.description} (${p.poLine.qty ?? '–'} ${p.poLine.unit ?? ''})` : '–',
    'PO match': p.poNote || '–',
    'BOM marks': p.poItem ? `${p.poItem.mark} × ${p.poItem.qty} ${p.poItem.uom} (no BOM mark)` : p.marks.map((m) => `${m.mark} × ${m.pcs}`).join(', ') || '–',
    'Marks found by': p.marksNote || '–',
    'Candidate marks (section, cut length, unit kg)': p.reason && p.candidates.length ? p.candidates.join('; ') : '–',
    Trail: inp.readyOnly ? (p.make === 'BOUGHT' ? 'inward (bought-out) – ready' : p.make === 'FAB' ? 'RM in → cut → stage check → galv – ready' : '–') : p.make === 'BOUGHT' ? 'inward → inspected (bought-out)' : p.make === 'FAB' ? 'RM in → cut → galv → inspected' : '–',
    'Why this trail': p.makeWhy || '–',
    'Terminal result': outcomeText({ status: status(p), date: inp.date, qty: p.sheet.qty, uom: p.sheet.uom, poLine: p.poLine?.lineNo ?? null, make: p.make, steps: p.steps, note: inp.note, reason: p.reason ?? undefined, conv: p.conv, readyOnly: inp.readyOnly }),
  }));
  const done = plans.filter((p) => !p.reason);
  return {
    Summary: [
      { Item: 'Mode', Value: ctx.apply ? 'APPLY' : 'DRY RUN – nothing written' },
      { Item: 'Order', Value: `${o.po_number} (order #${o.id}${o.docket_no ? `, docket ${o.docket_no}` : ''}${o.client ? `, ${o.client}` : ''})` },
      { Item: 'Inspection call', Value: inp.readyOnly ? `none made – trail only, pieces ready for inspection by ${dmy(inp.date)}; raise the call from the app (Inspection), record its result there, then the DI` : `${inp.call} – inspected / passed ${dmy(inp.date)} – ${NO_IR_TEXT} – ${callAction}${callId ? ` (call #${callId})` : ''}` },
      { Item: 'Status note', Value: inp.readyOnly ? 'Call checklist: stage + galvanising covered by the trail; "Mill TC / heat no." stays red (backfilled RM has no heat no. – upload the TCs or Admin override remark)' : `${inp.note} – no DI / dispatch made; order status "Inspected", next step "Get the DI"` },
      ...(inp.readyOnly ? [{ Item: "Stage inspections to add (Puja's statement 16-12-2026: checked at production)", Value: `${prodAdds.length} rows (${[...new Set(prodAdds.map((p) => p.mark))].length} marks)` }] : []),
      { Item: 'Tag on every backfilled row', Value: inp.tag },
      { Item: 'PO lines from', Value: poSource },
      { Item: 'BOM', Value: upload ? `upload #${upload.id} ${upload.fileName} (${upload.status}), ${bom.length} rows` : 'none' },
      { Item: 'BOM rows bought-out / sale item by the sale-item master (not tagged on the upload)', Value: bom.filter((b) => b.saleMaster).map((b) => b.markNo?.trim() || `row #${b.id}`).join(', ') || '–' },
      { Item: 'Sheet lines', Value: plans.length },
      { Item: 'Ready (PO line + marks found)', Value: done.length },
      { Item: 'Of them PO-line items without a BOM mark (bought-out, inward only)', Value: done.filter((p) => p.poItem).map((p) => `${p.poItem!.mark} × ${p.poItem!.qty} ${p.poItem!.uom}`).join(', ') || '–' },
      { Item: 'Already inspected in another call', Value: done.filter((p) => p.already).length },
      { Item: 'To confirm (nothing written)', Value: plans.filter((p) => p.reason).length },
      { Item: 'Production entries to add', Value: `${prodAdds.length} (${prodAdds.reduce((t, x) => t + x.pcs, 0)} pcs)` },
      { Item: 'Galvanising OUT / IN to add', Value: `${galvOut.reduce((t, x) => t + x.pcs, 0)} / ${galvIn.reduce((t, x) => t + x.pcs, 0)} pcs` },
      { Item: 'Free lot bars re-allocated', Value: freeTakes.map((t) => `${t.lot.section_key} ${t.bars}`).join(', ') || '–' },
      { Item: 'Backfilled RM inward', Value: inwards.map((i) => `${i.sectionKey} ${i.nos} × ${i.lengthMm}`).join(', ') || '–' },
      { Item: 'Bought-out received qty set', Value: boAdds.map((b) => `${b.mark} ${b.pcs}${b.unit === 'Nos' ? '' : ` ${b.unit}`}`).join(', ') || '–' },
      { Item: 'Letter', Value: letter.summary },
    ],
    Lines: lineRows,
    Inspection: (inp.readyOnly ? [] : callLines).map((l) => ({ 'Sheet line': l.line, Mark: l.markNo, Section: l.section ?? '', 'Length mm': l.lengthMm ?? '', 'Pcs inspected / accepted': l.inspQty, 'Unit kg (std)': l.unitWtKg ?? '–', 'Kg (std, black)': l.inspKg ?? '–', 'BOM qty': l.bomQty ?? '–', Date: dmy(inp.date), Result: `Passed – ${NO_IR_TEXT}` })),
    Trail: trail.map((t) => ({ 'Sheet line': t.line, Mark: t.mark, Step: t.step, 'Needed by the date': t.wanted, 'Already recorded by the date': t.recorded, Added: t.add, Date: t.add ? dmy(inp.date) : '', Note: t.note })),
    Stock: stock,
    'Not done': plans
      .filter((p) => p.reason)
      .map((p) => ({
        'Sheet line': p.sheet.line,
        Item: p.sheet.item,
        Why: p.reason,
        'Candidate marks (section, cut length, unit kg)': p.candidates.join('; ') || '–',
        'To fix': /^PO line(:| \d+ is in )/.test(p.reason ?? '') ? 'give "poLine" for the line' : /BOM marks/.test(p.reason ?? '') ? 'give "marks" {"<mark>": pcs} for the line (or "make":"BOUGHT" for a bought-out item without a mark)' : 'check by hand',
      })),
    Guards: BACKFILL_GUARDS.map((g) => ({ 'Kept out of': g.what, How: g.how })),
    ...(applied.length ? { Applied: applied } : {}),
  };
}

// ------------------------------------------------------------------ apply

type Prisma = typeof import('@/lib/prisma').prisma;

async function applyAll(a: {
  prisma: Prisma;
  user: DbUser;
  inp: BackfillInput;
  orderId: number;
  theCall: { id: number; status: string; callNo: string | null; inspectionId: number | null; lines: { id: number; markNo: string }[] } | null;
  callLines: { line: number; markNo: string; drawingNo: string | null; section: string | null; sectionKey: string | null; rmType: string | null; lengthMm: number | null; unitWtKg: number | null; bomQty: number | null; bomKg: number | null; inspQty: number; inspKg: number | null }[];
  prodAdds: { line: number; mark: string; op: Operation; pcs: number; sectionKey: string | null; lengthMm: number | null; machineId: number }[];
  galvOut: { line: number; mark: string; pcs: number; kg: number | null }[];
  galvIn: { line: number; mark: string; pcs: number; kg: number | null }[];
  inwards: { sectionKey: string; lengthMm: number; nos: number; kg: number | null; basis: string; lines: number[]; marks: string[] }[];
  freeTakes: { lot: { id: number; receipt_no: string; section_key: string; nos: number }; bars: number; kg: number }[];
  boAdds: { line: number; mark: string; pieceId: number | null; boId: number | null; pcs: number; recorded: number; unit: string; lineQty: number | null }[];
  bom: BomFull[];
}): Promise<{ callId: number | null; applied: Row[]; stepsOf: (line: number) => string[] }> {
  const { prisma, user, inp, orderId } = a;
  // Run no. (from the run user "system:maint#<id> …") keeps backfill numbers unique per run.
  const run = /maint#(\d+)/.exec(user.name)?.[1] ?? String(Date.now() % 100000);
  const applied: Row[] = [];
  const steps = new Map<number, string[]>();
  const step = (line: number, s: string) => steps.set(line, [...(steps.get(line) ?? []), s]);
  const date = new Date(`${inp.date}T00:00:00Z`);
  const tag = inp.tag;
  const log = (tx: Pick<Prisma, 'editLog'>, table: string, id: number, field: string, oldValue: string | null, newValue: unknown) =>
    tx.editLog.create({ data: { tableName: table, recordId: id, fieldName: field, oldValue, newValue: typeof newValue === 'string' ? newValue : JSON.stringify(newValue), userId: user.id, userName: user.name } });
  const accPcs = a.callLines.reduce((t, l) => t + l.inspQty, 0);
  const result = `Inspected / passed ${dmy(inp.date)} (${tag}). ${NO_IR_TEXT}. ${inp.note}.`;
  // Ready only: the inspection is still to come – no call / register row, and the rows say "ready", never "inspected".
  const when = `${inp.readyOnly ? 'ready for inspection by' : 'inspected'} ${dmy(inp.date)}`;

  // 1. The call + its Inspection register row (one transaction).
  const callId = inp.readyOnly ? null : await prisma.$transaction(async (tx) => {
    let id: number;
    if (!a.theCall) {
      const c = await tx.inspectionCall.create({
        data: {
          orderId,
          callNo: inp.call,
          callDate: inp.callDate ? new Date(`${inp.callDate}T00:00:00Z`) : null,
          status: 'ACCEPTED',
          scheduledDate: date,
          inspectedDate: date,
          sentMode: 'MANUAL',
          sentByName: 'letter sent by hand (backfill)',
          approvedByName: user.name,
          approvedAt: new Date(),
          resultRemarks: result,
          remarks: `${tag}: recorded from the call letter "${inp.call}" – inspection done ${dmy(inp.date)}; no mail / reminders from the app.`,
          createdById: user.id,
          createdByName: user.name,
          lines: { create: a.callLines.map(({ line: _l, ...l }) => ({ ...l, acceptedQty: l.inspQty, reworkQty: 0 })) },
        },
        select: { id: true },
      });
      id = c.id;
      await log(tx, 'inspection_calls', id, 'ALL_FIELDS', 'NONE (New Record)', { callNo: inp.call, status: 'ACCEPTED', inspected: inp.date, lines: a.callLines.map((l) => `${l.markNo}:${l.inspQty}`) });
      applied.push({ Step: 'Inspection call', Result: `${inp.call} made (#${id}) – ACCEPTED ${dmy(inp.date)}, ${a.callLines.length} line(s), ${accPcs} pcs` });
    } else {
      id = a.theCall.id;
      const have = new Map(a.theCall.lines.map((l) => [up(l.markNo), l]));
      for (const l of a.callLines) {
        const { line: _l, ...data } = l;
        const ex = have.get(up(l.markNo));
        if (ex) await tx.inspectionCallLine.update({ where: { id: ex.id }, data: { ...data, acceptedQty: l.inspQty, reworkQty: 0, reworkReason: null } });
        else await tx.inspectionCallLine.create({ data: { ...data, callId: id, acceptedQty: l.inspQty, reworkQty: 0 } });
      }
      await tx.inspectionCall.update({ where: { id }, data: { status: 'ACCEPTED', scheduledDate: date, inspectedDate: date, resultRemarks: result, ...(inp.callDate ? { callDate: new Date(`${inp.callDate}T00:00:00Z`) } : {}) } });
      await log(tx, 'inspection_calls', id, 'status / lines', `${a.theCall.status}: ${a.theCall.lines.map((l) => l.markNo).join(', ')}`, { status: 'ACCEPTED', inspected: inp.date, lines: a.callLines.map((l) => `${l.markNo}:${l.inspQty}`) });
      applied.push({ Step: 'Inspection call', Result: `${a.theCall.callNo ?? inp.call} (#${id}) updated – ${a.theCall.status} → ACCEPTED ${dmy(inp.date)}, ${a.callLines.length} line(s)` });
    }
    const call = await tx.inspectionCall.findUniqueOrThrow({ where: { id }, select: { inspectionId: true, lines: { select: { acceptedQty: true, inspQty: true, inspKg: true, unitWtKg: true } } } });
    const allPcs = call.lines.reduce((t, l) => t + (l.acceptedQty ?? 0), 0);
    const allKg = round3(call.lines.reduce((t, l) => t + (l.unitWtKg ? l.unitWtKg.toNumber() * (l.acceptedQty ?? 0) : 0), 0));
    const regRemark = `From inspection call ${inp.call} – ${result}`.slice(0, 1000);
    if (call.inspectionId) {
      await tx.inspection.update({ where: { id: call.inspectionId }, data: { inspectionDate: date, piecesCleared: allPcs, wtClearedKg: allKg, remarks: regRemark } });
      await log(tx, 'inspections', call.inspectionId, 'pieces / kg / remarks', null, { piecesCleared: allPcs, wtClearedKg: allKg, remarks: regRemark });
    } else {
      const reg = await tx.inspection.create({ data: { orderId, inspectionNo: inp.call, inspectionDate: date, piecesCleared: allPcs, wtClearedKg: allKg, remarks: regRemark, createdById: user.id, createdByName: user.name } });
      await tx.inspectionCall.update({ where: { id }, data: { inspectionId: reg.id } });
      await log(tx, 'inspections', reg.id, 'ALL_FIELDS', 'NONE (New Record)', { orderId, fromCall: inp.call, piecesCleared: allPcs, wtClearedKg: allKg, mcNo: null });
    }
    applied.push({ Step: 'Inspection register', Result: `${allPcs} pcs / ${allKg} kg cleared ${dmy(inp.date)} – MC / MDCC no. blank; "${inp.note}"` });
    return id;
  });
  if (!inp.readyOnly) for (const l of a.callLines) step(l.line, `inspected ${l.markNo} × ${l.inspQty}`);

  // 2. RM: free lot bars re-allocated to the order (existing function, reason), then the backfilled inward.
  if (a.freeTakes.length) {
    const { reallocateLot } = await import('@/modules/rm/server/lotAllocations');
    const { lotShares } = await import('@/modules/rm/server/lotAllocationRead');
    const au = { id: user.id, name: user.name, username: 'maintenance', role: 'Admin' } as AuthUser;
    for (const t of a.freeTakes) {
      try {
        const cur = (await lotShares([t.lot.id])).get(t.lot.id) ?? [];
        const map = new Map<string, { orderId: number | null; bars: number }>();
        for (const s of cur) {
          const k = String(s.orderId ?? 'FREE');
          map.set(k, { orderId: s.orderId ?? null, bars: (map.get(k)?.bars ?? 0) + s.bars });
        }
        const free = map.get('FREE');
        if (!free || free.bars < t.bars) throw new Error(`only ${free?.bars ?? 0} free bars left on the lot`);
        free.bars -= t.bars;
        const mine = map.get(String(orderId)) ?? { orderId, bars: 0 };
        mine.bars += t.bars;
        map.set(String(orderId), mine);
        // Used-up reason (consumedReason): this order's share is never stock / planned again; quiet = no plan re-run.
        await reallocateLot(t.lot.id, [...map.values()], consumedReason(tag, orderId, `${t.bars} free bar(s) used for the pieces ${when} (received by then)`), au, { quiet: true });
        applied.push({ Step: 'Free lot re-allocated', Result: `${t.lot.receipt_no} lot #${t.lot.id} (${t.lot.section_key}): ${t.bars} bars FREE → this order` });
      } catch (e) {
        applied.push({ Step: 'Free lot re-allocated', Result: `${t.lot.receipt_no} lot #${t.lot.id}: NOT done – ${(e as Error).message}` });
      }
    }
  }
  if (a.inwards.length) {
    const no = backfillNo(inp.call, run, 'RM');
    const rid = await prisma.$transaction(async (tx) => {
      const r = await tx.rmReceipt.create({
        data: {
          orderId,
          receiptNo: no,
          receiptDate: date,
          supplier: null,
          invoiceNo: null,
          remarks: `${tag}: RM for the pieces ${when} – received before, not entered in the app then. Invoice / heat / TC / vehicle not known (not invented); weights standard.`,
          createdById: user.id,
          createdByName: user.name,
          lots: {
            create: a.inwards.map((i) => ({
              sectionKey: i.sectionKey,
              sectionLabel: i.sectionKey,
              orderedLengthMm: i.lengthMm,
              measuredLengthMm: i.lengthMm,
              nos: i.nos,
              wtKg: i.kg,
              lengthStatus: 'OK',
              decision: 'ACCEPTED',
              autoDecision: 'ACCEPTED',
              decisionReason: tag,
              remarks: `${tag}: ${i.nos} × ${i.lengthMm} mm = the cut pieces of ${i.marks.join(', ')} (bar lengths not known); ${i.basis}`.slice(0, 500),
            })),
          },
        },
        select: { id: true, lots: { select: { id: true, nos: true, wtKg: true } } },
      });
      await log(tx, 'rm_receipts', r.id, 'ALL_FIELDS', 'NONE (New Record)', { receiptNo: no, date: inp.date, lots: a.inwards.map((i) => `${i.sectionKey} ${i.nos} × ${i.lengthMm}`), tag });
      return r;
    });
    // The lots are the order's for good and used up: one MANUAL share each with the used-up reason (auto allocation never
    // moves them; planning / stock never count them – rule 227).
    const hasAlloc = !!(await prisma.$queryRawUnsafe<{ ok: boolean }[]>(`SELECT to_regclass('rm_lot_allocations') IS NOT NULL AS ok`))[0]?.ok;
    if (hasAlloc)
      for (const l of rid.lots)
        await prisma.$executeRawUnsafe(
          `INSERT INTO rm_lot_allocations (lot_id, order_id, indent_line_id, bars, kg, basis, reason, created_by_name) VALUES ($1, $2, NULL, $3, $4, 'MANUAL', $5, $6)`,
          l.id,
          orderId,
          l.nos,
          l.wtKg ? l.wtKg.toNumber() : 0,
          consumedReason(tag, orderId, 'backfilled inward, cut for the inspected pieces'),
          user.name,
        );
    applied.push({ Step: 'RM inward (backfill)', Result: `${no} dated ${dmy(inp.date)}: ${a.inwards.map((i) => `${i.sectionKey} ${i.nos} × ${i.lengthMm} mm${i.kg === null ? '' : ` ${i.kg} kg`}`).join('; ')}` });
    for (const i of a.inwards) for (const l of i.lines) step(l, `RM in ${i.sectionKey} ${i.nos} × ${i.lengthMm} mm`);
  }

  // 3. Production (route stages) – labour LEGACY, no scrap, locked.
  for (const p of a.prodAdds) {
    const pe = await prisma.productionEntry.create({
      data: {
        orderId,
        entryDate: date,
        shift: 'A',
        machineId: p.machineId,
        operation: p.op,
        markNo: p.mark,
        pieces: p.pcs,
        labourBy: 'LEGACY',
        remarks: `${tag}: pieces ${when}; actual date / machine not known – no labour cost, no scrap booked; locked, never re-mapped`,
        createdById: user.id,
        createdByName: user.name,
        // No section key: never a weekly test lot / machine kg / steel recon cut (rule 227); the length stays.
        sectionKey: null,
        lengthMm: p.lengthMm,
        autoMapped: true,
      },
    });
    await log(prisma, 'production_entries', pe.id, 'ALL_FIELDS', 'NONE (New Record)', { backfill: INSPECTION_BACKFILL_JOB, mark: p.mark, op: p.op, pcs: p.pcs, date: inp.date });
    step(p.line, `${p.op.toLowerCase()} ${p.mark} +${p.pcs}`);
  }
  if (a.prodAdds.length) applied.push({ Step: 'Production (backfill)', Result: `${a.prodAdds.length} entries, ${a.prodAdds.reduce((t, x) => t + x.pcs, 0)} pcs, dated ${dmy(inp.date)}, labour LEGACY` });
  // 3b. Ready only: the call's ready qty = min(stage-accepted, galvanising IN), so the backfilled pieces get their in-house
  // stage inspection on Puja's statement of 16-12-2026 (every piece made so far was checked at production; same rows as
  // stageQcStatement.ts). Not written when the call itself is backfilled (it is already ACCEPTED).
  if (inp.readyOnly && a.prodAdds.length) {
    const made = await prisma.stageInspection.createManyAndReturn({
      data: a.prodAdds.map((p) => ({ orderId, inspectionDate: date, stage: OPERATION_LABELS[p.op] ?? p.op, markNo: p.mark, piecesOffered: p.pcs, piecesAccepted: p.pcs, piecesRejected: 0, inspector: 'Puja Agarwal (statement)', remarks: `${tag}: ${STAGE_QC_NOTE}`.slice(0, 1000), createdById: user.id, createdByName: user.name })),
      select: { id: true, markNo: true, stage: true, piecesAccepted: true },
    });
    for (const s of made) await log(prisma, 'stage_inspections', s.id, 'ALL_FIELDS', 'NONE (New Record)', { backfill: INSPECTION_BACKFILL_JOB, mark: s.markNo, stage: s.stage, accepted: s.piecesAccepted, basis: STAGE_QC_NOTE });
    applied.push({ Step: 'Stage inspection (statement)', Result: `${made.length} rows – pieces accepted = pieces backfilled, on Puja's statement of 16-12-2026 (not measured in the app)` });
  }

  // 4. Galvanising OUT + IN – one backfill lot each; galvaniser / challan no. not known.
  for (const [dir, list] of [['OUT', a.galvOut], ['IN', a.galvIn]] as const) {
    if (!list.length) continue;
    const merged = new Map<string, number>();
    for (const g of list) merged.set(g.mark, (merged.get(g.mark) ?? 0) + g.pcs);
    const black = list.every((g) => g.kg !== null) ? round3(list.reduce((t, g) => t + (g.kg ?? 0), 0)) : null;
    const no = backfillNo(inp.call, run, dir);
    // Black / galvanised kg left blank on purpose: the existing "no kg = legacy" rule keeps the lot out of zinc due,
    // job-work bill checks, unbilled dispatch and black steel at a galvaniser (rule 227); the standard black kg is in the remark.
    const c = await prisma.galvChallan.create({
      data: {
        orderId,
        challanNo: no,
        direction: dir,
        challanDate: date,
        jobWorker: null,
        vendorId: null,
        blackWtKg: null,
        galvWtKg: null,
        remarks: `${tag}: galvanising ${dir} of the pieces ${when} – galvaniser, challan no., kanta and kg not known (not invented)${black === null ? '' : `; standard black ${black} kg`}.`,
        createdById: user.id,
        createdByName: user.name,
        lines: { create: [...merged].map(([markNo, pieces]) => ({ markNo, pieces })) },
      },
      select: { id: true },
    });
    await log(prisma, 'galv_challans', c.id, 'ALL_FIELDS', 'NONE (New Record)', { backfill: INSPECTION_BACKFILL_JOB, challanNo: no, direction: dir, date: inp.date, lines: [...merged].map(([m, p]) => `${m}:${p}`) });
    for (const g of list) step(g.line, `galv ${dir} ${g.mark} +${g.pcs}`);
    applied.push({ Step: `Galvanising ${dir} (backfill)`, Result: `${no} dated ${dmy(inp.date)}: ${[...merged].map(([m, p]) => `${m} ${p}`).join(', ')}${black === null ? '' : ` · black ${black} kg (std)`}` });
  }

  // 5. Bought-out inward: received qty on the bought-out line (the one named, else the BOM row's, made when missing).
  for (const b of a.boAdds) {
    const ex = b.boId
      ? await prisma.$queryRawUnsafe<{ id: number; received_qty: number; unit: string | null }[]>(`SELECT id, received_qty::float AS received_qty, unit FROM bo_indent_lines WHERE id = $1`, b.boId)
      : b.pieceId !== null
        ? await prisma.$queryRawUnsafe<{ id: number; received_qty: number; unit: string | null }[]>(`SELECT id, received_qty::float AS received_qty, unit FROM bo_indent_lines WHERE bom_piece_id = $1`, b.pieceId)
        : [];
    let id: number;
    if (ex.length) {
      id = ex[0].id;
      await prisma.$executeRawUnsafe(`UPDATE bo_indent_lines SET received_qty = $2, received_note = $3 WHERE id = $1`, id, b.pcs, `${tag}: received by ${dmy(inp.date)}`);
      await log(prisma, 'bo_indent_lines', id, 'received_qty', String(ex[0].received_qty), `${b.pcs} ${ex[0].unit ?? b.unit} (${tag})`);
    } else if (b.pieceId !== null) {
      const piece = a.bom.find((x) => x.id === b.pieceId)!;
      const upl = await prisma.bomPiece.findUniqueOrThrow({ where: { id: b.pieceId }, select: { uploadId: true, partNo: true, totalQty: true, totalWtKg: true } });
      const r = await prisma.$queryRawUnsafe<{ id: number }[]>(
        `INSERT INTO bo_indent_lines (order_id, bom_upload_id, bom_piece_id, mark_no, part_no, description, spec, qty, wt_kg, unit, received_qty, received_note)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
        orderId,
        upl.uploadId,
        b.pieceId,
        piece.markNo,
        upl.partNo,
        (piece.description ?? piece.section ?? `Mark ${piece.markNo ?? b.mark}`).slice(0, 300),
        piece.section?.slice(0, 200) ?? null,
        b.lineQty ?? (upl.totalQty ? upl.totalQty.toNumber() : b.pcs),
        upl.totalWtKg ? upl.totalWtKg.toNumber() : null,
        b.unit,
        b.pcs,
        `${tag}: received by ${dmy(inp.date)}`,
      );
      id = r[0].id;
      await log(prisma, 'bo_indent_lines', id, 'ALL_FIELDS', 'NONE (New Record)', { backfill: INSPECTION_BACKFILL_JOB, mark: b.mark, receivedQty: b.pcs, unit: b.unit });
    } else continue;
    step(b.line, `inward ${b.mark} ${b.pcs}${b.unit === 'Nos' ? '' : ` ${b.unit}`} (bought-out line)`);
    applied.push({ Step: 'Bought-out inward', Result: `${b.mark}: received qty ${b.recorded} → ${b.pcs} ${b.unit} (bought-out line #${id})` });
  }
  return { callId, applied, stepsOf: (line) => steps.get(line) ?? [] };
}

// ------------------------------------------------------------------ the call letter (folder 08)

async function letterStep(a: { prisma: Prisma; user: DbUser | null; apply: boolean; inp: BackfillInput; orderId: number; callId: number | null }): Promise<{ summary: string; applied: Row[] }> {
  const { prisma, inp, orderId } = a;
  if (!inp.letter) return { summary: 'no letter in the box', applied: [] };
  const L = inp.letter;
  const ref = L.id ? `drive:${L.id}` : L.url;
  const folder = await prisma.orderDriveFolder.findUnique({ where: { orderId_folderKey: { orderId, folderKey: '08_INSPECTION' } }, select: { driveUrl: true, status: true } }).catch(() => null);
  const folderText = folder?.driveUrl ? `order Drive folder 08: ${folder.driveUrl}` : 'order Drive folder 08 not created yet';
  const have = await prisma.$queryRawUnsafe<{ id: number; s3_key: string | null }[]>(
    `SELECT id, s3_key FROM order_documents WHERE order_id = $1 AND (source_ref = $2 OR drive_url = $3 ${L.id ? `OR strpos(coalesce(drive_url, ''), $4) > 0` : ''}) ORDER BY id LIMIT 1`,
    ...(L.id ? [orderId, ref, L.url, L.id] : [orderId, ref, L.url]),
  ).catch(() => null);
  if (have === null) return { summary: 'order documents have no Drive columns (migration 20261205230000_copy_sources) – letter not linked', applied: [] };
  const pending = `copy to Drive folder 08 pending (the app has no n8n flow that copies a file into the order folder; ${folderText})`;
  if (have.length) return { summary: `already linked on the order (document #${have[0].id}) – not added again; ${pending}`, applied: [] };
  if (!a.apply || !a.user) return { summary: `would link ${L.url} under 08 Inspection calls, IR / MDCC (a copy stored when the server can read the Drive file); ${pending}`, applied: [] };
  const name = `Inspection Call Letter ${inp.call}`.replace(/[\\:*?"<>|]+/g, '-').slice(0, 200);
  let key: string | null = null;
  let fileName = `${name}.pdf`;
  let mime: string | null = null;
  let size: number | null = null;
  let hash: string | null = null;
  let copyNote = 'link only – the server could not read the Drive file';
  if (L.id) {
    try {
      const { driveDownload } = await import('@/lib/mailbox');
      const d = await driveDownload(L.id);
      const { createHash } = await import('crypto');
      hash = createHash('sha256').update(d.data).digest('hex');
      const { archiveFile } = await import('@/lib/s3');
      fileName = d.fileName || fileName;
      key = await archiveFile(`order-docs/inspection/${orderId}`, fileName.slice(0, 200), d.data, d.mimeType);
      mime = d.mimeType;
      size = d.data.length;
      copyNote = key ? 'copy stored in the app' : 'link only – file storage not configured';
    } catch (e) {
      copyNote = `link only – ${(e as Error).message.slice(0, 120)}`;
    }
  }
  const doc = await prisma.orderDocument.create({ data: { orderId, kind: 'INSPECTION', fileName: fileName.slice(0, 255), s3Key: key, mimeType: mime, sizeBytes: size, source: 'UPLOAD', uploadedByName: a.user.name } });
  await prisma.$executeRawUnsafe(`UPDATE order_documents SET drive_url = $2, source_ref = $3, file_hash = $4 WHERE id = $1`, doc.id, L.url, ref, hash).catch(() =>
    prisma.$executeRawUnsafe(`UPDATE order_documents SET drive_url = $2, source_ref = $3 WHERE id = $1`, doc.id, L.url, ref),
  );
  await prisma.editLog.create({ data: { tableName: 'order_documents', recordId: doc.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ kind: 'INSPECTION', file: fileName, drive: L.url, call: inp.call, note: copyNote }), userId: a.user.id, userName: a.user.name } });
  // The call's sent copy = the letter (column from migration 20261214150000).
  let sent = '';
  if (key && a.callId) {
    const col = await prisma.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'inspection_calls' AND column_name = 'sent_copy_key'`);
    if (col[0]?.n) {
      const old = await prisma.$queryRawUnsafe<{ k: string | null }[]>(`SELECT sent_copy_key AS k FROM inspection_calls WHERE id = $1`, a.callId);
      if (!old[0]?.k) {
        await prisma.$executeRawUnsafe(`UPDATE inspection_calls SET sent_copy_key = $1, sent_copy_name = $2 WHERE id = $3`, key, fileName.slice(0, 255), a.callId);
        await prisma.editLog.create({ data: { tableName: 'inspection_calls', recordId: a.callId, fieldName: 'sent_copy', oldValue: null, newValue: fileName, userId: a.user.id, userName: a.user.name } });
        sent = ' · set as the call\'s sent copy';
      }
    }
  }
  return { summary: `linked under 08 Inspection calls, IR / MDCC (document #${doc.id}, ${copyNote})${sent}; ${pending}`, applied: [{ Step: 'Call letter', Result: `document #${doc.id} – ${copyNote}${sent}; ${pending}` }] };
}

// ------------------------------------------------------------------ undo (maintenance.ts undoRun, inside its transaction)

export async function undoInspectionBackfill(c: PgClient, runUser: string, bk: (t: string) => string | undefined): Promise<string> {
  const ids = async (table: string, extra = '') => (await c.query<{ id: number }>(`SELECT DISTINCT record_id AS id FROM "edit-logs" WHERE table_name = $1 AND user_name = $2 ${extra}`, [table, runUser])).rows.map((r) => Number(r.id));
  const out: string[] = [];
  // Calls: made by the run go (lines with them); a call the run updated gets its header + lines back from the copy.
  const made = (await c.query<{ id: number; inspection_id: number | null }>('SELECT id, inspection_id FROM inspection_calls WHERE created_by_name = $1', [runUser])).rows;
  const changed = (await ids('inspection_calls', "AND old_value IS DISTINCT FROM 'NONE (New Record)'")).filter((id) => !made.some((m) => m.id === id));
  const bc = bk('inspection_calls');
  const bl = bk('inspection_call_lines');
  let restored = 0;
  if (bc && changed.length) {
    const cols = (await c.query<{ c: string }>(`SELECT column_name AS c FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 AND column_name NOT IN ('id')`, [bc])).rows.map((x) => x.c);
    restored = (await c.query(`UPDATE inspection_calls x SET ${cols.map((k) => `"${k}" = b."${k}"`).join(', ')} FROM ${bc} b WHERE x.id = b.id AND x.id = ANY($1::int[])`, [changed])).rowCount ?? 0;
    if (bl) {
      await c.query(`DELETE FROM inspection_call_lines WHERE call_id = ANY($1::int[]) AND id NOT IN (SELECT id FROM ${bl})`, [changed]);
      const lcols = (await c.query<{ c: string }>(`SELECT column_name AS c FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 AND column_name NOT IN ('id')`, [bl])).rows.map((x) => x.c);
      await c.query(`UPDATE inspection_call_lines x SET ${lcols.map((k) => `"${k}" = b."${k}"`).join(', ')} FROM ${bl} b WHERE x.id = b.id AND x.call_id = ANY($1::int[])`, [changed]);
    }
  }
  const dc = made.length ? ((await c.query('DELETE FROM inspection_calls WHERE id = ANY($1::int[])', [made.map((m) => m.id)])).rowCount ?? 0) : 0;
  // Inspection register rows the run made go; one it changed comes back from the copy.
  const ri = await c.query('DELETE FROM inspections WHERE created_by_name = $1', [runUser]);
  const bi = bk('inspections');
  const ich = await ids('inspections', "AND old_value IS DISTINCT FROM 'NONE (New Record)'");
  const rb = bi && ich.length ? ((await c.query(`UPDATE inspections x SET inspection_date = b.inspection_date, pieces_cleared = b.pieces_cleared, wt_cleared_kg = b.wt_cleared_kg, remarks = b.remarks FROM ${bi} b WHERE x.id = b.id AND x.id = ANY($1::int[])`, [ich])).rowCount ?? 0) : 0;
  out.push(`${dc} call(s) made by the run deleted, ${restored} call(s) restored from the copy, ${ri.rowCount ?? 0} Inspection register row(s) deleted, ${rb} restored`);
  // Stage inspections of a "ready" run (on the statement) go with it.
  const si = await c.query('DELETE FROM stage_inspections WHERE created_by_name = $1', [runUser]);
  if (si.rowCount) out.push(`${si.rowCount} stage inspection row(s) of the run deleted`);
  // Galvanising backfill lots, RM inward (lots + their allocation with them), lot shares the run re-allocated.
  const gc = await c.query('DELETE FROM galv_challans WHERE created_by_name = $1', [runUser]);
  const hasAlloc = (await c.query("SELECT to_regclass('rm_lot_allocations') AS t")).rows[0]?.t;
  let al = 0;
  let back = 0;
  if (hasAlloc) {
    // Lots the run touched = lots of its own allocation rows (re-allocated free bars, backfilled inward); their rows the
    // run switched off come back from the copy.
    const lotIds = (await c.query<{ id: number }>('SELECT DISTINCT lot_id AS id FROM rm_lot_allocations WHERE created_by_name = $1', [runUser])).rows.map((x) => Number(x.id));
    al = (await c.query('DELETE FROM rm_lot_allocations WHERE created_by_name = $1', [runUser])).rowCount ?? 0;
    const ba = bk('rm_lot_allocations');
    if (ba && lotIds.length) back = (await c.query(`UPDATE rm_lot_allocations x SET active = b.active FROM ${ba} b WHERE x.id = b.id AND x.lot_id = ANY($1::int[]) AND x.active IS DISTINCT FROM b.active`, [lotIds])).rowCount ?? 0;
  }
  const rr = await c.query('DELETE FROM rm_receipts WHERE created_by_name = $1', [runUser]);
  out.push(`${gc.rowCount ?? 0} galvanising backfill challan(s), ${rr.rowCount ?? 0} backfilled RM receipt(s) deleted, ${al} lot allocation row(s) of the run removed, ${back} earlier share(s) switched back on from the copy`);
  // Bought-out lines: made by the run go, received qty back from the copy.
  if ((await c.query("SELECT to_regclass('bo_indent_lines') AS t")).rows[0]?.t) {
    const boMade = await ids('bo_indent_lines', "AND old_value = 'NONE (New Record)'");
    const bd = boMade.length ? ((await c.query('DELETE FROM bo_indent_lines WHERE id = ANY($1::int[])', [boMade])).rowCount ?? 0) : 0;
    const bb = bk('bo_indent_lines');
    const boCh = (await ids('bo_indent_lines', "AND old_value IS DISTINCT FROM 'NONE (New Record)'")).filter((id) => !boMade.includes(id));
    const bu = bb && boCh.length ? ((await c.query(`UPDATE bo_indent_lines x SET received_qty = b.received_qty, received_note = b.received_note FROM ${bb} b WHERE x.id = b.id AND x.id = ANY($1::int[])`, [boCh])).rowCount ?? 0) : 0;
    out.push(`${bd} bought-out line(s) deleted, ${bu} received qty restored`);
  }
  // The letter's document row (the S3 copy stays, unreferenced).
  const od = await c.query("DELETE FROM order_documents WHERE uploaded_by_name = $1 AND kind = 'INSPECTION'", [runUser]);
  out.push(`${od.rowCount ?? 0} letter document(s) unlinked`);
  return out.join('; ');
}
