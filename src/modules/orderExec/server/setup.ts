import { isAdminRole } from '@/lib/auth/session';
import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { putObject, s3Configured } from '@/lib/s3';
import { ceebuildLogoPng } from '@/lib/ceebuildLogo';
import { clientLabel } from '@/lib/orders/clientRef';
import type { PoExtraction } from '@/lib/po/fields';
import { deviationPoints, isDecision, otherTermLabel, parseLd, proposeRows, submitProblem, type ProposedRow, type StandardDef } from '@/lib/orderExec/contractReview';
import { additionalOpen, adviseClause, adviseLine, adviseTerm, compareTerm, extraContractTerms, lineLabel, lineOfferValue, linePoValue, rowKind, MATCH_LABEL, type Advice, type OfferItemIn, type OfferMatch, type OfferTerms, type PoLineIn } from '@/lib/orderExec/offerCompare';
import { can } from '@/lib/auth/permissions';
import { renderLetterPdf } from '@/lib/orderExec/deviationLetterPdf';
import { istToday, logEdit, num, openOrders, optDate, optNum, optText, txt, ymd } from './common';
import { orderForecasts } from './forecast';
import { runCreditCheck } from './credit';
import { weldRepriceBlockers } from '@/modules/costing/server/weld';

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
  /** TERM | LINE (PO line vs offer item) | CLAUSE (other PO condition). */
  kind: 'TERM' | 'LINE' | 'CLAUSE';
  /** What our offer said for this row (null = not in the offer). */
  offerValue: string | null;
  offerMatch: OfferMatch | null;
  offerMatchLabel: string | null;
  /** "AI recommends": accept the PO term / send the deviation proposed / Puja decides (additional point). */
  advice: Pick<Advice, 'action' | 'decision' | 'additional' | 'label' | 'logic'>;
}

export interface OrderSetupView {
  orderId: number;
  poNumber: string;
  client: string;
  hasExtraction: boolean;
  forecast: string | null;
  /** The offer the PO is checked against (latest frozen quotation of the docket), null = none on file. */
  offer: { docketNo: string | null; quotedOn: string | null; items: number } | null;
  /** Additional points (not in our offer) Puja has not decided yet. */
  additionalOpen: number;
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
  const o = await prisma.order.findUnique({ where: { id: orderId }, include: { docket: true } });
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
  const ctx = await offerContext(o);
  const advised = rows.map((r) => ({ r, a: adviceFor(r, ctx) }));
  return {
    orderId,
    poNumber: o.poNumber,
    client: clientLabel({ ...o, client: o.client || o.docket.partyName }),
    hasExtraction: !!o.poExtract,
    forecast: fc?.forecast ?? null,
    offer: ctx.offer ? { docketNo: ctx.offer.docketNo, quotedOn: ctx.offer.quotedOn, items: ctx.items.size } : null,
    additionalOpen: advised.filter(({ r, a }) => a.advice.additional && !r.decision).length,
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
    rows: advised.map(({ r, a }) => ({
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
      kind: rowKind(r),
      offerValue: a.offerValue,
      offerMatch: a.match,
      offerMatchLabel: a.match ? MATCH_LABEL[a.match] : null,
      advice: { action: a.advice.action, decision: a.advice.decision, additional: a.advice.additional, label: a.advice.label, logic: a.advice.logic },
    })),
  };
}

async function ensureSetup(orderId: number) {
  return prisma.orderSetup.upsert({ where: { orderId }, create: { orderId }, update: {} });
}

async function assertEditable(orderId: number, user: AuthUser, what = 'The contract review') {
  const s = await ensureSetup(orderId);
  if (s.locked && !isAdminRole(user.role)) throw new UserError(`${what} is locked after approval – only an Admin can unlock it.`);
  if (s.reviewStatus === 'APPROVED' && !isAdminRole(user.role)) throw new UserError(`${what} is approved – ask an Admin to reopen it.`);
  return s;
}

/**
 * Builds the review rows from the PO already read by AI (no new AI call). Existing decided rows are
 * kept unless `force`; the LD terms are read into the order set-up.
 */
export async function runContractReview(orderId: number, user: AuthUser, opts: { force?: boolean; forecast?: string | null } = {}) {
  const o = await orderBase(orderId);
  const s = await assertEditable(orderId, user);
  const existing = await prisma.contractReviewRow.findMany({ where: { orderId, deletedAt: null, OR: [{ isOtherTerm: false }, { source: 'AI' }] } });
  if (existing.some((e) => !e.isOtherTerm) && !opts.force) return { created: 0, skipped: true };
  const fc = opts.forecast !== undefined ? opts.forecast : ((await orderForecasts()).get(orderId)?.forecast ?? null);
  const stds = await standards();
  const std = proposeRows(stds, { values: reviewValues(o), forecastDate: fc });
  const ctx = await offerContext(o);
  // Each row prefilled from the order copy, checked against our offer (Puja 05-12-2026); additional points wait for Puja.
  const proposed: { paramKey: string; label: string; poValue: string | null; standardValue: string | null; decision: string | null; aiComment: string | null; isOtherTerm: boolean; seq: number }[] = std.map((p, i) => {
    const a = adviseTerm(p, compareTerm(p.paramKey, p.poValue, ctx.offer, { poDate: ymd(o.poDate) }));
    return { paramKey: p.paramKey, label: p.label, poValue: p.poValue, standardValue: p.standardValue, decision: a.additional ? null : a.decision, aiComment: a.comment ?? p.aiComment, isOtherTerm: false, seq: i + 1 };
  });
  ctx.lines.forEach((l, i) => {
    const a = adviseLine(l, l.quotedItemId !== null ? (ctx.items.get(l.quotedItemId) ?? null) : null, !!ctx.offer);
    proposed.push({ paramKey: `LINE:${l.id}`, label: lineLabel(l), poValue: linePoValue(l), standardValue: null, decision: a.additional ? null : a.decision, aiComment: a.comment, isOtherTerm: false, seq: 50 + i });
  });
  // Rule 77 (Puja 25-12-2026): GST, quantity variation and delivery destination / state vs our offer too.
  {
    const ex = (o.poExtract ?? null) as unknown as PoExtraction | null;
    const fv = (k: string) => { const v = ex?.fields?.[k as keyof PoExtraction['fields']]?.value; return v === null || v === undefined ? null : String(v); };
    const qv = ex?.lines?.map((l) => (l as { qtyVariation?: string | null }).qtyVariation).find((v) => !!v) ?? null;
    const es = (await import('@/modules/orderExec/server/common').then((m) => m.execSettings()).catch(() => ({}))) as Record<string, string>;
    const num = (v: unknown, d: number | null) => { const n = Number(String(v ?? '').trim()); return String(v ?? '').trim() !== '' && Number.isFinite(n) ? n : d; };
    const dk = o.docket as unknown as { deliveryState?: string | null; deliveryLocation?: string | null } | null;
    const extra = extraContractTerms({
      poGstPct: fv('gstPct'),
      poQtyVariation: qv,
      poState: (o as unknown as { state?: string | null }).state ?? fv('state'),
      poDeliveryAddress: fv('deliveryAddress'),
      offerGstPct: num(es.OFFER_GST_PCT, 18),
      offerQtyVarPct: num(es.OFFER_QTY_VAR_PCT, null),
      offerDeliveryState: dk?.deliveryState ?? null,
      offerDeliveryLocation: dk?.deliveryLocation ?? null,
    });
    extra.forEach((r, i) => {
      const decision = r.match === 'SAME' || r.match === 'PO_SILENT' ? 'ACCEPT' : r.match === 'DIFFERS' ? 'DEVIATION' : null;
      const aiComment = r.match === 'DIFFERS' ? `${r.note}. As per our offer: ${r.offerValue}. We request the same.` : r.match === 'NOT_IN_OFFER' ? 'Not in our offer – check' : null;
      proposed.push({ paramKey: r.paramKey, label: r.label, poValue: r.poValue, standardValue: r.offerValue, decision, aiComment, isOtherTerm: false, seq: 40 + i });
    });
  }
  ctx.clauses.forEach((c, i) => proposed.push({ paramKey: `CLAUSE_${i + 1}`, label: `PO condition ${i + 1}`, poValue: c, standardValue: null, decision: null, aiComment: null, isOtherTerm: true, seq: 200 + i }));
  const ld = parseLd(o.ldPenalty);
  await prisma.$transaction(async (tx) => {
    if (existing.length) await tx.contractReviewRow.updateMany({ where: { id: { in: existing.map((e) => e.id) } }, data: { deletedAt: new Date(), updatedByName: user.name } });
    await tx.contractReviewRow.createMany({
      data: proposed.map((p) => ({ orderId, seq: p.seq, paramKey: p.paramKey, label: p.label, poValue: p.poValue, standardValue: p.standardValue, decision: p.decision, aiComment: p.aiComment, isOtherTerm: p.isOtherTerm, source: p.isOtherTerm || o.poExtract ? 'AI' : 'RULE', updatedByName: user.name })),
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
    if (!can(user.role, 'setup.approve')) {
      const a = adviceFor(r, await offerContext(await orderBase(r.orderId)));
      if (a.advice.additional) throw new UserError('Additional point (not in our offer) – only Puja decides whether it is accepted.');
    }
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
  if (s.locked && !isAdminRole(user.role)) throw new UserError('Order settings are locked after the contract review was approved – only an Admin can change them.');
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
  const ctx = await offerContext(await orderBase(orderId));
  // Additional points go to Puja undecided; everything else is decided before submitting.
  const p = submitProblem(rows.filter((r) => r.decision || !adviceFor(r, ctx).advice.additional));
  if (p) throw new UserError(p);
  if (s.drawingsNeedClientApproval === null || s.qapRequired === null) throw new UserError('Set the order settings first: "Our drawings need client approval" and "QAP required".');
  await prisma.orderSetup.update({ where: { orderId }, data: { reviewStatus: 'SUBMITTED', submittedAt: new Date(), submittedByName: user.name } });
  await logEdit(user, 'order_setup', orderId, 'review_status', s.reviewStatus, 'SUBMITTED');
  // Rule 77 / 369: the differences (deviations, PO conditions not in our offer with the AI accept / raise note)
  // go to Puja via Arpan as one approval item per order.
  try {
    const o = await prisma.order.findUnique({ where: { id: orderId }, select: { poNumber: true, client: true } });
    const diff = rows.filter((r) => r.decision === 'DEVIATION' || r.isOtherTerm || adviceFor(r, ctx).advice.additional);
    if (diff.length) {
      const detail = diff.map((r) => `${r.label}: PO "${(r.poValue ?? '–').slice(0, 120)}"${r.standardValue ? ` vs offer "${r.standardValue.slice(0, 80)}"` : ''} – ${r.decision ?? adviceFor(r, ctx).advice.label}${r.aiComment ? ` (${r.aiComment.slice(0, 120)})` : ''}`).join('\n').slice(0, 3800);
      const { submitForApproval } = await import('@/modules/controls/server/approvalQueue');
      await submitForApproval({ source: 'contractreview', approvalType: 'PUJA_CONTRACT_REVIEW', title: `Contract review ${o?.poNumber ?? orderId}: ${diff.length} point(s) differ from our offer`, detail, refTable: 'order_setup', refId: orderId, orderId, party: o?.client ?? null, href: `/orders/${orderId}?tab=setup` }, { id: user.id, name: user.name });
    }
  } catch (e) {
    console.error('[contract review] queue', orderId, (e as Error).message);
  }
  // Order acceptance: client credit check (over limit -> Puja, backup Deepakji).
  const open = await prisma.creditCheck.findFirst({ where: { orderId, stage: 'ACCEPTANCE', status: { in: ['OPEN', 'APPROVED'] } } });
  return open ? { result: open.status === 'OPEN' ? 'HOLD' : 'OK', reasons: open.reasons ? [open.reasons] : [] } : await runCreditCheck({ stage: 'ACCEPTANCE', orderId }, user);
}

/** Puja approves (Admin): settings lock, letter can be issued, kick-off is next. Return needs a remark. */
export async function decideReview(orderId: number, approve: boolean, remark: string, user: AuthUser) {
  const s = await ensureSetup(orderId);
  if (s.reviewStatus !== 'SUBMITTED') throw new UserError('Only a submitted review can be approved or returned.');
  if (!approve && !remark.trim()) throw new UserError('Give a remark when returning the review.');
  if (approve) {
    const rows = await prisma.contractReviewRow.findMany({ where: { orderId, deletedAt: null }, orderBy: [{ seq: 'asc' }] });
    const ctx = await offerContext(await orderBase(orderId));
    const p = additionalOpen(rows.map((r) => ({ label: r.label, decision: r.decision, additional: adviceFor(r, ctx).advice.additional })));
    if (p) throw new UserError(p);
  }
  if (approve && (await prisma.creditCheck.findFirst({ where: { orderId, stage: 'ACCEPTANCE', status: 'OPEN' } })))
    throw new UserError('The order is on credit hold at acceptance – decide it first (Billing → Credit control).');
  // Welding content (Puja 06-12-2026): the approved BOM's welded % differs from the priced basis by more than
  // WELD_BASIS REPRICE_TOL_PCT = "Re-price" before acceptance; accepting anyway needs a remark (logged).
  if (approve) {
    const o = await prisma.order.findUnique({ where: { id: orderId }, select: { docketId: true } });
    const reprice = o ? await weldRepriceBlockers(o.docketId) : [];
    if (reprice.length && !remark.trim())
      throw new UserError(`Re-price before order acceptance: ${reprice.join(' | ')}. Re-cost the item(s) on the docket costing page, or approve with a remark.`);
    if (reprice.length) await logEdit(user, 'order_setup', orderId, 'weld_reprice_accepted', reprice.join(' | ').slice(0, 1000), remark.trim());
  }
  await prisma.orderSetup.update({
    where: { orderId },
    data: approve
      ? { reviewStatus: 'APPROVED', approvedAt: new Date(), approvedByName: user.name, approvalRemark: optText(remark), locked: true, lockedAt: new Date(), lockedByName: user.name }
      : { reviewStatus: 'RETURNED', approvalRemark: remark.trim() },
  });
  await logEdit(user, 'order_setup', orderId, 'review_status', s.reviewStatus, approve ? 'APPROVED' : `RETURNED: ${remark.trim()}`);
  // Puja 25-12-2026: order accepted = acknowledgement on the PO thread (OFFER_AUTO_SEND decides the mail; job catches up).
  if (approve) void import('@/modules/offer/server/followups').then((m) => m.sendOrderAck(orderId, user.name)).catch((e) => console.error('[order ack]', orderId, e));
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

// ------------------------------------------------------------------ offer comparison (Puja 05-12-2026)

type OrderRow = Awaited<ReturnType<typeof orderBase>>;
interface OfferContext {
  offer: OfferTerms | null;
  items: Map<number, OfferItemIn>;
  lines: (PoLineIn & { id: number })[];
  clauses: string[];
  std: Map<string, ProposedRow>;
  poDate: string | null;
}

const sv = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** The offer (latest frozen quotation of the order's docket; its terms as printed then, else the docket's), PO lines and PO conditions. */
async function offerContext(o: OrderRow): Promise<OfferContext> {
  const [snap, lines, stds, fc] = await Promise.all([
    prisma.quotationSnapshot.findFirst({ where: { docketId: o.docketId }, orderBy: [{ rev: 'desc' }] }),
    prisma.orderPoLine.findMany({ where: { orderId: o.id }, orderBy: { lineNo: 'asc' } }),
    standards(),
    orderForecasts().then((m) => m.get(o.id)?.forecast ?? null).catch(() => null),
  ]);
  const p = (snap?.payload ?? null) as { docket?: Record<string, unknown>; items?: Record<string, unknown>[] } | null;
  const d = (p?.docket ?? null) as Record<string, unknown> | null;
  const live = o.docket as unknown as Record<string, unknown>;
  const term = (k: string) => sv(d?.[k]) ?? sv(live[k]);
  const offer: OfferTerms | null = snap
    ? { docketNo: snap.docketNo ?? sv(live.docketNoQtnNo), quotedOn: ymd(snap.quotedOn), price: term('price'), payment: term('payment'), delivery: term('delivery'), warranty: term('warranty'), approval: term('approval'), inspection: term('inspection'), deliveryLocation: term('deliveryLocation') }
    : null;
  const items = new Map<number, OfferItemIn>();
  for (const it of p?.items ?? []) {
    const id = Number(it.itemId);
    if (Number.isFinite(id)) items.set(id, { itemId: id, name: sv(it.itemNameParty) ?? sv(it.ourItemName), qty: sv(it.qty), uom: sv(it.uom), price: sv(it.price), uomOfQtn: sv(it.uomOfQtn), wtPerSetKg: typeof it.wtPerSetKg === 'number' ? it.wtPerSetKg : null });
  }
  const ex = (o.poExtract ?? null) as unknown as PoExtraction | null;
  const proposedStd = proposeRows(stds, { values: reviewValues(o), forecastDate: fc });
  return {
    offer,
    items,
    lines: lines.map((l) => ({ id: l.id, lineNo: l.lineNo, description: l.description, qty: l.qty?.toNumber() ?? null, unit: l.unit, unitRate: l.unitRate?.toNumber() ?? null, quotedItemId: l.quotedItemId })),
    clauses: ex?.otherClauses ?? [],
    std: new Map(proposedStd.map((s) => [s.paramKey, s])),
    poDate: ymd(o.poDate),
  };
}

/** Offer value, match and "AI recommends" for one stored row. */
function adviceFor(r: { paramKey: string; isOtherTerm: boolean; label: string; poValue: string | null; standardValue: string | null; aiComment?: string | null }, ctx: OfferContext): { offerValue: string | null; match: OfferMatch | null; advice: Advice } {
  const kind = rowKind(r);
  if (kind === 'CLAUSE') return { offerValue: null, match: ctx.offer ? 'NOT_IN_OFFER' : null, advice: adviseClause() };
  if (kind === 'LINE') {
    const l = ctx.lines.find((x) => `LINE:${x.id}` === r.paramKey);
    if (!l) return { offerValue: null, match: null, advice: { action: 'CHECK', decision: null, additional: false, label: 'Read and decide', logic: 'PO line no longer on the order – re-read the PO.', comment: null } };
    const it = l.quotedItemId !== null ? (ctx.items.get(l.quotedItemId) ?? null) : null;
    const a = adviseLine(l, it, !!ctx.offer);
    return { offerValue: lineOfferValue(it), match: a.match, advice: a };
  }
  // Rule 77 extra rows (GST / qty variation / delivery state): the offer side and match were stored on the row.
  if (r.paramKey === 'gstPct' || r.paramKey === 'qtyVariation' || r.paramKey === 'deliveryState') {
    const c = r.aiComment ?? '';
    const match: OfferMatch = !r.poValue ? 'PO_SILENT' : c.startsWith('Not in our offer') ? 'NOT_IN_OFFER' : c.includes('We request the same') ? 'DIFFERS' : 'SAME';
    const std2: ProposedRow = { paramKey: r.paramKey, label: r.label, poValue: r.poValue, standardValue: r.standardValue ?? '', decision: match === 'DIFFERS' ? 'DEVIATION' : 'ACCEPT', aiComment: null };
    return { offerValue: r.standardValue, match, advice: adviseTerm(std2, { offerValue: r.standardValue, match, note: match === 'DIFFERS' ? c.split('. As per')[0] : null }) };
  }
  const std: ProposedRow = ctx.std.get(r.paramKey) ?? { paramKey: r.paramKey, label: r.label, poValue: r.poValue, standardValue: r.standardValue ?? '', decision: null, aiComment: null };
  const cmp = compareTerm(r.paramKey, r.poValue, ctx.offer, { poDate: ctx.poDate });
  return { offerValue: cmp.offerValue, match: cmp.match, advice: adviseTerm({ ...std, poValue: r.poValue }, cmp) };
}

/**
 * "Accept AI": sets the decision AI recommends on one row, or on every undecided row (rowId null).
 * Additional points only for Puja (Admin); rows with no AI proposal are left to read. Each change in edit_logs.
 */
export async function acceptAiAdvice(orderId: number, rowId: number | null, user: AuthUser) {
  await assertEditable(orderId, user);
  const puja = can(user.role, 'setup.approve');
  const rows = await prisma.contractReviewRow.findMany({ where: { orderId, deletedAt: null, ...(rowId ? { id: rowId } : { decision: null }) } });
  const ctx = await offerContext(await orderBase(orderId));
  let done = 0;
  let skipped = 0;
  for (const r of rows) {
    const { advice } = adviceFor(r, ctx);
    if (!advice.decision || (advice.additional && !puja)) {
      skipped++;
      continue;
    }
    await prisma.contractReviewRow.update({ where: { id: r.id }, data: { decision: advice.decision, aiComment: r.aiComment ?? advice.comment, updatedByName: user.name, updatedAt: new Date() } });
    await logEdit(user, 'contract_review_rows', r.id, 'decision', r.decision, `${advice.decision} (AI recommendation accepted)`);
    done++;
  }
  if (done) await prisma.orderSetup.update({ where: { orderId }, data: { reviewStatus: 'DRAFT' } }).catch(() => null);
  if (rowId && !done) throw new UserError(rows.length ? 'No AI proposal to accept on this row (or it is an additional point – Puja decides).' : 'Review row not found.');
  return { done, skipped };
}
