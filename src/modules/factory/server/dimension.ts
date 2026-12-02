import 'server-only';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import type { AuthUser } from '@/lib/auth/server';
import { UserError } from '@/lib/actionResult';
import { istClock } from '@/lib/factory/hourly';
import { checkResult, samplePlan, samplePositions, sampleOk, type Reading, type SamplingRow } from '@/lib/factory/sampling';
import { instrumentUsable } from '@/lib/qa/forms';
import { d10, isoDate, logEdit, obj, optInt, reqNum, str } from '@/modules/registers/server/parse';

// Random dimension checks (spec 7B): sample size per IS 2500 Pt 1 level II from the pieces processed (table in
// `sampling_plan_rows`), the QAP quantum overrides; one marker dot per sampled piece, sample no. only here.

const day = (s: string) => new Date(`${s}T00:00:00Z`);

export async function samplingTable(): Promise<SamplingRow[]> {
  const rows = await prisma.samplingPlanRow.findMany({ where: { standard: 'IS2500-1', level: 'II' }, orderBy: { lotFrom: 'asc' } });
  return rows.map((r) => ({ lotFrom: r.lotFrom, lotTo: r.lotTo, codeLetter: r.codeLetter, sampleSize: r.sampleSize }));
}

/** Preview for the form: sample size + suggested piece positions. */
export async function previewSample(raw: unknown) {
  const i = obj(raw);
  const pcs = reqNum(i.pcsProcessed, 'Pieces processed', { min: 1, max: 1e7 });
  const plan = samplePlan(pcs, await samplingTable(), { sampleQty: optInt(i.qapSampleQty, 'QAP qty'), perPcs: optInt(i.qapPerPcs, 'QAP 1 per') });
  return { ...plan, positions: samplePositions(pcs, plan.sampleSize, Date.now() % 100000) };
}

const toNum = (v: unknown) => (v === null || v === undefined || String(v).trim() === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);
function readingsOf(v: unknown): Reading[] {
  if (!Array.isArray(v)) return [];
  return v
    .map((x) => obj(x))
    .filter((x) => String(x.param ?? '').trim())
    .slice(0, 20)
    .map((x) => ({ param: String(x.param).trim().slice(0, 60), nominal: toNum(x.nominal), plusTol: toNum(x.plusTol), minusTol: toNum(x.minusTol), actual: toNum(x.actual) }));
}

/**
 * Save a check with its samples. Sample size is computed here (never typed). Every sample must carry its
 * marker dot; out-of-limit samples make the result NOT OK. The instrument must be calibrated (F-09).
 */
export async function saveDimensionCheck(raw: unknown, user: AuthUser) {
  const i = obj(raw);
  const checkDate = isoDate(i.checkDate) ?? istClock(new Date()).date;
  if (checkDate > istClock(new Date()).date) throw new UserError('Check date is in the future.');
  const stage = String(i.stage ?? '').trim().toUpperCase().slice(0, 30);
  if (!stage) throw new UserError('Stage is required.');
  const pcsProcessed = reqNum(i.pcsProcessed, 'Pieces processed', { min: 1, max: 1e7 });
  const qapSampleQty = optInt(i.qapSampleQty, 'QAP quantity');
  const qapPerPcs = optInt(i.qapPerPcs, 'QAP 1 per N');
  const plan = samplePlan(pcsProcessed, await samplingTable(), { sampleQty: qapSampleQty, perPcs: qapPerPcs });
  const instrumentNo = str(i.instrumentNo, 60);
  if (instrumentNo) {
    const inst = await prisma.qaInstrument.findUnique({ where: { instrumentNo } });
    const fact = inst ? { instrumentNo: inst.instrumentNo, active: inst.active && inst.approvalStatus === 'APPROVED', dueDate: d10(inst.dueDate) } : undefined;
    if (!instrumentUsable(fact, checkDate)) throw new UserError(`Instrument ${instrumentNo} is not calibrated / approved for ${checkDate} (F-09). Use a calibrated instrument.`);
  }
  const rawSamples = Array.isArray(i.samples) ? i.samples.map(obj) : [];
  const samples = rawSamples.slice(0, plan.sampleSize).map((s, idx) => {
    const readings = readingsOf(s.readings);
    return { sampleNo: idx + 1, dotMarked: s.dotMarked === true || s.dotMarked === 'true', readings, ok: sampleOk(readings), remarks: str(s.remarks, 200) };
  });
  const undotted = samples.filter((s) => s.readings.length && !s.dotMarked).map((s) => s.sampleNo);
  if (undotted.length) throw new UserError(`Put one marker dot on each sampled piece and tick it (sample ${undotted.join(', ')}).`);
  const result = checkResult(samples, plan.sampleSize);
  const orderId = optInt(i.orderId, 'Order');
  const machineId = optInt(i.machineId, 'Machine');
  return prisma.$transaction(async (tx) => {
    const c = await tx.dimensionCheck.create({
      data: {
        checkDate: day(checkDate),
        orderId: orderId || null,
        machineId: machineId || null,
        stage,
        markNo: str(i.markNo, 60),
        partCode: str(i.partCode, 60),
        section: str(i.section, 60),
        pcsProcessed,
        sampleSize: plan.sampleSize,
        sampleBasis: plan.basis,
        codeLetter: plan.codeLetter,
        qapSampleQty,
        qapPerPcs,
        instrumentNo,
        result,
        remarks: str(i.remarks, 500),
        createdByName: user.name,
        samples: { create: samples.map((s) => ({ ...s, readings: s.readings.map((r) => ({ ...r, ok: null })) as unknown as Prisma.InputJsonValue })) },
      },
    });
    await logEdit(tx, user, 'dimension_checks', c.id, 'CREATED', null, { stage, pcsProcessed, sampleSize: plan.sampleSize, basis: plan.basis, result, samples: samples.length });
    return { id: c.id, result, sampleSize: plan.sampleSize };
  });
}

export async function listDimensionChecks(filter: { from?: string; to?: string; orderId?: number } = {}) {
  const rows = await prisma.dimensionCheck.findMany({
    where: {
      deletedAt: null,
      ...(filter.orderId ? { orderId: filter.orderId } : {}),
      ...(filter.from || filter.to ? { checkDate: { ...(filter.from ? { gte: day(filter.from) } : {}), ...(filter.to ? { lte: day(filter.to) } : {}) } } : {}),
    },
    include: { samples: { orderBy: { sampleNo: 'asc' } } },
    orderBy: [{ checkDate: 'desc' }, { id: 'desc' }],
    take: 200,
  });
  const orderIds = [...new Set(rows.map((r) => r.orderId).filter((x): x is number => !!x))];
  const machineIds = [...new Set(rows.map((r) => r.machineId).filter((x): x is number => !!x))];
  const [orders, machines] = await Promise.all([
    orderIds.length ? prisma.order.findMany({ where: { id: { in: orderIds } }, select: { id: true, poNumber: true } }) : [],
    machineIds.length ? prisma.machine.findMany({ where: { id: { in: machineIds } }, select: { id: true, code: true } }) : [],
  ]);
  const po = new Map(orders.map((o) => [o.id, o.poNumber]));
  const mc = new Map(machines.map((m) => [m.id, m.code]));
  return rows.map((r) => ({
    id: r.id,
    checkDate: d10(r.checkDate)!,
    order: r.orderId ? (po.get(r.orderId) ?? `#${r.orderId}`) : null,
    machine: r.machineId ? (mc.get(r.machineId) ?? `#${r.machineId}`) : null,
    stage: r.stage,
    markNo: r.markNo,
    partCode: r.partCode,
    section: r.section,
    pcsProcessed: r.pcsProcessed,
    sampleSize: r.sampleSize,
    sampleBasis: r.sampleBasis,
    codeLetter: r.codeLetter,
    instrumentNo: r.instrumentNo,
    result: r.result,
    remarks: r.remarks,
    createdByName: r.createdByName,
    samples: r.samples.map((s) => ({ sampleNo: s.sampleNo, dotMarked: s.dotMarked, ok: s.ok, readings: s.readings as unknown as Reading[], remarks: s.remarks })),
  }));
}

export async function deleteDimensionCheck(id: number, reasonRaw: unknown, user: AuthUser) {
  const reason = str(reasonRaw, 300);
  if (!reason) throw new UserError('Give the reason.');
  return prisma.$transaction(async (tx) => {
    const c = await tx.dimensionCheck.findUnique({ where: { id } });
    if (!c || c.deletedAt) throw new UserError('Check not found.');
    await tx.dimensionCheck.update({ where: { id }, data: { deletedAt: new Date() } });
    await logEdit(tx, user, 'dimension_checks', id, 'DELETED', { result: c.result }, reason);
    return { id };
  });
}

/** Options for the form: live orders and active machines. */
export async function dimensionFormOptions() {
  const [orders, machines] = await Promise.all([
    prisma.order.findMany({ orderBy: { id: 'desc' }, take: 300, select: { id: true, poNumber: true } }).catch(() => [] as { id: number; poNumber: string }[]),
    prisma.machine.findMany({ where: { active: true }, orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }], select: { id: true, code: true } }),
  ]);
  return { orders, machines };
}
