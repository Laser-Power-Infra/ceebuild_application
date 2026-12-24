import { isAdminRole } from '@/lib/auth/session';
import 'server-only';
import { partFor } from '@/lib/assembly/partNo';
import { partIndexFor } from '@/modules/assembly/server/partNos';
import { qapStatusForOrder } from '@/modules/approvals/server/register';
import { clientLabel, projectRef } from '@/lib/orders/clientRef';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { UserError } from '@/lib/actionResult';
import { callN8n, n8nConfigured } from '@/lib/n8n';
import {
  approvalBlock,
  bomMarks,
  canMove,
  evaluateChecklist,
  formatCallNo,
  nextCallNo,
  r3,
  readyByMark,
  rmTypeOf,
  splitEmails,
  stageAcceptedByMark,
  type CalledRow,
  type CheckItem,
  FACTORY_EDITABLE,
  FIXED_CC,
  reminderDue,
} from '@/lib/inspection/core';
import { annexureXlsx, renderCallLetterPdf, type CallLetterData } from '@/lib/inspection/callLetter';
import { structureKg } from '@/lib/bom/saleItems';
import { isBoughtOut } from '@/lib/bom/checks';
import { isPreGalvanised } from '@/lib/bom/preGalv';
import { callItemName } from '@/lib/inspection/callLetter';
import { ceebuildLogoPng } from '@/lib/ceebuildLogo';
import { syncCallPackingList } from '@/modules/packing/server';
import { saleMarksOfOrder } from '@/modules/bom/server/saleItems';
import { getInspectionSettings, todayIst } from './settings';
import { noticeShortfall } from '@/lib/qap/rules';
import { qapCallContext, syncCheckpointFromCall } from '@/modules/qap/server/callLink';
import { orderQaFlags } from '@/modules/qa/server/service';
import { blockingFlagsForCall, groupByLot } from '@/lib/qa/flags';
import type { CallLineView, CallView, OrderInspectionFields, OrderInspectionView } from '../types';
import { latestSnapshotReadiness, projectedReadinessForOrder } from '@/modules/cockpit/server/completionHistory';
import { callDueDate } from '@/lib/cockpit/readiness';
import { stagePriority } from '@/lib/planning/stagePriority';
import { stagePriorityCtx } from '@/modules/production/server/stagePriority';
import { drawingRefsForMarks, type MarkDrawingRef } from '@/modules/drawingmap/server/drawingRefs';
// Rule 227: inspection-backfill receipts (BF-IC…, no heat no. / TC by design) never turn a call's heat check red.
import { backfillNoSql } from '@/lib/inspection/inspectionBackfill';

type Tx = Prisma.TransactionClient;
type Db = Tx | typeof prisma;
const sql = Prisma.sql;
type Input = Record<string, unknown>;

export const MAIL_FROM = 'info@ceebuildcompany.com';

const num = (v: Prisma.Decimal | number | null | undefined) => (v === null || v === undefined ? null : typeof v === 'number' ? v : v.toNumber());
const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const str = (v: unknown, max = 300) => {
  const t = String(v ?? '').trim();
  return t ? t.slice(0, max) : null;
};
const optDate = (v: unknown, label: string) => {
  const t = String(v ?? '').trim();
  if (!t) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t) || Number.isNaN(Date.parse(t))) throw new UserError(`${label}: give a valid date.`);
  return new Date(`${t}T00:00:00Z`);
};
const reqDate = (v: unknown, label: string) => {
  const d = optDate(v, label);
  if (!d) throw new UserError(`${label} is required.`);
  return d;
};
const wholeNo = (v: unknown, label: string) => {
  if (v === null || v === undefined || String(v).trim() === '') return 0;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0) throw new UserError(`${label} must be a whole number (0 or more).`);
  return n;
};
const up = (s: string | null | undefined) => String(s ?? '').trim().toUpperCase();
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

function audit(tx: Tx, user: AuthUser, recordId: number, fieldName: string, oldValue: unknown, newValue: unknown) {
  const s = (v: unknown) => (v === null || v === undefined ? null : typeof v === 'string' ? v : JSON.stringify(v));
  return tx.editLog.create({ data: { tableName: 'inspection_calls', recordId, fieldName, oldValue: s(oldValue), newValue: s(newValue), ...auditUser(user) } });
}

async function lockCall(tx: Tx, id: number) {
  const rows = await tx.$queryRaw<{ id: number }[]>(sql`SELECT id FROM inspection_calls WHERE id = ${id} FOR UPDATE`);
  if (!rows.length) throw new UserError('Inspection call not found.');
  return tx.inspectionCall.findUniqueOrThrow({ where: { id }, include: { lines: { orderBy: { id: 'asc' } } } });
}

function mustBe(status: string, allowed: string[], what: string) {
  if (!allowed.includes(status)) throw new UserError(`${what} is not possible while the call is ${status}.`);
}

// ------------------------------------------------------------------ order data

async function loadOrder(orderId: number) {
  const o = await prisma.order.findUnique({ where: { id: orderId }, include: { docket: { select: { partyName: true, address: true, utility: true } } } });
  if (!o) throw new UserError('Order not found.');
  return o;
}

/** Everything the ready-qty and checklist rules need for one order. */
async function loadOrderFacts(db: Db, orderId: number) {
  const upload = await db.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { id: true } });
  const pieces = upload
    ? await db.bomPiece.findMany({ // rule 228: removed / client-supply rows are never called for inspection
        where: { uploadId: upload.id, scopeRemoved: false, clientSupply: false },
        orderBy: { rowNo: 'asc' },
        select: { markNo: true, section: true, sectionKey: true, lengthMm: true, totalQty: true, unitWtKg: true, kgPerM: true, totalWtKg: true, raw: true },
      })
    : [];
  const bom = bomMarks(
    pieces.map((p) => ({ ...p, totalQty: num(p.totalQty), unitWtKg: num(p.unitWtKg), kgPerM: num(p.kgPerM), totalWtKg: num(p.totalWtKg) })),
  );
  const { reuseExMarks } = await import('@/modules/satya/server/exMarks');
  const [parts, stage, galv, prod, calls, lots, legacy, packing, reuse] = await Promise.all([
    partIndexFor([orderId], db),
    db.stageInspection.findMany({ where: { orderId }, select: { stage: true, markNo: true, piecesAccepted: true } }),
    db.$queryRaw<{ mark: string; pcs: number }[]>(sql`SELECT upper(l.mark_no) AS mark, sum(l.pieces)::int AS pcs
      FROM galv_challan_lines l JOIN galv_challans c ON c.id = l.challan_id
      WHERE c.order_id = ${orderId} AND c.direction = 'IN' GROUP BY 1`),
    db.$queryRaw<{ mark: string; pcs: number }[]>(sql`SELECT x.mark, max(x.pcs)::int AS pcs FROM (
        SELECT upper(p.mark_no) AS mark, p.operation, sum(p.pieces) AS pcs FROM production_entries p
        WHERE p.order_id = ${orderId} GROUP BY 1, 2) x GROUP BY 1`),
    db.inspectionCall.findMany({ where: { orderId }, orderBy: { id: 'desc' }, include: { lines: { orderBy: { id: 'asc' } } } }),
    db.$queryRaw<{ sectionKey: string; heatNo: string | null }[]>(sql`SELECT l.section_key AS "sectionKey", l.heat_no AS "heatNo"
      FROM rm_receipt_lots l JOIN rm_receipts r ON r.id = l.receipt_id
      WHERE r.order_id = ${orderId} AND l.decision = 'ACCEPTED' AND NOT (${Prisma.raw(backfillNoSql('r.receipt_no'))})`),
    db.$queryRaw<{ pcs: number }[]>(sql`SELECT coalesce(sum(i.pieces_cleared), 0)::int AS pcs FROM inspections i
      WHERE i.order_id = ${orderId} AND NOT EXISTS (SELECT 1 FROM inspection_calls c WHERE c.inspection_id = i.id)`),
    // Packing / weight list made for a call (Puja 28-11): the checklist item turns green on its own.
    db.packingList.findMany({ where: { orderId, callId: { not: null } }, select: { callId: true, listNo: true }, orderBy: { id: 'desc' } }),
    reuseExMarks([orderId]),
  ]);
  // Mill TCs uploaded with the purchase line (no RM receipt yet, e.g. GI pipe bought galvanised – Puja 17-12-2026).
  lots.push(...(await (await import('@/modules/stores/server/purchaseTc')).purchaseTcHeats(db, orderId).catch(() => [])));
  // Galvanised parts reused from store (Puja 09-12-2026): already galvanised – they count with the galvanising IN pieces.
  const exMarks = reuse.get(orderId) ?? new Map<string, { ex: string; pcs: number }>();
  const galvIn = new Map(galv.map((g) => [up(g.mark), g.pcs]));
  for (const [mark, r] of exMarks) galvIn.set(mark, (galvIn.get(mark) ?? 0) + r.pcs);
  // Material supplied already galvanised (BOM row flag, src/lib/bom/preGalv.ts – e.g. GI pipe only drilled here): never
  // sent to the galvaniser, so its stage-accepted pieces count as galvanised.
  const preGalvMarks = new Set(pieces.filter((p) => p.markNo?.trim() && isPreGalvanised(p.raw)).map((p) => up(p.markNo)));
  if (preGalvMarks.size) {
    const acc = stageAcceptedByMark(stage.map((s) => ({ stage: s.stage, markNo: s.markNo, accepted: s.piecesAccepted })));
    for (const m of preGalvMarks) galvIn.set(m, Math.max(galvIn.get(m) ?? 0, acc.get(m) ?? 0));
  }
  return {
    orderId,
    hasBom: !!upload,
    bom,
    /** Sale-item marks (supplied separately, never structure kg): mark -> tag text. */
    saleMarks: new Map(bom.filter((b) => b.saleItem).map((b) => [b.markNo, b.saleItem as string])),
    /**
     * Bought-out marks (rule 228 switch / Category column on the BOM row; Puja 16-12-2026, Bihar UA25Y-00013 GI pipe
     * earthing sets: GI pipe bought galvanised, bolts / washers bought): not fabricated or galvanised here, so – like
     * sale items – left out of the stage, heat and galvanising checks of an inspection call.
     */
    boughtOutMarks: new Set(pieces.filter((p) => p.markNo?.trim() && isBoughtOut(p.raw)).map((p) => up(p.markNo))),
    /** Marks supplied already galvanised (BOM row flag): not a fabricated structure galvanised by us. */
    preGalvMarks,
    parts,
    stage: stage.map((s) => ({ stage: s.stage, markNo: s.markNo, accepted: s.piecesAccepted })),
    galvIn,
    /** Old mark of galvanised parts reused from store per mark: "ex 108-B2 x10". */
    exMarks: new Map([...exMarks].filter(([, r]) => !!r.ex).map(([m, r]) => [m, r.ex])),
    fabricated: new Map(prod.map((g) => [g.mark, g.pcs])),
    calls,
    lots,
    clearedOutsideCalls: legacy[0]?.pcs ?? 0,
    packingByCall: new Map(packing.map((p) => [p.callId as number, p.listNo])),
  };
}
type Facts = Awaited<ReturnType<typeof loadOrderFacts>>;

const calledRows = (facts: Facts, exceptCallId?: number): CalledRow[] =>
  facts.calls
    .filter((c) => c.status !== 'CANCELLED' && c.id !== exceptCallId)
    .flatMap((c) => c.lines.map((l) => ({ markNo: l.markNo, inspQty: l.inspQty, acceptedQty: l.acceptedQty })));

/** Approved drawing no / rev per mark: library drawings named on the PO first, else of the order's utility. */
async function drawingsByMark(marks: string[], drawingRef: string | null, utility: string | null) {
  const out = new Map<string, { drawingNo: string; revision: string }>();
  if (!marks.length) return out;
  const rows = await prisma.$queryRaw<{ mark: string; drawingNo: string; revision: string; utility: string }[]>(sql`
    SELECT upper(l.mark_no) AS mark, d.drawing_no AS "drawingNo", d.revision, d.utility
    FROM approved_drawing_lines l JOIN approved_drawings d ON d.id = l.drawing_id
    WHERE d.status = 'APPROVED' AND upper(l.mark_no) IN (${Prisma.join(marks)})
    ORDER BY d.approval_date DESC NULLS LAST, d.id DESC`);
  const norm = (s: string) => s.toUpperCase().replace(/[^0-9A-Z]/g, '');
  const ref = norm(drawingRef ?? '');
  const util = up(utility);
  for (const pass of [0, 1]) {
    for (const r of rows) {
      if (out.has(r.mark)) continue;
      const hit = pass === 0 ? !!ref && ref.includes(norm(r.drawingNo)) : !!util && up(r.utility) === util;
      if (hit) out.set(r.mark, { drawingNo: r.drawingNo, revision: r.revision });
    }
  }
  return out;
}

function checklistFor(
  call: { checkQap: boolean; checkCalibration: boolean; calibrationValidTill: Date | null; checkPacking: boolean; id: number; callDate: Date | null; proposedDate: Date | null; status: string; lines: { markNo: string; inspQty: number; drawingNo: string | null; sectionKey: string | null }[] },
  facts: Facts,
  orderDrawingApproved: boolean,
  qapApproval?: { approved: boolean; detail: string },
  noticeDays?: number | null,
): CheckItem[] {
  // Pieces the other calls already offered are not available to this one.
  const other = new Map<string, number>();
  for (const c of calledRows(facts, call.id)) other.set(up(c.markNo), (other.get(up(c.markNo)) ?? 0) + (c.acceptedQty ?? c.inspQty));
  const less = (m: Map<string, number>) => new Map([...m].map(([k, v]) => [k, Math.max(0, v - (other.get(k) ?? 0))]));
  return evaluateChecklist({
    lines: call.lines.map((l) => ({ ...l, saleItem: facts.saleMarks.has(up(l.markNo)) || facts.boughtOutMarks.has(up(l.markNo)) })),
    orderDrawingApproved,
    stageAccepted: less(stageAcceptedByMark(facts.stage)),
    galvanised: less(facts.galvIn),
    rmLots: facts.lots,
    checkQap: call.checkQap,
    qapApproval,
    checkCalibration: call.checkCalibration,
    calibrationValidTill: ymd(call.calibrationValidTill),
    checkPacking: call.checkPacking,
    packingListNo: facts.packingByCall.get(call.id) ?? null,
    today: todayIst(),
    // QAP 8.1 (orders with a QAP): at least N working days between the call and the proposed inspection; Admin override only.
    ...(noticeDays ? { noticeProblem: noticeShortfall(ymd(call.callDate) ?? todayIst(), ymd(call.proposedDate), noticeDays) } : {}),
  });
}

type CallRow = Facts['calls'][number];

function toView(c: CallRow, facts: Facts, orderDrawingApproved: boolean, qapApproval?: { approved: boolean; detail: string }, noticeDays?: number | null, refs?: Map<string, MarkDrawingRef>): CallView {
  const lines: CallLineView[] = c.lines.map((l) => ({
    id: l.id,
    markNo: l.markNo,
    partNo: partFor(facts.parts, facts.orderId, l.markNo)?.partNo ?? null,
    drawingNo: l.drawingNo,
    drawingRev: l.drawingRev,
    ourDrawingNo: refs?.get(up(l.markNo))?.ours ?? null,
    section: l.section,
    rmType: l.rmType,
    lengthMm: l.lengthMm,
    unitWtKg: num(l.unitWtKg),
    bomQty: l.bomQty,
    bomKg: num(l.bomKg),
    inspQty: l.inspQty,
    inspKg: num(l.inspKg),
    acceptedQty: l.acceptedQty,
    reworkQty: l.reworkQty,
    reworkReason: l.reworkReason,
    saleItem: facts.saleMarks.get(up(l.markNo)) ?? null,
    exMark: facts.exMarks.get(up(l.markNo)) ?? null,
  }));
  const checklist = checklistFor(c, facts, orderDrawingApproved, qapApproval, noticeDays);
  return {
    id: c.id,
    callNo: c.callNo,
    callDate: ymd(c.callDate),
    status: c.status,
    readinessDate: ymd(c.readinessDate),
    proposedDate: ymd(c.proposedDate),
    leadDays: c.leadDays,
    place: c.place,
    contactPerson: c.contactPerson,
    contactMobile: c.contactMobile,
    addresseeName: c.addresseeName,
    addresseeAddress: c.addresseeAddress,
    agency: c.agency,
    toEmails: c.toEmails,
    ccEmails: c.ccEmails,
    planningNo: c.planningNo,
    checkQap: c.checkQap,
    checkCalibration: c.checkCalibration,
    calibrationValidTill: ymd(c.calibrationValidTill),
    checkPacking: c.checkPacking,
    overrideNote: c.overrideNote,
    approvedByName: c.approvedByName,
    approvedAt: c.approvedAt?.toISOString() ?? null,
    sentMode: c.sentMode,
    sentDate: ymd(c.sentDate),
    sentByName: c.sentByName,
    scheduledDate: ymd(c.scheduledDate),
    inspector: c.inspector,
    inspectedDate: ymd(c.inspectedDate),
    resultRemarks: c.resultRemarks,
    inspectionId: c.inspectionId,
    miccNo: c.miccNo,
    miccDate: ymd(c.miccDate),
    cancelReason: c.cancelReason,
    qapSl: c.qapSl,
    remarks: c.remarks,
    createdByName: c.createdByName,
    createdAt: c.createdAt.toISOString(),
    lines,
    totalQty: lines.reduce((s, l) => s + l.inspQty, 0),
    // Structure kg only: sale-item lines (supplied separately) never count in it.
    totalKg: structureKg(lines, (l) => l.inspKg, (l) => l.saleItem),
    saleItemQty: lines.reduce((s, l) => s + (l.saleItem ? l.inspQty : 0), 0),
    checklist,
    allGreen: checklist.every((x) => x.ok),
  };
}

const drawingApproved = (o: { drawingStatus: string | null; approvalLetterNo: string | null }) => o.drawingStatus === 'APPROVED' || !!o.approvalLetterNo?.trim();

async function latestPlanningNo(orderId: number) {
  const ind = await prisma.rmIndent.findFirst({ where: { orderId, status: { not: 'CANCELLED' } }, orderBy: { id: 'desc' }, select: { indentNo: true } });
  return ind?.indentNo ?? null;
}

/**
 * Puja 01-12-2026: an inspection call / offer cannot be raised while a "TO BE ARRANGED" item (NABL
 * report, TC, record, calibration) is open on a lot holding one of the called marks, or on the order.
 * Never overridable. Production is not blocked by these flags.
 */
async function assertNothingToArrange(db: Db, orderId: number, marks: string[]) {
  const { flags } = await orderQaFlags(db, orderId);
  const open = blockingFlagsForCall(flags, marks);
  if (!open.length) return;
  const list = groupByLot(open).map((g) => `${g.lotLabel}: ${g.flags.map((x) => x.label).join(', ')}`);
  throw new UserError(
    `The inspection call cannot be raised: still to be arranged – ${list.slice(0, 6).join('; ')}${list.length > 6 ? ` (+${list.length - 6} more lots)` : ''}. Upload the records on the order's "QA records & compliance" tab.`,
  );
}

/** Sent copy per call (column sent_copy_key, migration 20261214150000); nothing before the migration. */
async function withSentCopies(calls: CallView[]): Promise<CallView[]> {
  if (!calls.length) return calls;
  try {
    const col = await prisma.$queryRaw<{ n: number }[]>(Prisma.sql`SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'inspection_calls' AND column_name = 'sent_copy_key'`);
    if (!col[0]?.n) return calls;
    const rows = await prisma.$queryRaw<{ id: number; key: string; name: string | null }[]>(
      Prisma.sql`SELECT id, sent_copy_key AS key, sent_copy_name AS name FROM inspection_calls WHERE id IN (${Prisma.join(calls.map((c) => c.id))}) AND sent_copy_key IS NOT NULL`,
    );
    const m = new Map(rows.map((r) => [r.id, { key: r.key, name: r.name ?? r.key }]));
    return calls.map((c) => ({ ...c, sentCopy: m.get(c.id) ?? null }));
  } catch {
    return calls;
  }
}

export async function getOrderInspection(orderId: number): Promise<OrderInspectionView> {
  const [o, settings, facts, planningNo, qa, qap, qapCtx, projected] = await Promise.all([
    loadOrder(orderId),
    getInspectionSettings(),
    loadOrderFacts(prisma, orderId),
    latestPlanningNo(orderId),
    orderQaFlags(prisma, orderId),
    qapStatusForOrder(orderId),
    qapCallContext(prisma, orderId),
    projectedReadinessForOrder(orderId).catch((e) => {
      console.error('[inspection] projected readiness', e);
      return null;
    }),
  ]);
  // Stage priority at the inspection call (backlog 3.9): the mark's priority for the call, else for all stages (BOM order kept here).
  const prio = await stagePriorityCtx([orderId], 'INSPECTION', { orders: false });
  const marks = readyByMark({ bom: facts.bom, stage: facts.stage, galvIn: facts.galvIn, called: calledRows(facts), fabricated: facts.fabricated }).map((m) => {
    const pi = partFor(facts.parts, orderId, m.markNo);
    const p = stagePriority({ orderId, markNo: m.markNo }, prio);
    return { ...m, partNo: pi?.partNo ?? null, supplyHold: pi?.hold ?? false, markPriority: p.markPriority, priorityWhy: p.why };
  });
  const approved = drawingApproved(o);
  // Our part drawing no. per called mark, printed in brackets after the client's (Puja 09-12-2026).
  const refs = await drawingRefsForMarks(orderId, facts.calls.flatMap((c) => c.lines.map((l) => ({ markNo: l.markNo, clientNo: l.drawingNo }))));
  return {
    orderId: o.id,
    poNumber: o.poNumber,
    // Client with project ref. and State (Puja 28-11).
    client: clientLabel({ ...o, client: o.client || o.docket.partyName }),
    project: o.project,
    state: o.state ?? null,
    projectRef: projectRef(o),
    fields: {
      inspectionLeadDays: o.inspectionLeadDays,
      inspectionAddressee: o.inspectionAddressee,
      inspectionAddress: o.inspectionAddress,
      inspectionAgency: o.inspectionAgency,
      inspectionTo: o.inspectionTo,
      inspectionCc: o.inspectionCc,
    },
    defaults: {
      addresseeName: o.inspectionAddressee || o.client || o.docket.partyName,
      addresseeAddress: o.inspectionAddress || o.billingAddress || o.docket.address,
      agency: o.inspectionAgency || o.endClient || o.docket.utility,
      toEmails: await defaultCallTo(prisma as unknown as Tx, o),
      ccEmails: o.inspectionCc,
      leadDays: o.inspectionLeadDays ?? settings.defaultLeadDays,
      planningNo,
      place: settings.place,
      contactPerson: settings.contactPerson,
      contactMobile: settings.contactMobile,
    },
    marks,
    clearedOutsideCalls: facts.clearedOutsideCalls,
    bomMissing: !facts.hasBom,
    calls: await withSentCopies(facts.calls.map((c) => toView(c, facts, approved, qap, qapCtx?.noticeDays, refs))),
    qapApproval: qap,
    qapCheckpoints: qapCtx ? qapCtx.checkpoints.map((c) => ({ sl: c.sl, kind: c.kind, title: c.title, releasedDate: c.releasedDate })) : [],
    qapNoticeDays: qapCtx?.noticeDays ?? null,
    n8nConfigured: n8nConfigured(),
    toBeArranged: groupByLot(qa.flags),
    projectedReadiness: projected ? { ...projected, callDue: callDueDate(projected.readyFrom, o.inspectionLeadDays ?? settings.defaultLeadDays) } : null,
  };
}

// ------------------------------------------------------------------ order fields

export async function updateOrderInspectionFields(orderId: number, input: Input, user: AuthUser): Promise<OrderInspectionFields> {
  const data: Partial<OrderInspectionFields> = {};
  if ('inspectionLeadDays' in input) {
    const t = String(input.inspectionLeadDays ?? '').trim();
    if (t === '') data.inspectionLeadDays = null;
    else {
      const n = Number(t);
      if (!Number.isInteger(n) || n < 0 || n > 90) throw new UserError('Lead days must be a whole number from 0 to 90.');
      data.inspectionLeadDays = n;
    }
  }
  if ('inspectionAddressee' in input) data.inspectionAddressee = str(input.inspectionAddressee, 200);
  if ('inspectionAddress' in input) data.inspectionAddress = str(input.inspectionAddress, 500);
  if ('inspectionAgency' in input) data.inspectionAgency = str(input.inspectionAgency, 200);
  if ('inspectionTo' in input) data.inspectionTo = str(input.inspectionTo, 500);
  if ('inspectionCc' in input) data.inspectionCc = str(input.inspectionCc, 500);
  for (const k of ['inspectionTo', 'inspectionCc'] as const) {
    const v = data[k];
    if (v && splitEmails(v).length !== v.split(/[;,\s]+/).filter(Boolean).length) throw new UserError(`${k === 'inspectionTo' ? 'To' : 'Cc'}: one of the mail addresses is not valid.`);
  }
  return prisma.$transaction(async (tx) => {
    const before = await tx.order.findUnique({ where: { id: orderId } });
    if (!before) throw new UserError('Order not found.');
    const o = await tx.order.update({ where: { id: orderId }, data });
    for (const k of Object.keys(data) as (keyof OrderInspectionFields)[]) {
      if (String(before[k] ?? '') !== String(data[k] ?? '')) {
        await tx.editLog.create({ data: { tableName: 'orders', recordId: orderId, fieldName: k, oldValue: before[k] === null ? null : String(before[k]), newValue: data[k] === null ? null : String(data[k]), ...auditUser(user) } });
      }
    }
    return {
      inspectionLeadDays: o.inspectionLeadDays,
      inspectionAddressee: o.inspectionAddressee,
      inspectionAddress: o.inspectionAddress,
      inspectionAgency: o.inspectionAgency,
      inspectionTo: o.inspectionTo,
      inspectionCc: o.inspectionCc,
    };
  });
}

// ------------------------------------------------------------------ create / edit

/** Lot lines from picked marks: qty up to BOM qty less what other calls offered (projected lots allowed). */
async function buildLines(orderId: number, picks: unknown, facts: Facts, exceptCallId?: number) {
  const o = await loadOrder(orderId);
  const marks = readyByMark({ bom: facts.bom, stage: facts.stage, galvIn: facts.galvIn, called: calledRows(facts, exceptCallId) });
  const byMark = new Map(marks.map((m) => [m.markNo, m]));
  const want = new Map<string, number>();
  for (const p of Array.isArray(picks) ? picks : []) {
    const m = up((p as Input)?.markNo as string);
    const q = wholeNo((p as Input)?.inspQty, `Qty of ${m || 'a mark'}`);
    if (!m || q === 0) continue;
    want.set(m, (want.get(m) ?? 0) + q);
  }
  if (!want.size) throw new UserError('Pick at least one mark with an inspection qty.');
  const problems: string[] = [];
  for (const [m, q] of want) {
    const r = byMark.get(m);
    if (!r) problems.push(`${m} is not in the latest BOM`);
    else if (q > r.bomQty - r.alreadyCalled) problems.push(`${m}: ${q} pcs is more than BOM qty ${r.bomQty} less ${r.alreadyCalled} already called`);
  }
  if (problems.length) throw new UserError(`${problems.slice(0, 8).join('; ')}.`);
  const drg = await drawingsByMark([...want.keys()], o.drawingRef, o.docket.utility);
  return [...want].map(([m, q]) => {
    const r = byMark.get(m)!;
    const d = drg.get(m);
    return {
      markNo: m,
      drawingNo: d?.drawingNo ?? null,
      drawingRev: d?.revision ?? null,
      section: r.section,
      sectionKey: r.sectionKey,
      rmType: rmTypeOf(r.section ?? r.sectionKey) || null,
      lengthMm: r.lengthMm,
      unitWtKg: r.unitWtKg === null ? null : r3(r.unitWtKg),
      bomQty: Math.round(r.bomQty),
      bomKg: r3(r.bomKg),
      inspQty: q,
      inspKg: r.unitWtKg === null ? null : r3(r.unitWtKg * q),
    };
  });
}

/** Header fields a user may edit on a draft. */
function headerData(i: Input) {
  const d: Prisma.InspectionCallUncheckedUpdateInput = {};
  if ('readinessDate' in i) d.readinessDate = optDate(i.readinessDate, 'Readiness date');
  if ('proposedDate' in i) d.proposedDate = optDate(i.proposedDate, 'Proposed inspection date');
  if ('leadDays' in i) d.leadDays = i.leadDays === '' || i.leadDays === null ? null : wholeNo(i.leadDays, 'Lead days');
  if ('place' in i) d.place = str(i.place, 300);
  if ('contactPerson' in i) d.contactPerson = str(i.contactPerson, 100);
  if ('contactMobile' in i) d.contactMobile = str(i.contactMobile, 40);
  if ('addresseeName' in i) d.addresseeName = str(i.addresseeName, 200);
  if ('addresseeAddress' in i) d.addresseeAddress = str(i.addresseeAddress, 500);
  if ('agency' in i) d.agency = str(i.agency, 200);
  if ('toEmails' in i) d.toEmails = str(i.toEmails, 500);
  if ('ccEmails' in i) d.ccEmails = str(i.ccEmails, 500);
  if ('planningNo' in i) d.planningNo = str(i.planningNo, 60);
  if ('remarks' in i) d.remarks = str(i.remarks, 1000);
  if ('checkQap' in i) d.checkQap = i.checkQap === true;
  if ('checkCalibration' in i) d.checkCalibration = i.checkCalibration === true;
  if ('calibrationValidTill' in i) d.calibrationValidTill = optDate(i.calibrationValidTill, 'Calibration valid till');
  if ('checkPacking' in i) d.checkPacking = i.checkPacking === true;
  if ('qapSl' in i) d.qapSl = str(i.qapSl, 20);
  return d;
}

export async function createCall(orderId: number, input: Input, user: AuthUser) {
  const o = await loadOrder(orderId);
  if (o.cancelStatus) throw new UserError('This order is cancelled.');
  const [settings, planningNo] = await Promise.all([getInspectionSettings(), latestPlanningNo(orderId)]);
  const created = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw(sql`SELECT id FROM orders WHERE id = ${orderId} FOR UPDATE`);
    const facts = await loadOrderFacts(tx, orderId);
    const lines = await buildLines(orderId, input.lines, facts);
    const today = todayIst();
    const leadDays = o.inspectionLeadDays ?? settings.defaultLeadDays;
    // Blank = the projected readiness of the latest completion-forecast snapshot (02-12-2026 r3), else today.
    const snapReady = await latestSnapshotReadiness(orderId).catch(() => null);
    const readiness = (optDate(input.readinessDate, 'Readiness date') && String(input.readinessDate)) || (snapReady && snapReady > today ? snapReady : today);
    // Earliest date the client can come: readiness, and not before today + lead days.
    const earliest = addDays(today, leadDays);
    const proposed = (optDate(input.proposedDate, 'Proposed inspection date') && String(input.proposedDate)) || (readiness > earliest ? readiness : earliest);
    const call = await tx.inspectionCall.create({
      data: {
        orderId,
        status: 'DRAFT',
        readinessDate: new Date(`${readiness}T00:00:00Z`),
        proposedDate: new Date(`${proposed}T00:00:00Z`),
        leadDays,
        place: settings.place,
        contactPerson: settings.contactPerson,
        contactMobile: settings.contactMobile,
        addresseeName: o.inspectionAddressee || o.client || o.docket.partyName,
        addresseeAddress: o.inspectionAddress || o.billingAddress || o.docket.address,
        agency: o.inspectionAgency || o.endClient || o.docket.utility,
        toEmails: await defaultCallTo(tx, o),
        ccEmails: o.inspectionCc,
        planningNo: str(input.planningNo, 60) ?? planningNo,
        // QAP checkpoint this call offers: given, else the first unreleased hold point.
        qapSl: str(input.qapSl, 20) ?? (await qapCallContext(tx, orderId))?.defaultSl ?? null,
        remarks: str(input.remarks, 1000),
        createdById: user.id,
        createdByName: user.name,
        lines: { create: lines },
      },
    });
    await audit(tx, user, call.id, 'ALL_FIELDS', 'NONE (New Record)', { orderId, status: 'DRAFT', lines: lines.map((l) => ({ markNo: l.markNo, inspQty: l.inspQty })) });
    return { id: call.id };
  });
  // Packing / weight list made with the draft (Puja 17-12-2026); a failure never stops the call.
  await syncCallPackingList(created.id, user).catch(() => null);
  return created;
}

/** Edit a draft: header fields, manual ticks and (optionally) the lot lines. */
export async function updateCall(id: number, input: Input, user: AuthUser) {
  const res = await prisma.$transaction(async (tx) => {
    const call = await lockCall(tx, id);
    mustBe(call.status, ['DRAFT'], 'Editing');
    // The factory (non-Admin) may change only the inspection date, lot qty and contact person; the rest is locked.
    const allowed = isAdminRole(user.role) ? null : new Set<string>(FACTORY_EDITABLE);
    if (allowed) for (const k of Object.keys(input)) if (!allowed.has(k)) delete input[k];
    const data = headerData(input);
    const changed: string[] = [];
    for (const [k, v] of Object.entries(data)) {
      const before = (call as unknown as Record<string, unknown>)[k];
      const b = before instanceof Date ? ymd(before) : before;
      const a = v instanceof Date ? ymd(v) : v;
      if (String(b ?? '') !== String(a ?? '')) {
        changed.push(k);
        await audit(tx, user, id, k, b, a);
      }
    }
    if (changed.length) await tx.inspectionCall.update({ where: { id }, data });
    if (Array.isArray(input.lines)) {
      const facts = await loadOrderFacts(tx, call.orderId);
      const lines = await buildLines(call.orderId, input.lines, facts, id);
      await tx.inspectionCallLine.deleteMany({ where: { callId: id } });
      await tx.inspectionCallLine.createMany({ data: lines.map((l) => ({ ...l, callId: id })) });
      await audit(tx, user, id, 'lines', call.lines.map((l) => `${l.markNo}:${l.inspQty}`).join(', '), lines.map((l) => `${l.markNo}:${l.inspQty}`).join(', '));
    }
    // A "To" typed on the call becomes the order's inspection contact when the order has none (Puja 17-12-2026),
    // so the next call of the order (and of the party in the same State) takes it by itself.
    if (data.toEmails) {
      const ord = await tx.order.findUnique({ where: { id: call.orderId }, select: { inspectionTo: true } });
      if (ord && !ord.inspectionTo?.trim()) {
        await tx.order.update({ where: { id: call.orderId }, data: { inspectionTo: data.toEmails } });
        await tx.editLog.create({ data: { tableName: 'orders', recordId: call.orderId, fieldName: 'inspection_to', oldValue: null, newValue: `${data.toEmails} (from inspection call #${id})`, ...auditUser(user) } as never });
      }
    }
    return { id, linesChanged: Array.isArray(input.lines) };
  });
  if (res.linesChanged) await syncCallPackingList(id, user).catch(() => null);
  return { id };
}

/**
 * "To" of a new call (Puja 17-12-2026): the order's inspection contact, else its contact mail, else the To of the
 * latest earlier call of this order, else of the latest call of the same party in the same State. Null = none known.
 */
async function defaultCallTo(db: Tx, o: { id: number; inspectionTo: string | null; contactEmail: string | null; client: string | null; state: string | null; docket: { partyName: string | null } }): Promise<string | null> {
  const own = o.inspectionTo?.trim() || o.contactEmail?.trim();
  if (own) return own;
  const prev = await db.inspectionCall.findFirst({ where: { orderId: o.id, toEmails: { not: null } }, orderBy: { id: 'desc' }, select: { toEmails: true } });
  if (prev?.toEmails?.trim()) return prev.toEmails.trim();
  const party = (o.client || o.docket.partyName || '').trim();
  if (!party) return null;
  const rows = await db.$queryRaw<{ to: string }[]>(sql`SELECT c.to_emails AS "to" FROM inspection_calls c JOIN orders o ON o.id = c.order_id
    LEFT JOIN "docket-party-name" d ON d.id = o.docket_id
    WHERE c.to_emails IS NOT NULL AND btrim(c.to_emails) <> '' AND c.status <> 'CANCELLED' AND o.id <> ${o.id}
      AND upper(btrim(coalesce(nullif(o.client, ''), d.party_name, ''))) = ${party.toUpperCase()}
      AND coalesce(upper(btrim(o.state)), '') = ${(o.state ?? '').trim().toUpperCase()}
    ORDER BY c.id DESC LIMIT 1`);
  return rows[0]?.to?.trim() || null;
}

/** Drawing no / rev of a draft line, typed when the library has none. */
export async function updateCallLine(lineId: number, input: Input, user: AuthUser) {
  const line = await prisma.inspectionCallLine.findUnique({ where: { id: lineId } });
  if (!line) throw new UserError('Line not found.');
  return prisma.$transaction(async (tx) => {
    const call = await lockCall(tx, line.callId);
    mustBe(call.status, ['DRAFT'], 'Editing');
    const data = { drawingNo: 'drawingNo' in input ? str(input.drawingNo, 100) : line.drawingNo, drawingRev: 'drawingRev' in input ? str(input.drawingRev, 20) : line.drawingRev };
    await tx.inspectionCallLine.update({ where: { id: lineId }, data });
    await audit(tx, user, call.id, `line ${line.markNo} drawing`, `${line.drawingNo ?? ''} ${line.drawingRev ?? ''}`.trim(), `${data.drawingNo ?? ''} ${data.drawingRev ?? ''}`.trim());
    return { id: lineId };
  });
}

// ------------------------------------------------------------------ status flow

async function allocateCallNo(tx: Tx, today: string) {
  await tx.inspectionSettings.upsert({ where: { id: 1 }, create: { id: 1 }, update: {} });
  const rows = await tx.$queryRaw<{ last_call_no: number; last_call_fy: string | null }[]>(sql`SELECT last_call_no, last_call_fy FROM inspection_settings WHERE id = 1 FOR UPDATE`);
  let next = nextCallNo({ no: rows[0]?.last_call_no ?? 0, fy: rows[0]?.last_call_fy ?? null }, new Date(`${today}T00:00:00Z`));
  // Never reuse a number already on a call (e.g. the last no was set back by hand).
  while (await tx.inspectionCall.findUnique({ where: { callNo: next.callNo }, select: { id: true } })) {
    next = { ...next, no: next.no + 1, callNo: formatCallNo(next.no + 1, next.fy) };
  }
  await tx.inspectionSettings.update({ where: { id: 1 }, data: { lastCallNo: next.no, lastCallFy: next.fy } });
  return next.callNo;
}

/**
 * Release the call (Puja 28-11: raised by the factory, no separate approval). Allowed only when the
 * pre-call checklist is all green; an Admin may override red items with a remark (audited).
 */
export async function approveCall(id: number, overrideNote: unknown, user: AuthUser) {
  const note = str(overrideNote, 1000);
  return prisma.$transaction(async (tx) => {
    const call = await lockCall(tx, id);
    mustBe(call.status, ['DRAFT'], 'Approval');
    const o = await tx.order.findUniqueOrThrow({ where: { id: call.orderId }, select: { drawingStatus: true, approvalLetterNo: true, cancelStatus: true } });
    if (o.cancelStatus) throw new UserError('This order is cancelled.');
    const facts = await loadOrderFacts(tx, call.orderId);
    // QAP not approved by the client = red item: the offer is blocked (Admin override with a remark only).
    const qapCtx = await qapCallContext(tx, call.orderId);
    const items = checklistFor(call, facts, drawingApproved(o), await qapStatusForOrder(call.orderId, tx), qapCtx?.noticeDays);
    const block = approvalBlock(items, { isAdmin: isAdminRole(user.role), note });
    if (block) throw new UserError(block);
    await assertNothingToArrange(tx, call.orderId, call.lines.map((l) => l.markNo));
    const red = items.filter((x) => !x.ok);
    const today = todayIst();
    const callNo = call.callNo ?? (await allocateCallNo(tx, today));
    await tx.inspectionCall.update({
      where: { id },
      data: { status: 'APPROVED', callNo, callDate: call.callDate ?? new Date(`${today}T00:00:00Z`), approvedByName: user.name, approvedAt: new Date(), overrideNote: red.length ? note : null },
    });
    await audit(tx, user, id, 'status', call.status, 'APPROVED');
    if (!call.callNo) await audit(tx, user, id, 'call_no', null, callNo);
    if (red.length) await audit(tx, user, id, 'override', red.map((x) => x.label).join('; '), note);
    await syncCheckpointFromCall(tx, { ...call, callNo, callDate: call.callDate ?? new Date(`${today}T00:00:00Z`) }, 'RAISED', user);
    return { id, callNo };
  });
}

/** Simple status moves: APPROVED -> DRAFT (Admin, to edit), SENT/SCHEDULED -> SCHEDULED, SCHEDULED -> INSPECTED. */
export async function moveCall(id: number, to: string, input: Input, user: AuthUser) {
  return prisma.$transaction(async (tx) => {
    const call = await lockCall(tx, id);
    if (!canMove(call.status, to)) throw new UserError(`A ${call.status} call cannot move to ${to}.`);
    const data: Prisma.InspectionCallUncheckedUpdateInput = { status: to };
    if (to === 'DRAFT') {
      if (!isAdminRole(user.role)) throw new UserError('Only an Admin can reopen an approved call.');
      data.approvedByName = null;
      data.approvedAt = null;
      data.overrideNote = null;
    } else if (to === 'SCHEDULED') {
      if (!['SENT', 'SCHEDULED'].includes(call.status)) throw new UserError('Schedule after the call is sent.');
      data.scheduledDate = reqDate(input.scheduledDate, 'Confirmed inspection date');
      data.inspector = str(input.inspector, 200);
      if (str(input.agency, 200)) data.agency = str(input.agency, 200);
      await audit(tx, user, id, 'scheduled_date', ymd(call.scheduledDate), ymd(data.scheduledDate as Date));
      if (data.inspector !== call.inspector) await audit(tx, user, id, 'inspector', call.inspector, data.inspector);
    } else if (to === 'INSPECTED') {
      data.inspectedDate = reqDate(input.inspectedDate ?? todayIst(), 'Inspection date');
    } else if (to === 'SENT') {
      throw new UserError('Use Send or Mark as sent.');
    } else if (to === 'APPROVED') {
      throw new UserError('Use Approve.');
    } else if (to === 'CANCELLED') {
      throw new UserError('Use Cancel.');
    } else if (to === 'ACCEPTED' || to === 'REWORK' || to === 'MICC_RECEIVED') {
      throw new UserError('Record the inspection result / MICC instead.');
    }
    await tx.inspectionCall.update({ where: { id }, data });
    if (call.status !== to) await audit(tx, user, id, 'status', call.status, to);
    if (to === 'SCHEDULED' || to === 'INSPECTED') {
      await syncCheckpointFromCall(tx, { ...call, scheduledDate: (data.scheduledDate as Date | undefined) ?? call.scheduledDate, inspector: (data.inspector as string | null | undefined) ?? call.inspector }, to, user);
    }
    return { id };
  });
}

export async function cancelCall(id: number, reason: unknown, user: AuthUser) {
  const why = str(reason, 500);
  if (!why || why.length < 3) throw new UserError('Give a reason to cancel.');
  return prisma.$transaction(async (tx) => {
    const call = await lockCall(tx, id);
    if (!canMove(call.status, 'CANCELLED')) throw new UserError(`A ${call.status} call cannot be cancelled.`);
    if (call.status !== 'DRAFT' && !isAdminRole(user.role)) throw new UserError('Only an Admin can cancel an approved / sent call.');
    await tx.inspectionCall.update({ where: { id }, data: { status: 'CANCELLED', cancelReason: why } });
    await audit(tx, user, id, 'status', call.status, 'CANCELLED');
    await audit(tx, user, id, 'cancel_reason', null, why);
    return { id };
  });
}

/** Mailed by hand: APPROVED -> SENT with the date it went. */
export async function markSentManually(id: number, date: unknown, user: AuthUser) {
  const d = reqDate(date ?? todayIst(), 'Sent date');
  if (ymd(d)! > todayIst()) throw new UserError('Sent date cannot be in the future.');
  return prisma.$transaction(async (tx) => {
    const call = await lockCall(tx, id);
    mustBe(call.status, ['APPROVED'], 'Marking as sent');
    await assertNothingToArrange(tx, call.orderId, call.lines.map((l) => l.markNo));
    await tx.inspectionCall.update({ where: { id }, data: { status: 'SENT', sentMode: 'MANUAL', sentDate: d, sentByName: user.name } });
    await syncCheckpointFromCall(tx, call, 'SENT', user);
    await audit(tx, user, id, 'status', call.status, 'SENT');
    await audit(tx, user, id, 'sent', null, `MANUAL ${ymd(d)}`);
    return { id };
  });
}

/**
 * After the inspection: accepted and rework qty per mark. Accepted pieces go to the Inspection / MC
 * register (one entry per call) so DI / dispatch see them. Rework is kept on the call.
 */
export async function recordResult(id: number, input: Input, user: AuthUser) {
  const inspected = reqDate(input.inspectedDate, 'Inspection date');
  if (ymd(inspected)! > todayIst()) throw new UserError('Inspection date cannot be in the future.');
  const given = new Map<number, Input>();
  for (const l of Array.isArray(input.lines) ? input.lines : []) given.set(Number((l as Input)?.id), l as Input);
  return prisma.$transaction(async (tx) => {
    const call = await lockCall(tx, id);
    mustBe(call.status, ['SCHEDULED', 'INSPECTED'], 'Recording the result');
    const updates = call.lines.map((l) => {
      const g = given.get(l.id) ?? {};
      const acc = wholeNo(g.acceptedQty, `Accepted qty of ${l.markNo}`);
      const rw = wholeNo(g.reworkQty, `Rework qty of ${l.markNo}`);
      if (acc + rw > l.inspQty) throw new UserError(`${l.markNo}: accepted ${acc} + rework ${rw} is more than the ${l.inspQty} pcs offered.`);
      const reason = str(g.reworkReason, 300);
      if (rw > 0 && !reason) throw new UserError(`${l.markNo}: give the rework reason.`);
      return { l, acc, rw, reason };
    });
    const accPcs = updates.reduce((s, u) => s + u.acc, 0);
    const rwPcs = updates.reduce((s, u) => s + u.rw, 0);
    if (accPcs + rwPcs === 0) throw new UserError('Enter the accepted and / or rework qty.');
    for (const u of updates) await tx.inspectionCallLine.update({ where: { id: u.l.id }, data: { acceptedQty: u.acc, reworkQty: u.rw, reworkReason: u.rw > 0 ? u.reason : null } });
    const accKg = r3(updates.reduce((s, u) => s + (num(u.l.unitWtKg) ?? 0) * u.acc, 0));
    let inspectionId = call.inspectionId;
    if (accPcs > 0 && !inspectionId) {
      const reg = await tx.inspection.create({
        data: {
          orderId: call.orderId,
          inspectionNo: call.callNo ?? `CALL-${call.id}`,
          inspectionDate: inspected,
          piecesCleared: accPcs,
          wtClearedKg: accKg,
          remarks: `From inspection call ${call.callNo ?? call.id}${rwPcs ? `; ${rwPcs} pcs rework` : ''}${call.inspector ? `; inspector ${call.inspector}` : ''}`.slice(0, 1000),
          createdById: user.id,
          createdByName: user.name,
        },
      });
      inspectionId = reg.id;
      await tx.editLog.create({
        data: { tableName: 'inspections', recordId: reg.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ orderId: call.orderId, fromCall: call.callNo, piecesCleared: accPcs, wtClearedKg: accKg }), ...auditUser(user) },
      });
    }
    const status = rwPcs > 0 ? 'REWORK' : 'ACCEPTED';
    await tx.inspectionCall.update({ where: { id }, data: { status, inspectedDate: inspected, resultRemarks: str(input.remarks, 1000), inspectionId } });
    await audit(tx, user, id, 'status', call.status, status);
    await syncCheckpointFromCall(tx, call, 'INSPECTED', user);
    await audit(tx, user, id, 'result', null, updates.map((u) => `${u.l.markNo}: ${u.acc} ok${u.rw ? `, ${u.rw} rework (${u.reason})` : ''}`).join('; '));
    return { id, status, inspectionId };
  });
}

export async function recordMicc(id: number, input: Input, user: AuthUser) {
  const miccNo = str(input.miccNo, 100);
  if (!miccNo) throw new UserError('MICC no is required.');
  const miccDate = reqDate(input.miccDate, 'MICC date');
  return prisma.$transaction(async (tx) => {
    const call = await lockCall(tx, id);
    mustBe(call.status, ['ACCEPTED', 'REWORK'], 'Recording the MICC');
    await tx.inspectionCall.update({ where: { id }, data: { status: 'MICC_RECEIVED', miccNo, miccDate } });
    if (call.inspectionId) await tx.inspection.update({ where: { id: call.inspectionId }, data: { mcNo: miccNo } }).catch(() => null);
    await audit(tx, user, id, 'status', call.status, 'MICC_RECEIVED');
    await audit(tx, user, id, 'micc', null, `${miccNo} ${ymd(miccDate)}`);
    return { id };
  });
}

// ------------------------------------------------------------------ letter + mail

async function letterData(id: number): Promise<{ data: CallLetterData; call: CallRow; order: Awaited<ReturnType<typeof loadOrder>> }> {
  const call = await prisma.inspectionCall.findUnique({ where: { id }, include: { lines: { orderBy: { id: 'asc' } } } });
  if (!call) throw new UserError('Inspection call not found.');
  const o = await loadOrder(call.orderId);
  // Drawing no. printed = client's (approved) no. with our part drawing no. in brackets (Puja 09-12-2026).
  const refs = await drawingRefsForMarks(call.orderId, call.lines.map((l) => ({ markNo: l.markNo, clientNo: l.drawingNo })));
  const { reuseExMarks } = await import('@/modules/satya/server/exMarks');
  const [parts, sale, reuse] = await Promise.all([partIndexFor([call.orderId]), saleMarksOfOrder(call.orderId), reuseExMarks([call.orderId])]);
  const exOf = reuse.get(call.orderId);
  const facts = await loadOrderFacts(prisma, call.orderId);
  const data: CallLetterData = {
    callNo: call.callNo ?? `DRAFT (number on approval)`,
    callDate: ymd(call.callDate) ?? todayIst(),
    addresseeName: call.addresseeName ?? '',
    addresseeAddress: call.addresseeAddress ?? '',
    poNo: o.poNumber,
    poDate: ymd(o.poDate),
    // Project ref. (project / end client / scheme) with the State, e.g. "AIIB BONGAIGAON / APDCL / RDSS (Assam)".
    project: `${projectRef(o) || o.docket.utility || ''}${o.state ? ` (${o.state})` : ''}`,
    agency: call.agency,
    inspectionDate: ymd(call.proposedDate),
    place: call.place ?? '',
    contactPerson: call.contactPerson,
    contactMobile: call.contactMobile,
    planningNo: call.planningNo,
    lines: call.lines.map((l) => ({
      drawingNo: l.drawingNo,
      drawingRev: l.drawingRev,
      ourDrawingNo: refs.get(up(l.markNo))?.ours ?? null,
      markNo: l.markNo,
      partNo: partFor(parts, call.orderId, l.markNo)?.partNo ?? null,
      rmType: l.rmType,
      section: l.section,
      lengthMm: l.lengthMm,
      unitWtKg: num(l.unitWtKg),
      bomQty: l.bomQty,
      bomKg: num(l.bomKg),
      inspQty: l.inspQty,
      inspKg: num(l.inspKg),
      saleItem: sale.has(up(l.markNo)),
      exMark: exOf?.get(up(l.markNo))?.ex || null,
    })),
  };
  data.logoPng = ceebuildLogoPng();
  data.itemName = callItemName(
    call.lines.map((l) => ({
      section: l.section,
      preGalvanised: facts.preGalvMarks.has(up(l.markNo)),
      boughtOut: facts.boughtOutMarks.has(up(l.markNo)) || sale.has(up(l.markNo)),
    })),
  );
  return { data, call, order: o };
}

const fileBase = (callNo: string | null, id: number) => (callNo ? callNo.replace(/[^A-Za-z0-9-]+/g, '_') : `Inspection_call_draft_${id}`);

export async function callLetterPdf(id: number) {
  const { data, call } = await letterData(id);
  return { fileName: `${fileBase(call.callNo, id)}.pdf`, bytes: await renderCallLetterPdf(data) };
}

export async function callAnnexureXlsx(id: number) {
  const { data, call } = await letterData(id);
  return { fileName: `${fileBase(call.callNo, id)}_Annexure-A.xlsx`, bytes: annexureXlsx(data) };
}

/**
 * Send the approved call through n8n (workflow "ceebuild-send-mail"). The status moves to SENT only
 * when n8n accepts the mail; any failure keeps it APPROVED and says why.
 */
export async function sendCall(id: number, user: AuthUser) {
  const { data, call, order } = await letterData(id);
  if (call.status !== 'APPROVED') throw new UserError(`Only an approved call can be sent (this one is ${call.status}).`);
  await assertNothingToArrange(prisma, call.orderId, call.lines.map((l) => l.markNo));
  const to = splitEmails(call.toEmails);
  // Fixed cc (cannot be removed): Soumitra, Puja and the person raising the call.
  const cc = [...new Set([...splitEmails(call.ccEmails), ...FIXED_CC, ...splitEmails(user.username)])].filter((x) => !to.includes(x));
  if (!to.length) throw new UserError('No "To" mail address on the call. Add the inspection contacts first (or mark it as sent manually).');
  if (!n8nConfigured()) throw new UserError('Mail is not set up on the server (n8n). The call stays Approved: mail it by hand and use "Mark as sent".');
  const client = order.client || order.docket.partyName || '';
  const subject = `CEEBUILD : ${client} : ${data.project} : Inspection Call – ${order.poNumber} – ${call.callNo}`;
  const body = [
    'Dear Sir,',
    '',
    `Please find attached our inspection call letter ${data.callNo} dated ${data.callDate.split('-').reverse().join('-')} against your PO No. ${order.poNumber}, with Annexure-A (${call.lines.reduce((s, l) => s + l.inspQty, 0)} pcs, ${r3(data.lines.reduce((s, l) => s + (l.inspKg ?? 0), 0))} kg).`,
    `The material will be ready for inspection on ${data.inspectionDate ? data.inspectionDate.split('-').reverse().join('-') : 'the date in the letter'}.`,
    `Kindly forward the call to ${call.agency ? `${call.agency} / ` : ''}the department concerned and confirm the inspection date.`,
    '',
    'Thanking you,',
    'For Ceebuild Company Private Limited',
  ].join('\n');
  const [pdf, xlsx] = [await renderCallLetterPdf(data), annexureXlsx(data)];
  const base = fileBase(call.callNo, id);
  const payload = {
    from: MAIL_FROM,
    to,
    cc,
    subject,
    body,
    attachments: [
      { fileName: `${base}.pdf`, mimeType: 'application/pdf', base64: Buffer.from(pdf).toString('base64') },
      { fileName: `${base}_Annexure-A.xlsx`, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', base64: Buffer.from(xlsx).toString('base64') },
    ],
    ref: { kind: 'INSPECTION_CALL', callId: id, callNo: call.callNo, orderId: order.id, poNumber: order.poNumber },
  };
  let res: { ok?: boolean; messageId?: string; error?: string } | null;
  try {
    res = await callN8n<{ ok?: boolean; messageId?: string; error?: string }>('ceebuild-send-mail', payload, AbortSignal.timeout(60_000));
  } catch (err) {
    if (err instanceof UserError) throw new UserError(`${err.message} The call stays Approved.`);
    throw new UserError(`Mail not sent (${err instanceof Error ? err.message.slice(0, 200) : 'n8n error'}). The call stays Approved.`);
  }
  if (!res || res.ok === false) throw new UserError(`n8n did not send the mail${res?.error ? `: ${res.error}` : ''}. The call stays Approved.`);
  await prisma.$transaction(async (tx) => {
    const cur = await lockCall(tx, id);
    if (cur.status !== 'APPROVED') return;
    await tx.inspectionCall.update({ where: { id }, data: { status: 'SENT', sentMode: 'N8N', sentDate: new Date(`${todayIst()}T00:00:00Z`), sentByName: user.name } });
    await syncCheckpointFromCall(tx, cur, 'SENT', user);
    await audit(tx, user, id, 'status', 'APPROVED', 'SENT');
    await audit(tx, user, id, 'sent', null, `N8N to ${to.join(', ')}${cc.length ? ` cc ${cc.join(', ')}` : ''}${res?.messageId ? ` (${res.messageId})` : ''}`);
  });
  return { id, to, cc };
}

/** Approve (release) then mail the call in one step: the factory's "Raise inspection call" → Send. */
export async function raiseCall(id: number, overrideNote: unknown, user: AuthUser) {
  const call = await prisma.inspectionCall.findUnique({ where: { id }, select: { status: true } });
  if (!call) throw new UserError('Call not found.');
  if (call.status === 'DRAFT') await approveCall(id, overrideNote, user);
  if (!n8nConfigured()) return { id, sent: false, note: 'Call raised and numbered. Mail is not set up on the server (n8n): mail it by hand and use "Mark as sent".' };
  const r = await sendCall(id, user);
  return { id, sent: true, note: `Call mailed to ${r.to.join(', ')} (cc ${r.cc.join(', ')}).` };
}

/**
 * Daily (n8n cron → /api/n8n/inspection-reminders): calls SENT with no inspection date confirmed get
 * a reminder at 3 days and again at 7 days, to the same To and cc, with the letter attached again.
 */
export async function sendInspectionReminders() {
  const calls = await prisma.inspectionCall.findMany({ where: { status: 'SENT', sentDate: { not: null }, scheduledDate: null }, select: { id: true, sentDate: true, remindersSent: true, callNo: true, toEmails: true, ccEmails: true, sentByName: true } });
  const { execSettings } = await import('@/modules/orderExec/server/common');
  const skip = String((await execSettings()).CLIENT_REMIND_SKIP ?? 'LCC,Chelligada').split(/[,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
  const today = Date.parse(`${todayIst()}T00:00:00Z`);
  const out: { callNo: string | null; reminder: number; ok: boolean; error?: string }[] = [];
  for (const c of calls) {
    const days = Math.floor((today - c.sentDate!.getTime()) / 86400000);
    const due = reminderDue(days, c.remindersSent);
    if (!due) continue;
    try {
      const { data, order } = await letterData(c.id);
      const to = splitEmails(c.toEmails);
      const cc = [...new Set([...splitEmails(c.ccEmails), ...FIXED_CC])].filter((x) => !to.includes(x));
      const client = order.client || order.docket.partyName || '';
      if (skip.some((w) => `${client} ${order.poNumber} ${to.join(' ')}`.toLowerCase().includes(w))) {
        out.push({ callNo: c.callNo, reminder: due, ok: false, error: 'no reminders to this client (CLIENT_REMIND_SKIP)' });
        continue;
      }
      const pdf = await renderCallLetterPdf(data);
      const res = await callN8n<{ ok?: boolean; error?: string }>(
        'ceebuild-send-mail',
        {
          from: MAIL_FROM,
          to,
          cc,
          subject: `Reminder ${due}: CEEBUILD : ${client} : ${data.project} : Inspection Call – ${order.poNumber} – ${c.callNo}`,
          body: ['Dear Sir,', '', `This is a reminder for our inspection call ${c.callNo} dated ${data.callDate.split('-').reverse().join('-')} against your PO No. ${order.poNumber} (letter attached again).`, 'Kindly forward it to the department concerned and confirm the inspection date.', '', 'Thanking you,', 'For Ceebuild Company Private Limited'].join('\n'),
          attachments: [{ fileName: `${fileBase(c.callNo, c.id)}.pdf`, mimeType: 'application/pdf', base64: Buffer.from(pdf).toString('base64') }],
          ref: { kind: 'INSPECTION_CALL_REMINDER', callId: c.id, callNo: c.callNo, reminder: due },
        },
        AbortSignal.timeout(60_000),
      );
      if (res?.ok === false) throw new Error(res.error ?? 'n8n refused');
      await prisma.inspectionCall.update({ where: { id: c.id }, data: { remindersSent: due, lastReminderAt: new Date() } });
      await prisma.editLog.create({ data: { tableName: 'inspection_calls', recordId: c.id, fieldName: 'reminder', oldValue: String(c.remindersSent), newValue: `reminder ${due} mailed to ${to.join(', ')}`, userName: 'n8n (inspection reminders)' } as never });
      out.push({ callNo: c.callNo, reminder: due, ok: true });
    } catch (e) {
      out.push({ callNo: c.callNo, reminder: due, ok: false, error: (e as Error).message.slice(0, 200) });
    }
  }
  return { checked: calls.length, sent: out.filter((x) => x.ok).length, results: out };
}

// ---------------------------------------------------------------- Inspection tab: orders ready for an offer (user 04-12-2026)

export interface ReadyOrderRow {
  orderId: number;
  poNumber: string;
  client: string | null;
  availablePcs: number;
  availableKg: number;
  marks: number;
  blockers: string[];
  openCalls: number;
  qap: { approved: boolean; detail: string } | null;
  calls: { id: number; callNo: string | null; status: string; callDate: string | null; inspectedDate: string | null; inspector: string | null; miccNo: string | null }[];
}

/** Every open order with a BOM: pieces ready and not yet offered (stage accepted + galvanised − already called), and what blocks an offer. */
export async function inspectionReadyOrders(): Promise<ReadyOrderRow[]> {
  const orders = await prisma.order.findMany({ where: { cancelStatus: null }, select: { id: true }, orderBy: [{ deliveryDue: 'asc' }, { id: 'asc' }] });
  const out: ReadyOrderRow[] = [];
  // Speed 24-12-2026: orders read 8 side by side (one by one = ~40 Neon round trips per order, ~52 s); results kept in order.
  const views: (Awaited<ReturnType<typeof getOrderInspection>> | null)[] = new Array(orders.length).fill(null);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(8, orders.length) }, async () => {
    while (next < orders.length) { const i = next++; views[i] = await getOrderInspection(orders[i].id).catch(() => null); }
  }));
  for (const v of views) {
    if (!v || v.bomMissing) continue;
    const ok = v.marks.filter((m) => !m.supplyHold && m.available > 0);
    const blockers: string[] = [];
    if (v.qapApproval && !v.qapApproval.approved) blockers.push(`QAP not approved (${v.qapApproval.detail})`);
    const flags = v.toBeArranged.reduce((t, l) => t + l.flags.length, 0);
    if (flags) blockers.push(`${flags} TO BE ARRANGED item(s) (TC / NABL / records)`);
    out.push({
      orderId: v.orderId,
      poNumber: v.poNumber,
      client: v.client,
      availablePcs: ok.reduce((t, m) => t + m.available, 0),
      availableKg: Math.round(ok.reduce((t, m) => t + m.available * (m.unitWtKg ?? 0), 0)),
      marks: ok.length,
      blockers,
      openCalls: v.calls.filter((c) => !['CANCELLED', 'CLOSED', 'ACCEPTED', 'REJECTED'].includes(String(c.status))).length,
      qap: v.qapApproval ?? null,
      calls: v.calls.map((c) => ({ id: c.id, callNo: c.callNo, status: String(c.status), callDate: c.callDate, inspectedDate: c.inspectedDate, inspector: c.inspector, miccNo: c.miccNo })),
    });
  }
  return out.sort((a, b) => Number(b.availablePcs > 0) - Number(a.availablePcs > 0));
}
