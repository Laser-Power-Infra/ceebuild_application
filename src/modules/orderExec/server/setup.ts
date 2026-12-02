import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { putObject, s3Configured } from '@/lib/s3';
import { ceebuildLogoPng } from '@/lib/ceebuildLogo';
import { clientLabel } from '@/lib/orders/clientRef';
import type { PoExtraction } from '@/lib/po/fields';
import { deviationPoints, isDecision, otherTermLabel, parseLd, proposeRows, submitProblem, type StandardDef } from '@/lib/orderExec/contractReview';
import { renderLetterPdf } from '@/lib/orderExec/deviationLetterPdf';
import { istToday, logEdit, num, openOrders, optDate, optNum, optText, txt, ymd } from './common';
import { orderForecasts } from './forecast';
import { runCreditCheck } from './credit';

export interface ReviewRowView {
  id: number;
  seq: number;
  paramKey: string;
  label: string;
  poValue: string | null;
  standardValue: string | null;
  decision: string | null;
  aiComment: string | null;
  finalComment: string | null;
  isOtherTerm: boolean;
  source: string;
}

export interface OrderSetupView {
  orderId: number;
  poNumber: string;
  client: string;
  hasExtraction: boolean;
  forecast: string | null;
  setup: {
    drawingsNeedClientApproval: boolean | null;
    qapRequired: boolean | null;
    inspectionLoadMt: number | null;
    planRank: number | null;
    ldRatePctWeek: number | null;
    ldMaxPct: number | null;
    ldBasis: string | null;
    ldClause: string | null;
    contractDate: string | null;
    reviewStatus: string;
    submittedAt: string | null;
    submittedByName: string | null;
    approvedAt: string | null;
    approvedByName: string | null;
    approvalRemark: string | null;
    letterAt: string | null;
    locked: boolean;
    lockedAt: string | null;
    lockedByName: string | null;
    kickoffAt: string | null;
    kickoffByName: string | null;
    kickoffNote: string | null;
  };
  rows: ReviewRowView[];
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

async function standards(): Promise<StandardDef[]> {
  const rows = await prisma.contractStandard.findMany({ where: { active: true }, orderBy: [{ sort: 'asc' }, { paramKey: 'asc' }] });
  return rows.map((r) => ({ paramKey: r.paramKey, label: r.label, standardText: r.standardText, rule: r.rule }));
}

async function orderBase(orderId: number) {
  const o = await prisma.order.findUnique({ where: { id: orderId }, include: { docket: { select: { partyName: true } } } });
  if (!o) throw new UserError('Order not found.');
  return o;
}

/** Values of each contract parameter: the order's columns (confirmed PO fields), else the AI extraction. */
function reviewValues(o: Awaited<ReturnType<typeof orderBase>>): Record<string, unknown> {
  const ex = (o.poExtract ?? null) as unknown as PoExtraction | null;
  const f = (k: string) => ex?.fields?.[k as keyof PoExtraction['fields']]?.value ?? null;
  const n = (v: { toNumber(): number } | null) => (v === null ? null : v.toNumber());
  return {
    priceBasis: o.priceBasis ?? f('priceBasis'),
    freight: o.freight ?? f('freight'),
    paymentTerms: o.paymentTerms ?? f('paymentTerms'),
    creditDays: o.creditDays ?? f('creditDays'),
    advancePct: n(o.advancePct) ?? f('advancePct'),
    completionDate: ymd(o.deliveryDue) ?? f('completionDate'),
    deliverySchedule: o.deliverySchedule ?? f('deliverySchedule'),
    ldPenalty: o.ldPenalty ?? f('ldPenalty'),
    pbgPct: n(o.pbgPct) ?? f('pbgPct'),
    sdPct: n(o.sdPct) ?? f('sdPct'),
    warranty: o.warranty ?? f('warranty'),
    inspection: o.inspection ?? f('inspection'),
    testCertificates: o.testCertificates ?? f('testCertificates'),
    galvSpec: o.galvSpec ?? f('galvSpec'),
    drawingRef: o.drawingRef ?? f('drawingRef'),
  };
}

export async function getOrderSetup(orderId: number): Promise<OrderSetupView> {
  const o = await orderBase(orderId);
  const [s, rows, fc] = await Promise.all([
    prisma.orderSetup.findUnique({ where: { orderId } }),
    prisma.contractReviewRow.findMany({ where: { orderId, deletedAt: null }, orderBy: [{ isOtherTerm: 'asc' }, { seq: 'asc' }, { id: 'asc' }] }),
    orderForecasts().then((m) => m.get(orderId) ?? null),
  ]);
  return {
    orderId,
    poNumber: o.poNumber,
    client: clientLabel({ ...o, client: o.client || o.docket.partyName }),
    hasExtraction: !!o.poExtract,
    forecast: fc?.forecast ?? null,
    setup: {
      drawingsNeedClientApproval: s?.drawingsNeedClientApproval ?? null,
      qapRequired: s?.qapRequired ?? null,
      inspectionLoadMt: num(s?.inspectionLoadMt),
      planRank: s?.planRank ?? null,
      ldRatePctWeek: num(s?.ldRatePctWeek),
      ldMaxPct: num(s?.ldMaxPct),
      ldBasis: s?.ldBasis ?? null,
      ldClause: s?.ldClause ?? o.ldPenalty ?? null,
      contractDate: ymd(s?.contractDate) ?? ymd(o.deliveryDue),
      reviewStatus: s?.reviewStatus ?? 'DRAFT',
      submittedAt: iso(s?.submittedAt),
      submittedByName: s?.submittedByName ?? null,
      approvedAt: iso(s?.approvedAt),
      approvedByName: s?.approvedByName ?? null,
      approvalRemark: s?.approvalRemark ?? null,
      letterAt: iso(s?.letterAt),
      locked: s?.locked ?? false,
      lockedAt: iso(s?.lockedAt),
      lockedByName: s?.lockedByName ?? null,
      kickoffAt: iso(s?.kickoffAt),
      kickoffByName: s?.kickoffByName ?? null,
      kickoffNote: s?.kickoffNote ?? null,
    },
    rows: rows.map((r) => ({
      id: r.id,
      seq: r.seq,
      paramKey: r.paramKey,
      label: r.label,
      poValue: r.poValue,
      standardValue: r.standardValue,
      decision: r.decision,
      aiComment: r.aiComment,
      finalComment: r.finalComment,
      isOtherTerm: r.isOtherTerm,
      source: r.source,
    })),
  };
}

async function ensureSetup(orderId: number) {
  return prisma.orderSetup.upsert({ where: { orderId }, create: { orderId }, update: {} });
}

async function assertEditable(orderId: number, user: AuthUser, what = 'The contract review') {
  const s = await ensureSetup(orderId);
  if (s.locked && user.role !== 'Admin') throw new UserError(`${what} is locked after approval – only an Admin can unlock it.`);
  if (s.reviewStatus === 'APPROVED' && user.role !== 'Admin') throw new UserError(`${what} is approved – ask an Admin to reopen it.`);
  return s;
}

/**
 * Builds the review rows from the PO already read by AI (no new AI call). Existing decided rows are
 * kept unless `force`; the LD terms are read into the order set-up.
 */
export async function runContractReview(orderId: number, user: AuthUser, opts: { force?: boolean; forecast?: string | null } = {}) {
  const o = await orderBase(orderId);
  const s = await assertEditable(orderId, user);
  const existing = await prisma.contractReviewRow.findMany({ where: { orderId, deletedAt: null, isOtherTerm: false } });
  if (existing.length && !opts.force) return { created: 0, skipped: true };
  const fc = opts.forecast !== undefined ? opts.forecast : ((await orderForecasts()).get(orderId)?.forecast ?? null);
  const stds = await standards();
  const proposed = proposeRows(stds, { values: reviewValues(o), forecastDate: fc });
  const ld = parseLd(o.ldPenalty);
  await prisma.$transaction(async (tx) => {
    if (existing.length) await tx.contractReviewRow.updateMany({ where: { id: { in: existing.map((e) => e.id) } }, data: { deletedAt: new Date(), updatedByName: user.name } });
    await tx.contractReviewRow.createMany({
      data: proposed.map((p, i) => ({ orderId, seq: i + 1, paramKey: p.paramKey, label: p.label, poValue: p.poValue, standardValue: p.standardValue, decision: p.decision, aiComment: p.aiComment, source: o.poExtract ? 'AI' : 'RULE', updatedByName: user.name })),
    });
    await tx.orderSetup.update({
      where: { orderId },
      data: {
        ldClause: s.ldClause ?? o.ldPenalty,
        ldRatePctWeek: s.ldRatePctWeek ?? ld.ratePctWeek,
        ldMaxPct: s.ldMaxPct ?? ld.maxPct,
        ldBasis: s.ldBasis ?? (o.ldPenalty ? ld.basis : null),
        contractDate: s.contractDate ?? o.deliveryDue,
        reviewStatus: 'DRAFT',
        updatedByName: user.name,
        updatedAt: new Date(),
      },
    });
  });
  await logEdit(user, 'contract_review_rows', orderId, 'run', existing.length ? `${existing.length} rows` : null, `${proposed.length} rows proposed`);
  return { created: proposed.length, skipped: false };
}

/** "Run once for all open orders": review rows for every open order that has none yet (Admin). */
export async function runForAllOpen(user: AuthUser) {
  const [orders, fcs] = await Promise.all([openOrders(), orderForecasts()]);
  let done = 0;
  let skipped = 0;
  const failed: string[] = [];
  for (const o of orders) {
    try {
      const r = await runContractReview(o.id, user, { forecast: fcs.get(o.id)?.forecast ?? null });
      if (r.skipped) skipped++;
      else done++;
    } catch (e) {
      failed.push(`${o.po}: ${(e as Error).message}`);
    }
  }
  return { orders: orders.length, done, skipped, failed };
}

export async function updateReviewRow(id: number, input: Record<string, unknown>, user: AuthUser) {
  const r = await prisma.contractReviewRow.findUnique({ where: { id } });
  if (!r || r.deletedAt) throw new UserError('Review row not found.');
  await assertEditable(r.orderId, user);
  const data: Prisma.ContractReviewRowUpdateInput = { updatedByName: user.name, updatedAt: new Date() };
  if ('decision' in input) {
    const d = txt(input.decision) || null;
    if (d !== null && !isDecision(d)) throw new UserError('Decision must be Accept, Reject or Deviation.');
    data.decision = d;
    await logEdit(user, 'contract_review_rows', id, 'decision', r.decision, d);
  }
  if ('finalComment' in input) {
    data.finalComment = optText(input.finalComment);
    await logEdit(user, 'contract_review_rows', id, 'final_comment', r.finalComment, data.finalComment);
  }
  if ('poValue' in input && r.isOtherTerm) {
    data.poValue = optText(input.poValue);
    await logEdit(user, 'contract_review_rows', id, 'po_value', r.poValue, data.poValue);
  }
  await prisma.contractReviewRow.update({ where: { id }, data });
  await prisma.orderSetup.update({ where: { orderId: r.orderId }, data: { reviewStatus: 'DRAFT' } }).catch(() => null);
}

/** Adds a non-standard clause as "Other term n". */
export async function addOtherTerm(orderId: number, input: Record<string, unknown>, user: AuthUser) {
  await assertEditable(orderId, user);
  const clause = txt(input.clause);
  if (!clause) throw new UserError('Type the clause as written in the PO.');
  const n = (await prisma.contractReviewRow.count({ where: { orderId, isOtherTerm: true } })) + 1;
  const d = txt(input.decision) || null;
  const row = await prisma.contractReviewRow.create({
    data: { orderId, seq: 100 + n, paramKey: `OTHER_${n}`, label: otherTermLabel(n), poValue: clause, decision: isDecision(d) ? d : null, finalComment: optText(input.comment), isOtherTerm: true, source: 'MANUAL', updatedByName: user.name },
  });
  await logEdit(user, 'contract_review_rows', row.id, 'created', null, `${row.label}: ${clause}`);
  return row.id;
}

export async function deleteReviewRow(id: number, user: AuthUser) {
  const r = await prisma.contractReviewRow.findUnique({ where: { id } });
  if (!r || r.deletedAt) throw new UserError('Review row not found.');
  if (!r.isOtherTerm) throw new UserError('Standard parameter rows cannot be removed – set the decision instead.');
  await assertEditable(r.orderId, user);
  await prisma.contractReviewRow.update({ where: { id }, data: { deletedAt: new Date(), updatedByName: user.name } });
  await logEdit(user, 'contract_review_rows', id, 'deleted_at', null, new Date().toISOString());
}

const SETTING_FIELDS = ['drawingsNeedClientApproval', 'qapRequired', 'inspectionLoadMt', 'ldRatePctWeek', 'ldMaxPct', 'ldBasis', 'ldClause', 'contractDate'] as const;

/** Order settings (drawings need client approval, QAP required, inspection load MT, LD terms, contract date). Locked after approval. */
export async function saveOrderSettings(orderId: number, input: Record<string, unknown>, user: AuthUser) {
  const s = await ensureSetup(orderId);
  if (s.locked && user.role !== 'Admin') throw new UserError('Order settings are locked after the contract review was approved – only an Admin can change them.');
  const bool = (v: unknown) => (v === true || v === 'true' || v === 'YES' ? true : v === false || v === 'false' || v === 'NO' ? false : null);
  const data: Record<string, unknown> = {};
  for (const k of SETTING_FIELDS) {
    if (!(k in input)) continue;
    const v = input[k];
    if (k === 'drawingsNeedClientApproval' || k === 'qapRequired') data[k] = bool(v);
    else if (k === 'contractDate') data[k] = optDate(v);
    else if (k === 'ldBasis') {
      const b = txt(v).toUpperCase();
      if (b && b !== 'UNDELIVERED' && b !== 'CONTRACT') throw new UserError('LD basis must be UNDELIVERED or CONTRACT.');
      data[k] = b || null;
    } else if (k === 'ldClause') data[k] = optText(v);
    else {
      const n = optNum(v);
      if (n !== null && n < 0) throw new UserError('Numbers cannot be negative.');
      data[k] = n;
    }
  }
  const before = s as unknown as Record<string, unknown>;
  for (const [k, v] of Object.entries(data)) {
    const old = before[k];
    await logEdit(user, 'order_setup', orderId, k, old instanceof Date ? ymd(old) : old === null || old === undefined ? null : String(old), v instanceof Date ? ymd(v) : v);
  }
  await prisma.orderSetup.update({ where: { orderId }, data: { ...(data as Prisma.OrderSetupUpdateInput), updatedByName: user.name, updatedAt: new Date() } });
}

export async function submitReview(orderId: number, user: AuthUser) {
  const s = await assertEditable(orderId, user);
  const rows = await prisma.contractReviewRow.findMany({ where: { orderId, deletedAt: null } });
  const p = submitProblem(rows);
  if (p) throw new UserError(p);
  if (s.drawingsNeedClientApproval === null || s.qapRequired === null) throw new UserError('Set the order settings first: "Our drawings need client approval" and "QAP required".');
  await prisma.orderSetup.update({ where: { orderId }, data: { reviewStatus: 'SUBMITTED', submittedAt: new Date(), submittedByName: user.name } });
  await logEdit(user, 'order_setup', orderId, 'review_status', s.reviewStatus, 'SUBMITTED');
  // Order acceptance: client credit check (over limit -> Puja, backup Deepakji).
  const open = await prisma.creditCheck.findFirst({ where: { orderId, stage: 'ACCEPTANCE', status: { in: ['OPEN', 'APPROVED'] } } });
  return open ? { result: open.status === 'OPEN' ? 'HOLD' : 'OK', reasons: open.reasons ? [open.reasons] : [] } : await runCreditCheck({ stage: 'ACCEPTANCE', orderId }, user);
}

/** Puja approves (Admin): settings lock, letter can be issued, kick-off is next. Return needs a remark. */
export async function decideReview(orderId: number, approve: boolean, remark: string, user: AuthUser) {
  const s = await ensureSetup(orderId);
  if (s.reviewStatus !== 'SUBMITTED') throw new UserError('Only a submitted review can be approved or returned.');
  if (!approve && !remark.trim()) throw new UserError('Give a remark when returning the review.');
  if (approve && (await prisma.creditCheck.findFirst({ where: { orderId, stage: 'ACCEPTANCE', status: 'OPEN' } })))
    throw new UserError('The order is on credit hold at acceptance – decide it first (Billing → Credit control).');
  await prisma.orderSetup.update({
    where: { orderId },
    data: approve
      ? { reviewStatus: 'APPROVED', approvedAt: new Date(), approvedByName: user.name, approvalRemark: optText(remark), locked: true, lockedAt: new Date(), lockedByName: user.name }
      : { reviewStatus: 'RETURNED', approvalRemark: remark.trim() },
  });
  await logEdit(user, 'order_setup', orderId, 'review_status', s.reviewStatus, approve ? 'APPROVED' : `RETURNED: ${remark.trim()}`);
}

export async function setLock(orderId: number, locked: boolean, user: AuthUser) {
  const s = await ensureSetup(orderId);
  await prisma.orderSetup.update({ where: { orderId }, data: locked ? { locked: true, lockedAt: new Date(), lockedByName: user.name } : { locked: false, reviewStatus: s.reviewStatus === 'APPROVED' ? 'DRAFT' : s.reviewStatus } });
  await logEdit(user, 'order_setup', orderId, 'locked', s.locked, locked);
}

export async function kickoff(orderId: number, note: string, user: AuthUser) {
  const s = await ensureSetup(orderId);
  if (s.reviewStatus !== 'APPROVED') throw new UserError('Kick-off only after the contract review is approved.');
  await prisma.orderSetup.update({ where: { orderId }, data: { kickoffAt: new Date(), kickoffByName: user.name, kickoffNote: optText(note) } });
  await logEdit(user, 'order_setup', orderId, 'kickoff_at', s.kickoffAt?.toISOString() ?? null, new Date().toISOString());
}

/** Deviation letter PDF (Ceebuild logo). Stored in S3 when configured; returned as base64. */
export async function deviationLetter(orderId: number, user: AuthUser | null) {
  const o = await orderBase(orderId);
  const rows = await prisma.contractReviewRow.findMany({ where: { orderId, deletedAt: null }, orderBy: [{ isOtherTerm: 'asc' }, { seq: 'asc' }] });
  const points = deviationPoints(rows);
  if (!points.length) throw new UserError('No deviations – every row is accepted, no letter needed.');
  const date = istToday();
  const refNo = `CB/CR/${o.poNumber.replace(/[^A-Za-z0-9]+/g, '-').slice(0, 30)}/${date.replace(/-/g, '')}`;
  const bytes = await renderLetterPdf({
    refNo,
    date,
    to: { name: clientLabel({ ...o, client: o.client || o.docket.partyName }), address: o.billingAddress },
    subject: `Your PO no. ${o.poNumber} dated ${ymd(o.poDate)} – acceptance with deviations`,
    intro: 'We thank you for the above order and accept it subject to the following deviations / clarifications:',
    points,
    closing: 'All other terms and conditions are acceptable to us. Kindly confirm the above so that we may proceed with the execution.',
    signatory: 'Authorised Signatory',
    logoPng: ceebuildLogoPng(),
  });
  const fileName = `Deviation-letter-${o.poNumber.replace(/[^A-Za-z0-9]+/g, '-')}.pdf`;
  if (s3Configured && user) {
    const key = `orders/${orderId}/contract-review/${fileName}`;
    await putObject(key, Buffer.from(bytes), 'application/pdf').catch((e) => console.error('[orderExec] letter s3', e));
    await prisma.orderSetup.upsert({ where: { orderId }, create: { orderId, letterS3Key: key, letterAt: new Date() }, update: { letterS3Key: key, letterAt: new Date() } });
    await logEdit(user, 'order_setup', orderId, 'letter_s3_key', null, key);
  }
  return { base64: Buffer.from(bytes).toString('base64'), fileName };
}

export interface SetupListRow {
  orderId: number;
  po: string;
  client: string | null;
  status: string;
  due: string | null;
  reviewStatus: string;
  rows: number;
  deviations: number;
  undecided: number;
  locked: boolean;
  kickoff: boolean;
  drawingsNeedClientApproval: boolean | null;
  qapRequired: boolean | null;
}

/** Contract review status of every open order (/orders/setup). */
export async function setupList(): Promise<SetupListRow[]> {
  const orders = await openOrders();
  const ids = orders.map((o) => o.id);
  const [setups, counts] = await Promise.all([
    prisma.orderSetup.findMany({ where: { orderId: { in: ids } } }),
    prisma.contractReviewRow.groupBy({ by: ['orderId', 'decision'], where: { orderId: { in: ids }, deletedAt: null }, _count: { _all: true } }),
  ]);
  const sBy = new Map(setups.map((s) => [s.orderId, s]));
  return orders.map((o) => {
    const s = sBy.get(o.id);
    const c = counts.filter((x) => x.orderId === o.id);
    const n = (d: string | null) => c.filter((x) => x.decision === d).reduce((a, x) => a + x._count._all, 0);
    return {
      orderId: o.id,
      po: o.po,
      client: o.client,
      status: o.status,
      due: o.due,
      reviewStatus: s?.reviewStatus ?? 'NOT STARTED',
      rows: c.reduce((a, x) => a + x._count._all, 0),
      deviations: n('DEVIATION') + n('REJECT'),
      undecided: n(null),
      locked: s?.locked ?? false,
      kickoff: !!s?.kickoffAt,
      drawingsNeedClientApproval: s?.drawingsNeedClientApproval ?? null,
      qapRequired: s?.qapRequired ?? null,
    };
  });
}
