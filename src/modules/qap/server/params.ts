import { isAdminRole } from '@/lib/auth/session';
import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { audit, type Tx } from '@/modules/rm/server/common';
import type { QaFlag } from '@/lib/qa/flags';
import { LOT_TYPE_LABEL, instrumentUsable, type QaLotType } from '@/lib/qa/forms';
import {
  SAMPLING_BASIS_LABEL,
  evaluateParams,
  formatsOf,
  lineCounters,
  lotTypesFor,
  nearestTemplate,
  violationsText,
  type CounterLot,
  type EventFact,
  type QapLineDef,
  type QapParamDef,
  type SamplingBasis,
} from '@/lib/qa/qapParams';

// QAP parameter engine, server side (Puja 01-12-2026, QAP inspection database spec). Master
// templates (order_id null) are seeded by the migration; every order gets a copy of the nearest
// master when its QAP is generated (or by "Load parameters" on the QA tab), and inspection events
// are recorded per QAP line at its scope. Limits -> automatic NCR (F-10) through the QA phase 2 NCR
// register; sampling shortfalls and missing evidence are TO BE ARRANGED items.

type Db = Prisma.TransactionClient | typeof prisma;
const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const todayIst = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const str = (v: unknown, max = 300) => {
  const t = String(v ?? '').trim();
  return t ? t.slice(0, max) : null;
};
const dec = (v: Prisma.Decimal | null) => (v === null ? null : Number(v));
const decIn = (v: unknown, label: string): number | null => {
  const t = String(v ?? '').trim();
  if (!t) return null;
  const n = Number(t);
  if (!Number.isFinite(n)) throw new UserError(`${label} must be a number.`);
  return n;
};
const QA_FILE_PREFIX = 'qa-records/';
const fileKey = (v: unknown) => {
  const k = String(v ?? '');
  return k.startsWith(QA_FILE_PREFIX) && !k.includes('..') ? k : null;
};

// ------------------------------------------------------------------ settings

export const PARAM_SETTING_DEFAULTS = { SAMPLE_PCT: 10, FLAG_SHORTFALL: 1, BLANK_ROWS: 12 } as const;
export type ParamSettingKey = keyof typeof PARAM_SETTING_DEFAULTS;

export async function paramSettings(db: Db = prisma): Promise<Record<ParamSettingKey, number>> {
  const rows = await db.qapParamSetting.findMany();
  const out = { ...PARAM_SETTING_DEFAULTS } as Record<ParamSettingKey, number>;
  for (const r of rows) if (r.key in out) out[r.key as ParamSettingKey] = Number(r.value);
  return out;
}

export async function saveParamSetting(key: unknown, value: unknown, user: AuthUser) {
  const k = String(key ?? '') as ParamSettingKey;
  if (!(k in PARAM_SETTING_DEFAULTS)) throw new UserError('Unknown setting.');
  const v = decIn(value, 'Value');
  if (v === null || v < 0) throw new UserError('Value must be 0 or more.');
  return prisma.$transaction(async (tx) => {
    const before = await tx.qapParamSetting.findUnique({ where: { key: k } });
    await tx.qapParamSetting.upsert({ where: { key: k }, create: { key: k, value: v, updatedByName: user.name }, update: { value: v, updatedByName: user.name, updatedAt: new Date() } });
    await audit(tx, user, 'qap_param_settings', 0, k, before ? Number(before.value) : null, v);
    return { key: k, value: v };
  });
}

// ------------------------------------------------------------------ sets

type LineRow = Prisma.QapParamLineGetPayload<{ include: { params: true } }>;

const toParam = (p: LineRow['params'][number]): QapParamDef => ({
  id: p.id,
  code: p.code,
  name: p.name,
  ptype: p.ptype,
  unit: p.unit,
  minValue: dec(p.minValue),
  maxValue: dec(p.maxValue),
  target: p.target,
  expected: p.expected,
  ruleText: p.ruleText,
  ruleFn: p.ruleFn,
  tolMinus: dec(p.tolMinus),
  tolPlus: dec(p.tolPlus),
  perScope: p.perScope,
  evidence: p.evidence,
});

const toLine = (l: LineRow): QapLineDef & { id: number; checkType: string | null; mRole: string | null } => ({
  id: l.id,
  sl: l.sl,
  stageNo: l.stageNo,
  stageTitle: l.stageTitle,
  appStage: l.appStage,
  component: l.component,
  characteristic: l.characteristic,
  cls: l.cls,
  checkType: l.checkType,
  quantumText: l.quantumText,
  samplingBasis: l.samplingBasis,
  samplingMin: l.samplingMin,
  norms: l.norms,
  recordText: l.recordText,
  formatCode: l.formatCode,
  mRole: l.mRole,
  cRole: l.cRole,
  stageGateText: l.stageGateText,
  lotType: l.lotType,
  params: [...l.params].sort((a, b) => a.sortOrder - b.sortOrder).map(toParam),
});

async function linesOf(db: Db, setId: number) {
  const rows = await db.qapParamLine.findMany({ where: { setId }, include: { params: true }, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] });
  return rows.map(toLine);
}

export async function orderParamSet(db: Db, orderId: number) {
  return db.qapParamSet.findFirst({ where: { orderId, deletedAt: null }, orderBy: { id: 'desc' } });
}

/** A set (master or an order's copy) with its lines and parameters. */
export async function loadParamSet(db: Db, setId: number) {
  const set = await db.qapParamSet.findUnique({ where: { id: setId } });
  if (!set) return null;
  return { set, lines: await linesOf(db, set.id), formats: formatsOf(set.specMeta) };
}

export async function listMasterSets(db: Db = prisma) {
  const rows = await db.qapParamSet.findMany({ where: { orderId: null, deletedAt: null }, orderBy: { id: 'asc' }, include: { _count: { select: { lines: true } } } });
  return rows.map((s) => ({ id: s.id, code: s.code, qapNo: s.qapNo, rev: s.rev, title: s.title, productFamily: s.productFamily, status: s.status, lines: s._count.lines }));
}

async function orderText(db: Db, orderId: number) {
  const o = await db.order.findUnique({ where: { id: orderId }, select: { client: true, endClient: true, project: true, lines: { select: { itemName: true, ourItemName: true } } } });
  if (!o) throw new UserError('Order not found.');
  return [o.client, o.endClient, o.project, ...o.lines.flatMap((l) => [l.itemName, l.ourItemName])].filter(Boolean).join(' ');
}

/**
 * Copy the nearest approved master (or the one picked) with all lines and parameters to the order.
 * Existing copy = nothing (returns it), unless `replace` (only while no event is recorded on it).
 */
export async function copyParamSetToOrder(tx: Tx, orderId: number, user: AuthUser, opts: { sourceSetId?: number | null; replace?: boolean } = {}) {
  const existing = await orderParamSet(tx, orderId);
  if (existing && !opts.replace) return { setId: existing.id, copied: false, source: existing.sourceSetId };
  if (existing) {
    const n = await tx.qapInspectionEvent.count({ where: { setId: existing.id, voidedAt: null } });
    if (n) throw new UserError(`The order's parameter set already has ${n} inspection record(s). Edit its limits instead of replacing it.`);
    await tx.qapParamSet.update({ where: { id: existing.id }, data: { deletedAt: new Date() } });
    await audit(tx, user, 'qap_param_sets', existing.id, 'deleted_at', null, 'replaced');
  }
  const masters = await tx.qapParamSet.findMany({ where: { orderId: null, deletedAt: null }, select: { id: true, status: true, matchKeywords: true } });
  const src = opts.sourceSetId ? masters.find((m) => m.id === opts.sourceSetId) ?? null : nearestTemplate(masters, await orderText(tx, orderId));
  if (!src) {
    if (opts.sourceSetId) throw new UserError('Template not found.');
    return { setId: null, copied: false, source: null };
  }
  const master = (await tx.qapParamSet.findUnique({ where: { id: src.id } }))!;
  const qap = await tx.orderQap.findUnique({ where: { orderId }, select: { qapNo: true, rev: true } });
  const set = await tx.qapParamSet.create({
    data: {
      code: `${master.code}#${orderId}`,
      qapNo: qap?.qapNo ?? master.qapNo,
      rev: qap ? String(qap.rev) : '0',
      orderId,
      productFamily: master.productFamily,
      title: master.title,
      matchKeywords: master.matchKeywords,
      status: 'DRAFT',
      sourceSetId: master.id,
      specMeta: master.specMeta as Prisma.InputJsonValue,
      createdByName: user.name,
    },
  });
  const lines = await tx.qapParamLine.findMany({ where: { setId: master.id }, include: { params: true }, orderBy: { sortOrder: 'asc' } });
  for (const l of lines) {
    const { id: _id, setId: _s, params, ...rest } = l;
    void _id;
    void _s;
    const nl = await tx.qapParamLine.create({ data: { ...rest, recordedAgainst: rest.recordedAgainst as Prisma.InputJsonValue, setId: set.id } });
    if (params.length) {
      await tx.qapParam.createMany({
        data: params.map(({ id: _pid, lineId: _lid, updatedAt: _u, ...p }) => {
          void _pid;
          void _lid;
          void _u;
          return { ...p, lineId: nl.id, updatedByName: user.name };
        }),
      });
    }
  }
  await audit(tx, user, 'qap_param_sets', set.id, 'ALL_FIELDS', 'NONE (New Record)', { orderId, from: `${master.qapNo} Rev ${master.rev} (${master.code})`, lines: lines.length, params: lines.reduce((a, l) => a + l.params.length, 0) });
  return { setId: set.id, copied: true, source: master.id };
}

export async function loadOrderParams(orderId: number, sourceSetId: unknown, replace: unknown, user: AuthUser) {
  return prisma.$transaction((tx) => copyParamSetToOrder(tx, orderId, user, { sourceSetId: sourceSetId ? Number(sourceSetId) : null, replace: replace === true || replace === 'true' }), { timeout: 60000 });
}

/** Edit a parameter's limits (order copy: QA / Admin; master template: Admin only). Audited. */
export async function saveQapParam(paramId: number, input: Record<string, unknown>, user: AuthUser) {
  return prisma.$transaction(async (tx) => {
    const p = await tx.qapParam.findUnique({ where: { id: paramId }, include: { line: { include: { set: true } } } });
    if (!p) throw new UserError('Parameter not found.');
    if (p.line.set.orderId === null && !isAdminRole(user.role)) throw new UserError('Master template limits are changed by an Admin only (Puja approves template wording).');
    const data = {
      minValue: decIn(input.minValue, 'Min'),
      maxValue: decIn(input.maxValue, 'Max'),
      target: str(input.target, 100),
      tolMinus: decIn(input.tolMinus, 'Tolerance –'),
      tolPlus: decIn(input.tolPlus, 'Tolerance +'),
      unit: str(input.unit, 20),
      ruleText: str(input.ruleText, 500),
      evidence: input.evidence === true || input.evidence === 'true',
      remarks: str(input.remarks, 500),
      updatedByName: user.name,
      updatedAt: new Date(),
    };
    if (data.minValue !== null && data.maxValue !== null && data.minValue > data.maxValue) throw new UserError('Min is above max.');
    const before = { minValue: dec(p.minValue), maxValue: dec(p.maxValue), target: p.target, tolMinus: dec(p.tolMinus), tolPlus: dec(p.tolPlus), unit: p.unit, ruleText: p.ruleText, evidence: p.evidence, remarks: p.remarks };
    await tx.qapParam.update({ where: { id: p.id }, data });
    await audit(tx, user, 'qap_params', p.id, `${p.line.sl} ${p.code}`, before, { ...data, updatedAt: undefined });
    return { id: p.id };
  });
}

/** Admin: sampling basis / minimum count of a line. Audited. */
export async function saveQapLineSampling(lineId: number, input: Record<string, unknown>, user: AuthUser) {
  const basis = String(input.samplingBasis ?? '') as SamplingBasis;
  if (!(basis in SAMPLING_BASIS_LABEL)) throw new UserError('Unknown sampling basis.');
  const min = decIn(input.samplingMin, 'Minimum count');
  return prisma.$transaction(async (tx) => {
    const l = await tx.qapParamLine.findUnique({ where: { id: lineId }, include: { set: true } });
    if (!l) throw new UserError('QAP line not found.');
    if (l.set.orderId === null && !isAdminRole(user.role)) throw new UserError('Master template lines are changed by an Admin only.');
    const data = { samplingBasis: basis, samplingMin: min === null ? null : Math.max(1, Math.round(min)) };
    await tx.qapParamLine.update({ where: { id: l.id }, data });
    await audit(tx, user, 'qap_param_lines', l.id, `${l.sl} sampling`, { samplingBasis: l.samplingBasis, samplingMin: l.samplingMin }, data);
    return { id: l.id };
  });
}

// ------------------------------------------------------------------ lots of an order (passed in by the QA service)

export interface ParamLots {
  rmLots: { id: number; label: string; marks: string[]; pieces: number; heatNo: string | null }[];
  fabLots: { id: number; label: string; marks: string[]; lines: { markNo: string; pieces: number }[] }[];
  galvLots: { id: number; label: string; marks: string[]; lines: { markNo: string; pieces: number }[] }[];
  consignments: { id: number; label: string; marks: string[]; pieces: number }[];
}

export function counterLots(lots: ParamLots): CounterLot[] {
  const sum = (l: { pieces: number }[]) => l.reduce((a, x) => a + x.pieces, 0);
  return [
    ...lots.rmLots.map((l) => ({ lotType: 'RM_LOT' as const, id: l.id, label: l.label, marks: l.marks, pieces: l.pieces })),
    ...lots.fabLots.map((l) => ({ lotType: 'FAB_LOT' as const, id: l.id, label: l.label, marks: l.marks, pieces: sum(l.lines) })),
    ...lots.galvLots.map((l) => ({ lotType: 'GALV_LOT' as const, id: l.id, label: l.label, marks: l.marks, pieces: sum(l.lines) })),
    ...lots.consignments.map((l) => ({ lotType: 'CONSIGNMENT' as const, id: l.id, label: l.label, marks: l.marks, pieces: l.pieces })),
  ];
}

async function eventFacts(db: Db, setId: number) {
  const rows = await db.qapInspectionEvent.findMany({ where: { setId, voidedAt: null }, select: { sl: true, lotType: true, lotId: true, markNo: true, sampleCount: true, fileKey: true, status: true } });
  return rows.map((e): EventFact => ({ lineSl: e.sl, lotType: e.lotType, lotId: e.lotId, markNo: e.markNo, sampleCount: e.sampleCount, hasFile: !!e.fileKey, status: e.status }));
}

/**
 * TO BE ARRANGED items of the order's parameter set: sampling shortfall per line and lot, and events
 * whose line needs an evidence file (TC, NABL report, weighbridge slip, DCC, photo) without one.
 */
export async function paramFlags(db: Db, orderId: number, lots: ParamLots): Promise<{ flags: QaFlag[]; counters: ReturnType<typeof lineCounters> }> {
  const set = await orderParamSet(db, orderId);
  if (!set) return { flags: [], counters: [] };
  const [settings, lines, events, noFile] = await Promise.all([
    paramSettings(db),
    linesOf(db, set.id),
    eventFacts(db, set.id),
    db.qapInspectionEvent.findMany({ where: { setId: set.id, voidedAt: null, fileKey: null }, select: { id: true, sl: true, lotType: true, lotId: true, lotLabel: true, markNo: true, lineId: true } }),
  ]);
  const cl = counterLots(lots);
  const counters = lineCounters(lines, cl, events, settings.SAMPLE_PCT);
  if (!settings.FLAG_SHORTFALL) return { flags: [], counters };
  const byLine = new Map(lines.map((l) => [l.sl, l]));
  const flags: QaFlag[] = counters
    .filter((c) => c.done < c.required)
    .map((c) => {
      const l = byLine.get(c.sl)!;
      return {
        lotType: c.lotType,
        lotId: c.lotId,
        lotLabel: c.lotLabel,
        code: `QAP_${c.sl}`,
        label: `QAP ${c.sl} ${l.component.slice(0, 40).toUpperCase()}: ${c.done} OF ${c.required} – TO BE ARRANGED`,
        qapSl: c.sl,
        closesWith: 'QAP_LINE' as const,
        marks: cl.find((x) => x.lotType === c.lotType && x.id === c.lotId)?.marks ?? [],
        detail: `${SAMPLING_BASIS_LABEL[l.samplingBasis as SamplingBasis] ?? l.samplingBasis} · ${l.quantumText ?? ''}`.slice(0, 300),
      };
    });
  const evidenceLines = new Set(lines.filter((l) => l.params.some((p) => p.evidence)).map((l) => l.id));
  for (const e of noFile.filter((x) => evidenceLines.has(x.lineId))) {
    const lot = cl.find((x) => x.lotType === e.lotType && x.id === e.lotId);
    flags.push({
      lotType: e.lotType as QaLotType,
      lotId: e.lotId,
      lotLabel: e.lotLabel ?? 'Whole order',
      code: `QAP_EVID_${e.id}`,
      label: `QAP ${e.sl} EVIDENCE FILE TO BE ARRANGED`,
      qapSl: e.sl,
      closesWith: 'QAP_LINE',
      marks: e.markNo ? [e.markNo.toUpperCase()] : lot?.marks ?? [],
      detail: `Record #${e.id}: attach ${byLine.get(e.sl)?.params.filter((p) => p.evidence).map((p) => p.name).join(' / ')}`,
    });
  }
  return { flags, counters };
}

// ------------------------------------------------------------------ order view

export async function getOrderParams(orderId: number, lots: ParamLots) {
  const set = await orderParamSet(prisma, orderId);
  const masters = await listMasterSets();
  if (!set) return { set: null, masters, lines: [], counters: [], events: [], formats: formatsOf(null), lotOptions: [] as ReturnType<typeof lotOptionsOf> };
  const [lines, ev, pf] = await Promise.all([
    linesOf(prisma, set.id),
    prisma.qapInspectionEvent.findMany({ where: { setId: set.id }, include: { values: true }, orderBy: [{ eventDate: 'desc' }, { id: 'desc' }], take: 1000 }),
    paramFlags(prisma, orderId, lots),
  ]);
  return {
    set: { id: set.id, code: set.code, qapNo: set.qapNo, rev: set.rev, title: set.title, status: set.status, sourceSetId: set.sourceSetId },
    masters,
    lines,
    counters: pf.counters,
    events: ev.map(eventView),
    formats: formatsOf(set.specMeta),
    lotOptions: lotOptionsOf(lots),
  };
}
export type OrderParamsView = Awaited<ReturnType<typeof getOrderParams>>;

function lotOptionsOf(lots: ParamLots) {
  return [
    ...lots.rmLots.map((l) => ({ lotType: 'RM_LOT' as QaLotType, id: l.id, label: l.label, marks: l.marks })),
    ...lots.fabLots.map((l) => ({ lotType: 'FAB_LOT' as QaLotType, id: l.id, label: l.label, marks: l.marks })),
    ...lots.galvLots.map((l) => ({ lotType: 'GALV_LOT' as QaLotType, id: l.id, label: l.label, marks: l.marks })),
    ...lots.consignments.map((l) => ({ lotType: 'CONSIGNMENT' as QaLotType, id: l.id, label: l.label, marks: l.marks })),
  ];
}

type EventRow = Prisma.QapInspectionEventGetPayload<{ include: { values: true } }>;
export function eventView(e: EventRow) {
  return {
    id: e.id,
    lineId: e.lineId,
    sl: e.sl,
    lotType: e.lotType,
    lotId: e.lotId,
    lotLabel: e.lotLabel,
    markNo: e.markNo,
    subRef: e.subRef,
    heatNo: e.heatNo,
    machineCode: e.machineCode,
    sampleCount: e.sampleCount,
    eventDate: ymd(e.eventDate)!,
    inspector: e.inspector,
    witnessedBy: e.witnessedBy,
    instrumentNo: e.instrumentNo,
    status: e.status,
    violations: e.violations as unknown as { code: string; name: string; value: string; limit: string; unit: string | null }[],
    remarks: e.remarks,
    fileKey: e.fileKey,
    fileName: e.fileName,
    voided: !!e.voidedAt,
    voidReason: e.voidReason,
    createdByName: e.createdByName,
    values: Object.fromEntries(
      e.values.map((v) => {
        const reading = v.valueList ? (v.valueList as number[]).join(' ') : v.valueNum !== null ? String(Number(v.valueNum)) : null;
        // Rule-only parameters keep the PASS / FAIL against the rule next to the reading.
        return [v.paramCode, reading !== null && v.valueText ? `${reading} (${v.valueText})` : reading ?? v.valueText ?? ''];
      }),
    ) as Record<string, string>,
    bad: e.values.filter((v) => v.ok === false).map((v) => v.paramCode),
  };
}
export type QapEventView = ReturnType<typeof eventView>;

// ------------------------------------------------------------------ inspection events

/**
 * Record one inspection of a QAP line at its scope. Values are checked against the parameter limits;
 * out of limit = FAIL + automatic NCR (F-10). Instrument from the F-09 register (past due refused,
 * Admin override with a remark like the QA records). Evidence lines without the file are flagged.
 */
export async function addInspectionEvent(
  orderId: number,
  input: Record<string, unknown>,
  lots: ParamLots,
  raiseNcr: (tx: Tx, ev: { orderId: number; lotType: string; lotId: number | null; lotLabel: string; markNo: string | null; sl: string; eventDate: Date }, codes: string[], defect: string, readings: unknown, user: AuthUser) => Promise<{ id: number; ncrNo: string }>,
  user: AuthUser,
) {
  const lineId = Number(input.lineId);
  const eventDateStr = String(input.eventDate ?? todayIst());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(eventDateStr) || Number.isNaN(Date.parse(eventDateStr))) throw new UserError('Inspection date is required (yyyy-mm-dd).');
  if (eventDateStr > todayIst()) throw new UserError('Inspection date cannot be in the future.');
  const eventDate = new Date(`${eventDateStr}T00:00:00Z`);
  const set = await orderParamSet(prisma, orderId);
  if (!set) throw new UserError('This order has no QAP parameter set yet. Load the parameters first.');
  const line = (await linesOf(prisma, set.id)).find((l) => l.id === lineId);
  if (!line) throw new UserError('Pick the QAP line.');
  const lotType = String(input.lotType ?? line.lotType) as QaLotType;
  if (!lotTypesFor(line).includes(lotType)) throw new UserError(`QAP ${line.sl} is recorded against: ${lotTypesFor(line).map((t) => LOT_TYPE_LABEL[t]).join(' / ')}.`);
  let lotId: number | null = null;
  let lotLabel = 'Whole order';
  if (lotType !== 'ORDER') {
    const lot = lotOptionsOf(lots).find((l) => l.lotType === lotType && l.id === Number(input.lotId));
    if (!lot) throw new UserError(`Pick the ${LOT_TYPE_LABEL[lotType].toLowerCase()} of this order.`);
    lotId = lot.id;
    lotLabel = lot.label;
  }
  const markNo = str(input.markNo, 100)?.toUpperCase() ?? null;
  const raw = (input.values && typeof input.values === 'object' ? input.values : {}) as Record<string, unknown>;
  const values = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, v === null || v === undefined ? undefined : String(v)]));
  let ev: ReturnType<typeof evaluateParams>;
  try {
    ev = evaluateParams(line.params, values);
  } catch (e) {
    throw new UserError((e as Error).message);
  }
  if (!ev.values.length) throw new UserError('Enter at least one parameter.');
  const sampleCount = Math.max(1, Math.min(100000, Math.round(decIn(input.sampleCount, 'Pieces covered') ?? 1)));
  const key = fileKey(input.fileKey);

  // F-09: instrument named on the record must be in calibration on the record date.
  const instrumentNo = str(input.instrumentNo, 100);
  const overrideNote = str(input.instrumentOverride, 500);
  if (instrumentNo) {
    const i = await prisma.qaInstrument.findFirst({ where: { instrumentNo: { equals: instrumentNo, mode: 'insensitive' } }, select: { instrumentNo: true, active: true, dueDate: true } });
    const ok = instrumentUsable(i ? { instrumentNo: i.instrumentNo, active: i.active, dueDate: ymd(i.dueDate) } : undefined, eventDateStr);
    if (!ok) {
      if (!isAdminRole(user.role)) throw new UserError(`Instrument ${instrumentNo} is not in calibration on ${eventDateStr} (F-09). Use a calibrated instrument, or ask an Admin to override.`);
      if (!overrideNote || overrideNote.length < 5) throw new UserError(`Instrument ${instrumentNo} is not in calibration (F-09). Give an override remark (5+ characters) to save anyway.`);
    }
  }

  const status = ev.violations.length ? 'FAIL' : 'PASS';
  const byCode = new Map(line.params.map((p) => [p.code, p.id!]));
  return prisma.$transaction(async (tx) => {
    const row = await tx.qapInspectionEvent.create({
      data: {
        orderId,
        setId: set.id,
        lineId: line.id,
        sl: line.sl,
        appStage: line.appStage,
        lotType,
        lotId,
        lotLabel,
        markNo,
        subRef: str(input.subRef, 100),
        heatNo: str(input.heatNo, 100),
        machineCode: str(input.machineCode, 50),
        productionCardId: input.productionCardId ? Number(input.productionCardId) || null : null,
        sampleCount,
        eventDate,
        inspector: str(input.inspector, 100) ?? user.name ?? null,
        witnessedBy: str(input.witnessedBy, 40),
        instrumentNo,
        status,
        violations: ev.violations as unknown as Prisma.InputJsonValue,
        remarks: [str(input.remarks, 1500), overrideNote && instrumentNo ? `Instrument override: ${overrideNote}` : null].filter(Boolean).join(' · ') || null,
        fileKey: key,
        fileName: key ? str(input.fileName, 200) : null,
        createdByName: user.name,
        values: {
          create: ev.values.map((v) => ({ paramId: byCode.get(v.code) ?? null, paramCode: v.code, valueText: v.text, valueNum: v.num, valueList: v.list === null ? undefined : (v.list as unknown as Prisma.InputJsonValue), ok: v.ok })),
        },
      },
    });
    await audit(tx, user, 'qap_inspection_events', row.id, 'ALL_FIELDS', 'NONE (New Record)', { orderId, sl: line.sl, lotType, lotId, markNo, status, values: Object.fromEntries(ev.values.map((v) => [v.code, v.list ?? v.num ?? v.text])) });
    const ncrs: string[] = [];
    if (ev.violations.length) {
      const n = await raiseNcr(tx, { orderId, lotType, lotId, lotLabel, markNo, sl: line.sl, eventDate }, ev.violations.map((v) => `${line.sl}.${v.code}`), violationsText(line.sl, ev.violations), ev.violations, user);
      await tx.qapInspectionEvent.update({ where: { id: row.id }, data: { ncrIds: [n.id] } });
      ncrs.push(n.ncrNo);
    }
    return { id: row.id, status, ncrNos: ncrs };
  });
}

/** Attach the evidence file later (closes the "evidence to be arranged" item). */
export async function attachEventFile(eventId: number, input: { key: unknown; name: unknown }, user: AuthUser) {
  const key = fileKey(input.key);
  if (!key) throw new UserError('Upload the file first.');
  return prisma.$transaction(async (tx) => {
    const e = await tx.qapInspectionEvent.findUnique({ where: { id: eventId } });
    if (!e || e.voidedAt) throw new UserError('Record not found.');
    await tx.qapInspectionEvent.update({ where: { id: e.id }, data: { fileKey: key, fileName: str(input.name, 200) } });
    await audit(tx, user, 'qap_inspection_events', e.id, 'file', e.fileName, str(input.name, 200) ?? key);
    return { id: e.id };
  });
}

/** Records are never deleted: void with a reason; the event's still-open automatic NCR goes with it. */
export async function voidInspectionEvent(eventId: number, reason: unknown, user: AuthUser) {
  const why = str(reason, 500);
  if (!why || why.length < 3) throw new UserError('Give a reason.');
  return prisma.$transaction(async (tx) => {
    const e = await tx.qapInspectionEvent.findUnique({ where: { id: eventId } });
    if (!e || e.voidedAt) throw new UserError('Record not found.');
    await tx.qapInspectionEvent.update({ where: { id: e.id }, data: { voidedAt: new Date(), voidReason: why } });
    await audit(tx, user, 'qap_inspection_events', e.id, 'voided', null, why);
    const ids = Array.isArray(e.ncrIds) ? (e.ncrIds as number[]).filter((x) => Number.isInteger(x)) : [];
    if (ids.length) {
      const open = await tx.qaNcr.findMany({ where: { id: { in: ids }, status: 'OPEN', auto: true }, select: { id: true } });
      for (const x of open) {
        await tx.qaNcr.update({ where: { id: x.id }, data: { status: 'VOID', voidReason: `QAP record voided: ${why}`.slice(0, 500) } });
        await audit(tx, user, 'qa_ncrs', x.id, 'status', 'OPEN', 'VOID');
      }
    }
    return { id: e.id };
  });
}

// ------------------------------------------------------------------ prints (formats + Annexure B)

/** Data of one format F-xx for an order (records) or blank (order's set, else the first master). */
export async function formatPrintData(q: { orderId: number | null; code: string; lotType?: string | null; lotId?: number | null; blank: boolean }) {
  const set = q.orderId ? await orderParamSet(prisma, q.orderId) : null;
  const master = set ? null : await prisma.qapParamSet.findFirst({ where: { orderId: null, deletedAt: null }, orderBy: { id: 'asc' } });
  const use = set ?? master;
  if (!use) return null;
  const full = (await loadParamSet(prisma, use.id))!;
  const settings = await paramSettings();
  const events =
    q.blank || !set
      ? []
      : (
          await prisma.qapInspectionEvent.findMany({
            where: { setId: set.id, voidedAt: null, ...(q.lotType ? { lotType: q.lotType } : {}), ...(q.lotId ? { lotId: q.lotId } : {}) },
            include: { values: true },
            orderBy: [{ eventDate: 'asc' }, { id: 'asc' }],
          })
        ).map(eventView);
  return { set: full.set, lines: full.lines, formats: full.formats, events, blankRows: settings.BLANK_ROWS, isMaster: !set };
}

/** Annexure B rows (every parameter of every line) of the order's set, else the master. */
export async function annexureBRows(orderId: number) {
  const set = (await orderParamSet(prisma, orderId)) ?? (await prisma.qapParamSet.findFirst({ where: { orderId: null, deletedAt: null }, orderBy: { id: 'asc' } }));
  if (!set) return null;
  return { qapNo: set.qapNo, rev: set.rev, lines: await linesOf(prisma, set.id) };
}
