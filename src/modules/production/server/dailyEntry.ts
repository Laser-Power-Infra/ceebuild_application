import { isAdminRole } from '@/lib/auth/session';
import 'server-only';
import { repeatMessage, repeatSince } from '@/lib/dedupe';
import { assertOutsideClearedForEntry } from '@/modules/outsideJob/server/service';
import { Prisma } from '@prisma/client';
import * as XLSX from 'xlsx';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { isNotFabricated } from '@/lib/bom/checks';
import { clientLabel, projectRef } from '@/lib/orders/clientRef';
import { isOperation, OPERATION_LABELS, OPERATIONS, type Operation } from '@/lib/planning/machines';
import { autoSplit, manualSplit, piecesKg, type Allocation, type MapResult } from '@/lib/planning/autoMap';
import { refId } from '@/lib/planning/partCodes';
import {
  bomCandidates,
  isEntrySource,
  machineDayTotals,
  MANUAL_LABEL,
  markProgress,
  matchManual,
  normMarkNo,
  SOURCE_LABELS,
  unitWeightKg,
  type BomLine,
  type EntrySource,
} from '@/lib/planning/dailyEntry';
import { cuttingGate } from '@/modules/fabdrawings/server/sets';
import { cuttingGateNote } from '@/lib/planning/cuttingGateNote';
import { activeCodesFor } from '@/modules/partcodes/server/partCodes';
import { audit, lockOrder, type Tx } from '@/modules/rm/server/common';
import { SHIFTS } from '../columns';
import { labourLabel, parseLabour } from '@/lib/planning/entryDetails';
import { resolveLabour, stampLabour } from './labour';
import type { DailyList, DailyOptions, DailyOrderOptions, DailyPreview, DailyRow } from '../dailyEntryTypes';
import { planLengths, planLineState, previewAutoEntry, saveAutoEntryIn } from './autoEntry';

// Daily production entry on the phone (Puja 30-11, items 10 + 6). See src/lib/planning/dailyEntry.ts
// for the three bases (PLAN / BOM / MANUAL).

const sql = Prisma.sql;
type Db = Tx | typeof prisma;
const CUT_OPS: readonly string[] = ['CROPPING', 'SHEARING'];
const day = (d: Date) => d.toISOString().slice(0, 10);
const n = (d: Prisma.Decimal | null | undefined) => (d === null || d === undefined ? null : d.toNumber());

async function orderHead(db: Db, orderId: number) {
  const o = await db.order.findUnique({
    where: { id: orderId },
    select: { id: true, poNumber: true, client: true, project: true, endClient: true, scheme: true, poDate: true, state: true, deliveryDue: true, cancelStatus: true, docket: { select: { partyName: true, state: true, deliveryState: true } } },
  });
  if (!o) throw new UserError('Order not found.');
  if (o.cancelStatus) throw new UserError(`PO ${o.poNumber} is cancelled.`);
  const state = o.state ?? o.docket?.deliveryState ?? o.docket?.state ?? null;
  const client = o.client || o.docket?.partyName || null;
  return {
    orderId: o.id,
    poNumber: o.poNumber,
    client: client ? clientLabel({ client, state, project: o.project, endClient: o.endClient, scheme: o.scheme, poDate: o.poDate }) : null,
    projectRef: projectRef({ project: o.project, endClient: o.endClient, scheme: o.scheme, poDate: o.poDate }),
    state,
    deliveryDue: o.deliveryDue ? day(o.deliveryDue) : null,
  };
}

/** Lines of the order's current BOM (latest upload), bought-outs marked. Empty = BOM not loaded. */
export async function bomLines(db: Db, orderId: number): Promise<{ uploadId: number | null; status: string | null; lines: BomLine[] }> {
  const up = await db.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { id: true, status: true } });
  if (!up) return { uploadId: null, status: null, lines: [] };
  const rows = await db.bomPiece.findMany({ where: { uploadId: up.id, scopeRemoved: false, clientSupply: false }, orderBy: { rowNo: 'asc' } });
  return {
    uploadId: up.id,
    status: up.status,
    lines: rows
      .filter((r) => r.markNo?.trim())
      .map((r) => {
        const raw = (r.raw ?? null) as Record<string, unknown> | null;
        const dwg = raw?.Drawing ?? raw?.drawing ?? raw?.['Drawing no'];
        return {
          id: r.id,
          markNo: r.markNo!.trim(),
          description: r.description,
          sectionKey: r.sectionKey,
          section: r.section,
          lengthMm: r.lengthMm,
          qty: n(r.totalQty) ?? 0,
          kgPerM: n(r.kgPerM),
          unitWtKg: n(r.unitWtKg),
          drawingNo: typeof dwg === 'string' && dwg.trim() ? dwg.trim() : null,
          boughtOut: isNotFabricated(raw),
        };
      }),
  };
}

/** Pieces entered per mark for an operation (production_entries of the order). */
async function doneByMark(db: Db, orderId: number, op: string) {
  const rows = await db.$queryRaw<{ mark: string; pieces: number }[]>(sql`SELECT upper(btrim(mark_no)) AS mark, coalesce(sum(pieces), 0)::int AS pieces
    FROM production_entries WHERE order_id = ${orderId} AND operation = ${op} GROUP BY 1`);
  return new Map(rows.map((r) => [normMarkNo(r.mark), r.pieces]));
}

async function kgPerMOf(db: Db, sectionKey: string | null, fallback: number | null) {
  if (!sectionKey) return { kgPerM: fallback, label: null as string | null };
  const s = await db.sectionMaster.findUnique({ where: { sectionKey }, select: { kgPerM: true, label: true } });
  return { kgPerM: s ? s.kgPerM.toNumber() : fallback, label: s?.label ?? null };
}

/** Unmapped manual entries (all orders, or one), for the screen and the Control Tower. */
export async function unmappedCount(orderId?: number | null) {
  return prisma.dailyProductionEntry.count({ where: { status: 'MANUAL', ...(orderId ? { orderId } : {}) } });
}

/** Machines, open orders (BOM / plan first) and the unmapped count. */
export async function dailyOptions(): Promise<DailyOptions> {
  const [machines, orders, flags, unmapped] = await Promise.all([
    prisma.machine.findMany({ where: { active: true }, orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }], select: { id: true, code: true, name: true, operation: true } }),
    prisma.order.findMany({
      where: { cancelStatus: null },
      select: { id: true, poNumber: true, client: true, project: true, endClient: true, scheme: true, poDate: true, state: true, docket: { select: { partyName: true, state: true, deliveryState: true } } },
      orderBy: { id: 'asc' },
    }),
    prisma.$queryRaw<{ id: number; bom: boolean; plan: boolean; manual: number }[]>(sql`SELECT o.id,
        EXISTS (SELECT 1 FROM bom_uploads u WHERE u.order_id = o.id) AS bom,
        EXISTS (SELECT 1 FROM production_jobs j WHERE j.order_id = o.id AND j.source_type IN ('STOCK', 'RECEIPT')) AS plan,
        (SELECT count(*)::int FROM daily_production_entries d WHERE d.order_id = o.id AND d.status = 'MANUAL') AS manual
      FROM orders o WHERE o.cancel_status IS NULL`),
    unmappedCount(),
  ]);
  const f = new Map(flags.map((x) => [x.id, x]));
  return {
    machines: machines.filter((m) => isOperation(m.operation)).map((m) => ({ id: m.id, code: m.code, name: m.name, operation: m.operation as Operation, opLabel: OPERATION_LABELS[m.operation as Operation] })),
    operations: OPERATIONS.map((o) => ({ value: o, label: OPERATION_LABELS[o] })),
    orders: orders
      .map((o) => {
        const state = o.state ?? o.docket?.deliveryState ?? o.docket?.state ?? null;
        const x = f.get(o.id);
        return {
          id: o.id,
          poNumber: o.poNumber,
          client: clientLabel({ client: o.client || o.docket?.partyName, state, project: o.project, endClient: o.endClient, scheme: o.scheme, poDate: o.poDate }),
          state,
          hasBom: !!x?.bom,
          hasPlan: !!x?.plan,
          unmapped: x?.manual ?? 0,
        };
      })
      .sort((a, b) => Number(b.hasPlan) - Number(a.hasPlan) || Number(b.hasBom) - Number(a.hasBom) || a.id - b.id),
    unmapped,
  };
}

/** Sections / cut lengths of the order (BOM + cutting plan), marks per length and store stock lines. */
export async function orderOptions(orderId: number): Promise<DailyOrderOptions> {
  const head = await orderHead(prisma, orderId);
  const [bom, plan, unmapped] = await Promise.all([bomLines(prisma, orderId), planLengths(orderId), unmappedCount(orderId)]);
  const fab = bom.lines.filter((l) => !l.boughtOut && l.sectionKey && l.lengthMm);
  const keys = [...new Set([...fab.map((l) => l.sectionKey!), ...[...plan.keys()].map((k) => k.split('|')[0])])];
  const [masters, stock] = await Promise.all([
    prisma.sectionMaster.findMany({ where: { sectionKey: { in: keys } }, select: { sectionKey: true, label: true } }),
    prisma.rmStoreStock.findMany({ where: { active: true, qty: { gt: 0 }, sectionKey: { in: keys }, id: { notIn: await (await import('@/modules/satya/server/assign')).heldStockIds() } }, orderBy: [{ sectionKey: 'asc' }, { lengthMm: 'desc' }] }),
  ]);
  const label = new Map(masters.map((m) => [m.sectionKey, m.label]));
  const sections = keys
    .map((k) => {
      const lens = new Map<number, { lengthMm: number; marks: string[]; bomQty: number; planPending: number }>();
      for (const l of fab.filter((x) => x.sectionKey === k)) {
        const e = lens.get(l.lengthMm!) ?? { lengthMm: l.lengthMm!, marks: [], bomQty: 0, planPending: 0 };
        e.marks.push(l.markNo);
        e.bomQty += Math.floor(l.qty);
        lens.set(l.lengthMm!, e);
      }
      for (const [pk, pend] of plan) {
        const [s, len] = pk.split('|');
        if (s !== k) continue;
        const e = lens.get(Number(len)) ?? { lengthMm: Number(len), marks: [], bomQty: 0, planPending: 0 };
        e.planPending += pend;
        lens.set(Number(len), e);
      }
      return { sectionKey: k, label: label.get(k) ?? fab.find((l) => l.sectionKey === k)?.section ?? k, lengths: [...lens.values()].sort((a, b) => b.lengthMm - a.lengthMm) };
    })
    .sort((a, b) => a.label.localeCompare(b.label));
  const { indentLabeller } = await import('@/modules/orders/server/indentLabel');
  const lbl = await indentLabeller();
  return {
    order: head,
    hasBom: bom.lines.length > 0,
    bomStatus: bom.status,
    boughtOutLines: bom.lines.filter((l) => l.boughtOut).length,
    sections,
    stock: stock
      .filter((s) => !s.reservedIndentNo || s.reservedIndentNo.startsWith(`IND-${orderId}-`))
      .map((s) => ({ id: s.id, sectionKey: s.sectionKey, reserved: !!s.reservedIndentNo, label: `${s.section} ${s.lengthMm} mm × ${s.qty}${s.kind === 'OFFCUT' ? ' (offcut)' : ''}${s.reservedIndentNo ? ` – reserved ${lbl(s.reservedIndentNo)}` : ''}${s.notToCut ? ' – NOT TO BE CUT' : ''}` })),
    unmapped,
  };
}

interface Parsed {
  orderId: number;
  machine: { id: number; code: string };
  operation: Operation;
  date: string;
  shift: string;
  sectionKey: string | null;
  lengthMm: number;
  pieces: number;
  source: EntrySource;
  stockId: number | null;
  manualMarkNo: string | null;
}

async function parse(db: Db, i: Record<string, unknown>): Promise<Parsed> {
  const orderId = Number(i.orderId);
  if (!Number.isSafeInteger(orderId) || orderId <= 0) throw new UserError('Choose the PO / order.');
  const machineId = Number(i.machineId);
  if (!Number.isSafeInteger(machineId) || machineId <= 0) throw new UserError('Choose the machine.');
  const m = await db.machine.findUnique({ where: { id: machineId } });
  if (!m || !m.active) throw new UserError('Machine not found or inactive.');
  const op = String(i.operation || m.operation).toUpperCase();
  if (!isOperation(op)) throw new UserError(`Unknown operation ${op}.`);
  const date = String(i.date ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) throw new UserError('Date is required.');
  if (new Date(`${date}T00:00:00Z`).getTime() > Date.now() + 36 * 3600_000) throw new UserError('Production date cannot be in the future.');
  const shift = String(i.shift ?? 'A').toUpperCase();
  if (!(SHIFTS as readonly string[]).includes(shift)) throw new UserError('Shift must be A, B or C.');
  const lengthMm = Number(String(i.lengthMm ?? '').trim());
  if (!Number.isInteger(lengthMm) || lengthMm <= 0 || lengthMm > 20000) throw new UserError('Cut length must be a whole number of mm.');
  const pieces = Number(String(i.pieces ?? '').trim());
  if (!Number.isInteger(pieces) || pieces <= 0 || pieces > 100000) throw new UserError('Pieces must be a whole number above 0.');
  const source = String(i.source ?? 'NEW_BAR').toUpperCase();
  if (!isEntrySource(source)) throw new UserError('Source must be old stock line or new material bar.');
  const stockId = source === 'OLD_STOCK' && Number(i.stockId) > 0 ? Number(i.stockId) : null;
  const sectionKey = String(i.sectionKey ?? '').trim() || null;
  const manualMarkNo = normMarkNo(i.manualMarkNo) || null;
  return { orderId, machine: { id: m.id, code: m.code }, operation: op, date, shift, sectionKey, lengthMm, pieces, source, stockId, manualMarkNo };
}

type Basis = { kind: 'PLAN' } | { kind: 'BOM'; lines: BomLine[]; planHold: string[] } | { kind: 'MANUAL' };

async function basisOf(db: Db, p: Parsed): Promise<Basis> {
  const bom = await bomLines(db, p.orderId);
  if (!bom.lines.length) {
    if (!p.manualMarkNo) throw new UserError(`The BOM of this order is not loaded yet: type the mark no. (entry is saved as "${MANUAL_LABEL}").`);
    return { kind: 'MANUAL' };
  }
  if (!p.sectionKey) throw new UserError('Choose the section.');
  const plan = await planLineState(db, p.orderId, p.sectionKey, p.lengthMm, p.operation);
  if (plan.state === 'OPEN') return { kind: 'PLAN' };
  const lines = bom.lines.filter((l) => !l.boughtOut && l.sectionKey === p.sectionKey && l.lengthMm === p.lengthMm);
  if (!lines.length) throw new UserError(`Not in the BOM / cutting plan: no mark of ${p.sectionKey} at ${p.lengthMm} mm on this order. No unplanned cutting.`);
  // Plan lines on hold (e.g. drawing detail missing): the work done on the floor is still recorded
  // against the BOM marks (shown with the hold); the job card is not booked until the hold clears.
  return { kind: 'BOM', lines, planHold: plan.holds };
}

async function bomSplit(db: Db, p: Parsed, lines: BomLine[], split: unknown): Promise<{ r: MapResult; head: Awaited<ReturnType<typeof orderHead>> }> {
  const head = await orderHead(db, p.orderId);
  const cands = bomCandidates(lines, p.sectionKey!, p.lengthMm, await doneByMark(db, p.orderId, p.operation), head);
  if (!Array.isArray(split)) return { r: autoSplit(cands, p.pieces), head };
  const chosen: Allocation[] = split.map((s) => ({ jobLineId: Number((s as Allocation).jobLineId), pieces: Number((s as Allocation).pieces) }));
  try {
    return { r: manualSplit(cands, p.pieces, chosen), head };
  } catch (e) {
    throw new UserError((e as Error).message);
  }
}

/** Part code, unit weight and BOM line of each split line (for the auto-filled details). */
async function enrich(orderId: number, lengthMm: number, kgPerM: number | null, lines: BomLine[], split: { markNo: string; pieces: number; pending: number }[]) {
  const codes = await activeCodesFor([orderId]);
  return split.map((s) => {
    const bl = lines.find((l) => normMarkNo(l.markNo) === normMarkNo(s.markNo) && l.lengthMm === lengthMm) ?? lines.find((l) => normMarkNo(l.markNo) === normMarkNo(s.markNo));
    const uw = unitWeightKg(lengthMm, bl?.kgPerM ?? kgPerM, bl?.lengthMm === lengthMm ? bl?.unitWtKg ?? null : null);
    return {
      partCode: codes.get(refId(orderId, s.markNo, lengthMm))?.code ?? null,
      bomLine: bl ? `${bl.markNo} – ${bl.description ?? bl.section ?? ''}`.slice(0, 200) : null,
      bomDrawing: bl?.drawingNo ?? null,
      unitWtKg: uw,
      balanceAfter: Math.max(0, s.pending - s.pieces),
    };
  });
}

/** What will be saved: the split (PLAN / BOM) or the manual entry. */
export async function previewDaily(i: Record<string, unknown>): Promise<DailyPreview> {
  const p = await parse(prisma, i);
  const basis = await basisOf(prisma, p);
  const head = await orderHead(prisma, p.orderId);
  if (basis.kind === 'MANUAL') {
    return { basis: 'MANUAL', order: head, machineCode: p.machine.code, operation: p.operation, sectionLabel: p.sectionKey ?? '–', kgPerM: null, split: [], allocated: 0, excess: 0, edited: false, totalKg: null, cuttingHeld: [], manualMarkNo: p.manualMarkNo, planHold: [] };
  }
  const bom = await bomLines(prisma, p.orderId);
  if (basis.kind === 'PLAN') {
    const pre = await previewAutoEntry({ ...i, orderId: p.orderId, operation: p.operation });
    const extra = await enrich(p.orderId, p.lengthMm, pre.kgPerM, bom.lines, pre.split);
    return { basis: 'PLAN', order: head, ...pre, operation: p.operation, split: pre.split.map((s, k) => ({ ...s, ...extra[k] })), manualMarkNo: null, planHold: [] };
  }
  const { r } = await bomSplit(prisma, p, basis.lines, i.split);
  const { kgPerM, label } = await kgPerMOf(prisma, p.sectionKey, basis.lines[0]?.kgPerM ?? null);
  const gates: string[] = [];
  if (CUT_OPS.includes(p.operation)) {
    const g = await cuttingGate(p.orderId);
    if (!g.ok) gates.push(`PO ${head.poNumber}: ${g.reason}`);
  }
  const extra = await enrich(p.orderId, p.lengthMm, kgPerM, bom.lines, r.split);
  return {
    basis: 'BOM',
    order: head,
    machineCode: p.machine.code,
    operation: p.operation,
    sectionLabel: label ?? basis.lines[0]?.section ?? p.sectionKey ?? '',
    kgPerM,
    split: r.split.map((s, k) => ({ ...s, wtKg: piecesKg(s.pieces, p.lengthMm, kgPerM), ...extra[k] })),
    allocated: r.allocated,
    excess: r.excess,
    edited: r.edited,
    totalKg: piecesKg(p.pieces, p.lengthMm, kgPerM),
    cuttingHeld: gates,
    manualMarkNo: null,
    planHold: basis.planHold,
  };
}

/** production_log + production_entries for a BOM-basis split (no plan line to book). */
async function writeBomSplit(tx: Tx, p: Parsed, r: MapResult, user: AuthUser, extra: { operatorName: string | null; remarks: string | null; note: string }) {
  const { kgPerM, label } = await kgPerMOf(tx, p.sectionKey, null);
  const entryDate = new Date(`${p.date}T00:00:00Z`);
  const log = await tx.productionLog.create({
    data: {
      entryDate,
      shift: p.shift,
      machineId: p.machine.id,
      operation: p.operation,
      sectionKey: p.sectionKey!,
      sectionLabel: label ?? p.sectionKey,
      lengthMm: p.lengthMm,
      pieces: p.pieces,
      allocated: r.allocated,
      excess: r.excess,
      splitEdited: r.edited,
      operatorName: extra.operatorName,
      remarks: [extra.note, extra.remarks].filter(Boolean).join(' · ').slice(0, 1000) || null,
      createdById: user.id,
      createdByName: user.name,
    },
  });
  const used = r.split.filter((s) => s.pieces > 0);
  await audit(tx, user, 'production_logs', log.id, 'CREATED (BOM basis)', null, { machine: p.machine.code, operation: p.operation, section: p.sectionKey, lengthMm: p.lengthMm, pieces: p.pieces, split: used.map((s) => `${s.markNo}:${s.pieces}`), excess: r.excess });
  for (const s of used) {
    const e = await tx.productionEntry.create({
      data: {
        orderId: p.orderId,
        entryDate,
        shift: p.shift,
        machineId: p.machine.id,
        operation: p.operation,
        markNo: normMarkNo(s.markNo),
        pieces: s.pieces,
        operatorName: extra.operatorName,
        remarks: [extra.note, extra.remarks].filter(Boolean).join(' · ').slice(0, 1000) || null,
        createdById: user.id,
        createdByName: user.name,
        logId: log.id,
        sectionKey: p.sectionKey,
        lengthMm: p.lengthMm,
        autoMapped: true,
      },
    });
    await audit(tx, user, 'production_entries', e.id, 'CREATED (auto-mapped, BOM)', null, { log: log.id, mark: s.markNo, pieces: s.pieces, wtKg: piecesKg(s.pieces, p.lengthMm, kgPerM) });
  }
  return { logId: log.id, marks: used.map((s) => `${s.markNo} × ${s.pieces}`) };
}

/** Save the entry (photo already stored in S3 by the action). */
export async function saveDaily(i: Record<string, unknown>, photo: { key: string | null; name: string } | null, user: AuthUser) {
  const operatorName = String(i.operatorName ?? '').trim().slice(0, 100) || null;
  const remarks = String(i.remarks ?? '').trim().slice(0, 1000) || null;
  // In-house / contractor labour (user 05-12-2026), stamped on the log and its production_entries rows.
  const labour = await resolveLabour(parseLabour(i));
  return prisma.$transaction(
    async (tx) => {
      const p = await parse(tx, i);
      await lockOrder(tx, p.orderId);
      // No duplicate entry (05-12-2026): the same daily entry by the same person just saved = double tap / re-submit.
      if (i.confirmRepeat !== true) {
        const rep = await tx.dailyProductionEntry.findFirst({ where: { entryDate: new Date(`${p.date}T00:00:00Z`), shift: p.shift, machineId: p.machine.id, operation: p.operation, orderId: p.orderId, sectionKey: p.sectionKey, lengthMm: p.lengthMm, pieces: p.pieces, createdById: user.id, createdAt: { gte: repeatSince() } }, select: { id: true } });
        if (rep) throw new UserError(repeatMessage('production entry', rep.id));
      }
      const basis = await basisOf(tx, p);
      if (p.stockId) {
        const st = await tx.rmStoreStock.findUnique({ where: { id: p.stockId }, select: { id: true, notToCut: true, reservedIndentNo: true } });
        if (!st) throw new UserError('Store stock line not found.');
        if (st.notToCut) throw new UserError(`Stock line #${st.id} is "Not to be cut": ${st.notToCut}`);
        if (st.reservedIndentNo && !st.reservedIndentNo.startsWith(`IND-${p.orderId}-`)) throw new UserError(`Stock line #${st.id} is reserved for ${st.reservedIndentNo}.`);
      }
      let logId: number | null = null;
      let allocated = 0;
      let excess = 0;
      let marks: string[] = [];
      let gateNote: string | null = null;
      if (basis.kind === 'PLAN') {
        const r = await saveAutoEntryIn(tx, { ...i, orderId: p.orderId, operation: p.operation, operatorName, remarks }, user);
        logId = r.logId;
        allocated = r.allocated;
        excess = r.excess;
        marks = r.marks;
      } else if (basis.kind === 'BOM') {
        const { r } = await bomSplit(tx, p, basis.lines, i.split);
        if (r.excess > 0 && i.confirmExcess !== true) throw new UserError(`${r.excess} piece(s) are beyond the BOM balance ("Excess – not required"). Check the split, then confirm.`);
        if (CUT_OPS.includes(p.operation)) {
          const g = await cuttingGate(p.orderId);
          if (!g.ok) gateNote = cuttingGateNote([g.reason ?? ''], String(i.overrideReason ?? '')); // never a block (Puja 25-12-2026)
        }
        const w = await writeBomSplit(tx, p, r, user, { operatorName, remarks, note: basis.planHold.length ? `Daily entry (BOM basis; plan lines on hold: ${basis.planHold.slice(0, 3).join('; ')})` : 'Daily entry (BOM basis, no cutting-plan line)' });
        logId = w.logId;
        marks = w.marks;
        allocated = r.allocated;
        excess = r.excess;
      }
      if (logId) await stampLabour(tx, logId, labour);
      if (logId && gateNote) await tx.editLog.create({ data: { tableName: 'production_logs', recordId: logId, fieldName: 'CUTTING_GATE_NOTE', oldValue: null, newValue: gateNote, ...auditUser(user) } });
      // Outside job work (threading at G.M. Dalui): stages after cutting take only pieces back and
      // checked – same block as the card-based Production Entry (checkNextStage), per order + mark.
      if (logId) {
        const booked = await tx.productionEntry.findMany({ where: { logId }, select: { orderId: true, operation: true, markNo: true, pieces: true } });
        const groups = new Map<string, { orderId: number; operation: string; marks: Map<string, number> }>();
        for (const b of booked) {
          const k = `${b.orderId}|${b.operation}`;
          const g = groups.get(k) ?? { orderId: b.orderId, operation: b.operation, marks: new Map<string, number>() };
          const m = b.markNo.trim().toUpperCase();
          g.marks.set(m, (g.marks.get(m) ?? 0) + b.pieces);
          groups.set(k, g);
        }
        for (const g of groups.values()) await assertOutsideClearedForEntry(tx, g.orderId, g.operation, g.marks, logId);
      } else if (basis.kind === 'MANUAL' && p.manualMarkNo) {
        await assertOutsideClearedForEntry(tx, p.orderId, p.operation, new Map([[p.manualMarkNo.trim().toUpperCase(), p.pieces]]));
      }
      const { label } = await kgPerMOf(tx, p.sectionKey, null);
      const row = await tx.dailyProductionEntry.create({
        data: {
          entryDate: new Date(`${p.date}T00:00:00Z`),
          shift: p.shift,
          machineId: p.machine.id,
          operation: p.operation,
          orderId: p.orderId,
          sectionKey: p.sectionKey,
          sectionLabel: label ?? p.sectionKey,
          lengthMm: p.lengthMm,
          pieces: p.pieces,
          source: p.source,
          stockId: p.stockId,
          operatorName,
          labourBy: labour.labourBy,
          contractorPartyId: labour.contractorPartyId,
          remarks,
          photoKey: photo?.key ?? null,
          photoName: photo?.name ?? null,
          status: basis.kind === 'MANUAL' ? 'MANUAL' : 'MAPPED',
          basis: basis.kind,
          manualMarkNo: basis.kind === 'MANUAL' ? p.manualMarkNo : null,
          logId,
          allocated,
          excess,
          mappedAt: basis.kind === 'MANUAL' ? null : new Date(),
          mappedByName: basis.kind === 'MANUAL' ? null : 'auto (entry)',
          createdById: user.id,
          createdByName: user.name,
        },
      });
      await audit(tx, user, 'daily_production_entries', row.id, 'ALL_FIELDS', 'NONE (New Record)', {
        order: p.orderId,
        machine: p.machine.code,
        operation: p.operation,
        section: p.sectionKey,
        lengthMm: p.lengthMm,
        pieces: p.pieces,
        source: p.source,
        stockId: p.stockId,
        basis: basis.kind,
        manualMarkNo: row.manualMarkNo,
        logId,
        labour: labour.labourBy,
        contractor: labour.contractorPartyId,
        photo: photo?.key ?? null,
      });
      return { id: row.id, basis: basis.kind, marks, allocated, excess, status: row.status };
    },
    { timeout: 60_000, maxWait: 10_000 },
  );
}

/**
 * Map the order's "Manual – to be mapped" entries to its BOM (after a BOM upload, or "Map now").
 * Each entry goes to the BOM line of its mark + length (production_log + production_entries);
 * entries that do not match stay manual with the reason. Never throws for a single entry.
 */
export async function mapManualEntries(orderId: number, user: AuthUser) {
  const pending = await prisma.dailyProductionEntry.findMany({ where: { orderId, status: 'MANUAL' }, orderBy: { id: 'asc' } });
  if (!pending.length) return { mapped: 0, left: 0, notes: [] as string[] };
  const bom = await bomLines(prisma, orderId);
  if (!bom.lines.length) return { mapped: 0, left: pending.length, notes: ['The BOM of this order is not loaded yet.'] };
  let mapped = 0;
  const notes: string[] = [];
  for (const d of pending) {
    const m = matchManual(d.manualMarkNo ?? '', d.lengthMm, bom.lines);
    if (!m.line || !m.line.sectionKey) {
      const note = m.line ? `Mark ${m.line.markNo} has no section in the BOM.` : m.note;
      notes.push(`#${d.id}: ${note}`);
      if (note !== d.mapNote) await prisma.dailyProductionEntry.update({ where: { id: d.id }, data: { mapNote: note.slice(0, 500) } });
      continue;
    }
    const line = m.line;
    await prisma.$transaction(
      async (tx) => {
        await lockOrder(tx, orderId);
        const cur = await tx.dailyProductionEntry.findUnique({ where: { id: d.id } });
        if (!cur || cur.status !== 'MANUAL') return;
        const p: Parsed = {
          orderId,
          machine: { id: d.machineId, code: (await tx.machine.findUnique({ where: { id: d.machineId }, select: { code: true } }))?.code ?? String(d.machineId) },
          operation: d.operation as Operation,
          date: day(d.entryDate),
          shift: d.shift,
          sectionKey: line.sectionKey,
          lengthMm: d.lengthMm,
          pieces: d.pieces,
          source: d.source as EntrySource,
          stockId: d.stockId,
          manualMarkNo: d.manualMarkNo,
        };
        // All pieces go to the matched mark (Satya typed it); beyond its balance is recorded as excess.
        const done = (await doneByMark(tx, orderId, d.operation)).get(normMarkNo(line.markNo)) ?? 0;
        const bal = Math.max(0, Math.floor(line.qty) - done);
        const take = Math.min(bal, d.pieces);
        const r: MapResult = { split: [{ ...bomCandidates([line], line.sectionKey!, d.lengthMm, new Map(), { orderId, poNumber: '', client: null, projectRef: null, state: null, deliveryDue: null })[0], pending: bal, pieces: take }], allocated: take, excess: d.pieces - take, edited: false };
        const w = await writeBomSplit(tx, p, r, user, { operatorName: d.operatorName, remarks: d.remarks, note: `Mapped from manual daily entry #${d.id} (typed ${d.manualMarkNo})` });
        await stampLabour(tx, w.logId, { labourBy: cur.labourBy, contractorPartyId: cur.contractorPartyId });
        await tx.dailyProductionEntry.update({ where: { id: d.id }, data: { status: 'MAPPED', basis: 'BOM', sectionKey: line.sectionKey, sectionLabel: line.section, logId: w.logId, allocated: take, excess: d.pieces - take, mappedAt: new Date(), mappedByName: user.name, mapNote: `${m.note}${d.pieces > take ? ` ${d.pieces - take} piece(s) beyond the BOM balance.` : ''}`.slice(0, 500) } });
        await audit(tx, user, 'daily_production_entries', d.id, 'status', 'MANUAL', `MAPPED → ${line.markNo} (${line.sectionKey} ${d.lengthMm} mm) ×${take}${d.pieces > take ? `, excess ${d.pieces - take}` : ''}, log #${w.logId}`);
        mapped++;
      },
      { timeout: 30_000, maxWait: 10_000 },
    );
  }
  return { mapped, left: pending.length - mapped, notes };
}

/** After a BOM is loaded: map the order's manual entries (errors are logged, never fail the upload). */
export async function mapAfterBomUpload(orderId: number, user: AuthUser) {
  try {
    const r = await mapManualEntries(orderId, user);
    if (r.mapped || r.left) console.info(`[daily entry] order ${orderId}: ${r.mapped} manual entr(ies) mapped, ${r.left} left`);
    return r;
  } catch (e) {
    console.error('[daily entry] mapping after BOM upload failed', e);
    return null;
  }
}

export interface DailyFilters {
  from: string;
  to: string;
  machineId: number | null;
  orderId: number | null;
}

export function cleanFilters(v: Record<string, unknown>): DailyFilters {
  const d = (x: unknown, dflt: string) => (typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) ? x : dflt);
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  const from = d(v.from, today);
  const to = d(v.to, from);
  return { from, to: to < from ? from : to, machineId: Number(v.machineId) > 0 ? Number(v.machineId) : null, orderId: Number(v.orderId) > 0 ? Number(v.orderId) : null };
}

/** Entries of the period (filters), totals per machine per day, done vs pending per mark of the order. */
export async function listDaily(f: DailyFilters): Promise<DailyList> {
  const rows = await prisma.$queryRaw<(Omit<DailyRow, 'marks' | 'wtKg' | 'labour'> & { kgPerM: number | null; bomUnitWt: number | null; labourBy: string | null; contractor: string | null })[]>(sql`
    SELECT d.id, to_char(d.entry_date, 'YYYY-MM-DD') AS date, d.shift, m.code AS "machineCode", d.operation, d.order_id AS "orderId",
      o.po_number AS "poNumber", d.section_key AS "sectionKey", coalesce(d.section_label, d.section_key) AS "sectionLabel", d.length_mm AS "lengthMm",
      d.pieces, d.source, d.stock_id AS "stockId", d.operator_name AS "operatorName", d.labour_by AS "labourBy", cp.name AS contractor, d.remarks, d.photo_key AS "photoKey", d.status, d.basis,
      d.manual_mark_no AS "manualMarkNo", d.log_id AS "logId", d.allocated, d.excess, d.map_note AS "mapNote", d.created_by_name AS "createdByName",
      coalesce(sm.kg_per_m, (SELECT max(p.kg_per_m) FROM bom_pieces p WHERE p.upload_id = (SELECT max(u.id) FROM bom_uploads u WHERE u.order_id = d.order_id)
        AND p.section_key = d.section_key))::float AS "kgPerM",
      (SELECT max(p.unit_wt_kg)::float FROM bom_pieces p WHERE p.upload_id = (SELECT max(u.id) FROM bom_uploads u WHERE u.order_id = d.order_id)
        AND upper(btrim(p.mark_no)) = upper(btrim(d.manual_mark_no)) AND p.length_mm = d.length_mm) AS "bomUnitWt"
    FROM daily_production_entries d JOIN machines m ON m.id = d.machine_id JOIN orders o ON o.id = d.order_id
      LEFT JOIN section_master sm ON sm.section_key = d.section_key
      LEFT JOIN party_master cp ON cp.id = d.contractor_party_id
    WHERE d.entry_date BETWEEN ${f.from}::date AND ${f.to}::date
      ${f.machineId ? sql`AND d.machine_id = ${f.machineId}` : sql``}
      ${f.orderId ? sql`AND d.order_id = ${f.orderId}` : sql``}
    ORDER BY d.entry_date DESC, d.id DESC LIMIT 2000`);
  const logIds = rows.map((r) => r.logId).filter((x): x is number => !!x);
  const ents = logIds.length ? await prisma.productionEntry.findMany({ where: { logId: { in: logIds } }, select: { logId: true, markNo: true, pieces: true } }) : [];
  const out: DailyRow[] = rows.map(({ kgPerM, bomUnitWt, labourBy, contractor, ...r }) => {
    const uw = unitWeightKg(r.lengthMm, kgPerM, bomUnitWt);
    return {
      ...r,
      labour: labourLabel(labourBy, contractor),
      wtKg: uw === null ? null : Math.round(uw * r.pieces * 1000) / 1000,
      marks: r.status === 'MANUAL' ? `${r.manualMarkNo ?? '?'} (${MANUAL_LABEL})` : ents.filter((e) => e.logId === r.logId).map((e) => `${e.markNo} × ${e.pieces}`).join(', ') || '–',
    };
  });
  let progress: DailyList['progress'] = null;
  if (f.orderId) {
    const bom = await bomLines(prisma, f.orderId);
    const cut = await prisma.$queryRaw<{ mark: string; pieces: number }[]>(sql`SELECT upper(btrim(mark_no)) AS mark, coalesce(sum(pieces), 0)::int AS pieces
      FROM production_entries WHERE order_id = ${f.orderId} AND operation IN ('CROPPING', 'SHEARING') GROUP BY 1`);
    const man = await prisma.$queryRaw<{ mark: string; pieces: number }[]>(sql`SELECT upper(btrim(manual_mark_no)) AS mark, coalesce(sum(pieces), 0)::int AS pieces
      FROM daily_production_entries WHERE order_id = ${f.orderId} AND status = 'MANUAL' GROUP BY 1`);
    const rowsP = markProgress(bom.lines, new Map(cut.map((c) => [normMarkNo(c.mark), c.pieces])), new Map(man.map((c) => [normMarkNo(c.mark), c.pieces])));
    const bomMarks = new Set(rowsP.map((r) => normMarkNo(r.markNo)));
    for (const mm of man) if (!bomMarks.has(normMarkNo(mm.mark))) rowsP.push({ markNo: mm.mark, sectionKey: null, lengthMm: null, required: 0, done: 0, pending: 0, manual: mm.pieces });
    progress = rowsP;
  }
  return {
    filters: f,
    rows: out,
    totals: machineDayTotals(out.map((r) => ({ date: r.date, machineCode: r.machineCode, pieces: r.pieces, kg: r.wtKg }))),
    progress,
    unmapped: await unmappedCount(f.orderId),
  };
}

/** Excel of the list: entries, totals per machine per day, done vs pending per mark. */
export async function dailyWorkbook(f: DailyFilters): Promise<Buffer> {
  const l = await listDaily(f);
  const wb = XLSX.utils.book_new();
  const head = ['Date', 'Shift', 'Machine', 'Operation', 'PO', 'Section', 'Cut length mm', 'Pieces', 'Wt kg', 'Source', 'Stock line', 'Marks (split)', 'Status', 'Production done by', 'Operator', 'Remarks', 'Entered by'];
  const aoa = [head, ...l.rows.map((r) => [r.date, r.shift, r.machineCode, OPERATION_LABELS[r.operation as Operation] ?? r.operation, r.poNumber, r.sectionLabel ?? '', r.lengthMm, r.pieces, r.wtKg ?? '', SOURCE_LABELS[r.source as EntrySource] ?? r.source, r.stockId ? `#${r.stockId}` : '', r.marks, r.status === 'MANUAL' ? MANUAL_LABEL : 'Mapped', r.labour, r.operatorName ?? '', r.remarks ?? '', r.createdByName ?? ''])];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Entries');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Date', 'Machine', 'Entries', 'Pieces', 'MT', 'Weight incomplete'], ...l.totals.map((t) => [t.date, t.machineCode, t.entries, t.pieces, t.mt, t.kgMissing ? 'yes' : ''])]), 'Per machine per day');
  if (l.progress) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Mark', 'Section', 'Length mm', 'BOM qty', 'Cut done', 'Pending', 'Manual (to be mapped)'], ...l.progress.map((p) => [p.markNo, p.sectionKey ?? '', p.lengthMm ?? '', p.required, p.done, p.pending, p.manual])]), 'Done vs pending');
  }
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx', compression: true }) as Buffer;
}
