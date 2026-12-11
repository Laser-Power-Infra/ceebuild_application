import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { isCategory, PURCHASE_CATEGORIES, vendorRating } from '@/lib/orderExec/purchase';
import {
  PURCHASE_EXTRA_DEFAULTS,
  RATING_FACTORS,
  ackDates,
  cashBuyProblems,
  checkAcceptance,
  deliveryRisk,
  emergencyOverdue,
  extraNum,
  parseWeights,
  purchaseMis,
  resolveRule,
  vendorGrade,
  type AcceptanceRule,
  type RatingFactor,
} from '@/lib/purchase/extras';
import { execSettings, istToday, logEdit, num, optDate, optNum, optText, txt, ymd } from '@/modules/orderExec/server/common';

// Purchase extras (GAPS WP7): vendor rating A–D (D = on hold), acceptance rules per category with
// vendor-specific limits, vendor acknowledgement (committed / revised dates → delivery risk),
// emergency / small cash purchases, monthly purchase MIS.

export async function extraSettings(): Promise<Record<string, string>> {
  const s = await execSettings();
  return { ...PURCHASE_EXTRA_DEFAULTS, ...Object.fromEntries(Object.entries(s).filter(([k]) => k in PURCHASE_EXTRA_DEFAULTS)) };
}

const pct = (v: number) => Math.round(v * 10) / 10;

// ------------------------------------------------------------------ vendor rating A–D
export interface VendorRatingRow {
  partyId: number;
  name: string;
  vendorStatus: string;
  /** Factor scores 0–100 suggested from data (null = no data; price is always entered). */
  suggested: Record<RatingFactor, number | null>;
  suggestedGrade: { score: number | null; grade: string | null };
  last: { id: number; score: number | null; grade: string | null; putOnHold: boolean; by: string | null; at: string; factors: Record<RatingFactor, number | null> } | null;
}

/** Vendors with the data-based factor scores and their latest review. */
export async function vendorRatings(): Promise<{ rows: VendorRatingRow[]; weights: Record<RatingFactor, number>; cut: { a: number; b: number; c: number } }> {
  const s = await extraSettings();
  const exec = await execSettings();
  const weights = parseWeights(s.VENDOR_RATING_WEIGHTS);
  const cut = { a: extraNum(s, 'VENDOR_GRADE_A_MIN'), b: extraNum(s, 'VENDOR_GRADE_B_MIN'), c: extraNum(s, 'VENDOR_GRADE_C_MIN') };
  const [vendors, props, checks, reviews] = await Promise.all([
    prisma.partyMaster.findMany({ where: { vendorTypes: { isEmpty: false } }, orderBy: { name: 'asc' }, select: { id: true, name: true, vendorStatus: true } }),
    prisma.purchaseProposal.findMany({ where: { deletedAt: null, vendorPartyId: { not: null } }, select: { id: true, vendorPartyId: true, promisedDate: true, receivedDate: true, rejectedPct: true } }),
    prisma.purchaseReceiptCheck.findMany({ select: { proposalId: true, failures: true } }),
    prisma.vendorRatingReview.findMany({ where: { deletedAt: null }, orderBy: { id: 'desc' } }),
  ]);
  const late = Number(exec.VENDOR_LATE_DAYS ?? 3) || 0;
  const propVendor = new Map(props.map((p) => [p.id, p.vendorPartyId!]));
  const checksBy = new Map<number, string[][]>();
  for (const c of checks) {
    const v = propVendor.get(c.proposalId);
    if (!v) continue;
    (checksBy.get(v) ?? checksBy.set(v, []).get(v)!).push(c.failures);
  }
  const share = (list: string[][] | undefined, re: RegExp) => (list?.length ? pct((list.filter((f) => !f.some((x) => re.test(x))).length / list.length) * 100) : null);
  const rows = vendors.map((v) => {
    const mine = props.filter((p) => p.vendorPartyId === v.id);
    const r = vendorRating(mine.map((p) => ({ promisedDate: ymd(p.promisedDate), receivedDate: ymd(p.receivedDate), rejectedPct: num(p.rejectedPct) })), late);
    const cl = checksBy.get(v.id);
    const suggested: Record<RatingFactor, number | null> = {
      ontime: r.onTimePct,
      qty: share(cl, /^(Excess|Short)/),
      dims: share(cl, /^Length/),
      tc: share(cl, /^TC/),
      quality: r.avgRejectionPct === null ? null : Math.max(0, pct(100 - r.avgRejectionPct * 10)),
      price: share(cl, /rate/i),
    };
    const g = vendorGrade(suggested, weights, cut);
    const last = reviews.find((x) => x.partyId === v.id);
    return {
      partyId: v.id,
      name: v.name,
      vendorStatus: v.vendorStatus,
      suggested,
      suggestedGrade: { score: g.score, grade: g.grade },
      last: last
        ? {
            id: last.id,
            score: last.score,
            grade: last.grade,
            putOnHold: last.putOnHold,
            by: last.ratedByName,
            at: last.createdAt.toISOString(),
            factors: { ontime: num(last.ontimeScore), qty: num(last.qtyScore), dims: num(last.dimsScore), tc: num(last.tcScore), quality: num(last.qualityScore), price: num(last.priceScore) },
          }
        : null,
    };
  });
  return { rows, weights, cut };
}

/** Save a rating review (factor scores 0–100). Grade D puts the vendor on hold (party_master.vendor_status = ON_HOLD, logged). */
export async function saveRatingReview(partyId: number, input: Record<string, unknown>, user: AuthUser) {
  const s = await extraSettings();
  const v = await prisma.partyMaster.findUnique({ where: { id: partyId }, select: { id: true, name: true, vendorStatus: true } });
  if (!v) throw new UserError('Vendor not found.');
  const f = Object.fromEntries(RATING_FACTORS.map((k) => [k, optNum(input[k])])) as Record<RatingFactor, number | null>;
  for (const k of RATING_FACTORS) if (f[k] !== null && (f[k]! < 0 || f[k]! > 100)) throw new UserError('Factor scores are 0–100.');
  const g = vendorGrade(f, parseWeights(s.VENDOR_RATING_WEIGHTS), { a: extraNum(s, 'VENDOR_GRADE_A_MIN'), b: extraNum(s, 'VENDOR_GRADE_B_MIN'), c: extraNum(s, 'VENDOR_GRADE_C_MIN') });
  if (!g.grade) throw new UserError('Give at least one factor score.');
  const remarks = optText(input.remarks);
  if (g.hold && !remarks) throw new UserError('Grade D puts the vendor on hold – give the reason.');
  const rec = await prisma.$transaction(async (tx) => {
    const r = await tx.vendorRatingReview.create({
      data: {
        partyId,
        periodFrom: optDate(input.periodFrom),
        periodTo: optDate(input.periodTo),
        ontimeScore: f.ontime,
        qtyScore: f.qty,
        dimsScore: f.dims,
        tcScore: f.tc,
        qualityScore: f.quality,
        priceScore: f.price,
        score: g.score,
        grade: g.grade,
        putOnHold: g.hold && v.vendorStatus !== 'ON_HOLD',
        remarks,
        ratedByName: user.name,
      },
    });
    if (g.hold && v.vendorStatus !== 'ON_HOLD') await tx.partyMaster.update({ where: { id: partyId }, data: { vendorStatus: 'ON_HOLD' } });
    return r;
  });
  await logEdit(user, 'vendor_rating_reviews', rec.id, 'created', null, `${v.name}: ${g.score} → ${g.grade}${remarks ? ` (${remarks})` : ''}`);
  if (rec.putOnHold) await logEdit(user, 'party_master', partyId, 'vendorStatus', v.vendorStatus, 'ON_HOLD (vendor rating D)');
  return { score: g.score, grade: g.grade, hold: g.hold };
}

// ------------------------------------------------------------------ acceptance rules
const toRule = (r: Prisma.PurchaseAcceptanceRuleGetPayload<object>): AcceptanceRule => ({
  id: r.id,
  category: r.category,
  partyId: r.partyId,
  excessPctMax: num(r.excessPctMax),
  shortPctMax: num(r.shortPctMax),
  lengthAllowMm: r.lengthAllowMm,
  weightTolPct: num(r.weightTolPct),
  tcMandatory: r.tcMandatory,
  ratePerPo: r.ratePerPo,
});

export async function acceptanceRules() {
  const [rows, parties] = await Promise.all([
    prisma.purchaseAcceptanceRule.findMany({ where: { deletedAt: null }, orderBy: [{ category: 'asc' }, { partyId: 'asc' }] }),
    prisma.partyMaster.findMany({ where: { vendorTypes: { isEmpty: false } }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
  ]);
  const P = new Map(parties.map((p) => [p.id, p.name]));
  return {
    vendors: parties,
    rows: rows.map((r) => ({ ...toRule(r), vendorName: r.partyId ? P.get(r.partyId) ?? `#${r.partyId}` : null, remarks: r.remarks, pendingInput: r.pendingInput, updatedByName: r.updatedByName })),
  };
}

/** Create / change a category default (partyId empty) or a vendor-specific limit. */
export async function saveAcceptanceRule(input: Record<string, unknown>, user: AuthUser) {
  const category = txt(input.category).toUpperCase();
  if (!isCategory(category)) throw new UserError(`Category must be one of ${PURCHASE_CATEGORIES.join(', ')}.`);
  const partyId = optNum(input.partyId);
  const data = {
    excessPctMax: optNum(input.excessPctMax),
    shortPctMax: optNum(input.shortPctMax),
    lengthAllowMm: optNum(input.lengthAllowMm),
    weightTolPct: optNum(input.weightTolPct),
    tcMandatory: input.tcMandatory === true || input.tcMandatory === 'true',
    ratePerPo: input.ratePerPo === undefined ? true : input.ratePerPo === true || input.ratePerPo === 'true',
    remarks: optText(input.remarks),
  };
  for (const [k, v] of Object.entries(data)) if (typeof v === 'number' && v < 0) throw new UserError(`${k} cannot be negative.`);
  if (data.lengthAllowMm !== null && !Number.isInteger(data.lengthAllowMm)) throw new UserError('Length allowance is whole mm.');
  const before = await prisma.purchaseAcceptanceRule.findFirst({ where: { category, partyId, deletedAt: null } });
  if (before) {
    await prisma.purchaseAcceptanceRule.update({ where: { id: before.id }, data: { ...data, pendingInput: false, updatedByName: user.name, updatedAt: new Date() } });
    const b = toRule(before) as unknown as Record<string, unknown>;
    for (const k of ['excessPctMax', 'shortPctMax', 'lengthAllowMm', 'weightTolPct', 'tcMandatory', 'ratePerPo'] as const) await logEdit(user, 'purchase_acceptance_rules', before.id, k, b[k], data[k]);
    return before.id;
  }
  const r = await prisma.purchaseAcceptanceRule.create({ data: { category, partyId, ...data, updatedByName: user.name } });
  await logEdit(user, 'purchase_acceptance_rules', r.id, 'created', null, { category, partyId, ...data });
  return r.id;
}

export async function deleteAcceptanceRule(id: number, user: AuthUser) {
  const r = await prisma.purchaseAcceptanceRule.findUnique({ where: { id } });
  if (!r || r.deletedAt) throw new UserError('Rule not found.');
  if (r.partyId === null) throw new UserError('A category default cannot be removed – change its limits instead.');
  await prisma.purchaseAcceptanceRule.update({ where: { id }, data: { deletedAt: new Date() } });
  await logEdit(user, 'purchase_acceptance_rules', id, 'deleted_at', null, 'soft deleted');
}

/** Effective rule for a category + vendor (vendor-specific limits over the category default). Usable by the RM receipt checks too. */
export async function ruleFor(category: string, partyId: number | null): Promise<AcceptanceRule | null> {
  const rows = await prisma.purchaseAcceptanceRule.findMany({ where: { deletedAt: null, category: category.toUpperCase(), OR: [{ partyId: null }, ...(partyId ? [{ partyId }] : [])] } });
  return resolveRule(rows.map(toRule), category, partyId);
}

/** Receipt against a proposed PO checked with the acceptance rule; stored (feeds the vendor rating). */
export async function checkReceipt(proposalId: number, input: Record<string, unknown>, user: AuthUser) {
  const p = await prisma.purchaseProposal.findUnique({ where: { id: proposalId } });
  if (!p || p.deletedAt) throw new UserError('PO not found.');
  if (p.status !== 'APPROVED' && p.status !== 'RECEIVED') throw new UserError('Only an approved PO can be received.');
  const rule = await ruleFor(p.category, p.vendorPartyId);
  const facts = {
    orderedQty: optNum(input.orderedQty),
    receivedQty: optNum(input.receivedQty),
    lengthDevMm: optNum(input.lengthDevMm),
    weightDevPct: optNum(input.weightDevPct),
    tcReceived: input.tcReceived === undefined || input.tcReceived === '' ? null : input.tcReceived === true || input.tcReceived === 'true',
    poRate: optNum(input.poRate),
    invoiceRate: optNum(input.invoiceRate),
  };
  const failures = checkAcceptance(rule, facts);
  const r = await prisma.purchaseReceiptCheck.create({ data: { proposalId, ruleId: rule?.id ?? null, ...facts, accepted: failures.length === 0, failures, checkedByName: user.name } });
  await logEdit(user, 'purchase_receipt_checks', r.id, 'created', null, failures.length ? `${p.proposalNo}: ${failures.join('; ')}` : `${p.proposalNo}: accepted`);
  return { accepted: failures.length === 0, failures, rule };
}

// ------------------------------------------------------------------ vendor acknowledgement + delivery risk
export async function addVendorAck(proposalId: number, input: Record<string, unknown>, user: AuthUser) {
  const p = await prisma.purchaseProposal.findUnique({ where: { id: proposalId } });
  if (!p || p.deletedAt) throw new UserError('PO not found.');
  if (!['APPROVED', 'PROPOSED'].includes(p.status)) throw new UserError('Acknowledgement only on an open PO.');
  const committed = optDate(input.committedDate);
  const revised = optDate(input.revisedDate);
  if (!committed && !revised) throw new UserError('Give the committed date (or the revised date).');
  const prior = await prisma.purchaseVendorAck.count({ where: { proposalId } });
  if (revised && !prior && !committed) throw new UserError('Record the committed date first.');
  const reason = optText(input.revisionReason);
  if (revised && !reason) throw new UserError('Give the reason for the revised date.');
  const a = await prisma.purchaseVendorAck.create({
    data: { proposalId, committedDate: committed, revisedDate: revised, revisionReason: reason, ackMode: optText(input.ackMode), ackRef: optText(input.ackRef), fileKey: optText(input.fileKey), fileName: optText(input.fileName), createdByName: user.name },
  });
  await logEdit(user, 'purchase_vendor_acks', a.id, 'created', null, `${p.proposalNo}: committed ${ymd(committed) ?? '-'} revised ${ymd(revised) ?? '-'}${reason ? ` (${reason})` : ''}`);
  return a.id;
}

export interface DeliveryRow {
  id: number;
  proposalNo: string;
  vendorName: string;
  category: string;
  items: string;
  /** Indent the PO is for (the proposal's indent, else the order's issued indents) – never the client PO no. (rule 240). */
  indentNo: string | null;
  required: string | null;
  committed: string | null;
  revised: string | null;
  revisions: number;
  due: string | null;
  risk: string;
  slipDays: number;
  orderDue: string | null;
  lastAck: { mode: string | null; ref: string | null; reason: string | null; by: string | null; at: string } | null;
}

/** Open POs with required / committed / revised dates and the risk (feeds the Deliveries-at-risk view). */
export async function deliveries(): Promise<DeliveryRow[]> {
  const s = await extraSettings();
  const props = await prisma.purchaseProposal.findMany({ where: { deletedAt: null, status: { in: ['APPROVED', 'RECEIVED', 'PROPOSED'] } }, orderBy: { id: 'desc' }, take: 300 });
  const orderIds = props.map((p) => p.orderId).filter((x): x is number => !!x);
  const [acks, orders, indents] = await Promise.all([
    prisma.purchaseVendorAck.findMany({ where: { proposalId: { in: props.map((p) => p.id) } }, orderBy: { id: 'asc' } }),
    prisma.order.findMany({ where: { id: { in: orderIds } }, select: { id: true, deliveryDue: true } }),
    // Tracked by the indent no. only (Puja 11-12-2026, rule 240): the proposal's indent, else the order's issued indents.
    prisma.rmIndent.findMany({ where: { OR: [{ id: { in: props.map((p) => p.rmIndentId).filter((x): x is number => !!x) } }, { orderId: { in: orderIds }, status: 'ISSUED' }] }, select: { id: true, orderId: true, indentNo: true, status: true } }),
  ]);
  const O = new Map(orders.map((o) => [o.id, o]));
  const indentText = (p: { rmIndentId: number | null; orderId: number | null }): string | null => {
    const own = p.rmIndentId ? indents.find((i) => i.id === p.rmIndentId) : undefined;
    if (own) return own.indentNo;
    const nos = indents.filter((i) => p.orderId && i.orderId === p.orderId && i.status === 'ISSUED').map((i) => i.indentNo).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    return nos.length ? nos.join(', ') : null;
  };
  const today = istToday();
  return props
    .filter((p) => p.status !== 'RECEIVED' || (ymd(p.receivedDate) ?? '') >= `${today.slice(0, 8)}01`)
    .map((p) => {
      const mine = acks.filter((a) => a.proposalId === p.id);
      const d = ackDates(mine.map((a) => ({ committedDate: ymd(a.committedDate), revisedDate: ymd(a.revisedDate), createdAt: a.createdAt.toISOString() })));
      const o = p.orderId ? O.get(p.orderId) : undefined;
      const orderDue = o?.deliveryDue ? ymd(o.deliveryDue) : null;
      const r = deliveryRisk({ required: ymd(p.promisedDate), committed: d.committed, revised: d.revised, received: ymd(p.receivedDate), neededBy: orderDue }, today, extraNum(s, 'DELIVERY_RISK_DAYS'));
      const la = mine[mine.length - 1];
      return {
        id: p.id,
        proposalNo: p.proposalNo,
        vendorName: p.vendorName,
        category: p.category,
        items: p.items,
        indentNo: indentText(p),
        required: ymd(p.promisedDate),
        committed: d.committed,
        revised: d.revised,
        revisions: d.revisions,
        due: r.due,
        risk: p.status === 'PROPOSED' ? 'AWAITING_APPROVAL' : r.risk,
        slipDays: r.slipDays,
        orderDue,
        lastAck: la ? { mode: la.ackMode, ref: la.ackRef, reason: la.revisionReason, by: la.createdByName, at: la.createdAt.toISOString() } : null,
      };
    });
}

// ------------------------------------------------------------------ emergency / small cash purchase
export async function listCashBuys() {
  const s = await extraSettings();
  const rows = await prisma.purchaseCashBuy.findMany({ where: { deletedAt: null }, orderBy: { id: 'desc' }, take: 300 });
  const now = new Date();
  const hours = extraNum(s, 'EMERGENCY_APPROVAL_HOURS');
  return {
    smallCashMaxRs: extraNum(s, 'SMALL_CASH_MAX_RS'),
    approvalHours: hours,
    rows: rows.map((r) => ({
      id: r.id,
      buyNo: r.buyNo,
      kind: r.kind,
      buyDate: ymd(r.buyDate),
      vendorName: r.vendorName,
      category: r.category,
      items: r.items,
      amount: num(r.amount) ?? 0,
      reason: r.reason,
      orderId: r.orderId,
      hasBill: !!r.billFileKey,
      billFileName: r.billFileName,
      status: r.status,
      decidedByName: r.decidedByName,
      decisionRemark: r.decisionRemark,
      createdByName: r.createdByName,
      createdAt: r.createdAt.toISOString(),
      overdue: emergencyOverdue({ kind: r.kind, status: r.status, createdAt: r.createdAt.toISOString() }, now, hours),
    })),
  };
}

/** Emergency purchase (bought first, Puja approves after) or small cash purchase (≤ limit, bill photo). */
export async function createCashBuy(input: Record<string, unknown>, user: AuthUser) {
  const s = await extraSettings();
  const kind = txt(input.kind).toUpperCase();
  const amount = optNum(input.amount);
  const b = { kind, items: txt(input.items), amount, reason: txt(input.reason), billFileKey: optText(input.billFileKey) };
  const problems = cashBuyProblems(b, { smallCashMaxRs: extraNum(s, 'SMALL_CASH_MAX_RS') });
  if (problems.length) throw new UserError(problems.join('; '));
  if (b.billFileKey && !b.billFileKey.startsWith('purchase-bills/')) throw new UserError('Upload the bill again.');
  const category = txt(input.category).toUpperCase() || null;
  if (category && !isCategory(category)) throw new UserError('Unknown category.');
  const vendorName = optText(input.vendorName);
  const vendor = vendorName ? await prisma.partyMaster.findFirst({ where: { name: { equals: vendorName, mode: 'insensitive' } }, select: { id: true, name: true, vendorStatus: true } }) : null;
  if (vendor?.vendorStatus === 'ON_HOLD' && kind === 'EMERGENCY') throw new UserError(`Vendor ${vendor.name} is on hold.`);
  const year = istToday().slice(0, 4);
  const prefix = kind === 'EMERGENCY' ? 'EP' : 'CP';
  const n = (await prisma.purchaseCashBuy.count({ where: { buyNo: { startsWith: `${prefix}/${year}/` } } })) + 1;
  const r = await prisma.purchaseCashBuy.create({
    data: {
      buyNo: `${prefix}/${year}/${String(n).padStart(4, '0')}`,
      kind,
      buyDate: optDate(input.buyDate) ?? new Date(`${istToday()}T00:00:00Z`),
      vendorName: vendor?.name ?? vendorName,
      vendorPartyId: vendor?.id ?? null,
      category,
      items: b.items,
      amount: amount!,
      reason: optText(input.reason),
      orderId: optNum(input.orderId),
      billFileKey: b.billFileKey,
      billFileName: optText(input.billFileName),
      createdByName: user.name,
    },
  });
  await logEdit(user, 'purchase_cash_buys', r.id, 'created', null, `${r.buyNo} ${kind} Rs ${amount}: ${b.items}`);
  return r.id;
}

/** Puja (purchase.approve) approves / rejects; a bill photo can be attached later to an emergency purchase. */
export async function decideCashBuy(id: number, approve: boolean, remark: string, user: AuthUser) {
  const r = await prisma.purchaseCashBuy.findUnique({ where: { id } });
  if (!r || r.deletedAt || r.status !== 'PENDING') throw new UserError('Only a pending purchase can be decided.');
  if (!approve && !remark.trim()) throw new UserError('Give a remark when rejecting.');
  await prisma.purchaseCashBuy.update({ where: { id }, data: { status: approve ? 'APPROVED' : 'REJECTED', decidedByName: user.name, decidedAt: new Date(), decisionRemark: remark.trim() || null } });
  await logEdit(user, 'purchase_cash_buys', id, 'status', r.status, approve ? 'APPROVED' : 'REJECTED');
}

export async function attachCashBill(id: number, fileKey: unknown, fileName: unknown, user: AuthUser) {
  const r = await prisma.purchaseCashBuy.findUnique({ where: { id } });
  if (!r || r.deletedAt) throw new UserError('Purchase not found.');
  const key = txt(fileKey);
  if (!key.startsWith('purchase-bills/')) throw new UserError('Upload the bill again.');
  await prisma.purchaseCashBuy.update({ where: { id }, data: { billFileKey: key, billFileName: optText(fileName) } });
  await logEdit(user, 'purchase_cash_buys', id, 'bill_file_key', r.billFileKey, key);
}

// ------------------------------------------------------------------ monthly purchase MIS
export async function monthlyMis(month: string) {
  if (!/^\d{4}-\d{2}$/.test(month)) throw new UserError('Month is yyyy-mm.');
  const exec = await execSettings();
  const from = new Date(`${month}-01T00:00:00Z`);
  const to = new Date(from);
  to.setUTCMonth(to.getUTCMonth() + 1);
  const [pos, cash] = await Promise.all([
    prisma.purchaseProposal.findMany({ where: { deletedAt: null, OR: [{ createdAt: { gte: from, lt: to } }, { receivedDate: { gte: from, lt: to } }] } }),
    prisma.purchaseCashBuy.findMany({ where: { deletedAt: null, buyDate: { gte: from, lt: to } } }),
  ]);
  return purchaseMis(
    pos.map((p) => ({ category: p.category, vendorName: p.vendorName, value: num(p.value), status: p.status, createdAt: p.createdAt.toISOString(), approvedAt: p.approvedAt?.toISOString() ?? null, promisedDate: ymd(p.promisedDate), receivedDate: ymd(p.receivedDate), rejectedPct: num(p.rejectedPct) })),
    cash.map((c) => ({ kind: c.kind, amount: num(c.amount) ?? 0, status: c.status, buyDate: ymd(c.buyDate)! })),
    month,
    Number(exec.VENDOR_LATE_DAYS ?? 3) || 0,
  );
}
