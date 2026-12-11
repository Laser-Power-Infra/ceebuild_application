import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { isNotFabricated } from '@/lib/bom/checks';
import { sectionKey as toSectionKey } from '@/lib/bom/parse';
import { binBalance, cardState, checkOrderMarkStage, checkReceive, checkSend, coarsePitch, detectThreading, isOutsideProcess, isSquareBar, KEYWAY_BIN, outsideNo, parseThreadSize, requiredBy } from '@/lib/outsideJob/rules';
import { getPlanSettings } from '@/modules/settings/server';
import { audit, type Tx } from '@/modules/rm/server/common';
import type { BinMoveView, ChallanView, KeywayBin, MarkOutsideRow, OutsideCardView, PartyBalance, ProcessRow } from '../types';
import { maskOrderRefs, parseWorksOrderNo, worksOrderNo } from '@/lib/orders/worksOrder';

// Outside job-work card (Puja 01-12-2026): threading is not done at Ceebuild. Threaded marks go to the
// G.M. Dalui unit (Wasim) on a card after cutting: order + mark, part drawing, thread size / pitch /
// length, qty, required-by date. Material goes out on a challan referring to the card; on return it is
// counted against the card and checked ("thread fit checked – nut runs freely") before the next stage
// (production card entries after cutting are limited to the cleared pieces). Generic: process master
// (THREADING / ANNEALING / OTHER; galvanising stays on galv_challans), party, balance with the party,
// overdue past the required-by date.
//
// Square bar keyway bin: every square bar cut piece / short end goes to the "Square bar – keyway
// (G.M. Dalui)" bin, never to scrap; it leaves the bin only on a KEYWAY challan to the G.M. Dalui unit.

type Db = Tx | typeof prisma;
const CUT_OPS = ['CROPPING', 'SHEARING'];
const day = (d: Date) => d.toISOString().slice(0, 10);
const istToday = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const num = (d: Prisma.Decimal | null | undefined) => (d === null || d === undefined ? null : d.toNumber());
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const upper = (s: string) => s.trim().toUpperCase();
const str = (v: unknown, max = 300) => String(v ?? '').trim().slice(0, max) || null;
const dateIn = (v: unknown, label: string) => {
  const d = typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
  if (!d || Number.isNaN(Date.parse(d))) throw new UserError(`${label}: give a valid date.`);
  return d;
};
const posInt = (v: unknown, label: string, allowZero = false) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < (allowZero ? 0 : 1) || n > 1_000_000) throw new UserError(`${label} must be a whole number${allowZero ? '' : ' above 0'}.`);
  return n;
};
const optNum = (v: unknown) => (v === '' || v === null || v === undefined ? null : Number(v));

// ---------------------------------------------------------------- masters

export async function listProcesses(): Promise<ProcessRow[]> {
  const rows = await prisma.outsideProcess.findMany({ orderBy: { code: 'asc' } });
  const parties = await prisma.partyMaster.findMany({ where: { id: { in: rows.map((r) => r.defaultPartyId).filter((x): x is number => !!x) } }, select: { id: true, name: true } });
  const pn = new Map(parties.map((p) => [p.id, p.name]));
  return rows.map((r) => ({ code: r.code, label: r.label, checkLabel: r.checkLabel, defaultPartyId: r.defaultPartyId, defaultPartyName: r.defaultPartyId ? (pn.get(r.defaultPartyId) ?? null) : null, defaultContact: r.defaultContact, leadDays: r.leadDays, active: r.active }));
}

export async function jobWorkers() {
  const rows = await prisma.partyMaster.findMany({ where: { active: true, OR: [{ vendorTypes: { has: 'JOB_WORKER' } }, { vendorTypes: { has: 'GALVANISER' } }, { partyTypes: { has: 'Job work' } }] }, orderBy: { name: 'asc' }, select: { id: true, name: true, contactPerson: true } });
  return rows;
}

/** Admin: default party / contact / lead days / check wording of a process. */
export async function saveProcess(i: Record<string, unknown>, user: AuthUser) {
  const code = String(i.code ?? '');
  const before = await prisma.outsideProcess.findUnique({ where: { code } });
  if (!before) throw new UserError('Process not found.');
  const partyId = Number(i.defaultPartyId) > 0 ? Number(i.defaultPartyId) : null;
  if (partyId && !(await prisma.partyMaster.findUnique({ where: { id: partyId } }))) throw new UserError('Party not found.');
  const data = {
    label: str(i.label, 100) ?? before.label,
    checkLabel: str(i.checkLabel, 200) ?? before.checkLabel,
    defaultPartyId: partyId,
    defaultContact: str(i.defaultContact, 100),
    leadDays: posInt(i.leadDays ?? before.leadDays, 'Lead days', true),
    active: i.active === undefined ? before.active : i.active === true,
    updatedByName: user.name,
    updatedAt: new Date(),
  };
  return prisma.$transaction(async (tx) => {
    await tx.outsideProcess.update({ where: { code }, data });
    await audit(tx, user, 'outside_processes', 0, `UPDATE ${code}`, { ...before, updatedAt: undefined }, { ...data, updatedAt: undefined });
    return { code };
  });
}

async function processOf(db: Db, code: string) {
  const p = await db.outsideProcess.findUnique({ where: { code } });
  if (!p) throw new UserError(`Outside process ${code} is not in the master.`);
  const party = p.defaultPartyId ? await db.partyMaster.findUnique({ where: { id: p.defaultPartyId }, select: { id: true, name: true, contactPerson: true } }) : null;
  return { ...p, party };
}

// ---------------------------------------------------------------- which marks need threading

export interface MarkOutside {
  process: string;
  threadSize: string | null;
  threadPitchMm: number | null;
  threadLengthMm: number | null;
}

/** Threading need per mark (upper mark no.) of an order: per-mark override first, else detection from description / mark. */
export async function marksNeedingOutside(db: Db, orderId: number, marks: { markNo: string; description: string | null }[]): Promise<Map<string, MarkOutside>> {
  const over = await db.markOutsideProcess.findMany({ where: { orderId, process: 'THREADING' } });
  const ob = new Map(over.map((o) => [upper(o.markNo), o]));
  const out = new Map<string, MarkOutside>();
  for (const m of marks) {
    const k = upper(m.markNo);
    if (out.has(k)) continue;
    const o = ob.get(k);
    const needed = o ? o.needed : detectThreading(m.description, m.markNo);
    if (!needed) continue;
    const size = o?.threadSize ?? parseThreadSize(m.description);
    out.set(k, { process: 'THREADING', threadSize: size, threadPitchMm: num(o?.threadPitchMm) ?? coarsePitch(size), threadLengthMm: o?.threadLengthMm ?? null });
  }
  return out;
}

/** BOM marks of an order with detection + override (editable per mark "needs threading"). */
export async function listMarkOutside(orderId: number): Promise<MarkOutsideRow[]> {
  const up = await prisma.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { id: true } });
  if (!up) return [];
  const [pieces, over] = await Promise.all([
    prisma.bomPiece.findMany({ where: { uploadId: up.id, markNo: { not: null }, scopeRemoved: false, clientSupply: false }, orderBy: { rowNo: 'asc' }, select: { markNo: true, description: true, sectionKey: true, lengthMm: true, totalQty: true, raw: true } }),
    prisma.markOutsideProcess.findMany({ where: { orderId, process: 'THREADING' } }),
  ]);
  const ob = new Map(over.map((o) => [upper(o.markNo), o]));
  const seen = new Set<string>();
  const rows: MarkOutsideRow[] = [];
  for (const p of pieces) {
    if (!p.markNo?.trim() || isNotFabricated(p.raw)) continue;
    const k = upper(p.markNo);
    if (seen.has(k)) continue;
    seen.add(k);
    const o = ob.get(k);
    const detected = detectThreading(p.description, p.markNo);
    const size = o?.threadSize ?? parseThreadSize(p.description);
    rows.push({
      markNo: p.markNo.trim(),
      description: p.description,
      sectionKey: p.sectionKey,
      lengthMm: p.lengthMm,
      qty: Math.floor(num(p.totalQty) ?? 0),
      detected,
      override: o ? o.needed : null,
      needed: o ? o.needed : detected,
      threadSize: size,
      threadPitchMm: num(o?.threadPitchMm) ?? coarsePitch(size),
      threadLengthMm: o?.threadLengthMm ?? null,
      note: o?.note ?? null,
    });
  }
  return rows.sort((a, b) => Number(b.needed) - Number(a.needed) || a.markNo.localeCompare(b.markNo));
}

/** Set "needs threading" for a mark (needed null = back to automatic) and its thread data. */
export async function setMarkOutside(i: Record<string, unknown>, user: AuthUser) {
  const orderId = posInt(i.orderId, 'Order');
  const markNo = String(i.markNo ?? '').trim().slice(0, 60);
  if (!markNo) throw new UserError('Mark no. missing.');
  const auto = i.needed === null || i.needed === 'AUTO';
  const pitch = optNum(i.threadPitchMm);
  const len = optNum(i.threadLengthMm);
  if (pitch !== null && (!Number.isFinite(pitch) || pitch <= 0 || pitch > 10)) throw new UserError('Pitch must be 0.1 – 10 mm.');
  if (len !== null && (!Number.isInteger(len) || len <= 0 || len > 5000)) throw new UserError('Thread length must be a whole number of mm.');
  return prisma.$transaction(async (tx) => {
    const ex = await tx.markOutsideProcess.findFirst({ where: { orderId, process: 'THREADING', markNo: { equals: markNo, mode: 'insensitive' } } });
    if (auto && !i.threadSize && pitch === null && len === null) {
      if (ex) {
        await tx.markOutsideProcess.delete({ where: { id: ex.id } });
        await audit(tx, user, 'mark_outside_process', ex.id, 'DELETED (back to automatic)', ex, null);
      }
      return { markNo, needed: null };
    }
    const detected = auto ? await (async () => {
      const p = await tx.bomPiece.findFirst({ where: { orderId, markNo: { equals: markNo, mode: 'insensitive' } }, orderBy: { id: 'desc' }, select: { description: true } });
      return detectThreading(p?.description, markNo);
    })() : null;
    const data = { needed: auto ? !!detected : i.needed === true, threadSize: str(i.threadSize, 20)?.toUpperCase() ?? null, threadPitchMm: pitch, threadLengthMm: len, note: str(i.note, 300), setByName: user.name, updatedAt: new Date() };
    const row = ex ? await tx.markOutsideProcess.update({ where: { id: ex.id }, data }) : await tx.markOutsideProcess.create({ data: { ...data, orderId, markNo, process: 'THREADING' } });
    await audit(tx, user, 'mark_outside_process', row.id, ex ? 'UPDATE' : 'ALL_FIELDS', ex ? { ...ex, updatedAt: undefined } : 'NONE (New Record)', { orderId, markNo, ...data, updatedAt: undefined });
    return { markNo, needed: data.needed };
  });
}

// ---------------------------------------------------------------- cards

async function nextNo(db: Db, prefix: string, date: string, table: 'card' | 'challan') {
  const start = outsideNo(prefix, date, 0).slice(0, -3);
  const n = table === 'card' ? await db.outsideJobCard.count({ where: { cardNo: { startsWith: start } } }) : await db.outsideChallan.count({ where: { challanNo: { startsWith: start } } });
  return outsideNo(prefix, date, n + 1);
}

/** Release of a daily plan: one outside job-work card per production card line routed outside (after cutting). */
export async function createCardsForPlan(tx: Tx, planId: number, user: AuthUser) {
  const lines = await tx.planCardLine.findMany({ where: { card: { planId }, outsideProcess: { not: null } }, include: { card: { select: { cardNo: true, cardDate: true, sectionKey: true, sectionLabel: true } } } });
  const made: string[] = [];
  for (const l of lines) {
    if (await tx.outsideJobCard.findFirst({ where: { planCardLineId: l.id, status: { not: 'CANCELLED' } }, select: { id: true } })) continue;
    const proc = await processOf(tx, l.outsideProcess!);
    const info = (await marksNeedingOutside(tx, l.orderId, [{ markNo: l.markNo, description: l.member }])).get(upper(l.markNo));
    const date = day(l.card.cardDate);
    const cardNo = await nextNo(tx, 'OJ', date, 'card');
    const c = await tx.outsideJobCard.create({
      data: {
        cardNo,
        process: proc.code,
        partyId: proc.party?.id ?? null,
        partyName: proc.party?.name ?? '(party not set – Admin: outside process master)',
        contactPerson: proc.defaultContact ?? proc.party?.contactPerson ?? null,
        orderId: l.orderId,
        poNumber: l.poNumber,
        markNo: l.markNo,
        bomPieceId: l.bomLineId,
        planCardLineId: l.id,
        prodCardNo: l.cardNo,
        partDrawingFileId: l.partDrawingFileId,
        sectionKey: l.card.sectionKey,
        sectionLabel: l.card.sectionLabel,
        cutLengthMm: l.cutLengthMm,
        unitWtKg: l.unitWtKg,
        threadSize: info?.threadSize ?? null,
        threadPitchMm: info?.threadPitchMm ?? null,
        threadLengthMm: info?.threadLengthMm ?? null,
        qty: l.plannedPcs,
        requiredBy: new Date(`${requiredBy(date, proc.leadDays)}T00:00:00Z`),
        createdByName: user.name,
      },
    });
    await audit(tx, user, 'outside_job_cards', c.id, 'ALL_FIELDS', 'NONE (New Record)', { cardNo, process: proc.code, party: c.partyName, po: l.poNumber, mark: l.markNo, qty: l.plannedPcs, prodCard: l.cardNo, auto: 'plan release' });
    made.push(cardNo);
  }
  return made;
}

/** Manual card (mark not on a daily plan card, or annealing / other job work). */
export async function createCard(i: Record<string, unknown>, user: AuthUser) {
  const process = String(i.process ?? 'THREADING');
  if (!isOutsideProcess(process)) throw new UserError('Choose the process.');
  const orderId = posInt(i.orderId, 'Order');
  const markNo = String(i.markNo ?? '').trim().slice(0, 60);
  if (!markNo) throw new UserError('Give the mark no.');
  const qty = posInt(i.qty, 'Quantity');
  const pitch = optNum(i.threadPitchMm);
  const len = optNum(i.threadLengthMm);
  return prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({ where: { id: orderId }, select: { id: true, poNumber: true } });
    if (!order) throw new UserError('Order not found.');
    const proc = await processOf(tx, process);
    const partyId = Number(i.partyId) > 0 ? Number(i.partyId) : (proc.party?.id ?? null);
    const party = partyId ? await tx.partyMaster.findUnique({ where: { id: partyId }, select: { id: true, name: true, contactPerson: true } }) : null;
    if (!party) throw new UserError('Choose the party (job worker).');
    const piece = await tx.bomPiece.findFirst({ where: { orderId, markNo: { equals: markNo, mode: 'insensitive' } }, orderBy: { id: 'desc' }, select: { id: true, description: true, sectionKey: true, section: true, lengthMm: true, unitWtKg: true } });
    const info = process === 'THREADING' ? (await marksNeedingOutside(tx, orderId, [{ markNo, description: piece?.description ?? null }])).get(upper(markNo)) : undefined;
    const drawing = await tx.drawingFile.findFirst({ where: { orderId, kind: 'PRODUCTION', status: 'CURRENT', marks: { contains: markNo, mode: 'insensitive' } }, orderBy: { id: 'desc' }, select: { id: true } });
    const today = istToday();
    const cardNo = await nextNo(tx, 'OJ', today, 'card');
    const size = str(i.threadSize, 20)?.toUpperCase() ?? info?.threadSize ?? null;
    const c = await tx.outsideJobCard.create({
      data: {
        cardNo,
        process,
        partyId: party.id,
        partyName: party.name,
        contactPerson: str(i.contactPerson, 100) ?? proc.defaultContact ?? party.contactPerson,
        orderId,
        poNumber: order.poNumber,
        markNo,
        bomPieceId: piece?.id ?? null,
        partDrawingFileId: drawing?.id ?? null,
        sectionKey: piece?.sectionKey ?? null,
        sectionLabel: piece?.section ?? null,
        cutLengthMm: piece?.lengthMm ?? null,
        unitWtKg: piece?.unitWtKg ?? null,
        threadSize: process === 'THREADING' ? size : null,
        threadPitchMm: process === 'THREADING' ? (pitch ?? info?.threadPitchMm ?? coarsePitch(size)) : null,
        threadLengthMm: process === 'THREADING' ? (len ?? info?.threadLengthMm ?? null) : null,
        qty,
        requiredBy: new Date(`${i.requiredBy ? dateIn(i.requiredBy, 'Required by') : requiredBy(today, proc.leadDays)}T00:00:00Z`),
        remarks: str(i.remarks, 500),
        createdByName: user.name,
      },
    });
    await audit(tx, user, 'outside_job_cards', c.id, 'ALL_FIELDS', 'NONE (New Record)', { cardNo, process, party: party.name, po: order.poNumber, mark: markNo, qty, manual: true });
    return { id: c.id, cardNo };
  });
}

/** Edit thread data / required-by / qty of an open card. */
export async function updateCard(i: Record<string, unknown>, user: AuthUser) {
  const id = posInt(i.id, 'Card');
  return prisma.$transaction(async (tx) => {
    const c = await tx.outsideJobCard.findUnique({ where: { id } });
    if (!c) throw new UserError('Card not found.');
    if (c.status !== 'OPEN') throw new UserError(`Card ${c.cardNo} is ${c.status.toLowerCase()}.`);
    const pitch = optNum(i.threadPitchMm);
    const len = optNum(i.threadLengthMm);
    const data: Prisma.OutsideJobCardUpdateInput = {
      threadSize: str(i.threadSize, 20)?.toUpperCase() ?? null,
      threadPitchMm: pitch,
      threadLengthMm: len,
      requiredBy: i.requiredBy ? new Date(`${dateIn(i.requiredBy, 'Required by')}T00:00:00Z`) : c.requiredBy,
      contactPerson: str(i.contactPerson, 100) ?? c.contactPerson,
      remarks: str(i.remarks, 500),
    };
    if (i.qty !== undefined && i.qty !== '') {
      const q = posInt(i.qty, 'Quantity');
      const sent = await tx.outsideChallanLine.aggregate({ where: { cardId: id, challan: { direction: 'OUT' } }, _sum: { qty: true } });
      if (q < (sent._sum.qty ?? 0)) throw new UserError(`${sent._sum.qty} piece(s) already sent – the quantity cannot be less.`);
      data.qty = q;
    }
    await tx.outsideJobCard.update({ where: { id }, data });
    await audit(tx, user, 'outside_job_cards', id, 'UPDATE', { threadSize: c.threadSize, pitch: num(c.threadPitchMm), len: c.threadLengthMm, requiredBy: c.requiredBy ? day(c.requiredBy) : null, qty: c.qty, remarks: c.remarks }, { ...data, requiredBy: data.requiredBy ? day(data.requiredBy as Date) : null });
    return { id };
  });
}

/** Close (done, balance written off with a note) or cancel (nothing sent) a card. */
export async function closeCard(i: Record<string, unknown>, user: AuthUser) {
  const id = posInt(i.id, 'Card');
  const status = i.status === 'CANCELLED' ? 'CANCELLED' : 'CLOSED';
  const note = str(i.note, 500);
  if (!note) throw new UserError('Give a note.');
  return prisma.$transaction(async (tx) => {
    const c = await tx.outsideJobCard.findUnique({ where: { id }, include: { challanLines: { include: { challan: { select: { direction: true } } } } } });
    if (!c) throw new UserError('Card not found.');
    if (c.status !== 'OPEN') throw new UserError(`Card ${c.cardNo} is already ${c.status.toLowerCase()}.`);
    const sent = c.challanLines.filter((l) => l.challan.direction === 'OUT').reduce((a, l) => a + l.qty, 0);
    const back = c.challanLines.filter((l) => l.challan.direction === 'IN').reduce((a, l) => a + l.qty, 0);
    if (status === 'CANCELLED' && sent > 0) throw new UserError('Material has been sent on this card – close it instead of cancelling.');
    if (status === 'CLOSED' && sent > back) throw new UserError(`${sent - back} piece(s) are still with ${c.partyName} – receive them first.`);
    await tx.outsideJobCard.update({ where: { id }, data: { status, closedAt: new Date(), closeNote: note } });
    await audit(tx, user, 'outside_job_cards', id, 'status', 'OPEN', `${status}: ${note}`);
    return { id, status };
  });
}

/** Pieces cut so far per production card line (cutting operations). */
async function cutBy(db: Db, lineIds: number[]) {
  if (!lineIds.length) return new Map<number, number>();
  const rows = await db.cardEntry.groupBy({ by: ['cardLineId'], where: { cardLineId: { in: lineIds }, operation: { in: CUT_OPS } }, _sum: { qtyMade: true } });
  return new Map(rows.map((r) => [r.cardLineId!, r._sum.qtyMade ?? 0]));
}

type CardRow = Prisma.OutsideJobCardGetPayload<{ include: { challanLines: { include: { challan: true } } } }>;

function sums(c: CardRow) {
  let sent = 0;
  let received = 0;
  let checked = 0;
  let rejected = 0;
  for (const l of c.challanLines) {
    if (l.challan.direction === 'OUT') sent += l.qty;
    else {
      received += l.qty;
      if (l.checkOk !== null) {
        checked += l.qty;
        rejected += l.qtyRejected;
      }
    }
  }
  return { sent, received, checked, rejected };
}

export async function listCards(f: { status?: string; orderId?: number | null; q?: string; id?: number } = {}): Promise<OutsideCardView[]> {
  const where: Prisma.OutsideJobCardWhereInput = {};
  if (f.id) where.id = f.id;
  if (f.status === 'OPEN') where.status = 'OPEN';
  if (f.orderId) where.orderId = f.orderId;
  // Rule 241: the works order no. (WO-29) finds the order's cards too.
  const wo = parseWorksOrderNo(f.q);
  if (f.q?.trim()) where.OR = [{ cardNo: { contains: f.q.trim(), mode: 'insensitive' } }, { markNo: { contains: f.q.trim(), mode: 'insensitive' } }, { poNumber: { contains: f.q.trim(), mode: 'insensitive' } }, ...(wo ? [{ orderId: wo }] : [])];
  const [rows, procs] = await Promise.all([
    prisma.outsideJobCard.findMany({ where, orderBy: { id: 'desc' }, take: 500, include: { challanLines: { include: { challan: true }, orderBy: { id: 'asc' } } } }),
    prisma.outsideProcess.findMany(),
  ]);
  const pm = new Map(procs.map((p) => [p.code, p]));
  const cut = await cutBy(prisma, rows.map((r) => r.planCardLineId).filter((x): x is number => !!x));
  const today = istToday();
  return rows.map((c) => {
    const s = sums(c);
    const st = cardState({ qty: c.qty, ...s, closed: c.status === 'CLOSED', cancelled: c.status === 'CANCELLED', requiredBy: c.requiredBy ? day(c.requiredBy) : null, today });
    return {
      id: c.id,
      cardNo: c.cardNo,
      process: c.process,
      processLabel: pm.get(c.process)?.label ?? c.process,
      checkLabel: pm.get(c.process)?.checkLabel ?? 'Checked',
      partyId: c.partyId,
      partyName: c.partyName,
      contactPerson: c.contactPerson,
      orderId: c.orderId,
      poNumber: c.poNumber,
      markNo: c.markNo,
      prodCardNo: c.prodCardNo,
      partDrawingFileId: c.partDrawingFileId,
      sectionLabel: c.sectionLabel,
      cutLengthMm: c.cutLengthMm,
      threadSize: c.threadSize,
      threadPitchMm: num(c.threadPitchMm),
      threadLengthMm: c.threadLengthMm,
      qty: c.qty,
      cut: c.planCardLineId ? (cut.get(c.planCardLineId) ?? 0) : null,
      requiredBy: c.requiredBy ? day(c.requiredBy) : null,
      status: c.status,
      ...st,
      sent: s.sent,
      received: s.received,
      rejected: s.rejected,
      remarks: c.remarks,
      createdBy: c.createdByName,
      createdAt: c.createdAt.toISOString(),
      moves: c.challanLines.map((l) => ({ lineId: l.id, challanId: l.challanId, challanNo: l.challan.challanNo, direction: l.challan.direction, date: day(l.challan.challanDate), partyRef: l.challan.partyRef, qty: l.qty, qtyRejected: l.qtyRejected, checkOk: l.checkOk, checkedBy: l.checkedByName, checkedAt: l.checkedAt?.toISOString() ?? null, checkNote: l.checkNote })),
    };
  });
}

/** Balance with each party (pieces at the party, to check, overdue cards). */
export async function partyBalances(): Promise<PartyBalance[]> {
  const cards = await listCards({ status: 'OPEN' });
  const m = new Map<string, PartyBalance>();
  for (const c of cards) {
    const k = `${c.partyName}|${c.process}`;
    const b = m.get(k) ?? { partyName: c.partyName, process: c.processLabel, cards: 0, withParty: 0, toCheck: 0, overdue: 0 };
    b.cards++;
    b.withParty += c.withParty;
    b.toCheck += c.toCheck;
    if (c.overdue) b.overdue++;
    m.set(k, b);
  }
  return [...m.values()].sort((a, b) => b.withParty - a.withParty);
}

// ---------------------------------------------------------------- challans

/**
 * Job-work challan OUT (to the party, referring to the cards) or IN (back from the party, counted
 * against the cards; the check is recorded separately per IN line). All cards on one challan go to the same party.
 */
export async function saveJobChallan(i: Record<string, unknown>, user: AuthUser) {
  const direction = i.direction === 'IN' ? 'IN' : 'OUT';
  const date = i.date ? dateIn(i.date, 'Challan date') : istToday();
  const lines = Array.isArray(i.lines) ? (i.lines as Record<string, unknown>[]).filter((l) => Number(l?.qty) !== 0 && String(l?.qty ?? '').trim() !== '') : [];
  if (!lines.length) throw new UserError('Give the quantity for at least one card.');
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(20261202)`;
    const cards = await tx.outsideJobCard.findMany({ where: { id: { in: lines.map((l) => Number(l.cardId)) } }, include: { challanLines: { include: { challan: true } } } });
    if (cards.length !== new Set(lines.map((l) => Number(l.cardId))).size) throw new UserError('Card not found.');
    const parties = new Set(cards.map((c) => c.partyName));
    if (parties.size > 1) throw new UserError('One challan goes to one party – the cards are for different parties.');
    const cut = await cutBy(tx, cards.map((c) => c.planCardLineId).filter((x): x is number => !!x));
    const checked: { card: CardRow; qty: number }[] = [];
    for (const l of lines) {
      const c = cards.find((x) => x.id === Number(l.cardId))!;
      if (c.status !== 'OPEN') throw new UserError(`Card ${c.cardNo} is ${c.status.toLowerCase()}.`);
      const qty = Number(l.qty);
      const s = sums(c);
      const st = cardState({ qty: c.qty, ...s, requiredBy: null, today: date });
      const err = direction === 'OUT' ? checkSend({ qty, toSend: st.toSend, cut: c.planCardLineId ? (cut.get(c.planCardLineId) ?? 0) : null, sent: s.sent - s.rejected }) : checkReceive(qty, st.withParty);
      if (err) throw new UserError(`${c.cardNo} (${c.markNo}): ${err}`);
      checked.push({ card: c, qty });
    }
    const challanNo = await nextNo(tx, direction === 'OUT' ? 'OJC' : 'OJR', date, 'challan');
    const ch = await tx.outsideChallan.create({
      data: { challanNo, kind: 'JOB_WORK', direction, partyId: cards[0].partyId, partyName: cards[0].partyName, partyRef: str(i.partyRef, 60), challanDate: new Date(`${date}T00:00:00Z`), vehicleNo: str(i.vehicleNo, 30), remarks: str(i.remarks, 500), createdByName: user.name },
    });
    for (const { card, qty } of checked) {
      await tx.outsideChallanLine.create({ data: { challanId: ch.id, cardId: card.id, sectionKey: card.sectionKey, sectionLabel: card.sectionLabel, lengthMm: card.cutLengthMm, qty, weightKg: card.unitWtKg ? r3(card.unitWtKg.toNumber() * qty) : null } });
    }
    await audit(tx, user, 'outside_challans', ch.id, 'ALL_FIELDS', 'NONE (New Record)', { challanNo, direction, party: ch.partyName, date, lines: checked.map((x) => `${x.card.cardNo} ${x.card.markNo} x ${x.qty}`) });
    return { id: ch.id, challanNo };
  });
}

/** Check of returned pieces on one IN challan line ("thread fit checked – nut runs freely"): rejected pieces may be sent again. */
export async function recordCheck(i: Record<string, unknown>, user: AuthUser) {
  const lineId = posInt(i.lineId, 'Challan line');
  const rejected = posInt(i.rejected ?? 0, 'Rejected pieces', true);
  if (i.confirm !== true) throw new UserError('Tick the check box to confirm the check was done.');
  return prisma.$transaction(async (tx) => {
    const l = await tx.outsideChallanLine.findUnique({ where: { id: lineId }, include: { challan: true, card: true } });
    if (!l || !l.card) throw new UserError('Challan line not found.');
    if (l.challan.direction !== 'IN') throw new UserError('The check is recorded on the return (IN) challan.');
    if (l.checkOk !== null) throw new UserError('Already checked.');
    if (rejected > l.qty) throw new UserError(`Only ${l.qty} piece(s) on this return.`);
    const note = str(i.note, 300);
    if (rejected > 0 && !note) throw new UserError('Give the reason for the rejected pieces.');
    await tx.outsideChallanLine.update({ where: { id: lineId }, data: { checkOk: true, qtyRejected: rejected, checkedByName: user.name, checkedAt: new Date(), checkNote: note } });
    await audit(tx, user, 'outside_challan_lines', lineId, 'check', null, { card: l.card.cardNo, mark: l.card.markNo, received: l.qty, ok: l.qty - rejected, rejected, note });
    return { lineId, ok: l.qty - rejected, rejected };
  });
}

/**
 * Next-stage gate for a production card line routed outside: pieces cleared (returned and checked OK)
 * on its outside cards. null = the line has no outside card (nothing to block).
 */
export async function clearedForLine(db: Db, planCardLineId: number): Promise<{ cleared: number; processLabel: string; checkLabel: string; cards: string[] } | null> {
  const cards = await db.outsideJobCard.findMany({ where: { planCardLineId, status: { not: 'CANCELLED' } }, include: { challanLines: { include: { challan: true } } } });
  if (!cards.length) return null;
  const p = await db.outsideProcess.findUnique({ where: { code: cards[0].process } });
  let cleared = 0;
  for (const c of cards) {
    const s = sums(c);
    cleared += Math.max(0, s.checked - s.rejected);
  }
  return { cleared, processLabel: p?.label ?? cards[0].process, checkLabel: p?.checkLabel ?? 'Checked', cards: cards.map((c) => c.cardNo) };
}

export async function listChallans(kind?: string): Promise<ChallanView[]> {
  const rows = await prisma.outsideChallan.findMany({ where: kind ? { kind } : {}, orderBy: { id: 'desc' }, take: 200, include: { lines: { include: { card: true }, orderBy: { id: 'asc' } } } });
  return rows.map(challanView);
}

function challanView(c: Prisma.OutsideChallanGetPayload<{ include: { lines: { include: { card: true } } } }>): ChallanView {
  return {
    id: c.id,
    challanNo: c.challanNo,
    kind: c.kind,
    direction: c.direction,
    date: day(c.challanDate),
    partyName: c.partyName,
    partyRef: c.partyRef,
    vehicleNo: c.vehicleNo,
    remarks: c.remarks,
    createdBy: c.createdByName,
    lines: c.lines.map((l) => ({
      cardNo: l.card?.cardNo ?? null,
      orderId: l.card?.orderId ?? null,
      poNumber: l.card?.poNumber ?? null,
      markNo: l.card?.markNo ?? null,
      description: l.card
        ? `${l.card.markNo} – ${l.card.sectionLabel ?? ''} ${l.card.cutLengthMm ?? ''} mm${l.card.threadSize ? ` – thread ${l.card.threadSize}${l.card.threadPitchMm ? ` x ${num(l.card.threadPitchMm)}` : ''}${l.card.threadLengthMm ? `, ${l.card.threadLengthMm} mm long` : ''}` : ''}`
        : `${l.sectionLabel ?? l.sectionKey ?? ''} cut pieces / short ends (keyway)${l.lengthMm ? ` ~${l.lengthMm} mm` : ''}`,
      qty: l.qty,
      kg: num(l.weightKg),
    })),
  };
}

export async function getChallan(id: number): Promise<ChallanView> {
  const c = await prisma.outsideChallan.findUnique({ where: { id }, include: { lines: { include: { card: true }, orderBy: { id: 'asc' } } } });
  if (!c) throw new UserError('Challan not found.');
  return challanView(c);
}

// ---------------------------------------------------------------- square bar keyway bin

async function sectionInfo(db: Db, key: string) {
  const m = await db.sectionMaster.findUnique({ where: { sectionKey: key }, select: { label: true, kgPerM: true, sectionType: true } });
  return { label: m?.label ?? key, kgPerM: m ? m.kgPerM.toNumber() : null, sectionType: m?.sectionType ?? null };
}

/** True when the section is a square bar (section master type SQUARE or an SQ key). */
export async function isSquareSection(db: Db, key: string | null | undefined) {
  if (!key) return false;
  if (isSquareBar(key)) return true;
  const m = await db.sectionMaster.findUnique({ where: { sectionKey: key }, select: { sectionType: true } });
  return isSquareBar(key, m?.sectionType);
}

/** Put square bar cut pieces / short ends into the keyway bin (never scrap). */
export async function addToBin(tx: Tx, a: { sectionKey: string; lengthMm: number | null; pieces: number; source: string; ref: string | null }, user: AuthUser) {
  if (!Number.isInteger(a.pieces) || a.pieces <= 0) throw new UserError('Pieces must be a whole number above 0.');
  const s = await sectionInfo(tx, a.sectionKey);
  if (!isSquareBar(a.sectionKey, s.sectionType)) throw new UserError(`${s.label} is not a square bar – only square bar pieces go to the keyway bin.`);
  const kg = s.kgPerM !== null && a.lengthMm ? r3((s.kgPerM * a.lengthMm * a.pieces) / 1000) : null;
  const m = await tx.keywayBinMove.create({ data: { direction: 'IN', sectionKey: a.sectionKey, sectionLabel: s.label, lengthMm: a.lengthMm, pieces: a.pieces, weightKg: kg, source: a.source, ref: a.ref, createdByName: user.name } });
  await audit(tx, user, 'keyway_bin_moves', m.id, 'ALL_FIELDS', 'NONE (New Record)', { in: true, section: a.sectionKey, lengthMm: a.lengthMm, pieces: a.pieces, kg, source: a.source, ref: a.ref });
  return { id: m.id, kg, label: s.label };
}

/** Manual entry to the bin (e.g. square bar pieces separated out of the scrap area). */
export async function addToBinManual(i: Record<string, unknown>, user: AuthUser) {
  const key = toSectionKey(String(i.section ?? i.sectionKey ?? ''));
  if (!key) throw new UserError('Give the section (e.g. SQ BAR 12).');
  const pieces = posInt(i.pieces, 'Pieces');
  const lengthMm = i.lengthMm === '' || i.lengthMm === undefined || i.lengthMm === null ? null : posInt(i.lengthMm, 'Length (mm)');
  const source = i.source === 'SEPARATED_FROM_SCRAP' ? 'SEPARATED_FROM_SCRAP' : 'MANUAL';
  return prisma.$transaction((tx) => addToBin(tx, { sectionKey: key, lengthMm, pieces, source, ref: str(i.note, 200) }, user));
}

export async function keywayBin(): Promise<KeywayBin> {
  const [moves, proc] = await Promise.all([prisma.keywayBinMove.findMany({ orderBy: { id: 'desc' }, include: { challan: { select: { challanNo: true } } } }), processOf(prisma, KEYWAY_BIN).catch(() => null)]);
  const bal = binBalance(moves.map((m) => ({ direction: m.direction, sectionKey: m.sectionKey, pieces: m.pieces, weightKg: num(m.weightKg) })));
  const labels = new Map(moves.map((m) => [m.sectionKey, m.sectionLabel ?? m.sectionKey]));
  // Rule 241: refs saved before 11-12-2026 ("Card X / <PO> mark") shown with the works order no.
  const pos = moves.some((m) => m.ref) ? await prisma.order.findMany({ select: { id: true, poNumber: true } }).catch(() => []) : [];
  const woRef = (s: string | null) => (s ? pos.reduce((t, o) => (o.poNumber && t.includes(o.poNumber) ? maskOrderRefs(t, { poNumber: o.poNumber }, o.id) : t), s) : s);
  const rows = [...bal.entries()].filter(([, b]) => b.pieces !== 0 || b.kg !== 0).map(([k, b]) => ({ sectionKey: k, sectionLabel: labels.get(k) ?? k, pieces: b.pieces, kg: b.kg })).sort((a, b) => a.sectionLabel.localeCompare(b.sectionLabel));
  return {
    label: proc?.label ?? 'Square bar – keyway (G.M. Dalui)',
    partyName: proc?.party?.name ?? null,
    rows,
    totalPieces: rows.reduce((a, r) => a + r.pieces, 0),
    totalKg: r3(rows.reduce((a, r) => a + r.kg, 0)),
    moves: moves.slice(0, 300).map((m): BinMoveView => ({ id: m.id, at: m.createdAt.toISOString(), direction: m.direction, sectionKey: m.sectionKey, sectionLabel: m.sectionLabel, lengthMm: m.lengthMm, pieces: m.pieces, kg: num(m.weightKg), source: m.source, ref: woRef(m.ref), challanNo: m.challan?.challanNo ?? null, by: m.createdByName })),
  };
}

/** The only way out of the keyway bin: a challan to the G.M. Dalui unit (party of the KEYWAY_BIN master). */
export async function saveKeywayChallan(i: Record<string, unknown>, user: AuthUser) {
  const date = i.date ? dateIn(i.date, 'Challan date') : istToday();
  const lines = Array.isArray(i.lines) ? (i.lines as Record<string, unknown>[]).filter((l) => Number(l?.pieces) > 0) : [];
  if (!lines.length) throw new UserError('Give the pieces for at least one section.');
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(20261203)`;
    const proc = await processOf(tx, KEYWAY_BIN);
    if (!proc.party) throw new UserError('The G.M. Dalui unit is not set on the keyway bin master (Admin: outside process KEYWAY_BIN).');
    const moves = await tx.keywayBinMove.findMany({ select: { direction: true, sectionKey: true, pieces: true, weightKg: true } });
    const bal = binBalance(moves.map((m) => ({ ...m, weightKg: num(m.weightKg) })));
    const challanNo = await nextNo(tx, 'KWC', date, 'challan');
    const ch = await tx.outsideChallan.create({ data: { challanNo, kind: 'KEYWAY', direction: 'OUT', partyId: proc.party.id, partyName: proc.party.name, challanDate: new Date(`${date}T00:00:00Z`), vehicleNo: str(i.vehicleNo, 30), remarks: str(i.remarks, 500), createdByName: user.name } });
    const done: string[] = [];
    for (const l of lines) {
      const key = String(l.sectionKey ?? '');
      const pieces = posInt(l.pieces, 'Pieces');
      const b = bal.get(key);
      if (!b || b.pieces < pieces) throw new UserError(`${key}: only ${b?.pieces ?? 0} piece(s) in the keyway bin.`);
      // Weight out in proportion to the pieces (the bin holds mixed lengths).
      const kg = b.pieces > 0 ? r3((b.kg * pieces) / b.pieces) : null;
      const s = await sectionInfo(tx, key);
      await tx.outsideChallanLine.create({ data: { challanId: ch.id, sectionKey: key, sectionLabel: s.label, qty: pieces, weightKg: kg } });
      await tx.keywayBinMove.create({ data: { direction: 'OUT', sectionKey: key, sectionLabel: s.label, pieces, weightKg: kg, source: 'CHALLAN', ref: challanNo, challanId: ch.id, createdByName: user.name } });
      b.pieces -= pieces;
      b.kg = r3(b.kg - (kg ?? 0));
      done.push(`${s.label} x ${pieces} (${kg ?? '?'} kg)`);
    }
    await audit(tx, user, 'outside_challans', ch.id, 'ALL_FIELDS', 'NONE (New Record)', { challanNo, kind: 'KEYWAY', party: proc.party.name, date, lines: done });
    return { id: ch.id, challanNo };
  });
}

/**
 * Offcut / short end recorded at a cutting entry on a production card line: square bar -> keyway bin
 * (always, any length); other sections -> store stock as an offcut when at least the minimum usable
 * offcut, else scrap (logged only).
 */
export async function recordCardOffcut(i: Record<string, unknown>, user: AuthUser) {
  const cardLineId = posInt(i.cardLineId, 'Card line');
  const pieces = posInt(i.pieces, 'Offcut pieces');
  const lengthMm = posInt(i.lengthMm, 'Offcut length (mm)');
  return prisma.$transaction(async (tx) => {
    const l = await tx.planCardLine.findUnique({ where: { id: cardLineId }, include: { card: { select: { cardNo: true, sectionKey: true, sectionLabel: true, barLengthMm: true } } } });
    if (!l) throw new UserError('Card line not found.');
    if (lengthMm >= l.card.barLengthMm) throw new UserError('The offcut cannot be as long as the bar.');
    const ref = `Card ${l.card.cardNo} / ${worksOrderNo(l.orderId)} ${l.markNo}`; // rule 241: the keyway bin is a factory record
    if (await isSquareSection(tx, l.card.sectionKey)) {
      const r = await addToBin(tx, { sectionKey: l.card.sectionKey, lengthMm, pieces, source: 'PRODUCTION_CARD', ref }, user);
      return { to: 'KEYWAY_BIN' as const, text: `${pieces} square bar piece(s) to the keyway bin (G.M. Dalui) – not scrap.`, kg: r.kg };
    }
    const s = await getPlanSettings();
    if (lengthMm < s.minOffcutMm) {
      await audit(tx, user, 'production_card_line', l.id, 'scrap end (below usable offcut)', null, { pieces, lengthMm, ref });
      return { to: 'SCRAP' as const, text: `${pieces} end piece(s) of ${lengthMm} mm are below ${s.minOffcutMm} mm – scrap.`, kg: null };
    }
    const st = await tx.rmStoreStock.create({ data: { section: l.card.sectionLabel ?? l.card.sectionKey, sectionKey: l.card.sectionKey, lengthMm, qty: pieces, kind: 'OFFCUT', note: `Offcut of ${ref}`, createdByName: user.name } });
    await audit(tx, user, 'rm_store_stock', st.id, 'ALL_FIELDS', 'NONE (New Record)', { offcutOf: ref, lengthMm, qty: pieces });
    return { to: 'STORE' as const, text: `${pieces} offcut(s) of ${lengthMm} mm to store stock (#${st.id}).`, kg: null };
  });
}

/** For the production entry screen: outside routing + cleared pieces per card line. */
/**
 * Old order-first daily entry (/production/daily/old): enforce the next-stage block per order + mark
 * like the card-based Production Entry. qtyByMark = pieces this entry books per mark at the operation
 * (rows of excludeLogId = this entry, already written, are left out of the earlier total). Cutting is never blocked. Throws a UserError naming the mark.
 */
export async function assertOutsideClearedForEntry(db: Db, orderId: number, operation: string, qtyByMark: Map<string, number>, excludeLogId: number | null = null) {
  if (CUT_OPS.includes(operation)) return;
  const marks = [...qtyByMark.entries()].filter(([m, q]) => m.trim() && q > 0).map(([m]) => upper(m));
  if (!marks.length) return;
  const up = await db.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { id: true } });
  const desc = new Map<string, string | null>();
  if (up) for (const p of await db.bomPiece.findMany({ where: { uploadId: up.id, markNo: { not: null } }, select: { markNo: true, description: true } })) if (!desc.has(upper(p.markNo!))) desc.set(upper(p.markNo!), p.description);
  const needs = await marksNeedingOutside(db, orderId, marks.map((m) => ({ markNo: m, description: desc.get(m) ?? null })));
  if (!needs.size) return;
  const cards = await db.outsideJobCard.findMany({ where: { orderId, status: { not: 'CANCELLED' } }, include: { challanLines: { include: { challan: true } } } });
  const procs = new Map((await db.outsideProcess.findMany()).map((p) => [p.code, p]));
  for (const [mark, o] of needs) {
    const mine = cards.filter((c) => upper(c.markNo) === mark);
    const since = mine.length ? new Date(Math.min(...mine.map((c) => c.createdAt.getTime()))) : null;
    const cleared = mine.reduce((a, c) => {
      const s = sums(c);
      return a + Math.max(0, s.checked - s.rejected);
    }, 0);
    const before = since
      ? ((await db.$queryRaw<{ pcs: number }[]>(Prisma.sql`SELECT coalesce(sum(pieces), 0)::int AS pcs FROM production_entries
          WHERE order_id = ${orderId} AND operation = ${operation} AND upper(btrim(mark_no)) = ${mark} AND created_at >= ${since}
            AND (${excludeLogId}::int IS NULL OR log_id IS DISTINCT FROM ${excludeLogId}::int)`))[0]?.pcs ?? 0)
      : 0;
    const pr = procs.get(o.process);
    const err = checkOrderMarkStage({ markNo: mark, process: o.process, hasCard: mine.length > 0, cleared, madeBefore: before, qty: qtyByMark.get(mark) ?? [...qtyByMark].find(([k]) => upper(k) === mark)?.[1] ?? 0, processLabel: pr?.label ?? o.process, checkLabel: pr?.checkLabel ?? 'Checked' });
    if (err) throw new UserError(err);
  }
}

export async function outsideInfoForLines(lineIds: number[]) {
  const out = new Map<number, { cards: string[]; cleared: number; processLabel: string; checkLabel: string }>();
  if (!lineIds.length) return out;
  const cards = await prisma.outsideJobCard.findMany({ where: { planCardLineId: { in: lineIds }, status: { not: 'CANCELLED' } }, include: { challanLines: { include: { challan: true } } } });
  const procs = new Map((await prisma.outsideProcess.findMany()).map((p) => [p.code, p]));
  for (const c of cards) {
    const s = sums(c);
    const o = out.get(c.planCardLineId!) ?? { cards: [], cleared: 0, processLabel: procs.get(c.process)?.label ?? c.process, checkLabel: procs.get(c.process)?.checkLabel ?? 'Checked' };
    o.cards.push(c.cardNo);
    o.cleared += Math.max(0, s.checked - s.rejected);
    out.set(c.planCardLineId!, o);
  }
  return out;
}

/** Orders for the pickers (open orders). */
export async function orderChoices() {
  const rows = await prisma.order.findMany({ where: { cancelStatus: null }, orderBy: { id: 'desc' }, take: 400, select: { id: true, poNumber: true } });
  return rows;
}

