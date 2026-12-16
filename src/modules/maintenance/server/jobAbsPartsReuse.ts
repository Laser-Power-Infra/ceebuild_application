// ABS_PARTS_REUSE_0912 (Puja 09-12-2026, approved): galvanised "absolute parts" lying in store are reused for open
// marks of OZ26826-003 (Assam DTR fencing: B2 / A3 / A1) and UPCL Rishikesh NC26Y-00008 / NC26Y-00016
// (TOP-CHNL-11KV / BELTING-ANGLE / BRACING-ANGLE). Source = Puja's brief figures (src/lib/factory/absPartsReuse.ts –
// the GALV sheet "Absolute Parts Details" is scrambled: its row nos. are reference only).
//  First apply (nothing of this job yet):
//   1. Store: one cut-piece stock row per brief line, "OFFCUT – ready, galvanised, unallocated" tagged [GALVANISED]
//      (never re-cut / matched to another mark by the open-stock match), old mark on the row, location "verify at
//      count", kg = standard kg/m × length (presumptive), physical verification pending.
//   2. Assignment: old mark → new mark (substitution approved by Puja) up to the OPEN qty of the mark (BOM qty − cut −
//      allocated), UPCL split by priority / due date, least wastage (BOM length first, longer = trim, shorter = QC flag
//      or free with short=free); one STOCK_ALLOCATION request per order – Puja only (that request type has no auto
//      rule; payload.pujaDecides as well). Pieces not needed stay free galvanised offcut. BOM qty = total qty, else
//      qty/set × sets; blank = NOT SET (never 1 set – dry run #67 gave UPCL 1 pc per mark that way): nothing assigned,
//      flagged "BOM quantity not set", the pieces stay free.
//   3. Rework items (Factory › Rework, "Reassign · modify") per order + mark: QC hole pattern vs the new drawing →
//      re-drill if modified → zinc-rich touch-up → marking by metal tag / paint (no punching on galvanised surface).
//  Next apply (after Puja decides; repeat as often as needed – each step is done once per request):
//   4. Approved: cutting job lines (J-<order>-n) and daily-plan card lines of the mark made before her approval come
//      down by the pieces, never below what is already cut / entered (released cards too); Draft indent lines of the
//      order come down (issued / on a PO = flagged, not changed); hold point 4.1 released for the pieces (already
//      galvanised; only where the order has a QAP 4.1 hold) as Puja's instruction; rework items marked approved.
//      Rejected: rework items cancelled (that PO + mark is not proposed again).
//   4b. Still-free pieces (store row pcs − pieces of pending requests; approved ones are already off the row): assigned
//      to the open qty like step 2 (pending / approved allocations count as done) – e.g. after a BOM qty is set – with
//      a new request per PO + rework items for those pieces only; no second store row. Decided requests are not touched.
//   5. Old mark → new mark: the approved allocation (store row = old mark, allocation = new mark) – packing lists and
//      inspection calls show "new mark (ex old mark)" (src/modules/satya/server/exMarks.ts).
//  Undo (maintenance.ts): pending requests / allocations / store rows / open rework items of the run go; job, card and
//  indent lines, card operations, 4.1 releases and rework approvals of the run come back from the run's copy.
import type { Prisma } from '@prisma/client';
import type { AuthUser } from '@/lib/auth/server';
import { needUser, type JobCtx, type JobReport } from './jobTypes';
import {
  ABS_APPROVED,
  ABS_GROUPS,
  ABS_JOB_TAG,
  ABS_LOCATION,
  ABS_SOURCE,
  ABS_STOCK_TEXT,
  ABS_WEIGHT_NOTE,
  absRowNoteKey,
  absStorePieces,
  bomFigure,
  bomLineQty,
  exMarkText,
  groupPcs,
  markWithEx,
  planAbsReuse,
  reduceNote,
  reducePlanned,
  reducedBefore,
  rejectedMarks,
  reworkDescription,
  reworkSteps,
  takeFromRows,
  type GroupIn,
  type ReuseAlloc,
  type ReuseTarget,
} from '@/lib/factory/absPartsReuse';
import { GALV_TAG, markKey } from '@/lib/factory/readyParts';
import { standardKgm } from '@/lib/bom/revisionAdd';
import { poNoKey, poNoKeySql } from '@/lib/orders/poNumber';

export const ABS_PARTS_LABEL =
  'Galvanised "absolute parts" from store reused (Puja 09-12-2026, approved; figures from her brief – the GALV sheet "Absolute Parts Details" is scrambled, its row nos. reference only): OZ26826-003 108-B2 → B2 (Flat 75x6 × 1870 × 10), 108 A3 / 108A3 → A3, 65A1 → A1 (Angle 75x75x6 2340 / 2324 – 16 mm short, QC vs RDSS/ASSAM/22); UPCL NC26Y-00008 / NC26Y-00016 ISMC 100x50 × 2200 × 28 → TOP-CHNL-11KV, Angle 50x50x6 × 1780 × 11 → BELTING-ANGLE, 2380 × 1 / 2370 × 2 → BRACING-ANGLE (BOM length checked: longer = trim, shorter = flag). First apply = store rows "OFFCUT – ready, galvanised, unallocated" (location / weight to verify at count) + one stock allocation request per PO for Puja (up to the open qty of each mark, UPCL by priority / due date) + a rework / QC item per PO + mark. A BOM line with Qty/set but no Sets / Total qty = quantity NOT SET: nothing assigned (flagged), its pieces stay free. Apply again after Puja decides = cutting jobs (J-9-10, J-9-7 / J-9-9) / cards and Draft indent lines reduced by the pieces (never below what is cut; issued = flagged), hold point 4.1 released for them (already galvanised), packing list / inspection show "new mark (ex old mark)"; pieces still free in store go to marks still open (e.g. after the BOM qty is set) with a new request for those pieces only (a PO + mark Puja rejected is not proposed again). Undo reverses the run.';
export const ABS_PARTS_INPUT_HELP = 'short=free – keep the pieces SHORTER than the BOM length (A3 / A1 2324 mm, BRACING-ANGLE 2370 mm) free in store instead of assigning them with the QC flag. Empty = assign them with the flag (QC checks against the drawing before use).';

type Row = Record<string, unknown>;
const num = (v: unknown) => (v === null || v === undefined || v === '' ? 0 : Number(v) || 0);
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const up = (s: unknown) => String(s ?? '').trim().toUpperCase();
const ymd = (d: unknown) => (d instanceof Date ? d.toISOString().slice(0, 10) : d ? String(d).slice(0, 10) : null);
const istToday = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const PRIO = ['High', 'Normal', 'Low'];

interface OrderRec {
  id: number;
  po: string;
  key: string;
  cancel: string | null;
  due: string | null;
  rank: number | null;
}

/** A mark whose pieces are (or would be, in the preview) approved from stock – what the after-approval steps work on. */
interface ApprovedMark {
  orderId: number;
  po: string;
  mark: string;
  pcs: number;
  ex: string;
  jobs: string[];
  /** Approval request no.; null = dry-run preview before any request. */
  req: number | null;
  /** Jobs / cards made before this time carry these pieces (made later = already without them). */
  before: Date;
  /** Approved allocation lines of the mark (stock first marker, Puja 10-12-2026). */
  allocIds?: number[];
  /**
   * Every allocation's plan already reduced – on approval (src/modules/production/server/stockPlanReduce.ts) or by an
   * earlier run of this job (its marker; job lines no longer carry a hold note) – jobs / cards / indent not touched again.
   */
  reducedAtApproval?: boolean;
  /** Where it was reduced ("at the approval (stock first)" / "in an earlier run of this job"). */
  reducedNote?: string;
}

export async function runAbsPartsReuse(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const apply = ctx.apply && !!user;
  const shortMode: 'allocate' | 'free' = String(ctx.input?.short ?? '').trim().toLowerCase() === 'free' ? 'free' : 'allocate';
  const { prisma } = await import('@/lib/prisma');
  const q = <T = Row>(s: string, ...p: unknown[]) => prisma.$queryRawUnsafe<T[]>(s, ...p);
  const { loadSectionMasterIndex } = await import('@/modules/sections/server/keys');
  const { sectionKeyWithMaster } = await import('@/lib/bom/parse');
  const idx = await loadSectionMasterIndex();
  const norm = (k: string | null | undefined) => (k ? (sectionKeyWithMaster(k, idx, { storedKey: true }) ?? up(k).replace(/\s+/g, '')) : null);
  const masterRows = await prisma.sectionMaster.findMany({ select: { sectionKey: true, label: true, grade: true, kgPerM: true } });
  const master = new Map<string, (typeof masterRows)[number]>();
  for (const m of masterRows) {
    const k = norm(m.sectionKey);
    if (k && !master.has(k)) master.set(k, m);
  }
  const kgpmOf = (key: string | null) => (key ? standardKgm(key, master.get(key)?.kgPerM?.toNumber() ?? null).kgPerM : null);
  const kgOf = (key: string | null, lengthMm: number, pcs: number) => {
    const k = kgpmOf(key);
    return k ? r3((k * lengthMm * pcs) / 1000) : null;
  };
  const flags: Row[] = [];
  const flag = (po: string, mark: string, text: string) => flags.push({ 'PO no.': po, Mark: mark, Flag: text });
  const au = user ? ({ id: user.id, name: user.name, username: 'maintenance', role: 'Admin' } as AuthUser) : null;

  // ---------------------------------------------------------------- orders
  const poKeys = [...new Set(ABS_GROUPS.flatMap((g) => g.poKeys))];
  const ordRows = await q<{ id: number; po_number: string; cancel_status: string | null; delivery_due: Date | null; k: string }>(
    `SELECT id, po_number, cancel_status, delivery_due, ${poNoKeySql('po_number')} AS k FROM orders WHERE ${poNoKeySql('po_number')} = ANY($1::text[]) ORDER BY id`,
    poKeys,
  );
  const { orderPriorities } = await import('@/modules/production/server/priority');
  const prio = (await orderPriorities(ordRows.map((o) => o.id)).catch(() => new Map())) as Map<number, { rank: number; priority: string }>;
  const orders = new Map<string, OrderRec>();
  for (const k of poKeys) {
    const all = ordRows.filter((o) => o.k === k);
    const live = all.filter((o) => !o.cancel_status);
    const o = live[0] ?? null;
    if (!all.length) flag(k, '–', `PO ${k} not found in the app – its marks are not assigned (pieces stay free)`);
    else if (!o) flag(all[0].po_number, '–', `PO ${all[0].po_number} is ${all[0].cancel_status} – nothing assigned to it`);
    if (live.length > 1) flag(live[0].po_number, '–', `${live.length} live orders carry PO ${k} (${live.map((x) => x.po_number).join(', ')}) – the first one is used`);
    if (o) orders.set(k, { id: o.id, po: o.po_number, key: k, cancel: o.cancel_status, due: ymd(o.delivery_due), rank: prio.get(o.id)?.rank ?? null });
  }
  const orderIds = [...new Set([...orders.values()].map((o) => o.id))];
  const poOf = new Map([...orders.values()].map((o) => [o.id, o.po]));

  // ---------------------------------------------------------------- BOM lines + done (cut / allocated) per mark
  const uploads = orderIds.length ? await q<{ order_id: number; id: number; status: string; file_name: string | null }>(`SELECT DISTINCT ON (order_id) order_id, id, status, file_name FROM bom_uploads WHERE order_id = ANY($1::int[]) ORDER BY order_id, id DESC`, orderIds) : [];
  const uploadOf = new Map(uploads.map((u) => [u.order_id, u]));
  const pieces = uploads.length
    ? await q<{ id: number; upload_id: number; mark_no: string | null; description: string | null; section: string | null; section_key: string | null; length_mm: number | null; total_qty: unknown; qty_per_set: unknown; sets: unknown; supply_hold: boolean | null; drawing: string | null }>(
        `SELECT id, upload_id, mark_no, description, section, section_key, length_mm, total_qty, qty_per_set, sets, supply_hold, raw->>'Drawing' AS drawing FROM bom_pieces WHERE upload_id = ANY($1::int[]) ORDER BY upload_id, row_no, id`,
        uploads.map((u) => u.id),
      )
    : [];
  const cutRows = orderIds.length ? await q<{ order_id: number; mark: string; pcs: number }>(`SELECT order_id, mark_no AS mark, coalesce(sum(pieces), 0)::int AS pcs FROM production_entries WHERE order_id = ANY($1::int[]) AND operation IN ('CROPPING', 'SHEARING') GROUP BY 1, 2`, orderIds) : [];
  const allocRows = orderIds.length
    ? await q<{ order_id: number; mark: string; status: string; source_kind: string; pcs: number }>(`SELECT order_id, mark_no AS mark, status, source_kind, coalesce(sum(pcs), 0)::int AS pcs FROM stock_allocations WHERE order_id = ANY($1::int[]) AND status IN ('PENDING', 'APPROVED') GROUP BY 1, 2, 3, 4`, orderIds)
    : [];
  const cutBy = new Map<string, number>();
  for (const r of cutRows) cutBy.set(`${r.order_id}|${markKey(r.mark)}`, (cutBy.get(`${r.order_id}|${markKey(r.mark)}`) ?? 0) + Number(r.pcs));
  // An approved cut-piece allocation is already a "from stock" cutting entry – counted once (as FENCING_READY_65).
  const allocBy = new Map<string, number>();
  for (const r of allocRows) if (!(r.status === 'APPROVED' && r.source_kind === 'CUT_PIECE')) allocBy.set(`${r.order_id}|${markKey(r.mark)}`, (allocBy.get(`${r.order_id}|${markKey(r.mark)}`) ?? 0) + Number(r.pcs));

  // ---------------------------------------------------------------- earlier runs of this job
  const prior = await q<{ id: number; status: string; order_id: number | null; payload: Row; decided_by_name: string | null; decided_at: Date | null; remark: string | null }>(
    `SELECT id, status, order_id, payload, decided_by_name, decided_at, remark FROM approval_requests WHERE type = 'STOCK_ALLOCATION' AND payload->>'job' = $1 ORDER BY id`,
    ABS_JOB_TAG,
  );
  const stockRows = await q<{ id: number; mark_no: string | null; section_label: string | null; section_key: string; length_mm: number; pcs: number; active: boolean; note: string | null }>(
    `SELECT id, mark_no, section_label, section_key, length_mm, pcs, active, note FROM cut_piece_stock WHERE strpos(coalesce(note, ''), $1) > 0 ORDER BY id`,
    ABS_JOB_TAG,
  );
  const second = prior.length > 0 || stockRows.length > 0;
  const rwRows = await q<{ id: number; item_no: string; order_id: number; mark_no: string | null; pieces: number | null; status: string; approved_by_name: string | null; description: string }>(
    `SELECT id, item_no, order_id, mark_no, pieces, status, approved_by_name, description FROM rework_items WHERE deleted_at IS NULL AND strpos(description, $1) > 0 ORDER BY id`,
    `[${ABS_JOB_TAG}]`,
  );
  const reqIds = prior.map((p) => p.id);
  const allocs = reqIds.length
    ? await q<{ id: number; order_id: number; mark_no: string; pcs: number; status: string; source_id: number; approval_request_id: number; cut_length_mm: number }>(
        `SELECT id, order_id, mark_no, pcs, status, source_id, approval_request_id, cut_length_mm FROM stock_allocations WHERE approval_request_id = ANY($1::int[]) ORDER BY id`,
        reqIds,
      )
    : [];
  // Later runs: pieces of the job's store rows held by a pending request (any request – approved ones are already off
  // the row's pcs; rejected / withdrawn ones hold nothing) are not free.
  const heldRows = stockRows.length
    ? await q<{ source_id: number; pcs: number }>(
        `SELECT a.source_id, coalesce(sum(a.pcs), 0)::int AS pcs FROM stock_allocations a LEFT JOIN approval_requests r ON r.id = a.approval_request_id
          WHERE a.source_kind = 'CUT_PIECE' AND a.source_id = ANY($1::int[]) AND a.status = 'PENDING' AND (r.id IS NULL OR r.status IN ('PENDING', 'APPLYING')) GROUP BY 1`,
        stockRows.map((s) => s.id),
      )
    : [];
  const heldOfRow = new Map(heldRows.map((h) => [Number(h.source_id), Number(h.pcs)]));
  // A PO + mark Puja rejected is never proposed again by a later run.
  const blocked = rejectedMarks(
    prior.map((p) => ({ id: p.id, status: p.status, remark: p.remark })),
    allocs.map((a) => ({ approvalRequestId: a.approval_request_id, orderId: a.order_id, markNo: a.mark_no })),
  );

  const groupsIn: GroupIn[] = ABS_GROUPS.map((g) => ({ ...g, sectionKey: norm(g.section) }));
  for (const g of groupsIn) if (!g.sectionKey || !kgpmOf(g.sectionKey)) flag('–', g.newMark, `${g.section}: no standard kg/m in the section master – weight not shown`);
  const targets = new Map<string, ReuseTarget[]>();
  const drawingOf = new Map<number, string | null>();
  for (const g of groupsIn) {
    const list: ReuseTarget[] = [];
    for (const k of g.poKeys) {
      const o = orders.get(k);
      if (!o) continue;
      const u = uploadOf.get(o.id);
      if (!u) {
        flag(o.po, g.newMark, `${o.po} has no BOM – ${g.newMark} not assigned`);
        continue;
      }
      if (u.status !== 'CORRECT') flag(o.po, g.newMark, `Latest BOM of ${o.po} (${u.file_name ?? `upload ${u.id}`}) is ${u.status} – not validated; the assignment is kept against its lines`);
      const mine = pieces.filter((p) => p.upload_id === u.id);
      let lines = mine.filter((p) => markKey(p.mark_no) === markKey(g.newMark));
      if (!lines.length) {
        const byDesc = mine.filter((p) => markKey(p.description) === markKey(g.newMark));
        if (byDesc.length === 1) {
          lines = byDesc;
          flag(o.po, g.newMark, `${g.newMark} found by the BOM description ("${byDesc[0].description}", mark ${byDesc[0].mark_no ?? '–'})`);
        }
      }
      if (!lines.length) {
        flag(o.po, g.newMark, `${o.po}: mark ${g.newMark} not on the BOM – nothing assigned`);
        continue;
      }
      const held = lines.filter((p) => p.supply_hold);
      for (const h of held) flag(o.po, g.newMark, `${o.po} ${h.mark_no}: BOM line on supply hold (client confirmation) – nothing assigned to it`);
      // Cut / allocated pieces are booked under the BOM line's own mark (it may differ in writing when found by description).
      const mk = markKey(lines[0].mark_no ?? g.newMark);
      let doneLeft = (cutBy.get(`${o.id}|${mk}`) ?? 0) + (allocBy.get(`${o.id}|${mk}`) ?? 0);
      const open = lines.filter((x) => !x.supply_hold);
      // BOM qty = total, else qty/set × sets; blank = NOT SET (null), never 1 set (dry run #67, UPCL lines).
      const qtyOf = new Map(open.map((p) => [Number(p.id), bomLineQty(p.total_qty, p.qty_per_set, p.sets)]));
      // Cut / allocated pieces go on the lines with a quantity (row order); a line without one only shows what is left.
      const doneOf = new Map<number, number>();
      for (const p of open) {
        const total = qtyOf.get(Number(p.id)) ?? null;
        if (total === null) continue;
        const d = Math.min(total, doneLeft);
        doneLeft -= d;
        doneOf.set(Number(p.id), d);
      }
      for (const p of open)
        if (qtyOf.get(Number(p.id)) === null) {
          doneOf.set(Number(p.id), doneLeft);
          doneLeft = 0;
        }
      for (const p of open) {
        drawingOf.set(Number(p.id), p.drawing ?? null);
        list.push({
          orderId: o.id, poNumber: o.po, rank: o.rank, due: o.due, bomPieceId: Number(p.id), mark: String(p.mark_no ?? g.newMark).trim(), sectionKey: norm(p.section_key ?? p.section), bomLengthMm: num(p.length_mm),
          bomQty: qtyOf.get(Number(p.id)) ?? null, qtyPerSet: bomFigure(p.qty_per_set), sets: bomFigure(p.sets), done: doneOf.get(Number(p.id)) ?? 0, blocked: blocked.get(`${o.id}|${markKey(p.mark_no ?? g.newMark)}`) ?? null,
        });
      }
    }
    targets.set(g.key, list);
  }
  // Later runs: only the pieces still free in the job's store rows are assigned (no second store row / request for a
  // piece already requested or used); first run: the brief pieces (store rows made on apply).
  const store = second ? absStorePieces(groupsIn, stockRows.map((s) => ({ id: Number(s.id), lengthMm: Number(s.length_mm), pcs: Number(s.pcs), active: !!s.active, note: s.note })), heldOfRow) : null;
  for (const f of store?.flags ?? []) flag('–', f.mark, f.flag);
  const plan = planAbsReuse(groupsIn, targets, { short: shortMode, ...(store ? { free: store.free } : {}) });
  for (const f of plan.flags) flag([...orders.values()].find((o) => f.flag.startsWith(o.po))?.po ?? '–', f.mark, f.flag);
  const groupOf = new Map(groupsIn.map((g) => [g.key, g]));
  const prioText = (orderId: number) => {
    const o = [...orders.values()].find((x) => x.id === orderId);
    return o ? `${PRIO[(o.rank ?? 2) - 1] ?? 'Normal'} priority, due ${o.due ?? '–'}` : '–';
  };

  // ---------------------------------------------------------------- assignment sheets (first run; new pieces in a later run)
  const byOrder = new Map<number, ReuseAlloc[]>();
  for (const a of plan.allocs) byOrder.set(a.orderId, [...(byOrder.get(a.orderId) ?? []), a]);
  const takesKg = (a: ReuseAlloc) => a.takes.reduce((t, x) => t + (kgOf(groupOf.get(a.groupKey)?.sectionKey ?? null, x.pieceLengthMm, x.pcs) ?? 0), 0);
  const assignSheet: Row[] = plan.allocs.flatMap((a) =>
    a.takes.map((t) => ({
      'PO no.': a.poNumber, Priority: prioText(a.orderId), 'New mark (ex old mark)': markWithEx(a.newMark, exMarkText([t])), Section: groupOf.get(a.groupKey)?.section ?? '', Pcs: t.pcs, 'Piece mm': t.pieceLengthMm, 'BOM mm': a.bomLengthMm,
      Length: t.trimMm ? `trim ${t.trimMm} mm` : t.shortMm ? `${t.shortMm} mm SHORT – QC check vs the drawing before use` : 'as BOM', 'Kg (presumptive)': kgOf(groupOf.get(a.groupKey)?.sectionKey ?? null, t.pieceLengthMm, t.pcs) ?? '–',
      Old: `free galvanised piece (${t.oldMark})`, New: `assigned to ${a.poNumber} ${a.newMark} – request to Puja (pending)`,
    })),
  );
  const balSheet: Row[] = plan.balance.map((b) => ({
    'PO no.': b.poNumber, Priority: prioText(b.orderId), Mark: b.mark, 'BOM length mm': b.bomLengthMm, 'BOM qty': b.bomQty ?? 'not set', 'Cut / allocated before': b.done, 'Open (old)': b.openBefore ?? '–', 'Assigned now': b.assigned, 'Open after approval (new)': b.openAfter ?? '–', Note: b.why,
  }));
  const leftSheet: Row[] = plan.left.map((l) => ({ 'New mark': groupOf.get(l.groupKey)?.newMark ?? '', 'Old mark': l.oldMark, 'Length mm': l.pieceLengthMm, [second ? 'Free in store before this run' : 'Pcs in store']: l.pcs, Assigned: l.assigned, 'Free galvanised offcut (left)': l.free, Note: l.why }));
  const newReqSheet: Row[] = [...byOrder.entries()].map(([orderId, as]) => ({
    'PO no.': poOf.get(orderId), Lines: as.map((a) => `${markWithEx(a.newMark, exMarkText(a.takes))} = ${a.pcs}`).join('; '), Pcs: as.reduce((s, a) => s + a.pcs, 0), 'Kg (presumptive)': r3(as.reduce((s, a) => s + takesKg(a), 0)), Request: 'STOCK_ALLOCATION – Puja approves (no auto rule)', Status: apply ? 'raised' : 'to raise',
  }));
  const newRwSheet: Row[] = plan.allocs.map((a) => ({ 'PO no.': a.poNumber, Mark: markWithEx(a.newMark, exMarkText(a.takes)), Pcs: a.pcs, Steps: reworkSteps(groupOf.get(a.groupKey)?.drawing ?? drawingOf.get(a.bomPieceId) ?? null).join(' → '), Old: 'none', New: 'rework item (Factory › Rework, Reassign · modify), OPEN – starts when Puja approves' }));
  const assignedPcs = plan.allocs.reduce((s, a) => s + a.pcs, 0);
  const assignedText = `${assignedPcs} pcs – ${[...byOrder.entries()].map(([id, as]) => `${poOf.get(id)}: ${as.map((a) => `${a.newMark} ${a.pcs}`).join(', ')}`).join('; ') || 'none'}`;
  const notSetBy = new Map<string, string[]>();
  for (const b of plan.balance.filter((x) => x.bomQty === null)) notSetBy.set(b.poNumber, [...(notSetBy.get(b.poNumber) ?? []), b.mark]);
  const notSetText = notSetBy.size
    ? `${[...notSetBy.entries()].map(([po, ms]) => `${po}: ${[...new Set(ms)].join(', ')}`).join('; ')} – 0 assigned (Qty/set without Sets / Total qty on the BOM: unknown, never taken as 1); their pieces stay free – set the sets / total qty on the BOM tab and validate, then run this job again`
    : 'none';

  // ---------------------------------------------------------------- requests + rework items for plan.allocs (apply)
  /** One stock allocation request per order (+ one rework item per PO + mark) for the plan's pieces, taken from `rowsOf` (store rows of each brief line). */
  async function raiseRequests(rowsOf: Map<string, { id: number; free: number }[]>, applied: Row[]) {
    const by = user!.name;
    const { createApprovalRequest } = await import('@/modules/approvalRequests/server');
    const nextNo = async () => Number((await q<{ n: number | null }>(`SELECT max(substring(item_no from '[0-9]+$')::int) AS n FROM rework_items WHERE item_no ~ '^RWK-[0-9]+$'`))[0]?.n ?? 0) + 1;
    for (const [orderId, as] of byOrder) {
      const po = poOf.get(orderId)!;
      const ids: number[] = [];
      const lines: Row[] = [];
      try {
        await prisma.$transaction(
          async (tx) => {
            for (const a of as) {
              const g = groupOf.get(a.groupKey)!;
              const m = g.sectionKey ? master.get(g.sectionKey) : undefined;
              for (const t of a.takes) {
                const splits = takeFromRows(rowsOf.get(`${a.groupKey}|${t.pieceIdx}`) ?? [], t.pcs);
                if (splits.reduce((s, x) => s + x.pcs, 0) < t.pcs) throw new Error(`${a.newMark} ex ${t.oldMark}: the store row(s) do not hold ${t.pcs} free pcs`);
                for (const sp of splits) {
                  const kg = kgOf(g.sectionKey, t.pieceLengthMm, sp.pcs);
                  const r = await tx.stockAllocation.create({
                    data: { orderId, sourceKind: 'CUT_PIECE', sourceId: sp.id, sectionKey: g.sectionKey ?? up(g.section).replace(/\s+/g, ''), sourceLengthMm: t.pieceLengthMm, bars: sp.pcs, bomPieceId: a.bomPieceId, markNo: a.newMark, cutLengthMm: a.bomLengthMm, pcs: sp.pcs, kg, grade: m?.grade ?? null, physicalVerificationPending: true, createdByName: by },
                  });
                  await log(tx, 'stock_allocations', r.id, 'ALL_FIELDS', 'NONE (New Record)', JSON.stringify({ orderId, po, source: `galvanised piece #${sp.id} (old mark ${t.oldMark})`, mark: a.newMark, pcs: sp.pcs, pieceMm: t.pieceLengthMm, bomMm: a.bomLengthMm, trimMm: t.trimMm, shortMm: t.shortMm, kg, job: ABS_JOB_TAG }));
                  ids.push(r.id);
                }
              }
              lines.push({ mark: a.newMark, bomPieceId: a.bomPieceId, lengthMm: a.bomLengthMm, pcs: a.pcs, ex: a.takes.map((t) => ({ oldMark: t.oldMark, pcs: t.pcs, pieceLengthMm: t.pieceLengthMm, trimMm: t.trimMm, shortMm: t.shortMm })), exText: exMarkText(a.takes) });
            }
          },
          { timeout: 60_000 },
        );
      } catch (e) {
        applied.push({ Step: '2 Request', 'PO no.': po, Mark: as.map((a) => a.newMark).join(', '), Result: `NOT raised: ${(e as Error).message} – nothing allocated, the pieces stay free` });
        continue;
      }
      const pcs = as.reduce((s, a) => s + a.pcs, 0);
      const kg = r3(as.reduce((s, a) => s + takesKg(a), 0));
      const shortTxt = as.flatMap((a) => a.takes.filter((t) => t.shortMm).map((t) => `${a.newMark} ex ${t.oldMark} ${t.shortMm} mm SHORT – QC check vs drawing`));
      let reqId: number | null = null;
      try {
        const r = await createApprovalRequest(
          {
            type: 'STOCK_ALLOCATION',
            orderId,
            reason: `Galvanised parts from store for ${po} (${ABS_APPROVED}): ${as.map((a) => `${markWithEx(a.newMark, exMarkText(a.takes))}`).join('; ')} = ${pcs} pcs / ${kg} kg (${ABS_WEIGHT_NOTE}).${shortTxt.length ? ` ${shortTxt.join('; ')}.` : ''} On approval they count as cut for these marks; then Admin › Maintenance ${ABS_JOB_TAG} again: cutting jobs / cards and Draft indent reduced, hold point 4.1 released, rework items started.`.slice(0, 1000),
            payload: { allocationIds: ids, pcs, kg, job: ABS_JOB_TAG, source: ABS_SOURCE, ...(shortTxt.length ? { pujaDecides: `Puja decides – ${shortTxt.join('; ')}`.slice(0, 500) } : {}), lines },
          },
          au!,
        );
        reqId = r.id;
        await prisma.stockAllocation.updateMany({ where: { id: { in: ids } }, data: { approvalRequestId: r.id } });
        await prisma.execPlanLog.create({ data: { orderId, kind: 'ALLOCATION', status: 'REQUESTED', recipient: 'Puja', refId: r.id, message: `Galvanised parts from store: ${pcs} pcs / ${kg} kg (${as.map((a) => `${a.newMark} ${a.pcs}`).join(', ')}) – physical verification pending`.slice(0, 1000), createdByName: by } });
        applied.push({ Step: '2 Request', 'PO no.': po, Mark: as.map((a) => a.newMark).join(', '), Result: `stock allocation request #${r.id} pending Puja (${pcs} pcs, ${ids.length} line(s))` });
      } catch (e) {
        await prisma.stockAllocation.updateMany({ where: { id: { in: ids } }, data: { status: 'WITHDRAWN' } });
        applied.push({ Step: '2 Request', 'PO no.': po, Mark: as.map((a) => a.newMark).join(', '), Result: `NOT raised: ${(e as Error).message} – allocations withdrawn, the pieces stay free` });
        continue;
      }
      for (const a of as) {
        const g = groupOf.get(a.groupKey)!;
        const drawing = g.drawing ?? drawingOf.get(a.bomPieceId) ?? null;
        const n = await nextNo();
        const w = await prisma.reworkItem.create({
          data: { itemNo: `RWK-${String(n).padStart(4, '0')}`, kind: 'REASSIGN_MODIFY', orderId, markNo: up(a.newMark).slice(0, 40), pieces: a.pcs, weightKg: r3(takesKg(a)) || null, description: reworkDescription(a, g.section, drawing, reqId), createdByName: by },
        });
        await log(prisma, 'rework_items', w.id, 'ALL_FIELDS', 'NONE (New Record)', JSON.stringify({ itemNo: w.itemNo, kind: 'REASSIGN_MODIFY', po, mark: a.newMark, pieces: a.pcs, request: reqId }));
        applied.push({ Step: '3 Rework / QC item', 'PO no.': po, Mark: markWithEx(a.newMark, exMarkText(a.takes)), Result: `${w.itemNo} OPEN (Factory › Rework) – ${reworkSteps(drawing).join(' → ')}` });
      }
      // Rule 255 (Puja 16-12-2026): ready, unassigned, full-length parts are assigned at once by the rule; a check
      // WhatsApp goes out (recordAutoReview) and "not OK" in her review takes them back. A short piece waits for her.
      if (!shortTxt.length) {
        const rule = 'Rule 255: ready unassigned stock, full length, open pieces of the order';
        try {
          const { decideApprovalRequest } = await import('@/modules/approvalRequests/server');
          const { AUTO_RULE_USER, recordAutoReview } = await import('@/modules/satya/server/stockAssignAuto');
          await decideApprovalRequest(reqId, true, rule, AUTO_RULE_USER);
          await recordAutoReview(reqId, `${as.map((a) => `${a.newMark} ${a.pcs}`).join(', ')} → ${po}`, rule);
          applied.push({ Step: '4 Assigned', 'PO no.': po, Mark: as.map((a) => a.newMark).join(', '), Result: `request #${reqId} approved by the rule – check WhatsApp queued` });
        } catch (e) {
          applied.push({ Step: '4 Assigned', 'PO no.': po, Mark: '–', Result: `request #${reqId} waits on Approvals: ${(e as Error).message}` });
        }
      }
    }
  }

  // ---------------------------------------------------------------- after-approval steps (preview or apply)
  const today = istToday();
  const jobRows: Row[] = [];
  const cardRows: Row[] = [];
  const indentRows: Row[] = [];
  const relRows: Row[] = [];
  const log = (tx: Prisma.TransactionClient | typeof prisma, table: string, id: number, field: string, oldValue: unknown, newValue: unknown) =>
    tx.editLog.create({ data: { tableName: table, recordId: id, fieldName: field.slice(0, 100), oldValue: oldValue === null || oldValue === undefined ? null : String(oldValue).slice(0, 4000), newValue: newValue === null || newValue === undefined ? null : String(newValue).slice(0, 4000), userId: user!.id, userName: user!.name } });

  async function afterApproval(items: ApprovedMark[], doApply: boolean) {
    const { getPlanSettings } = await import('@/modules/settings/server');
    const st = await getPlanSettings();
    const { load } = await import('./jobStockToIndents');
    const { lineBalance } = await import('@/lib/rm/stockToIndents');
    const { indentLineAfterTake, planCardReduction, takenFromNote, COVER_DONE } = await import('@/lib/production/stockPlanReduce');
    const { applyCardReduction, applyIndentTake, applyJobLineCut, loadCardOps, planReducedLog } = await import('@/modules/production/server/stockPlanReduce');
    const actor = user ? { id: user.id, name: user.name } : { id: null, name: 'maintenance' };
    const ic = items.length ? await load() : null;
    const tag = (it: ApprovedMark) => (it.req ? `request #${it.req}` : 'after approval');
    for (const it of items) {
      const lead = { 'PO no.': it.po, Mark: markWithEx(it.mark, it.ex), 'Pcs from stock': it.pcs };
      // Stock first (Puja 10-12-2026): the plan of these allocations was reduced when Puja approved – not again here.
      if (it.reducedAtApproval) {
        const t = `plan already reduced ${it.reducedNote ?? 'at the approval (stock first)'} – allocation #${(it.allocIds ?? []).join(', #')}`;
        jobRows.push({ ...lead, 'Job / card': 'cutting jobs', Note: t });
        cardRows.push({ ...lead, 'Job / card': 'cards', Note: t });
        indentRows.push({ ...lead, Indent: '–', Note: t });
        continue;
      }
      // (a) cutting jobs J-<order>-n
      const jl = await q<{ id: number; mark_no: string; pieces_planned: number; hold_reason: string | null; job_no: string; created_at: Date; cut: number }>(
        `SELECT l.id, l.mark_no, l.pieces_planned, l.hold_reason, j.job_no, j.created_at, coalesce((SELECT sum(b.pieces_cut) FROM production_job_bookings b WHERE b.job_line_id = l.id), 0)::int AS cut
           FROM production_job_lines l JOIN production_jobs j ON j.id = l.job_id WHERE j.order_id = $1 ORDER BY j.created_at DESC, l.id DESC`,
        it.orderId,
      );
      const jMine = jl.filter((l) => markKey(l.mark_no) === markKey(it.mark));
      for (const j of it.jobs) if (!jMine.some((l) => up(l.job_no) === up(j))) flag(it.po, it.mark, `Cutting job ${j} named in the brief: ${jl.some((l) => up(l.job_no) === up(j)) ? `does not carry ${it.mark}` : 'not found on the order'}`);
      const jDone = it.req ? reducedBefore(jMine.map((l) => l.hold_reason), it.req) : 0;
      const jCand = jMine.filter((l) => new Date(l.created_at) < it.before);
      const jr = reducePlanned(jCand.map((l) => ({ id: l.id, ref: l.job_no, planned: Number(l.pieces_planned), floor: Number(l.cut), preferred: it.jobs.some((j) => up(j) === up(l.job_no)) })), it.pcs - jDone);
      for (const l of jMine) {
        const c = jr.changes.find((x) => x.id === l.id);
        jobRows.push({ ...lead, 'Job / card': `cutting job ${l.job_no}`, 'Old planned': Number(l.pieces_planned), 'Cut on it': Number(l.cut), 'New planned': c ? c.newPlanned : Number(l.pieces_planned), Note: c ? `−${c.oldPlanned - c.newPlanned} (${tag(it)})` : new Date(l.created_at) >= it.before ? 'made after the approval – already without these pieces' : Number(l.pieces_planned) <= Number(l.cut) ? 'all planned pieces cut – not changed' : 'not needed' });
      }
      if (jDone) jobRows.push({ ...lead, 'Job / card': 'cutting jobs', Note: `${jDone} pcs already taken off in an earlier run` });
      if (jr.left > 0 && jMine.length) jobRows.push({ ...lead, 'Job / card': 'cutting jobs', Note: `${jr.left} pcs not taken off – no uncut pieces left on the jobs` });
      if (!jMine.length) jobRows.push({ ...lead, 'Job / card': 'cutting jobs', Note: `no cutting job line for ${it.mark} – nothing to change` });
      if (doApply && jr.changes.length && it.req) {
        // Never on hold (Puja 10-12-2026): the note goes to edit_logs + the order's execution plan log, not hold_reason –
        // the factory books the remaining pieces on the line.
        await prisma.$transaction(async (tx) => {
          for (const c of jr.changes) {
            const n = c.oldPlanned - c.newPlanned;
            await applyJobLineCut(tx, c, actor, `${c.newPlanned} – ${n} pcs ${it.mark} from galvanised store parts (${ABS_JOB_TAG}, request #${it.req} approved)`);
          }
          await planReducedLog(tx, it.orderId, it.req, `${reduceNote(it.req!, jr.changes.reduce((a, c) => a + c.oldPlanned - c.newPlanned, 0))} (${it.mark}): ${jr.changes.map((c) => `${c.ref} ${c.oldPlanned}→${c.newPlanned}`).join(', ')}`, actor);
        });
      }

      // (b) daily-plan cards
      const cl = await q<{ id: number; card_id: number; card_no: string; mark_no: string; planned_pcs: number; priority_note: string | null; process_route: unknown; unit_wt_kg: unknown; status: string; plan_no: string; plan_status: string; created_at: Date; made: number }>(
        `SELECT l.card_line_id AS id, l.card_id, l.card_no, l.mark_no, l.planned_pcs, l.priority_note, l.process_route, l.unit_wt_kg, l.status, p.plan_no, p.status AS plan_status, c.created_at,
                coalesce((SELECT max(x.made) FROM (SELECT sum(e.qty_made) AS made FROM production_entry e WHERE e.card_line_id = l.card_line_id GROUP BY e.operation) x), 0)::int AS made
           FROM production_card_line l JOIN production_card c ON c.card_id = l.card_id JOIN daily_plan p ON p.plan_id = c.plan_id
          WHERE l.order_id = $1 ORDER BY c.created_at DESC, l.card_line_id DESC`,
        it.orderId,
      );
      const cMine = cl.filter((l) => markKey(l.mark_no) === markKey(it.mark));
      const cDone = it.req ? reducedBefore(cMine.map((l) => l.priority_note), it.req) : 0;
      const cCand = cMine.filter((l) => l.status === 'OPEN' && ['DRAFT', 'RELEASED'].includes(l.plan_status) && new Date(l.created_at) < it.before);
      // Shared with every stock allocation (stock first, src/lib/production/stockPlanReduce.ts): lines never below what is
      // entered, the card's operations never below what is entered at them (combined cards: only this order's line).
      const cardOps = await loadCardOps([...new Set(cCand.map((l) => Number(l.card_id)))]);
      const cr = planCardReduction(
        cCand.map((l) => ({ id: Number(l.id), cardId: Number(l.card_id), cardNo: l.card_no, planned: Number(l.planned_pcs), made: Math.max(0, Number(l.made)), ops: (Array.isArray(l.process_route) ? (l.process_route as { op?: string }[]) : []).map((r) => String(r.op ?? '')).filter(Boolean), unitKg: num(l.unit_wt_kg) || null })),
        cardOps,
        it.pcs - cDone,
      );
      for (const l of cMine.filter((x) => x.status === 'OPEN' && ['DRAFT', 'RELEASED'].includes(x.plan_status))) {
        const c = cr.lines.find((x) => x.id === Number(l.id));
        cardRows.push({ ...lead, 'Job / card': `card ${l.card_no} (plan ${l.plan_no}, ${l.plan_status.toLowerCase()})`, 'Old planned': Number(l.planned_pcs), 'Cut / entered on it': Number(l.made), 'New planned': c ? c.newPlanned : Number(l.planned_pcs), Note: c ? `−${c.oldPlanned - c.newPlanned} (${tag(it)})${c.newPlanned === 0 ? ' – line closed' : ''}; bars on the card not re-nested (the pieces not cut stay on the bar)` : new Date(l.created_at) >= it.before ? 'made after the approval – already without these pieces' : Number(l.planned_pcs) <= Number(l.made) ? 'all planned pieces cut / entered – not changed' : 'not needed' });
      }
      if (cDone) cardRows.push({ ...lead, 'Job / card': 'cards', Note: `${cDone} pcs already taken off in an earlier run` });
      if (cr.left > 0 && cCand.length) cardRows.push({ ...lead, 'Job / card': 'cards', Note: `${cr.left} pcs not taken off – no uncut pieces left on open cards` });
      if (!cCand.length && !cDone) cardRows.push({ ...lead, 'Job / card': 'cards', Note: `no open card line for ${it.mark} made before the approval – nothing to change` });
      if (doApply && cr.lines.length && it.req) {
        await prisma.$transaction(async (tx) => {
          await applyCardReduction(tx, cr, `${ABS_JOB_TAG} request #${it.req}`, it.mark, actor, [], (n) => reduceNote(it.req!, n));
        });
      }

      // (c) indent lines: Draft only; issued / on a PO = flagged
      if (ic) {
        const lines = ic.lines.filter((l) => l.orderId === it.orderId && l.indentStatus !== 'LEGACY' && l.pieces.some((p) => markKey(p.markNo) === markKey(it.mark))).sort((a, b) => a.id - b.id);
        const iDone = it.req ? reducedBefore(lines.map((l) => l.orderNote), it.req) : 0;
        let remaining = Math.max(0, it.pcs - iDone);
        if (iDone) indentRows.push({ ...lead, Indent: '–', Note: `${iDone} pcs already taken off in an earlier run` });
        if (!lines.length) indentRows.push({ ...lead, Indent: '–', Note: `no indent line carries ${it.mark} – nothing to change` });
        for (const l of lines) {
          const mPcs = l.pieces.filter((p) => markKey(p.markNo) === markKey(it.mark)).reduce((a, p) => a + p.pcs, 0);
          const base = { ...lead, Indent: `${l.indentNo} (${l.indentStatus.toLowerCase()})`, Line: `${l.section} × ${l.barLengthMm}`, 'Mark pcs on line': mPcs, 'Old bars': l.bars, 'Old kg': l.wtKg };
          if (it.req && String(l.orderNote ?? '').includes(`[${ABS_JOB_TAG} #${it.req} `)) {
            indentRows.push({ ...base, 'New bars': l.bars, 'New kg': l.wtKg, Note: 'already reduced for this request' });
            continue;
          }
          if (remaining <= 0) {
            indentRows.push({ ...base, 'New bars': l.bars, 'New kg': l.wtKg, Note: 'not needed' });
            continue;
          }
          const take = lineBalance(mPcs, remaining).fromStock;
          remaining -= take;
          if (l.indentStatus === 'ISSUED') {
            indentRows.push({ ...base, 'New bars': l.bars, 'New kg': l.wtKg, Note: `ISSUED indent – not changed; ${take} pcs come from stock: amend with the supplier` });
            flag(it.po, it.mark, `${l.indentNo} ${l.section} × ${l.barLengthMm} is issued – not changed; ${take} pcs ${it.mark} come from galvanised stock (amend with the supplier if still to buy)`);
            continue;
          }
          if (l.orderedToKind === 'STOCK') {
            indentRows.push({ ...base, 'New bars': l.bars, 'New kg': l.wtKg, Note: 'already From stock – nothing to change' });
            continue;
          }
          if (l.coverage.fraction > 0) {
            indentRows.push({ ...base, 'New bars': l.bars, 'New kg': l.wtKg, Note: `on a PO (${l.coverage.basis}) – not changed; amend the PO with the supplier for ${take} pcs` });
            flag(it.po, it.mark, `${l.indentNo} ${l.section} × ${l.barLengthMm} is on a PO (${l.coverage.basis}) – not changed; ${take} pcs ${it.mark} from galvanised stock`);
            continue;
          }
          // Shared with every stock allocation (stock first): bars re-nested on the pieces left after every earlier take
          // noted on the line (this job's notes and "[FROM STOCK …]").
          const after = indentLineAfterTake(
            { id: l.id, indentNo: l.indentNo, status: l.indentStatus, orderedToKind: l.orderedToKind, onPo: null, bars: l.bars, bufferBars: l.bufferBars, barLengthMm: l.barLengthMm, kgPerM: l.kgPerM, wtKg: l.wtKg, pieces: l.pieces, taken: takenFromNote(l.orderNote) },
            it.mark,
            take,
            { kerfMm: st.kerfMm, endAllowanceMm: st.endAllowanceMm, nestPlusMm: st.nestPlusMm },
          );
          const newBars = after.newBars;
          if (newBars >= l.bars) {
            indentRows.push({ ...base, 'New bars': l.bars, 'New kg': l.wtKg, Note: `${take} pcs from stock – the same bars are still needed (no change)` });
            continue;
          }
          const newKg = after.newKg;
          indentRows.push({ ...base, 'New bars': newBars, 'New kg': newKg, Note: `${take} pcs from stock (${tag(it)})${newBars === 0 ? ' – line From stock (off the To order list)' : ''}` });
          if (doApply && it.req) {
            const note = `${reduceNote(it.req, take)} (${it.mark})`;
            await prisma.$transaction(async (tx) => {
              await applyIndentTake(tx, { id: l.id, indentNo: l.indentNo, bars: l.bars, wtKg: l.wtKg, orderedToKind: l.orderedToKind, note: l.orderNote }, after, note, `${newBars === 0 ? 'STOCK' : newBars} – ${take} pcs ${it.mark} from galvanised store parts (${ABS_JOB_TAG}, request #${it.req} approved)`, actor);
            });
            l.orderNote = `${l.orderNote ? `${l.orderNote} · ` : ''}${note}`.slice(0, 1000);
            if (after.toStock) l.orderedToKind = 'STOCK';
            else {
              l.bars = newBars;
              l.wtKg = newKg;
            }
          }
        }
      }
      // Stock first marker (Puja 10-12-2026): these allocations' plan is reduced – the approval hook / daily job
      // stock-first-plan never take them off again.
      if (doApply && it.req && it.allocIds?.length) {
        const text = `reduced by the galvanised parts job ${ABS_JOB_TAG} (request #${it.req}, ${it.mark})`;
        await prisma.editLog.createMany({ data: it.allocIds.map((id) => ({ tableName: 'stock_allocations', recordId: id, fieldName: COVER_DONE, oldValue: null, newValue: text, userId: actor.id, userName: actor.name })) });
      }
    }

    // (d) hold point 4.1 – per order, the approved marks of one request at a time
    const { getFabReleases } = await import('@/modules/qa/server/phase2');
    const byReq = new Map<string, ApprovedMark[]>();
    for (const it of items) byReq.set(`${it.orderId}|${it.req ?? 0}`, [...(byReq.get(`${it.orderId}|${it.req ?? 0}`) ?? []), it]);
    for (const its of byReq.values()) {
      const { orderId, po, req } = its[0];
      const fab = await getFabReleases(orderId).catch(() => null);
      const why = !fab ? 'not read' : !fab.hasQap ? 'order has no QAP – no 4.1 hold to clear' : !fab.hasCheckpoint ? 'no 4.1 checkpoint on the QAP – no hold to clear' : fab.orderReleased ? 'released for the whole order already' : null;
      const done = req ? (await q<{ release_no: string }>(`SELECT release_no FROM qa_fab_lot_releases WHERE order_id = $1 AND voided_at IS NULL AND strpos(coalesce(records_note, ''), $2) > 0`, orderId, `[${ABS_JOB_TAG} #${req}]`))[0] : undefined;
      for (const it of its) {
        const rel = fab?.byMark.find((b) => up(b.markNo) === up(it.mark))?.released ?? 0;
        relRows.push({ 'PO no.': po, Mark: markWithEx(it.mark, it.ex), Pcs: it.pcs, 'Old released (4.1)': why ? '–' : rel, 'New released (4.1)': why ? '–' : done ? rel : rel + it.pcs, Note: why ?? (done ? `already released (${done.release_no})` : `already galvanised – released on Puja's instruction 09-12-2026 (${tag(it)})`) });
      }
      if (why || done || !doApply || !req) continue;
      try {
        const { addFabRelease } = await import('@/modules/qa/server/phase2');
        const r = await addFabRelease(orderId, { releasedDate: today, lines: its.map((x) => ({ markNo: x.mark, pieces: x.pcs })), recordsNote: `Already galvanised – galvanised parts reused from store (${its.map((x) => markWithEx(x.mark, x.ex)).join('; ')}); released on Puja's instruction 09-12-2026 [${ABS_JOB_TAG} #${req}]` }, au!);
        relRows.push({ 'PO no.': po, Mark: its.map((x) => x.mark).join(', '), Note: `recorded ${r.releaseNo}` });
      } catch (e) {
        relRows.push({ 'PO no.': po, Mark: its.map((x) => x.mark).join(', '), Note: `NOT recorded: ${(e as Error).message}` });
        flag(po, its.map((x) => x.mark).join(', '), `Hold point 4.1 not released: ${(e as Error).message}`);
      }
    }
  }

  // ================================================================ FIRST RUN: store rows + requests + rework items
  if (!second) {
    const stockSheet: Row[] = [];
    for (const g of groupsIn)
      g.pieces.forEach((p) => {
        const kg = kgOf(g.sectionKey, p.lengthMm, p.pcs);
        stockSheet.push({
          'New mark': g.newMark, 'Old mark': p.oldMark, Section: g.section, 'Length mm': p.lengthMm, Pcs: p.pcs, 'kg/m (standard)': kgpmOf(g.sectionKey) ?? '–', 'Kg (presumptive)': kg ?? '–',
          'GALV sheet row(s) – reference only': p.rows.join(', '), Location: ABS_LOCATION, Old: 'not in store stock', New: `store stock – ${ABS_STOCK_TEXT}`, Note: p.note ?? '',
        });
      });
    // Preview of the steps after Puja's approval.
    // One item per PO + mark (several BOM lines of a mark are one mark on the jobs / cards / indent).
    const pv = new Map<string, ApprovedMark & { takes: ReuseAlloc['takes'] }>();
    for (const a of plan.allocs) {
      const k = `${a.orderId}|${markKey(a.newMark)}`;
      const cur = pv.get(k) ?? { orderId: a.orderId, po: a.poNumber, mark: a.newMark, pcs: 0, ex: '', jobs: groupOf.get(a.groupKey)?.jobs ?? [], req: null, before: new Date(), takes: [] };
      cur.pcs += a.pcs;
      cur.takes.push(...a.takes);
      cur.ex = exMarkText(cur.takes);
      pv.set(k, cur);
    }
    const preview: ApprovedMark[] = [...pv.values()];
    await afterApproval(preview, false);
    const totalPcs = groupsIn.reduce((s, g) => s + groupPcs(g), 0);
    const summary: Row[] = [
      { Item: 'Mode', Value: apply ? 'APPLY – first run (store rows, requests to Puja, rework items)' : 'DRY RUN – nothing written' },
      { Item: 'Source', Value: `${ABS_SOURCE}; ${ABS_WEIGHT_NOTE}; location "${ABS_LOCATION}"` },
      { Item: 'Store stock added', Value: `${totalPcs} galvanised pieces in ${groupsIn.reduce((s, g) => s + g.pieces.length, 0)} lines (${ABS_STOCK_TEXT})` },
      { Item: 'Assigned (pending Puja)', Value: `${assignedText} (only marks whose BOM qty is set)` },
      { Item: 'Not assigned – BOM qty not set', Value: notSetText },
      { Item: 'Left free in store', Value: `${totalPcs - assignedPcs} pcs (sheet "Free offcut left")` },
      { Item: 'Shorter pieces', Value: shortMode === 'free' ? 'kept free (short=free)' : 'assigned with a QC flag (check vs the drawing before use)' },
      { Item: 'Requests', Value: `${byOrder.size} stock allocation request(s), one per PO – Puja approves (Approvals); payload marked "Puja decides"` },
      { Item: 'Rework / QC items', Value: `${plan.allocs.length} (one per PO + mark)` },
      { Item: 'After Puja approves', Value: 'run this job again: cutting jobs / cards and Draft indent lines reduced (sheets "After approval – …" show the preview now), hold point 4.1 released, rework items marked approved' },
      { Item: 'After a BOM qty is set', Value: 'run this job again: only the pieces still free in store are assigned to the open qty (a new request for those pieces only – no second store row, request or rework item for pieces already requested)' },
      { Item: 'Flags', Value: flags.length },
    ];
    const report: JobReport = {
      Summary: summary, 'Store stock (new)': stockSheet, 'Assignment (request)': assignSheet, 'Balance per mark': balSheet, 'Free offcut left': leftSheet, Requests: newReqSheet, 'Rework - QC items': newRwSheet,
      'After approval - jobs': jobRows, 'After approval - cards': cardRows, 'After approval - indent': indentRows, 'After approval - 4.1': relRows, Flags: flags,
    };
    if (!apply) return report;

    // ---------------------------------------------------------------- apply (first run)
    const by = user!.name;
    const applied: Row[] = [];
    const rowOf = new Map<string, { id: number; free: number }[]>();
    await prisma.$transaction(
      async (tx) => {
        for (const g of groupsIn)
          for (const [i, p] of g.pieces.entries()) {
            const m = g.sectionKey ? master.get(g.sectionKey) : undefined;
            const kg = kgOf(g.sectionKey, p.lengthMm, p.pcs);
            // absRowNoteKey ties the row to its brief line for later runs (absStorePieces).
            const note = `${GALV_TAG} ${ABS_STOCK_TEXT} | ${absRowNoteKey(g.newMark, p.oldMark)}${g.poKeys.join(' / ')}) | GALV sheet row(s) ${p.rows.join(', ')} – reference only | ${ABS_WEIGHT_NOTE}${p.note ? ` | ${p.note}` : ''} | ${ABS_JOB_TAG}`.slice(0, 500);
            const c = await tx.cutPieceStock.create({ data: { sectionKey: g.sectionKey ?? up(g.section).replace(/\s+/g, ''), sectionLabel: m?.label ?? g.section, grade: m?.grade ?? null, lengthMm: p.lengthMm, pcs: p.pcs, markNo: up(p.oldMark), physicalVerificationPending: true, location: ABS_LOCATION, note, createdByName: by } });
            await log(tx, 'cut_piece_stock', c.id, 'ALL_FIELDS', 'NONE (New Record)', JSON.stringify({ oldMark: p.oldMark, newMark: g.newMark, section: g.section, lengthMm: p.lengthMm, pcs: p.pcs, kg, location: ABS_LOCATION, note }));
            rowOf.set(`${g.key}|${i}`, [{ id: c.id, free: p.pcs }]);
            applied.push({ Step: '1 Store stock', 'PO no.': g.poKeys.join(' / '), Mark: p.oldMark, Result: `cut piece row #${c.id}: ${p.pcs} pcs ${g.section} × ${p.lengthMm} – ${ABS_STOCK_TEXT}` });
          }
      },
      { timeout: 60_000 },
    );
    await raiseRequests(rowOf, applied);
    return { ...report, Applied: applied };
  }

  // ================================================================ LATER RUN: after Puja's decision + still-free pieces
  const oldMarkOf = new Map(stockRows.map((s) => [s.id, s.mark_no ?? '']));
  const reqSheet: Row[] = prior.map((p) => {
    const as = allocs.filter((a) => a.approval_request_id === p.id);
    return {
      Request: `#${p.id}`, 'PO no.': p.order_id ? (poOf.get(p.order_id) ?? `order ${p.order_id}`) : '–', Status: p.status === 'APPROVED' ? `approved by ${p.decided_by_name ?? '–'} ${ymd(p.decided_at) ?? ''}` : p.status === 'PENDING' || p.status === 'APPLYING' ? 'waiting for Puja' : `${p.status.toLowerCase()}${p.remark ? ` – ${p.remark}` : ''}`,
      Lines: as.map((a) => `${markWithEx(a.mark_no, exMarkText([{ oldMark: oldMarkOf.get(a.source_id) ?? '', pcs: a.pcs }]))} ${a.status.toLowerCase()}`).join('; '), Pcs: as.reduce((s, a) => s + a.pcs, 0),
    };
  });
  const items: ApprovedMark[] = [];
  // Stock first (Puja 10-12-2026): allocations whose plan was reduced on Puja's approval (marker not written by this job).
  const { coverStates } = await import('@/modules/production/server/stockPlanReduce');
  const { COVER_DONE: DONE } = await import('@/lib/production/stockPlanReduce');
  const marks = await coverStates('stock_allocations', allocs.filter((a) => a.status === 'APPROVED').map((a) => Number(a.id)));
  // Any marker counts (since 10-12-2026 this job writes no hold note on job lines, so its own notes no longer tell).
  const reduced = (id: number) => marks.get(id)?.field === DONE;
  const byJob = (id: number) => String(marks.get(id)?.text ?? '').startsWith('reduced by the galvanised parts job');
  for (const p of prior.filter((x) => x.status === 'APPROVED' && x.order_id)) {
    const as = allocs.filter((a) => a.approval_request_id === p.id && a.status === 'APPROVED');
    const byMark = new Map<string, typeof as>();
    for (const a of as) byMark.set(markKey(a.mark_no), [...(byMark.get(markKey(a.mark_no)) ?? []), a]);
    const po = poOf.get(p.order_id!) ?? (await q<{ po_number: string }>(`SELECT po_number FROM orders WHERE id = $1`, p.order_id))[0]?.po_number ?? `order ${p.order_id}`;
    for (const list of byMark.values()) {
      const mark = list[0].mark_no;
      const g = ABS_GROUPS.find((x) => markKey(x.newMark) === markKey(mark) && x.poKeys.includes(poNoKey(po)));
      const allocIds = list.map((a) => Number(a.id));
      items.push({ orderId: p.order_id!, po, mark, pcs: list.reduce((s, a) => s + a.pcs, 0), ex: exMarkText(list.map((a) => ({ oldMark: oldMarkOf.get(a.source_id) ?? '', pcs: a.pcs }))), jobs: g?.jobs ?? [], req: p.id, before: p.decided_at ?? new Date(), allocIds, reducedAtApproval: allocIds.every(reduced), reducedNote: allocIds.every(byJob) ? 'in an earlier run of this job' : 'at the approval (stock first)' });
    }
  }
  await afterApproval(items, apply);

  // Rework items: approved → marked approved by the decider; rejected / withdrawn → cancelled.
  const rwSheet: Row[] = [];
  const rwApply: { id: number; field: 'approved_by_name' | 'status'; old: string | null; new: string }[] = [];
  for (const w of rwRows) {
    const p = prior.find((x) => w.description.includes(`request #${x.id}.`));
    const base = { Item: w.item_no, 'PO no.': poOf.get(w.order_id) ?? `order ${w.order_id}`, Mark: w.mark_no, Pcs: w.pieces };
    if (!p) {
      rwSheet.push({ ...base, Old: w.status, New: w.status, Note: 'no request linked – not changed' });
      continue;
    }
    if (p.status === 'APPROVED' && !w.approved_by_name) {
      const by = p.decided_by_name ?? 'Puja';
      rwSheet.push({ ...base, Old: `${w.status}, not approved`, New: `${w.status}, approved by ${by} (request #${p.id})`, Note: 'QC / re-drill / touch-up / marking can start' });
      rwApply.push({ id: w.id, field: 'approved_by_name', old: null, new: by });
    } else if (['REJECTED', 'WITHDRAWN', 'FAILED'].includes(p.status) && w.status === 'OPEN') {
      rwSheet.push({ ...base, Old: 'OPEN', New: 'CANCELLED', Note: `request #${p.id} ${p.status.toLowerCase()} – pieces stay free in store` });
      rwApply.push({ id: w.id, field: 'status', old: w.status, new: 'CANCELLED' });
    } else rwSheet.push({ ...base, Old: w.status, New: w.status, Note: p.status === 'APPROVED' ? `approved by ${w.approved_by_name}` : 'waiting for Puja' });
  }
  if (apply)
    for (const x of rwApply) {
      await prisma.reworkItem.update({ where: { id: x.id }, data: x.field === 'status' ? { status: x.new, updatedAt: new Date() } : { approvedByName: x.new, updatedAt: new Date() } });
      await log(prisma, 'rework_items', x.id, x.field, x.old, `${x.new} (${ABS_JOB_TAG})`);
    }

  // Still-free pieces (e.g. a BOM qty set after the first apply): new allocations + one new request per PO + rework
  // items, for those pieces only (pieces of pending / approved requests are not free; done counts them already).
  const applied: Row[] = [];
  if (apply && store && plan.allocs.length) await raiseRequests(store.rows, applied);
  // New assignment text on the (first) store row of the brief line.
  const newOf = new Map<number, string[]>();
  for (const a of plan.allocs)
    for (const t of a.takes) {
      const first = store?.rows.get(`${a.groupKey}|${t.pieceIdx}`)?.[0];
      if (first) newOf.set(first.id, [...(newOf.get(first.id) ?? []), `${t.pcs} → ${a.poNumber} ${a.newMark} (${apply ? 'requested now' : 'to request'})`]);
    }

  const freeOfRow = new Map<number, number>();
  for (const s of stockRows) freeOfRow.set(Number(s.id), s.active ? Math.max(0, Number(s.pcs) - (heldOfRow.get(Number(s.id)) ?? 0)) : 0);
  const stockSheet: Row[] = stockRows.map((s) => {
    const as = allocs.filter((a) => a.source_id === s.id);
    return {
      'Old mark': s.mark_no, Section: s.section_label ?? s.section_key, 'Length mm': s.length_mm, 'Pcs in store now': s.active ? s.pcs : 0, 'Free before this run': freeOfRow.get(Number(s.id)) ?? 0,
      Assigned: as.map((a) => `${a.pcs} → ${poOf.get(a.order_id) ?? a.order_id} ${a.mark_no} (${a.status.toLowerCase()})`).join('; ') || 'none – free galvanised offcut', 'New assignment (this run)': (newOf.get(Number(s.id)) ?? []).join('; ') || '–', Location: ABS_LOCATION,
    };
  });
  const pending = prior.filter((p) => p.status === 'PENDING' || p.status === 'APPLYING');
  const freeBefore = [...(store?.free.values() ?? [])].reduce((s, n) => s + n, 0);
  const summary: Row[] = [
    { Item: 'Mode', Value: apply ? 'APPLY – after Puja\'s decision + still-free pieces' : 'DRY RUN – nothing written' },
    { Item: 'Requests', Value: prior.map((p) => `#${p.id} ${poOf.get(p.order_id ?? 0) ?? ''} ${p.status.toLowerCase()}`).join('; ') || 'none raised' },
    { Item: 'Approved marks', Value: items.map((i) => `${i.po} ${markWithEx(i.mark, i.ex)} = ${i.pcs}`).join('; ') || 'none yet' },
    { Item: 'Waiting for Puja', Value: pending.length ? `${pending.map((p) => `#${p.id}`).join(', ')} – run again after her decision` : 'none' },
    { Item: 'Free in store before this run', Value: `${freeBefore} pcs (job store rows − pieces of pending / approved requests)` },
    { Item: 'Assigned now (new request, pending Puja)', Value: `${assignedText}${plan.allocs.length ? (apply ? ' – sheet "Applied"' : ' – raised on apply') : ''}` },
    { Item: 'Not assigned – BOM qty not set', Value: notSetText },
    { Item: 'Left free in store', Value: `${freeBefore - assignedPcs} pcs (sheet "Free offcut left")` },
    { Item: 'Cutting jobs / cards', Value: `${jobRows.filter((r) => typeof r['New planned'] === 'number' && r['New planned'] !== r['Old planned']).length} job line(s), ${cardRows.filter((r) => typeof r['New planned'] === 'number' && r['New planned'] !== r['Old planned']).length} card line(s) reduced` },
    { Item: 'Indent lines', Value: `${indentRows.filter((r) => typeof r['New bars'] === 'number' && r['New bars'] !== r['Old bars']).length} Draft line(s) reduced; issued / on a PO = flagged` },
    { Item: 'Hold point 4.1', Value: relRows.map((r) => `${r['PO no.']} ${r.Mark}: ${r.Note}`).join('; ') || '–' },
    { Item: 'Rework / QC items', Value: `${rwApply.filter((x) => x.field === 'approved_by_name').length} marked approved, ${rwApply.filter((x) => x.field === 'status').length} cancelled` },
    { Item: 'Flags', Value: flags.length },
  ];
  return {
    Summary: summary, Requests: reqSheet, 'Store stock (job rows)': stockSheet, 'New assignment (request)': assignSheet, 'Balance per mark': balSheet, 'Free offcut left': leftSheet, 'New requests': newReqSheet, 'New rework - QC items': newRwSheet,
    'Cutting jobs': jobRows, Cards: cardRows, Indent: indentRows, 'Hold point 4.1': relRows, 'Rework - QC items': rwSheet, Flags: flags, ...(apply ? { Applied: applied } : {}),
  };
}
