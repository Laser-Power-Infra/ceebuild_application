import { isAdminRole } from '@/lib/auth/session';
import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { audit } from '@/modules/rm/server/common';
import { computeFlags, groupByLot, nablOpen, type FlagInput, type FlagRecord, type QaFlag } from '@/lib/qa/flags';
import { LOT_TYPE_LABEL, QA_FORMS, STAGES, calibrationStatus, columnsFor, formDef, formNoFor, instrumentProblems, type QaLotType } from '@/lib/qa/forms';
import { DISPATCH_CHECKPOINT, GALV_RELEASE_CHECKPOINT } from '@/lib/qap/rules';
import { evaluateRecord } from '@/lib/qa/limits';
import { getFabReleases, listNcrs, loadCheckLines, phase2Flags, raiseAutoNcrs, raiseEventNcr, voidNcrsOfRecord } from './phase2';
import { addInspectionEvent, getOrderParams, paramFlags } from '@/modules/qap/server/params';
import { readTcOnUpload } from '@/modules/stores/server/tcReadHook';
import { BACKFILL_NO_PREFIX, backfillNoSql } from '@/lib/inspection/inspectionBackfill';

type Db = Prisma.TransactionClient | typeof prisma;
const sql = Prisma.sql;
const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const todayIst = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const up = (s: string | null | undefined) => String(s ?? '').trim().toUpperCase();
const str = (v: unknown, max = 300) => {
  const t = String(v ?? '').trim();
  return t ? t.slice(0, max) : null;
};
const reqDate = (v: unknown, label: string) => {
  const t = String(v ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t) || Number.isNaN(Date.parse(t))) throw new UserError(`${label} is required (yyyy-mm-dd).`);
  return new Date(`${t}T00:00:00Z`);
};
const optDate = (v: unknown, label: string) => (String(v ?? '').trim() ? reqDate(v, label) : null);
export const QA_FILE_PREFIX = 'qa-records/';
const fileKey = (v: unknown) => (String(v ?? '').startsWith(QA_FILE_PREFIX) ? String(v) : null);
const FASTENER_SQL = '(BOLT|NUT|WASHER|SCREW|FASTENER)';

export interface LotOption {
  lotType: QaLotType;
  id: number;
  label: string;
  marks: string[];
}

/** Lots of one order (and the store-stock lots its jobs use), with the marks each one holds. */
export async function orderLots(db: Db, orderId: number) {
  const [rm, jobs, galv, disp] = await Promise.all([
    db.$queryRaw<{ id: number; receiptNo: string; section: string; len: number; nos: number; heatNo: string | null; hasTc: boolean }[]>(sql`
      SELECT l.id, r.receipt_no AS "receiptNo", coalesce(l.section_label, l.section_key) AS section, l.measured_length_mm AS len, l.nos,
             l.heat_no AS "heatNo", (r.mill_tc_key IS NOT NULL) AS "hasTc"
      FROM rm_receipt_lots l JOIN rm_receipts r ON r.id = l.receipt_id
      WHERE r.order_id = ${orderId} AND l.decision <> 'REJECTED' AND NOT (${Prisma.raw(backfillNoSql('r.receipt_no'))}) ORDER BY l.id`),
    db.productionJob.findMany({
      where: { orderId, sourceType: { in: ['STOCK', 'RECEIPT'] }, sourceId: { not: null } },
      select: { sourceType: true, sourceId: true, lines: { select: { markNo: true } } },
    }),
    // Rule 227: inspection-backfill receipts / galvanising lots (BF-IC…) are not QA lots – the client inspected and passed
    // those pieces before; no TC / process / Preece record is chased for them.
    db.galvChallan.findMany({ where: { orderId, NOT: { challanNo: { startsWith: BACKFILL_NO_PREFIX, mode: 'insensitive' } } }, orderBy: { id: 'asc' }, select: { id: true, challanNo: true, direction: true, challanDate: true, jobWorker: true, lines: { select: { markNo: true, pieces: true } } } }),
    db.dispatch.findMany({ where: { orderId }, orderBy: { id: 'asc' }, select: { id: true, dispatchDate: true, invoiceNo: true, vehicleNo: true, pieces: true } }),
  ]);
  const marksOf = (type: string, id: number) => [...new Set(jobs.filter((j) => j.sourceType === type && j.sourceId === id).flatMap((j) => j.lines.map((l) => up(l.markNo))))];
  const stockIds = [...new Set(jobs.filter((j) => j.sourceType === 'STOCK').map((j) => j.sourceId!))];
  const stock = stockIds.length ? await db.rmStoreStock.findMany({ where: { id: { in: stockIds } }, select: { id: true, section: true, lengthMm: true, qty: true, kind: true, location: true } }) : [];
  return {
    rmLots: rm.map((l) => ({ id: l.id, hasTc: l.hasTc, pieces: Number(l.nos) || 0, heatNo: l.heatNo, label: `Receipt ${l.receiptNo} · ${l.section} ${l.len} mm × ${l.nos}${l.heatNo ? ` · heat ${l.heatNo}` : ''}`, marks: marksOf('RECEIPT', l.id) })),
    stockLots: stock.map((s) => ({ id: s.id, label: `Stock #${s.id} · ${s.section} ${s.lengthMm} mm × ${s.qty} (${s.kind.toLowerCase()})${s.location ? ` · ${s.location}` : ''}`, marks: marksOf('STOCK', s.id) })),
    fabLots: galv.filter((g) => g.direction === 'OUT').map((g) => ({ id: g.id, label: `Fab lot – galv challan ${g.challanNo} (${ymd(g.challanDate)})`, marks: [...new Set(g.lines.map((l) => up(l.markNo)))], lines: g.lines.map((l) => ({ markNo: up(l.markNo), pieces: l.pieces })) })),
    galvLots: galv.filter((g) => g.direction === 'IN').map((g) => ({ id: g.id, label: `GI lot – challan ${g.challanNo} (${ymd(g.challanDate)})${g.jobWorker ? ` · ${g.jobWorker}` : ''}`, marks: [...new Set(g.lines.map((l) => up(l.markNo)))], lines: g.lines.map((l) => ({ markNo: up(l.markNo), pieces: l.pieces })) })),
    consignments: disp.map((d) => ({ id: d.id, label: `Consignment ${ymd(d.dispatchDate)}${d.invoiceNo ? ` · inv ${d.invoiceNo}` : ''}${d.vehicleNo ? ` · ${d.vehicleNo}` : ''}`, marks: [] as string[], pieces: d.pieces ?? 0 })),
  };
}

async function recordsFor(db: Db, orderId: number, stockIds: number[]) {
  return db.qaRecord.findMany({
    where: {
      voidedAt: null,
      OR: [{ orderId }, ...(stockIds.length ? [{ lotType: 'STOCK', lotId: { in: stockIds } }] : [])],
    },
    orderBy: [{ recordDate: 'desc' }, { id: 'desc' }],
  });
}

const toFlagRecord = (r: { form: string; lotType: string; lotId: number | null; stage: string | null; markNo: string | null; fileKey: string | null; result: string | null }): FlagRecord => ({
  form: r.form,
  lotType: r.lotType,
  lotId: r.lotId,
  stage: r.stage,
  markNo: r.markNo,
  hasFile: !!r.fileKey,
  result: r.result,
});

async function instrumentFacts(db: Db) {
  const rows = await db.qaInstrument.findMany({ select: { instrumentNo: true, active: true, dueDate: true, certKey: true } });
  return rows.map((r) => ({ instrumentNo: r.instrumentNo, active: r.active, dueDate: ymd(r.dueDate), hasCert: !!r.certKey }));
}

/** Open TO BE ARRANGED flags of one order (with its lots and records). */
export async function orderQaFlags(db: Db, orderId: number) {
  const [lots, qap, bo, instruments] = await Promise.all([
    orderLots(db, orderId),
    db.orderQap.findUnique({ where: { orderId }, select: { id: true } }),
    db.$queryRaw<{ n: number }[]>(sql`SELECT count(*)::int AS n FROM bom_pieces p
      WHERE p.upload_id = (SELECT max(id) FROM bom_uploads WHERE order_id = ${orderId}) AND NOT p.scope_removed AND NOT p.client_supply
        AND (coalesce(p.section, '') ~* ${FASTENER_SQL} OR coalesce(p.description, '') ~* ${FASTENER_SQL})`),
    instrumentFacts(db),
  ]);
  const records = await recordsFor(db, orderId, lots.stockLots.map((s) => s.id));
  const input: FlagInput = {
    hasQap: !!qap,
    ...lots,
    hasBoughtOuts: (bo[0]?.n ?? 0) > 0,
    records: records.map(toFlagRecord),
    instruments,
    today: todayIst(),
  };
  // QA phase 2: open NCRs (F-10) and sampling shortfalls are TO BE ARRANGED items too.
  const p2 = await phase2Flags(db, orderId, lots, records, !!qap);
  // QAP parameter engine: per-line sampling shortfalls + missing evidence files (order's parameter set).
  const pf = await paramFlags(db, orderId, lots);
  return { flags: [...computeFlags(input), ...p2.flags, ...pf.flags], lots, records, hasQap: !!qap, sampling: p2.sampling };
}

/** Lot ids with an open "NABL TEST TO BE ARRANGED" flag (store stock / receipt screens, job cards). */
export async function nablOpenLots(db: Db, q: { stockIds?: number[]; rmLotIds?: number[] }) {
  const stockIds = [...new Set(q.stockIds ?? [])];
  const rmLotIds = [...new Set(q.rmLotIds ?? [])];
  const [recs, rmTc] = await Promise.all([
    stockIds.length || rmLotIds.length
      ? db.qaRecord.findMany({
          where: {
            voidedAt: null,
            form: { in: ['MILL_TC', 'NABL_REPORT'] },
            OR: [...(stockIds.length ? [{ lotType: 'STOCK', lotId: { in: stockIds } }] : []), ...(rmLotIds.length ? [{ lotType: 'RM_LOT', lotId: { in: rmLotIds } }] : [])],
          },
          select: { form: true, lotType: true, lotId: true, stage: true, markNo: true, fileKey: true, result: true },
        })
      : [],
    rmLotIds.length
      ? db.$queryRaw<{ id: number; hasTc: boolean }[]>(sql`SELECT l.id, (r.mill_tc_key IS NOT NULL) AS "hasTc" FROM rm_receipt_lots l JOIN rm_receipts r ON r.id = l.receipt_id WHERE l.id IN (${Prisma.join(rmLotIds)})`)
      : [],
  ]);
  const fr = recs.map(toFlagRecord);
  const tc = new Map(rmTc.map((r) => [r.id, r.hasTc]));
  return {
    stock: new Set(stockIds.filter((id) => nablOpen(false, fr.filter((r) => r.lotType === 'STOCK' && r.lotId === id)))),
    rmLots: new Set(rmLotIds.filter((id) => nablOpen(tc.get(id) ?? false, fr.filter((r) => r.lotType === 'RM_LOT' && r.lotId === id)))),
  };
}

/** The order's compliance view: lot-wise TO BE ARRANGED list, hold points, records, lot options. */
export async function getOrderCompliance(orderId: number) {
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true, poNumber: true } });
  if (!order) throw new UserError('Order not found.');
  const { flags, lots, records, hasQap, sampling } = await orderQaFlags(prisma, orderId);
  const [ncrs, fabReleases, instruments] = await Promise.all([
    listNcrs({ orderId }),
    hasQap ? getFabReleases(orderId) : null,
    prisma.qaInstrument.findMany({ orderBy: { instrumentNo: 'asc' }, select: { instrumentNo: true, name: true, dueDate: true, active: true } }),
  ]);
  const holds = hasQap
    ? await prisma.orderQapCheckpoint.findMany({
        where: { qap: { orderId }, sl: { in: [GALV_RELEASE_CHECKPOINT, DISPATCH_CHECKPOINT] } },
        select: { sl: true, title: true, releasedDate: true },
        orderBy: { sl: 'asc' },
      })
    : [];
  const lotOptions: LotOption[] = [
    ...lots.rmLots.map((l) => ({ lotType: 'RM_LOT' as const, id: l.id, label: l.label, marks: l.marks })),
    ...lots.stockLots.map((l) => ({ lotType: 'STOCK' as const, id: l.id, label: l.label, marks: l.marks })),
    ...lots.fabLots.map((l) => ({ lotType: 'FAB_LOT' as const, id: l.id, label: l.label, marks: l.marks })),
    ...lots.galvLots.map((l) => ({ lotType: 'GALV_LOT' as const, id: l.id, label: l.label, marks: l.marks })),
    ...lots.consignments.map((l) => ({ lotType: 'CONSIGNMENT' as const, id: l.id, label: l.label, marks: l.marks })),
  ];
  return {
    orderId,
    poNumber: order.poNumber,
    hasQap,
    holds: holds.map((h) => ({ sl: h.sl, title: h.title, releasedDate: ymd(h.releasedDate) })),
    groups: groupByLot(flags),
    openCount: flags.length,
    lotOptions,
    ncrs,
    sampling,
    fabReleases,
    consignments: lots.consignments.map((c) => ({ id: c.id, label: c.label })),
    // F-09 register for the instrument pickers (past due = not selectable).
    instruments: instruments.map((i) => ({ instrumentNo: i.instrumentNo, name: i.name, dueDate: ymd(i.dueDate), active: i.active })),
    records: records.map((r) => ({
      id: r.id,
      form: r.form,
      formTitle: formDef(r.form)?.title ?? r.form,
      formNo: formNoFor(formDef(r.form), r.stage),
      qapSl: r.qapSl,
      lotType: r.lotType,
      lotTypeLabel: LOT_TYPE_LABEL[r.lotType as QaLotType] ?? r.lotType,
      lotLabel: r.lotLabel,
      stage: r.stage,
      markNo: r.markNo,
      recordDate: ymd(r.recordDate)!,
      reportNo: r.reportNo,
      result: r.result,
      fileName: r.fileName,
      fileKey: r.fileKey,
      createdByName: r.createdByName,
    })),
  };
}
export type OrderComplianceView = Awaited<ReturnType<typeof getOrderCompliance>>;

type Row = Record<string, string>;

function cleanRows(v: unknown, keys: string[]): Row[] {
  if (!Array.isArray(v)) return [];
  return v
    .slice(0, 200)
    .map((r) => {
      const o = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>;
      const out: Row = {};
      for (const k of keys) {
        const s = str(o[k], 200);
        if (s) out[k] = s;
      }
      return out;
    })
    .filter((r) => Object.keys(r).length > 0);
}

const NOT_OK = /^(not ?ok|nok|fail(ed)?|rejected?|no)$/i;

/** Shop floor / QA: add an inspection / test record against an order lot. Closes the matching flag. */
export async function addQaRecord(orderId: number, input: Record<string, unknown>, user: AuthUser) {
  const form = formDef(String(input.form ?? ''));
  if (!form) throw new UserError('Pick the record format.');
  const lotType = String(input.lotType ?? form.lotTypes[0]) as QaLotType;
  if (!form.lotTypes.includes(lotType)) throw new UserError(`${form.title} is recorded against: ${form.lotTypes.map((t) => LOT_TYPE_LABEL[t]).join(' / ')}.`);
  const stage = form.key === 'STAGE' ? String(input.stage ?? '') : null;
  if (form.key === 'STAGE' && !STAGES.some((s) => s.key === stage)) throw new UserError('Pick the stage.');
  const key = fileKey(input.fileKey);
  if (form.fileRequired && !key) throw new UserError(`${form.title}: attach the report / certificate file.`);
  const recordDate = reqDate(input.recordDate, 'Record date');
  const header = cleanRows([input.header], form.header.map((f) => f.key))[0] ?? {};
  const cols = columnsFor(form, stage);
  const rows = cleanRows(input.rows, cols.map((c) => c.key));
  let result = String(input.result ?? '').toUpperCase();
  if (!['PASS', 'FAIL'].includes(result)) result = rows.some((r) => NOT_OK.test(r.result ?? '')) || /FAIL|NOT OK/i.test(`${header.preeceResult ?? ''} ${header.strippingResult ?? ''}`) ? 'FAIL' : 'PASS';

  // F-09 (Puja 01-12-2026): an instrument past its calibration due date cannot be used. The later
  // "flag, don't block" correction covers missing tests / records, not instruments: the save is
  // refused, an Admin may override with a remark (stored on the record and audited).
  const instruments = (await prisma.qaInstrument.findMany({ select: { instrumentNo: true, active: true, dueDate: true } })).map((i) => ({ instrumentNo: i.instrumentNo, active: i.active, dueDate: ymd(i.dueDate) }));
  const instProblems = instrumentProblems(form, header, instruments, ymd(recordDate)!);
  const overrideNote = str(input.instrumentOverride, 500);
  if (instProblems.length) {
    if (!isAdminRole(user.role)) throw new UserError(`Instrument not in calibration (F-09): ${instProblems.join('; ')}. Use a calibrated instrument, or ask an Admin to override.`);
    if (!overrideNote || overrideNote.length < 5) throw new UserError(`Instrument not in calibration (F-09): ${instProblems.join('; ')}. Give an override remark (5+ characters) to save anyway.`);
  }

  const saved = await prisma.$transaction(async (tx) => {
    const lots = await orderLots(tx, orderId);
    let lotId: number | null = null;
    let lotLabel = 'Whole order';
    if (lotType !== 'ORDER') {
      lotId = Number(input.lotId);
      const pool = { RM_LOT: lots.rmLots, STOCK: lots.stockLots, FAB_LOT: lots.fabLots, GALV_LOT: lots.galvLots, CONSIGNMENT: lots.consignments }[lotType];
      const lot = pool.find((l) => l.id === lotId);
      if (!lot) throw new UserError(`Pick the ${LOT_TYPE_LABEL[lotType].toLowerCase()} of this order.`);
      lotLabel = lot.label;
    }
    const stageDef = STAGES.find((s) => s.key === stage);
    const row = await tx.qaRecord.create({
      data: {
        orderId,
        form: form.key,
        qapSl: stageDef?.qapSl ?? form.qapSl,
        lotType,
        lotId,
        lotLabel,
        stage,
        markNo: str(input.markNo, 100),
        recordDate,
        reportNo: str(input.reportNo, 100),
        result,
        data: { header, rows } as Prisma.InputJsonValue,
        remarks: str(input.remarks, 2000),
        fileKey: key,
        fileName: key ? str(input.fileName, 200) : null,
        instrumentOverride: instProblems.length ? overrideNote : null,
        createdByName: user.name,
      },
    });
    if (instProblems.length) await audit(tx, user, 'qa_records', row.id, 'instrument_override', instProblems.join('; '), overrideNote);
    await audit(tx, user, 'qa_records', row.id, 'ALL_FIELDS', 'NONE (New Record)', { orderId, form: form.key, lotType, lotId, stage, result, file: !!key });
    // Per-reading limit check against the check-line master: out of limit -> automatic NCR (F-10).
    const violations = evaluateRecord(await loadCheckLines(tx), form.key, stage, header, rows, str(input.markNo, 100));
    const ncrNos = violations.length
      ? await raiseAutoNcrs(tx, { orderId, recordId: row.id, lotType, lotId, lotLabel, stage, markNo: str(input.markNo, 100), recordDate }, violations, user)
      : [];
    return { id: row.id, result, ncrNos };
  });
  // Puja 11-12-2026 (always on, read on upload): a mill TC uploaded as a QA record on an RM lot becomes a TC record of
  // the lot's receipt and is read at once – in the background, after the save (Mill TCs shows the values).
  if (form.key === 'MILL_TC' && lotType === 'RM_LOT' && key) readTcOnUpload({ qaRecordIds: [saved.id] }, user);
  return saved;
}

/** Records are never deleted: a wrong record is voided with a reason (audited); its flag reopens. */
export async function voidQaRecord(id: number, reason: unknown, user: AuthUser) {
  const why = str(reason, 500);
  if (!why || why.length < 3) throw new UserError('Give a reason.');
  return prisma.$transaction(async (tx) => {
    const r = await tx.qaRecord.findUnique({ where: { id } });
    if (!r || r.voidedAt) throw new UserError('Record not found.');
    await tx.qaRecord.update({ where: { id }, data: { voidedAt: new Date(), voidReason: why } });
    await audit(tx, user, 'qa_records', id, 'voided', null, why);
    await voidNcrsOfRecord(tx, id, why, user);
    return { id };
  });
}

/** One record with its order, for the printable format. */
export async function getQaRecord(id: number) {
  const r = await prisma.qaRecord.findUnique({ where: { id }, include: { order: { select: { id: true, poNumber: true, client: true, project: true } } } });
  if (!r) return null;
  return { ...r, recordDate: ymd(r.recordDate)!, data: (r.data ?? {}) as { header?: Row; rows?: Row[] } };
}

// ------------------------------------------------------------------ F-09 calibration register

export async function listInstruments() {
  const rows = await prisma.qaInstrument.findMany({ orderBy: [{ active: 'desc' }, { instrumentNo: 'asc' }] });
  const today = todayIst();
  return rows.map((r) => {
    const v = { ...r, calibrationDate: ymd(r.calibrationDate), dueDate: ymd(r.dueDate), createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString() };
    return { ...v, status: calibrationStatus({ dueDate: v.dueDate, hasCert: !!r.certKey, active: r.active }, today) };
  });
}
export type InstrumentView = Awaited<ReturnType<typeof listInstruments>>[number];

export async function saveInstrument(input: Record<string, unknown>, user: AuthUser) {
  const id = input.id ? Number(input.id) : null;
  const name = str(input.name, 200);
  const instrumentNo = str(input.instrumentNo, 100);
  if (!name || !instrumentNo) throw new UserError('Instrument name and ID no. are required.');
  const calibrationDate = optDate(input.calibrationDate, 'Calibration date');
  const dueDate = optDate(input.dueDate, 'Due date');
  if (calibrationDate && dueDate && dueDate < calibrationDate) throw new UserError('Due date is before the calibration date.');
  const certKey = fileKey(input.certKey);
  const data = {
    name,
    instrumentNo,
    rangeText: str(input.rangeText, 100),
    leastCount: str(input.leastCount, 100),
    calibrationDate,
    dueDate,
    agency: str(input.agency, 200),
    location: str(input.location, 200),
    active: input.active === false || input.active === 'false' ? false : true,
    remarks: str(input.remarks, 1000),
    updatedByName: user.name,
    ...(certKey ? { certKey, certName: str(input.certName, 200) } : {}),
  };
  return prisma.$transaction(async (tx) => {
    const dup = await tx.qaInstrument.findUnique({ where: { instrumentNo } });
    if (dup && dup.id !== id) throw new UserError(`Instrument ${instrumentNo} is already in the register.`);
    if (id) {
      const before = await tx.qaInstrument.findUnique({ where: { id } });
      if (!before) throw new UserError('Instrument not found.');
      await tx.qaInstrument.update({ where: { id }, data });
      await audit(tx, user, 'qa_instruments', id, 'ALL_FIELDS', { ...before, certKey: undefined }, { ...data, certKey: undefined });
      return { id };
    }
    const row = await tx.qaInstrument.create({ data });
    await audit(tx, user, 'qa_instruments', row.id, 'ALL_FIELDS', 'NONE (New Record)', data);
    return { id: row.id };
  });
}

export const QA_FORM_LIST = QA_FORMS.map((f) => ({ key: f.key, formNo: f.formNo, title: f.title }));
export type { QaFlag };

// ------------------------------------------------------------------ QAP parameter entry (per QAP line)

export async function getOrderQapParams(orderId: number) {
  return getOrderParams(orderId, await orderLots(prisma, orderId));
}

export async function addQapInspection(orderId: number, input: Record<string, unknown>, user: AuthUser) {
  return addInspectionEvent(orderId, input, await orderLots(prisma, orderId), raiseEventNcr, user);
}
