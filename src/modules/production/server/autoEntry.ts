import { isAdminRole } from '@/lib/auth/session';
import 'server-only';
import { repeatMessage, repeatSince } from '@/lib/dedupe';
import { firstPieceState } from '@/modules/qa/server/phase2';
import { firstPieceGate } from '@/lib/qa/limits';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { isOperation, OPERATION_LABELS, type Operation } from '@/lib/planning/machines';
import { autoSplit, barsConsumed, manualSplit, piecesKg, type Allocation, type MapCandidate, type MapResult } from '@/lib/planning/autoMap';
import type { JobStep } from '@/lib/planning/jobSteps';
import { cuttingGate } from '@/modules/fabdrawings/server/sets';
import { audit, lockOrder, type Tx } from '@/modules/rm/server/common';
import { SHIFTS } from '../columns';
import { parseLabour } from '@/lib/planning/entryDetails';
import { resolveLabour, stampLabour } from './labour';
import type { AutoEntryOptions, AutoEntryPreview } from '../autoEntryTypes';
import { orderClientLabel } from '@/lib/orders/clientRef';

// Daily production entry, shop-floor version (Puja 28-11-2026 messages 8 + 9): machine (mandatory,
// from the machine master; the operation follows from it), section, cut length, pieces, operator,
// date. Everything else is mapped from the active plan (job lines of open orders with the material
// in the plant). See src/lib/planning/autoMap.ts for the priority rules.

const CUT_OPS: readonly string[] = ['CROPPING', 'SHEARING'];
type Db = Tx | typeof prisma;

/** Pieces done on a line for an operation (cut: pieces cut; other ops: whole pieces of all its steps). */
function doneFor(op: string, steps: JobStep[], bookings: { piecesCut: number; stepsDone: unknown }[]) {
  if (CUT_OPS.includes(op)) return bookings.reduce((a, b) => a + b.piecesCut, 0);
  const mine = steps.filter((s) => s.op === op && s.perPiece > 0);
  if (!mine.length) return null;
  const done: Record<string, number> = {};
  for (const b of bookings) for (const [k, v] of Object.entries((b.stepsDone as Record<string, number>) ?? {})) done[k] = (done[k] ?? 0) + Number(v || 0);
  return Math.min(...mine.map((s) => Math.floor((done[s.key] ?? 0) / s.perPiece)));
}

async function lineRows(db: Db, where: { sectionKey?: string; lengthMm?: number; orderId?: number | null }) {
  return db.productionJobLine.findMany({
    where: {
      ...(where.lengthMm ? { lengthMm: where.lengthMm } : {}),
      job: { sourceType: { in: ['STOCK', 'RECEIPT'] }, order: { cancelStatus: null }, ...(where.sectionKey ? { sectionKey: where.sectionKey } : {}), ...(where.orderId ? { orderId: where.orderId } : {}) },
    },
    include: {
      bookings: { select: { piecesCut: true, stepsDone: true } },
      job: {
        include: {
          order: { select: { id: true, poNumber: true, client: true, project: true, endClient: true, scheme: true, poDate: true, state: true, deliveryDue: true, docket: { select: { partyName: true, state: true, deliveryState: true } } } },
          cards: { where: { status: 'IN_PROGRESS' }, orderBy: { startedAt: 'asc' }, select: { id: true, cardNo: true, startedAt: true } },
        },
      },
    },
    orderBy: { id: 'asc' },
  });
}
type LineRow = Awaited<ReturnType<typeof lineRows>>[number];

function candidateOf(l: LineRow, op: string): MapCandidate | null {
  const steps = (l.steps as unknown as JobStep[]) ?? [];
  const done = doneFor(op, steps, l.bookings);
  if (done === null) return null; // this line does not need the machine's operation
  const o = l.job.order;
  const card = l.job.cards[0];
  return {
    jobLineId: l.id,
    jobId: l.jobId,
    jobNo: l.job.jobNo,
    orderId: o.id,
    poNumber: o.poNumber,
    client: orderClientLabel({ ...o, state: o.state ?? o.docket?.deliveryState ?? o.docket?.state ?? null }),
    projectRef: o.project ?? null,
    state: o.state ?? o.docket?.deliveryState ?? o.docket?.state ?? null,
    markNo: l.markNo,
    memberName: l.memberName,
    drawingNo: l.drawingNo,
    drawingRev: l.drawingRev,
    sectionKey: l.job.sectionKey,
    lengthMm: l.lengthMm ?? 0,
    pending: Math.max(0, l.piecesPlanned - done),
    cardStartedAt: card ? card.startedAt.getTime() : null,
    cardNo: card?.cardNo ?? null,
    deliveryDue: o.deliveryDue ? o.deliveryDue.toISOString().slice(0, 10) : null,
    holdReason: l.holdReason,
  };
}

/** Machines + the sections / planned cut lengths of the active plan (still pending). */
export async function autoEntryOptions(orderId: number | null): Promise<AutoEntryOptions> {
  const [machines, rows] = await Promise.all([
    prisma.machine.findMany({ where: { active: true }, orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }], select: { id: true, code: true, name: true, operation: true } }),
    lineRows(prisma, { orderId }),
  ]);
  const sections = new Map<string, { sectionKey: string; label: string; lengths: Map<number, number> }>();
  for (const l of rows) {
    if (!l.lengthMm) continue;
    const pending = l.piecesPlanned - l.bookings.reduce((a, b) => a + b.piecesCut, 0);
    const s = sections.get(l.job.sectionKey) ?? { sectionKey: l.job.sectionKey, label: l.job.sectionLabel ?? l.job.sectionKey, lengths: new Map() };
    s.lengths.set(l.lengthMm, (s.lengths.get(l.lengthMm) ?? 0) + Math.max(0, pending));
    sections.set(l.job.sectionKey, s);
  }
  return {
    machines: machines.filter((m) => isOperation(m.operation)).map((m) => ({ ...m, operation: m.operation as Operation, opLabel: OPERATION_LABELS[m.operation as Operation] })),
    sections: [...sections.values()]
      .map((s) => ({ sectionKey: s.sectionKey, label: s.label, lengths: [...s.lengths.entries()].sort((a, b) => b[0] - a[0]).map(([lengthMm, pendingCut]) => ({ lengthMm, pendingCut })) }))
      .sort((a, b) => a.label.localeCompare(b.label)),
  };
}

interface Parsed {
  machine: { id: number; code: string; operation: Operation };
  sectionKey: string;
  lengthMm: number;
  pieces: number;
  date: string;
  shift: string;
  orderId: number | null;
}

async function parse(db: Db, i: Record<string, unknown>): Promise<Parsed> {
  const machineId = Number(i.machineId);
  if (!Number.isSafeInteger(machineId) || machineId <= 0) throw new UserError('Choose the machine (from the machine master) – it is not defaulted.');
  const m = await db.machine.findUnique({ where: { id: machineId } });
  if (!m) throw new UserError('Machine not found.');
  if (!m.active) throw new UserError(`Machine ${m.code} is inactive.`);
  if (!isOperation(m.operation)) throw new UserError(`Machine ${m.code} has an unknown operation.`);
  const sectionKey = String(i.sectionKey ?? '').trim();
  if (!sectionKey) throw new UserError('Choose the section.');
  const lengthMm = Number(String(i.lengthMm ?? '').trim());
  if (!Number.isInteger(lengthMm) || lengthMm <= 0 || lengthMm > 20000) throw new UserError('Cut length must be a whole number of mm.');
  const pieces = Number(String(i.pieces ?? '').trim());
  if (!Number.isInteger(pieces) || pieces <= 0 || pieces > 100000) throw new UserError('Pieces must be a whole number above 0.');
  const date = String(i.date ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) throw new UserError('Date is required.');
  if (new Date(`${date}T00:00:00Z`).getTime() > Date.now() + 36 * 3600_000) throw new UserError('Production date cannot be in the future.');
  const shift = String(i.shift ?? 'A').toUpperCase();
  if (!(SHIFTS as readonly string[]).includes(shift)) throw new UserError('Shift must be A, B or C.');
  const orderId = Number(i.orderId) > 0 ? Number(i.orderId) : null;
  // The operation follows the machine; the shop floor may change it (e.g. HYD-PRESS used for punching).
  const op = i.operation ? String(i.operation).toUpperCase() : m.operation;
  if (!isOperation(op)) throw new UserError(`Unknown operation ${op}.`);
  return { machine: { id: m.id, code: m.code, operation: op }, sectionKey, lengthMm, pieces, date, shift, orderId };
}

async function candidates(db: Db, p: Parsed) {
  const rows = await lineRows(db, { sectionKey: p.sectionKey, lengthMm: p.lengthMm, orderId: p.orderId });
  const cands = rows.map((l) => candidateOf(l, p.machine.operation)).filter((c): c is MapCandidate => c !== null);
  if (!cands.length) {
    const other = rows.length ? ` (the planned marks of this length do not need ${OPERATION_LABELS[p.machine.operation]})` : '';
    throw new UserError(`Not in cutting plan: no planned mark of ${p.sectionKey} at ${p.lengthMm} mm${p.orderId ? ' on this order' : ''}${other}. No unplanned cutting.`);
  }
  return { rows, cands };
}

function splitOf(cands: MapCandidate[], pieces: number, split: unknown): MapResult {
  if (!Array.isArray(split)) return autoSplit(cands, pieces);
  const chosen: Allocation[] = split.map((s) => ({ jobLineId: Number((s as Allocation).jobLineId), pieces: Number((s as Allocation).pieces) }));
  try {
    return manualSplit(cands, pieces, chosen);
  } catch (e) {
    throw new UserError((e as Error).message);
  }
}

async function kgPerMOf(db: Db, sectionKey: string) {
  const s = await db.sectionMaster.findUnique({ where: { sectionKey }, select: { kgPerM: true, label: true } });
  return { kgPerM: s ? s.kgPerM.toNumber() : null, label: s?.label ?? null };
}

/** The split shown before saving (plan priority, or the split typed by Satya). */
export async function previewAutoEntry(i: Record<string, unknown>): Promise<AutoEntryPreview> {
  const p = await parse(prisma, i);
  const { cands } = await candidates(prisma, p);
  const r = splitOf(cands, p.pieces, i.split);
  const { kgPerM, label } = await kgPerMOf(prisma, p.sectionKey);
  const gates: string[] = [];
  if (CUT_OPS.includes(p.machine.operation)) {
    for (const oid of [...new Set(r.split.filter((s) => s.pieces > 0).map((s) => s.orderId))]) {
      const g = await cuttingGate(oid);
      if (!g.ok) gates.push(`PO ${r.split.find((s) => s.orderId === oid)!.poNumber}: ${g.reason}`);
    }
  }
  return {
    machineCode: p.machine.code,
    operation: p.machine.operation,
    sectionLabel: label ?? p.sectionKey,
    kgPerM,
    split: r.split.map((s) => ({ ...s, wtKg: piecesKg(s.pieces, p.lengthMm, kgPerM) })),
    allocated: r.allocated,
    excess: r.excess,
    edited: r.edited,
    totalKg: piecesKg(p.pieces, p.lengthMm, kgPerM),
    cuttingHeld: gates,
  };
}

/** Save: bookings on the job lines, production entries per mark, bars consumed, excess to stock. */
export async function saveAutoEntry(i: Record<string, unknown>, user: AuthUser) {
  // In-house / contractor labour (user 05-12-2026) on the log and its production_entries rows.
  const labour = await resolveLabour(parseLabour(i));
  return prisma.$transaction(
    async (tx) => {
      const r = await saveAutoEntryIn(tx, i, user);
      await stampLabour(tx, r.logId, labour);
      return r;
    },
    { timeout: 60_000, maxWait: 10_000 },
  );
}

/** saveAutoEntry inside the caller's transaction (the daily entry screen saves its own row with it). */
export async function saveAutoEntryIn(tx: Tx, i: Record<string, unknown>, user: AuthUser) {
  const pre = await parse(tx, i);
  const preCands = (await candidates(tx, pre)).cands;
  const orderIds = [...new Set(preCands.map((c) => c.orderId))].sort((a, b) => a - b);
  const overrideReason = String(i.overrideReason ?? '').trim();
  return (async () => {
      for (const id of orderIds) await lockOrder(tx, id);
      const p = await parse(tx, i);
      // No duplicate entry (05-12-2026): the same machine + section + length + pieces + date just saved = double tap.
      if (i.confirmRepeat !== true) {
        const rep = await tx.productionLog.findFirst({ where: { entryDate: new Date(`${p.date}T00:00:00Z`), shift: p.shift, machineId: p.machine.id, sectionKey: p.sectionKey, lengthMm: p.lengthMm, pieces: p.pieces, createdById: user.id, createdAt: { gte: repeatSince() } }, select: { id: true } });
        if (rep) throw new UserError(repeatMessage('production entry', `log ${rep.id}`));
      }
      const { rows, cands } = await candidates(tx, p);
      const r = splitOf(cands, p.pieces, i.split);
      // Pieces that match marks on hold are required, not excess: they wait for the hold to clear.
      const held = r.split.filter((s) => s.holdReason && s.pending > 0);
      if (r.excess > 0 && held.length) {
        throw new UserError(`${r.excess} piece(s) match marks on hold – ${[...new Set(held.map((s) => `${s.poNumber}/${s.markNo}: ${s.holdReason}`))].slice(0, 3).join('; ')}. Clear the hold (drawing detail) before booking them.`);
      }
      if (r.excess > 0 && i.confirmExcess !== true) {
        throw new UserError(`${r.excess} piece(s) are beyond the balance required ("Excess – not required"). Check the split, then confirm to keep them as stock / WIP.`);
      }
      const isCut = CUT_OPS.includes(p.machine.operation);
      const { kgPerM, label } = await kgPerMOf(tx, p.sectionKey);
      const used = r.split.filter((s) => s.pieces > 0);
      // Cutting gate (fabrication drawing confirmed by production), per order cut for.
      let gateNote: string | null = null;
      if (isCut) {
        const held: string[] = [];
        for (const oid of [...new Set(used.map((s) => s.orderId))]) {
          const g = await cuttingGate(oid);
          if (!g.ok) held.push(`PO ${used.find((s) => s.orderId === oid)!.poNumber}: ${g.reason}`);
        }
        if (held.length) {
          if (!isAdminRole(user.role) || !overrideReason) throw new UserError(`Cutting held – ${held.join('; ')}${isAdminRole(user.role) ? ' Give an override reason to record it anyway.' : ' Until production confirms the drawing (or an Admin overrides with a reason).'}`);
          gateNote = `${held.join('; ')} Override: ${overrideReason}`.slice(0, 1000);
        }
      }
      // QA phase 2 first-piece rule (orders with a QAP): per mark on this machine (setup).
      let firstPieceNote: string | null = null;
      {
        const blocked: string[] = [];
        for (const s of used) {
          const mark = s.markNo.trim().toUpperCase();
          const fp = await firstPieceState(tx, s.orderId, mark, p.machine.operation, p.machine);
          if (fp.applies && !firstPieceGate({ operation: p.machine.operation, alreadyDone: fp.alreadyDone, pieces: s.pieces, passed: fp.passed }).ok) blocked.push(`PO ${s.poNumber}/${mark}`);
        }
        if (blocked.length) {
          const why = String(i.firstPieceOverride ?? '').trim() || overrideReason;
          const msg = `FIRST PIECE INSPECTION TO BE ARRANGED for ${blocked.slice(0, 5).join(', ')}${blocked.length > 5 ? ` +${blocked.length - 5}` : ''}: book 1 piece, pass the stage inspection (order → QA records), then the rest.`;
          // Puja 10-12-2026: never a block – the entry saves, the first-piece inspection stays "to be arranged" (logged).
          firstPieceNote = `${msg} Not blocking (Puja 10-12-2026)${why ? ` – reason: ${why}` : ''}`.slice(0, 1000);
        }
      }
      const entryDate = new Date(`${p.date}T00:00:00Z`);
      const operatorName = String(i.operatorName ?? '').trim().slice(0, 100) || null;
      const remarks = String(i.remarks ?? '').trim().slice(0, 1000) || null;
      const log = await tx.productionLog.create({
        data: {
          entryDate,
          shift: p.shift,
          machineId: p.machine.id,
          operation: p.machine.operation,
          sectionKey: p.sectionKey,
          sectionLabel: label ?? p.sectionKey,
          lengthMm: p.lengthMm,
          pieces: p.pieces,
          allocated: r.allocated,
          excess: r.excess,
          splitEdited: r.edited,
          operatorName,
          remarks,
          createdById: user.id,
          createdByName: user.name,
        },
      });
      const auto = autoSplit(cands, p.pieces);
      await audit(tx, user, 'production_logs', log.id, 'CREATED', null, {
        machine: p.machine.code,
        operation: p.machine.operation,
        section: p.sectionKey,
        lengthMm: p.lengthMm,
        pieces: p.pieces,
        split: used.map((s) => `${s.poNumber}/${s.markNo}:${s.pieces}`),
        excess: r.excess,
      });
      if (r.edited) {
        await audit(tx, user, 'production_logs', log.id, 'SPLIT_CHANGED', auto.split.filter((s) => s.pieces > 0).map((s) => `${s.poNumber}/${s.markNo}:${s.pieces}`), used.map((s) => `${s.poNumber}/${s.markNo}:${s.pieces}`));
      }
      if (gateNote) await audit(tx, user, 'production_logs', log.id, 'CUTTING_GATE_OVERRIDE', null, gateNote);
      if (firstPieceNote) await audit(tx, user, 'production_logs', log.id, 'FIRST_PIECE_OVERRIDE', null, firstPieceNote);

      const byId = new Map(rows.map((l) => [l.id, l]));
      for (const s of used) {
        const l = byId.get(s.jobLineId)!;
        const steps = (l.steps as unknown as JobStep[]) ?? [];
        const stepsDone: Record<string, number> = {};
        if (!isCut) for (const st of steps) if (st.op === p.machine.operation && st.perPiece > 0) stepsDone[st.key] = st.perPiece * s.pieces;
        await tx.productionJobBooking.create({
          data: {
            jobLineId: l.id,
            cardId: l.job.cards[0]?.id ?? null,
            entryDate,
            shift: p.shift,
            piecesCut: isCut ? s.pieces : 0,
            stepsDone,
            remarks: `Auto-mapped: production entry #${log.id} (${p.machine.code})`,
            bookedByName: user.name,
          },
        });
        const e = await tx.productionEntry.create({
          data: {
            orderId: s.orderId,
            entryDate,
            shift: p.shift,
            machineId: p.machine.id,
            operation: p.machine.operation,
            markNo: s.markNo.trim().toUpperCase(),
            pieces: s.pieces,
            operatorName,
            remarks: [`Job ${s.jobNo}${s.cardNo ? ` · card ${s.cardNo}` : ''}`, remarks].filter(Boolean).join(' · '),
            createdById: user.id,
            createdByName: user.name,
            logId: log.id,
            jobLineId: l.id,
            sectionKey: p.sectionKey,
            lengthMm: p.lengthMm,
            autoMapped: true,
          },
        });
        await audit(tx, user, 'production_entries', e.id, 'CREATED (auto-mapped)', null, { log: log.id, po: s.poNumber, mark: s.markNo, pieces: s.pieces, job: s.jobNo, wtKg: piecesKg(s.pieces, p.lengthMm, kgPerM) });
      }

      // Bars / offcuts consumed (cutting): from the pieces cut on each job and its pattern.
      if (isCut) {
        for (const jobId of [...new Set(used.map((s) => s.jobId))]) {
          const job = await tx.productionJob.findUnique({ where: { id: jobId }, include: { lines: { include: { bookings: { select: { piecesCut: true } } } } } });
          if (!job) continue;
          const perBar = Array.isArray(job.pattern) ? (job.pattern as number[]).length : 0;
          const cut = job.lines.reduce((a, l) => a + l.bookings.reduce((b, x) => b + x.piecesCut, 0), 0);
          const target = barsConsumed(cut, perBar, job.bars);
          const inc = target - job.barsPulled;
          if (inc <= 0) continue;
          await tx.productionJob.update({ where: { id: jobId }, data: { barsPulled: { increment: inc } } });
          await audit(tx, user, 'production_jobs', jobId, 'bars consumed (auto, production entry)', job.barsPulled, target);
          if (job.sourceType === 'STOCK' && job.sourceId) {
            const st = await tx.rmStoreStock.findUnique({ where: { id: job.sourceId } });
            if (st) {
              const take = Math.min(st.qty, inc);
              await tx.rmStoreStock.update({ where: { id: st.id }, data: { qty: st.qty - take, active: st.qty - take > 0, updatedByName: user.name } });
              await audit(tx, user, 'rm_store_stock', st.id, 'qty (consumed by production entry)', st.qty, `${st.qty - take} (job ${job.jobNo}, entry #${log.id})`);
            }
          }
        }
      }

      // Excess: kept as stock / WIP against the section and length (never allocated silently).
      let excessStockId: number | null = null;
      if (r.excess > 0 && isCut) {
        const st = await tx.rmStoreStock.create({
          data: {
            section: label ?? p.sectionKey,
            sectionKey: p.sectionKey,
            lengthMm: p.lengthMm,
            qty: r.excess,
            kind: 'OFFCUT',
            forPieceLengthMm: p.lengthMm,
            note: `Excess – not required: cut pieces from production entry #${log.id} (${p.machine.code}, ${p.date}) – WIP`,
            createdByName: user.name,
          },
        });
        excessStockId = st.id;
        await tx.productionLog.update({ where: { id: log.id }, data: { excessStockId } });
        await audit(tx, user, 'rm_store_stock', st.id, 'ALL_FIELDS', 'NONE (New Record)', { excessOf: log.id, sectionKey: p.sectionKey, lengthMm: p.lengthMm, qty: r.excess });
      }
      return { logId: log.id, allocated: r.allocated, excess: r.excess, excessStockId, marks: used.map((s) => `${s.poNumber} / ${s.markNo} × ${s.pieces}`) };
  })();
}

/**
 * Cutting-plan job lines of the order for this section + length needing the operation:
 * OPEN = at least one line can take pieces, HELD = all on hold (reasons), NONE = no plan line.
 */
export async function planLineState(db: Db, orderId: number, sectionKey: string, lengthMm: number, op: string): Promise<{ state: 'OPEN' | 'HELD' | 'NONE'; holds: string[] }> {
  const rows = await lineRows(db, { sectionKey, lengthMm, orderId });
  const c = rows.map((l) => candidateOf(l, op)).filter((x): x is MapCandidate => x !== null);
  if (!c.length) return { state: 'NONE', holds: [] };
  if (c.some((x) => !x.holdReason && x.pending > 0)) return { state: 'OPEN', holds: [] };
  if (c.every((x) => x.pending <= 0)) return { state: 'OPEN', holds: [] };
  return { state: 'HELD', holds: [...new Set(c.filter((x) => x.holdReason).map((x) => `${x.markNo}: ${x.holdReason}`))] };
}

/** Pending pieces of the order's plan lines per section + length (for the cut-length dropdown). */
export async function planLengths(orderId: number) {
  const rows = await lineRows(prisma, { orderId });
  const out = new Map<string, number>();
  for (const l of rows) {
    if (!l.lengthMm) continue;
    const k = `${l.job.sectionKey}|${l.lengthMm}`;
    out.set(k, (out.get(k) ?? 0) + Math.max(0, l.piecesPlanned - l.bookings.reduce((a, b) => a + b.piecesCut, 0)));
  }
  return out;
}
