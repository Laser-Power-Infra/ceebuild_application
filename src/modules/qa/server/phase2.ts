import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { audit } from '@/modules/rm/server/common';
import type { QaFlag } from '@/lib/qa/flags';
import { LOT_TYPE_LABEL, type QaLotType, type QaStage } from '@/lib/qa/forms';
import {
  NCR_DISPOSITIONS,
  OPERATION_STAGE,
  SAMPLING_LABEL,
  firstPiecePassed,
  galvReleaseShort,
  groupForNcr,
  ncrCloseError,
  ncrFlags,
  ncrNumber,
  samplingFlags,
  samplingStatus,
  sumByMark,
  type CheckLine,
  type SamplingLot,
  type SamplingRecord,
  type SamplingRule,
  type Violation,
} from '@/lib/qa/limits';
import { GALV_RELEASE_CHECKPOINT, shortCodeOf } from '@/lib/qap/rules';
import { operationsOf } from '@/lib/planning/machines';
import { effectiveRouting, loadBoms, loadSavedRoutings } from '@/modules/production/server/data';
import { orderLots } from './service';

type Db = Prisma.TransactionClient | typeof prisma;
type Tx = Prisma.TransactionClient;
type OrderLots = Awaited<ReturnType<typeof orderLots>>;
type Row = Record<string, string>;

const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const todayIst = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const up = (s: string | null | undefined) => String(s ?? '').trim().toUpperCase();
const str = (v: unknown, max = 300) => {
  const t = String(v ?? '').trim();
  return t ? t.slice(0, max) : null;
};
const dec = (v: unknown, label: string): number | null => {
  const t = String(v ?? '').trim();
  if (!t) return null;
  const n = Number(t);
  if (!Number.isFinite(n)) throw new UserError(`${label} must be a number.`);
  return n;
};
const reqDate = (v: unknown, label: string) => {
  const t = String(v ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t) || Number.isNaN(Date.parse(t))) throw new UserError(`${label} is required (yyyy-mm-dd).`);
  return new Date(`${t}T00:00:00Z`);
};
const n = (d: Prisma.Decimal | null) => (d === null ? null : Number(d));

// ------------------------------------------------------------------ check lines (master)

type CheckLineRow = Awaited<ReturnType<typeof prisma.qaCheckLine.findMany>>[number];
const toLine = (r: CheckLineRow): CheckLine => ({
  id: r.id,
  code: r.code,
  label: r.label,
  qapSl: r.qapSl,
  form: r.form,
  stage: r.stage,
  readingKeys: r.readingKeys.split(',').map((k) => k.trim()).filter(Boolean),
  refKey: r.refKey,
  minValue: n(r.minValue),
  maxValue: n(r.maxValue),
  tolMinus: n(r.tolMinus),
  tolPlus: n(r.tolPlus),
  tolPct: r.tolPct,
  unit: r.unit,
  sampling: r.sampling as SamplingRule,
  sampleN: r.sampleN,
  sampleM: r.sampleM,
  active: r.active,
});

export async function loadCheckLines(db: Db = prisma): Promise<CheckLine[]> {
  const rows = await db.qaCheckLine.findMany({ orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }] });
  return rows.map(toLine);
}

export async function listCheckLines() {
  const rows = await prisma.qaCheckLine.findMany({ orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }] });
  return rows.map((r) => ({ ...toLine(r), id: r.id, remarks: r.remarks, sortOrder: r.sortOrder, updatedByName: r.updatedByName, updatedAt: r.updatedAt.toISOString() }));
}
export type CheckLineView = Awaited<ReturnType<typeof listCheckLines>>[number];

const SAMPLING_RULES = Object.keys(SAMPLING_LABEL) as SamplingRule[];

/** Admin / QA: add or change a check line (limits, tolerance, sampling). Audited. */
export async function saveCheckLine(input: Record<string, unknown>, user: AuthUser) {
  const id = input.id ? Number(input.id) : null;
  const code = up(str(input.code, 40)).replace(/[^A-Z0-9_]/g, '_');
  const label = str(input.label, 200);
  const form = str(input.form, 40);
  const readingKeys = str(input.readingKeys, 200);
  if (!code || !label || !form || !readingKeys) throw new UserError('Code, label, format and reading column(s) are required.');
  const sampling = (str(input.sampling, 20) ?? 'NONE') as SamplingRule;
  if (!SAMPLING_RULES.includes(sampling)) throw new UserError('Unknown sampling rule.');
  const sampleN = dec(input.sampleN, 'n');
  const sampleM = dec(input.sampleM, 'm');
  if (sampling === 'N_PER_M' && !(sampleM && sampleM > 0)) throw new UserError('"n per m pieces" needs m.');
  const data = {
    code,
    label,
    qapSl: str(input.qapSl, 20),
    form,
    stage: str(input.stage, 40),
    readingKeys: readingKeys.replace(/\s+/g, ''),
    refKey: str(input.refKey, 100),
    minValue: dec(input.minValue, 'Min'),
    maxValue: dec(input.maxValue, 'Max'),
    tolMinus: dec(input.tolMinus, 'Tolerance –'),
    tolPlus: dec(input.tolPlus, 'Tolerance +'),
    tolPct: input.tolPct === true || input.tolPct === 'true',
    unit: str(input.unit, 20),
    sampling,
    sampleN: sampleN === null ? null : Math.max(1, Math.round(sampleN)),
    sampleM: sampleM === null ? null : Math.max(1, Math.round(sampleM)),
    active: !(input.active === false || input.active === 'false'),
    sortOrder: Math.round(dec(input.sortOrder, 'Sort') ?? 0),
    remarks: str(input.remarks, 1000),
    updatedByName: user.name,
    updatedAt: new Date(),
  };
  return prisma.$transaction(async (tx) => {
    const dup = await tx.qaCheckLine.findUnique({ where: { code } });
    if (dup && dup.id !== id) throw new UserError(`Check line ${code} already exists.`);
    if (id) {
      const before = await tx.qaCheckLine.findUnique({ where: { id } });
      if (!before) throw new UserError('Check line not found.');
      await tx.qaCheckLine.update({ where: { id }, data });
      await audit(tx, user, 'qa_check_lines', id, 'ALL_FIELDS', before, data);
      return { id };
    }
    const row = await tx.qaCheckLine.create({ data });
    await audit(tx, user, 'qa_check_lines', row.id, 'ALL_FIELDS', 'NONE (New Record)', data);
    return { id: row.id };
  });
}

// ------------------------------------------------------------------ NCR (F-10)

async function shortCodeFor(db: Db, orderId: number) {
  const [q, o] = await Promise.all([
    db.orderQap.findUnique({ where: { orderId }, select: { shortCode: true } }),
    db.order.findUnique({ where: { id: orderId }, select: { docketNo: true } }),
  ]);
  return q?.shortCode ?? shortCodeOf(o?.docketNo, orderId);
}

async function nextNcrNo(tx: Tx, orderId: number) {
  const code = await shortCodeFor(tx, orderId);
  const [{ c }] = await tx.$queryRaw<{ c: number }[]>(Prisma.sql`SELECT count(*)::int AS c FROM qa_ncrs WHERE order_id = ${orderId}`);
  let serial = c + 1;
  for (;;) {
    const no = ncrNumber(code, serial);
    if (!(await tx.qaNcr.findUnique({ where: { ncrNo: no }, select: { id: true } }))) return no;
    serial++;
  }
}

/** Out-of-limit readings of a new record -> one NCR per mark (inside the record's transaction). */
export async function raiseAutoNcrs(
  tx: Tx,
  rec: { orderId: number; recordId: number; lotType: string; lotId: number | null; lotLabel: string; stage: string | null; markNo: string | null; recordDate: Date },
  violations: Violation[],
  user: AuthUser,
) {
  const out: string[] = [];
  for (const g of groupForNcr(violations)) {
    const ncrNo = await nextNcrNo(tx, rec.orderId);
    const row = await tx.qaNcr.create({
      data: {
        ncrNo,
        orderId: rec.orderId,
        qaRecordId: rec.recordId,
        checkCodes: g.codes.join(','),
        lotType: rec.lotType,
        lotId: rec.lotId,
        lotLabel: rec.lotLabel,
        markNo: g.markNo ?? rec.markNo,
        stage: rec.stage,
        raisedDate: rec.recordDate,
        defect: g.defect,
        readings: g.violations as unknown as Prisma.InputJsonValue,
        auto: true,
        createdByName: user.name,
      },
    });
    await audit(tx, user, 'qa_ncrs', row.id, 'ALL_FIELDS', 'NONE (New Record)', { ncrNo, auto: true, recordId: rec.recordId, defect: g.defect });
    out.push(ncrNo);
  }
  return out;
}

/** Out-of-limit QAP parameter readings (src/modules/qap/server/params.ts) -> one automatic NCR. */
export async function raiseEventNcr(
  tx: Tx,
  ev: { orderId: number; lotType: string; lotId: number | null; lotLabel: string; markNo: string | null; sl: string; eventDate: Date },
  codes: string[],
  defect: string,
  readings: unknown,
  user: AuthUser,
) {
  const ncrNo = await nextNcrNo(tx, ev.orderId);
  const row = await tx.qaNcr.create({
    data: {
      ncrNo,
      orderId: ev.orderId,
      qaRecordId: null,
      checkCodes: codes.join(',').slice(0, 500),
      lotType: ev.lotType,
      lotId: ev.lotId,
      lotLabel: ev.lotLabel,
      markNo: ev.markNo,
      stage: `QAP ${ev.sl}`,
      raisedDate: ev.eventDate,
      defect,
      readings: readings as Prisma.InputJsonValue,
      auto: true,
      createdByName: user.name,
    },
  });
  await audit(tx, user, 'qa_ncrs', row.id, 'ALL_FIELDS', 'NONE (New Record)', { ncrNo, auto: true, qapLine: ev.sl, defect });
  return { id: row.id, ncrNo };
}

/** A voided record takes its still-open automatic NCRs with it. */
export async function voidNcrsOfRecord(tx: Tx, recordId: number, why: string, user: AuthUser) {
  const open = await tx.qaNcr.findMany({ where: { qaRecordId: recordId, status: 'OPEN', auto: true }, select: { id: true } });
  for (const x of open) {
    await tx.qaNcr.update({ where: { id: x.id }, data: { status: 'VOID', voidReason: `Record voided: ${why}`.slice(0, 500) } });
    await audit(tx, user, 'qa_ncrs', x.id, 'status', 'OPEN', 'VOID');
  }
}

/** QA: raise an NCR by hand (visual defect, client remark…). */
export async function raiseNcr(orderId: number, input: Record<string, unknown>, user: AuthUser) {
  const defect = str(input.defect, 2000);
  if (!defect) throw new UserError('Describe the defect.');
  const lotType = (str(input.lotType, 20) ?? 'ORDER') as QaLotType;
  if (!(lotType in LOT_TYPE_LABEL)) throw new UserError('Pick the lot.');
  const raisedDate = reqDate(input.raisedDate ?? todayIst(), 'Date');
  return prisma.$transaction(async (tx) => {
    let lotId: number | null = null;
    let lotLabel = 'Whole order';
    if (lotType !== 'ORDER') {
      const lots = await orderLots(tx, orderId);
      const pool = { RM_LOT: lots.rmLots, STOCK: lots.stockLots, FAB_LOT: lots.fabLots, GALV_LOT: lots.galvLots, CONSIGNMENT: lots.consignments }[lotType];
      const lot = pool.find((l) => l.id === Number(input.lotId));
      if (!lot) throw new UserError(`Pick the ${LOT_TYPE_LABEL[lotType].toLowerCase()} of this order.`);
      lotId = lot.id;
      lotLabel = lot.label;
    }
    const ncrNo = await nextNcrNo(tx, orderId);
    const row = await tx.qaNcr.create({
      data: { ncrNo, orderId, lotType, lotId, lotLabel, markNo: up(str(input.markNo, 100)) || null, stage: str(input.stage, 40), raisedDate, defect, auto: false, createdByName: user.name },
    });
    await audit(tx, user, 'qa_ncrs', row.id, 'ALL_FIELDS', 'NONE (New Record)', { ncrNo, defect, lotType, lotId });
    return { id: row.id, ncrNo };
  });
}

/** Close an NCR: disposition (use as is needs the approval), root cause, corrective action. */
export async function closeNcr(id: number, input: Record<string, unknown>, user: AuthUser) {
  const i = {
    disposition: str(input.disposition, 20),
    approvedBy: str(input.approvedBy, 300),
    rootCause: str(input.rootCause, 2000),
    correctiveAction: str(input.correctiveAction, 2000),
    closedDate: str(input.closedDate, 10),
  };
  const err = ncrCloseError(i);
  if (err) throw new UserError(err);
  return prisma.$transaction(async (tx) => {
    const r = await tx.qaNcr.findUnique({ where: { id } });
    if (!r || r.status !== 'OPEN') throw new UserError('Open NCR not found.');
    const data = {
      status: 'CLOSED',
      disposition: i.disposition,
      dispositionApprovedBy: i.disposition === 'USE_AS_IS' ? i.approvedBy : i.approvedBy ?? null,
      rootCause: i.rootCause,
      correctiveAction: i.correctiveAction,
      closedByName: user.name,
      closedDate: reqDate(i.closedDate, 'Closed date'),
    };
    await tx.qaNcr.update({ where: { id }, data });
    await audit(tx, user, 'qa_ncrs', id, 'CLOSED', 'OPEN', { ...data, closedDate: i.closedDate });
    return { id };
  });
}

export async function voidNcr(id: number, reason: unknown, user: AuthUser) {
  const why = str(reason, 500);
  if (!why || why.length < 3) throw new UserError('Give a reason.');
  return prisma.$transaction(async (tx) => {
    const r = await tx.qaNcr.findUnique({ where: { id } });
    if (!r || r.status === 'VOID') throw new UserError('NCR not found.');
    await tx.qaNcr.update({ where: { id }, data: { status: 'VOID', voidReason: why } });
    await audit(tx, user, 'qa_ncrs', id, 'status', r.status, `VOID: ${why}`);
    return { id };
  });
}

/** NCR register (one order, or all orders). */
export async function listNcrs(f: { orderId?: number | null; status?: string | null }) {
  const rows = await prisma.qaNcr.findMany({
    where: { ...(f.orderId ? { orderId: f.orderId } : {}), ...(f.status && f.status !== 'ALL' ? { status: f.status } : {}) },
    orderBy: [{ raisedDate: 'desc' }, { id: 'desc' }],
    take: 500,
  });
  const orders = rows.length ? await prisma.order.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.orderId))] } }, select: { id: true, poNumber: true, client: true } }) : [];
  const om = new Map(orders.map((o) => [o.id, o]));
  return rows.map((r) => ({
    id: r.id,
    ncrNo: r.ncrNo,
    orderId: r.orderId,
    poNumber: om.get(r.orderId)?.poNumber ?? '',
    client: om.get(r.orderId)?.client ?? null,
    qaRecordId: r.qaRecordId,
    checkCodes: r.checkCodes,
    lotType: r.lotType,
    lotLabel: r.lotLabel,
    markNo: r.markNo,
    stage: r.stage,
    raisedDate: ymd(r.raisedDate)!,
    defect: r.defect,
    auto: r.auto,
    status: r.status,
    disposition: r.disposition,
    dispositionApprovedBy: r.dispositionApprovedBy,
    rootCause: r.rootCause,
    correctiveAction: r.correctiveAction,
    closedByName: r.closedByName,
    closedDate: ymd(r.closedDate),
    voidReason: r.voidReason,
    createdByName: r.createdByName,
  }));
}
export type NcrView = Awaited<ReturnType<typeof listNcrs>>[number];
export const NCR_DISPOSITION_KEYS = NCR_DISPOSITIONS;

// ------------------------------------------------------------------ sampling + NCR flags of an order

const STAGE_OF_OPS = (ops: string[]): Set<QaStage> => {
  const s = new Set<QaStage>();
  for (const op of ops) {
    const st = OPERATION_STAGE[op];
    if (st) s.add(st);
    if (op === 'WELDING') {
      s.add('FIT_UP');
      s.add('DPT');
    }
  }
  return s;
};

/** Sampling lots of an order: pieces, pieces per stage (from the routing) and heats. */
async function samplingLots(orderId: number, lots: OrderLots): Promise<SamplingLot[]> {
  const [boms, saved] = await Promise.all([loadBoms([orderId]), loadSavedRoutings([orderId])]);
  const stagesOf = new Map<string, Set<QaStage>>();
  for (const m of boms.get(orderId)?.marks ?? []) stagesOf.set(m.markNo, STAGE_OF_OPS(operationsOf(effectiveRouting(m, saved.get(orderId)).routing)));
  const ALL: QaStage[] = ['CUTTING', 'DRILLING', 'FIT_UP', 'WELDING', 'DPT'];
  const byStage = (lines: { markNo: string; pieces: number }[]) => {
    const out: Partial<Record<QaStage, number>> = {};
    for (const st of ALL) out[st] = lines.filter((l) => !stagesOf.has(l.markNo) || stagesOf.get(l.markNo)!.has(st)).reduce((a, l) => a + l.pieces, 0);
    return out;
  };
  const heatsFor = (marks: string[]) => {
    const set = new Set(marks);
    const h = new Set(lots.rmLots.filter((l) => l.heatNo && l.marks.some((m) => set.has(m))).map((l) => up(l.heatNo)));
    return Math.max(1, h.size);
  };
  const sum = (lines: { pieces: number }[]) => lines.reduce((a, l) => a + l.pieces, 0);
  return [
    ...lots.rmLots.map((l) => ({ lotType: 'RM_LOT' as const, id: l.id, label: l.label, marks: l.marks, pieces: l.pieces, heats: 1 })),
    ...lots.fabLots.map((l) => ({ lotType: 'FAB_LOT' as const, id: l.id, label: l.label, marks: l.marks, pieces: sum(l.lines), piecesByStage: byStage(l.lines), heats: heatsFor(l.marks) })),
    ...lots.galvLots.map((l) => ({ lotType: 'GALV_LOT' as const, id: l.id, label: l.label, marks: l.marks, pieces: sum(l.lines), heats: heatsFor(l.marks) })),
    ...lots.consignments.map((l) => ({ lotType: 'CONSIGNMENT' as const, id: l.id, label: l.label, marks: l.marks, pieces: l.pieces, heats: 1 })),
  ];
}

/** Open NCRs (every order) + sampling shortfalls (orders with a QAP) as TO BE ARRANGED items. */
export async function phase2Flags(
  db: Db,
  orderId: number,
  lots: OrderLots,
  records: { form: string; stage: string | null; lotType: string; lotId: number | null; markNo: string | null; data: Prisma.JsonValue }[],
  hasQap: boolean,
) {
  const ncrs = await db.qaNcr.findMany({ where: { orderId, status: 'OPEN' }, select: { id: true, ncrNo: true, status: true, lotType: true, lotId: true, lotLabel: true, markNo: true, defect: true } });
  const allLots = [...lots.rmLots.map((l) => ['RM_LOT', l] as const), ...lots.stockLots.map((l) => ['STOCK', l] as const), ...lots.fabLots.map((l) => ['FAB_LOT', l] as const), ...lots.galvLots.map((l) => ['GALV_LOT', l] as const), ...lots.consignments.map((l) => ['CONSIGNMENT', l] as const)];
  const flags: QaFlag[] = ncrFlags(ncrs, (t, id) => allLots.find(([lt, l]) => lt === t && l.id === id)?.[1].marks ?? []);
  if (!hasQap) return { flags, sampling: [] };
  const [lines, sl] = await Promise.all([loadCheckLines(db), samplingLots(orderId, lots)]);
  const recs: SamplingRecord[] = records.map((r) => ({ form: r.form, stage: r.stage, lotType: r.lotType, lotId: r.lotId, markNo: r.markNo, rows: ((r.data as { rows?: Row[] } | null)?.rows ?? []) as Row[] }));
  const status = samplingStatus(lines, sl, recs);
  flags.push(...samplingFlags(status, lines, sl));
  return { flags, sampling: status };
}

// ------------------------------------------------------------------ first-piece rule

/**
 * Production Entry: the first piece of a mark on a machine (setup) must pass the stage inspection
 * before more pieces are entered for that stage. Orders with a QAP only. Cutting of forming items:
 * the first-off sample verified in the drawing map (verified blank length) is the first-piece pass.
 */
export async function firstPieceState(tx: Db, orderId: number, markNo: string, operation: string, machine: { id: number; code: string }) {
  const stage = OPERATION_STAGE[operation];
  if (!stage) return { applies: false, stage: null, alreadyDone: 0, passed: true };
  const qap = await tx.orderQap.findUnique({ where: { orderId }, select: { id: true } });
  if (!qap) return { applies: false, stage, alreadyDone: 0, passed: true };
  const [[done], recs, fo] = await Promise.all([
    tx.$queryRaw<{ p: number }[]>(Prisma.sql`SELECT coalesce(sum(pieces), 0)::int AS p FROM production_entries
      WHERE order_id = ${orderId} AND mark_no = ${markNo} AND operation = ${operation} AND machine_id = ${machine.id}`),
    tx.qaRecord.findMany({ where: { orderId, form: 'STAGE', stage, voidedAt: null }, select: { id: true, result: true, markNo: true, stage: true, data: true } }),
    stage === 'CUTTING' ? tx.markFirstOff.findUnique({ where: { orderId_markNo: { orderId, markNo } }, select: { needsForming: true, verifiedBlankMm: true } }) : null,
  ]);
  if (fo?.verifiedBlankMm) return { applies: true, stage, alreadyDone: done.p, passed: true, via: 'FIRST_OFF' as const };
  const bad = recs.length
    ? await tx.qaNcr.findMany({ where: { qaRecordId: { in: recs.map((r) => r.id) }, OR: [{ status: 'OPEN' }, { disposition: 'REJECT' }] }, select: { qaRecordId: true } })
    : [];
  const badIds = new Set(bad.map((b) => b.qaRecordId));
  const passed = firstPiecePassed(
    recs.map((r) => {
      const d = (r.data ?? {}) as { header?: Row; rows?: Row[] };
      return { stage: r.stage, result: r.result, markNo: r.markNo, machine: d.header?.machine ?? null, rowMarks: (d.rows ?? []).map((x) => x.markNo ?? '').filter(Boolean), badNcr: badIds.has(r.id) };
    }),
    stage,
    markNo,
    machine.code,
  );
  return { applies: true, stage, alreadyDone: done.p, passed };
}

// ------------------------------------------------------------------ 4.1 release per fab lot

async function releaseState(db: Db, orderId: number) {
  const [qap, rels, sent] = await Promise.all([
    db.orderQap.findUnique({ where: { orderId }, select: { qapNo: true, checkpoints: { where: { sl: GALV_RELEASE_CHECKPOINT }, select: { releasedDate: true } } } }),
    db.qaFabLotRelease.findMany({ where: { orderId }, orderBy: { id: 'asc' } }),
    db.$queryRaw<{ markNo: string; pieces: number }[]>(Prisma.sql`SELECT upper(btrim(l.mark_no)) AS "markNo", sum(l.pieces)::int AS pieces
      FROM galv_challan_lines l JOIN galv_challans c ON c.id = l.challan_id WHERE c.order_id = ${orderId} AND c.direction = 'OUT' GROUP BY 1`),
  ]);
  const active = rels.filter((r) => !r.voidedAt);
  const linesOf = (r: (typeof rels)[number]) => (Array.isArray(r.lines) ? (r.lines as { markNo: string; pieces: number }[]) : []);
  return {
    qap,
    hasCheckpoint: !!qap?.checkpoints.length,
    orderReleased: ymd(qap?.checkpoints[0]?.releasedDate ?? null),
    releases: rels.map((r) => ({ id: r.id, releaseNo: r.releaseNo, releasedDate: ymd(r.releasedDate)!, lines: linesOf(r), recordsNote: r.recordsNote, releasedByName: r.releasedByName, voided: !!r.voidedAt, voidReason: r.voidReason })),
    released: sumByMark(active.flatMap(linesOf)),
    sent: sumByMark(sent),
  };
}

/** Galvanising OUT challan guard (hold point 4.1): order-level release, else releases per fab lot must cover the challan. */
export async function assertGalvLotReleased(tx: Tx, orderId: number, lines: { markNo: string; pieces: number }[]) {
  const { galv41HoldOn } = await import('./galv41Hold');
  if (!(await galv41HoldOn())) return; // exec_settings GALV_41_HOLD = false: 4.1 not a block for now (user 15-12-2026)
  const st = await releaseState(tx, orderId);
  if (!st.qap || !st.hasCheckpoint || st.orderReleased) return;
  // QAP not required for this order (Bihar / KESCo / Assam …): hold 4.1 is released automatically (Puja 20-12-2026).
  if (await import('./qapScope').then((m) => m.qapNotRequiredReason(orderId))) return;
  const short = galvReleaseShort(st.released, st.sent, sumByMark(lines));
  if (!short.length) return;
  throw new UserError(
    `Sending to galvanizing is blocked: QAP ${st.qap.qapNo} hold point 4.1 is not released for ${short
      .slice(0, 8)
      .map((s) => `${s.markNo} (released ${s.released}, already sent ${s.sent}, now ${s.wanted})`)
      .join(', ')}${short.length > 8 ? ` +${short.length - 8} more` : ''}. Record the 4.1 release for this fab lot on the order's "QA records & compliance" tab (or the order-level release on the QAP tab).`,
  );
}

export async function getFabReleases(orderId: number) {
  const st = await releaseState(prisma, orderId);
  const notReq = await import('./qapScope').then((m) => m.qapNotRequiredReason(orderId)).catch(() => null);
  if (notReq) return { hasQap: !!st.qap, hasCheckpoint: false, orderReleased: true, releases: st.releases, byMark: [] as { markNo: string; released: number; sent: number }[], autoReleased: notReq };
  const marks = [...new Set([...st.released.keys(), ...st.sent.keys()])].sort();
  return {
    hasQap: !!st.qap,
    hasCheckpoint: st.hasCheckpoint,
    orderReleased: st.orderReleased,
    releases: st.releases,
    byMark: marks.map((m) => ({ markNo: m, released: st.released.get(m) ?? 0, sent: st.sent.get(m) ?? 0 })),
    autoReleased: null as string | null,
  };
}
export type FabReleasesView = Awaited<ReturnType<typeof getFabReleases>>;

/** Record a 4.1 release for one fab lot (marks + pieces). */
export async function addFabRelease(orderId: number, input: Record<string, unknown>, user: AuthUser) {
  const releasedDate = reqDate(input.releasedDate, 'Released date');
  const raw = Array.isArray(input.lines) ? (input.lines as Record<string, unknown>[]) : [];
  const lines = raw.map((l) => ({ markNo: up(str(l?.markNo, 100)), pieces: Number(l?.pieces) })).filter((l) => l.markNo || l.pieces);
  if (!lines.length || lines.some((l) => !l.markNo || !Number.isInteger(l.pieces) || l.pieces <= 0)) throw new UserError('Each line needs a mark no. and whole pieces above 0.');
  const merged = [...sumByMark(lines)].map(([markNo, pieces]) => ({ markNo, pieces }));
  const bom = (await loadBoms([orderId])).get(orderId);
  const known = new Set((bom?.marks ?? []).map((m) => m.markNo));
  const unknown = merged.filter((l) => known.size && !known.has(l.markNo));
  if (unknown.length) throw new UserError(`Not in the order's current BOM: ${unknown.map((l) => l.markNo).join(', ')}.`);
  return prisma.$transaction(async (tx) => {
    const qap = await tx.orderQap.findUnique({ where: { orderId }, select: { qapNo: true } });
    if (!qap) throw new UserError('This order has no QAP.');
    const [{ c }] = await tx.$queryRaw<{ c: number }[]>(Prisma.sql`SELECT count(*)::int AS c FROM qa_fab_lot_releases WHERE order_id = ${orderId}`);
    const releaseNo = `${qap.qapNo}/4.1/L${String(c + 1).padStart(2, '0')}`;
    const row = await tx.qaFabLotRelease.create({
      data: { orderId, releaseNo, releasedDate, lines: merged as unknown as Prisma.InputJsonValue, recordsNote: str(input.recordsNote, 1000), releasedByName: user.name },
    });
    await audit(tx, user, 'qa_fab_lot_releases', row.id, 'ALL_FIELDS', 'NONE (New Record)', { releaseNo, releasedDate: ymd(releasedDate), lines: merged });
    return { id: row.id, releaseNo };
  });
}

export async function voidFabRelease(id: number, reason: unknown, user: AuthUser) {
  const why = str(reason, 500);
  if (!why || why.length < 3) throw new UserError('Give a reason.');
  return prisma.$transaction(async (tx) => {
    const r = await tx.qaFabLotRelease.findUnique({ where: { id } });
    if (!r || r.voidedAt) throw new UserError('Release not found.');
    await tx.qaFabLotRelease.update({ where: { id }, data: { voidedAt: new Date(), voidReason: why } });
    await audit(tx, user, 'qa_fab_lot_releases', id, 'voided', null, why);
    return { id };
  });
}
