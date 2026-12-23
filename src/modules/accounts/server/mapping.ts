import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { normRef } from '@/lib/finance/profit';
import { OPENING_HEAD_LABEL, openingCost, parseSplit, tagState, type TagState } from '@/lib/accounts/orderMapping';
import { getPoProgressMany } from '@/modules/poIntake/server/poProgress';
import { matchContext, tallyHref, type Alloc } from '@/modules/finance/server/tally';
import { tradingTest } from '@/lib/orders/trading';
import { orderClientLabel } from '@/lib/orders/clientRef';
import { accSettings, asDate, dec, Form, logCreate, logEdit, orderIdFromPo, sText, ymd } from './common';
import { REAL_RECEIPT_LINE } from '@/lib/finance/tally';

// Accounts → Order mapping (Puja 01-12-2026, mail E): opening cost as on 01-12-2026 per open order (from the
// app's own cost items: indent -> PO -> inward, galvanising lots, contractor work, freight), Tally cost centre
// request per order, and voucher -> order tag / split for vouchers from 01-12 (suggested by the finance
// module's matching; the confirmed tag is a tl_order_links row, which the finance module already honours).

async function cfg() {
  const s = await accSettings();
  const d = (k: string, f: string) => {
    const v = sText(s, k, f) ?? f;
    return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : f;
  };
  return { asOn: d('OPENING_COST_DATE', '2026-12-01'), tagFrom: d('VOUCHER_TAG_FROM', '2026-12-01') };
}

const openOrders = () =>
  prisma.order.findMany({
    where: { cancelStatus: null, orderType: { not: 'REWORK' } },
    orderBy: [{ poDate: 'asc' }, { id: 'asc' }],
    select: { id: true, poNumber: true, client: true, state: true, project: true, endClient: true, scheme: true, poDate: true, docket: { select: { partyName: true } } },
  });

/** Opening cost per open order: computed (app items before the as-on date) vs frozen rows. */
export async function openingCostView() {
  const { asOn, tagFrom } = await cfg();
  const orders = await openOrders();
  const [progress, frozen, centres] = await Promise.all([
    getPoProgressMany(orders.map((o) => o.id)),
    prisma.accOpeningCost.findMany({ where: { asOnDate: asDate(asOn)!, deletedAt: null } }),
    prisma.accOrderCostCentre.findMany(),
  ]);
  const fz = new Map<number, typeof frozen>();
  for (const f of frozen) fz.set(f.orderId, [...(fz.get(f.orderId) ?? []), f]);
  const cc = new Map(centres.map((c) => [c.orderId, c]));
  const rows = orders.map((o) => {
    const p = progress.get(o.id);
    const calc = openingCost((p?.items ?? []).map((i) => ({ category: i.category, basis: i.basis, date: i.date, amount: i.amount, kg: i.kg })), asOn);
    const fr = fz.get(o.id) ?? [];
    const frozenTotal = fr.length ? Math.round(fr.reduce((a, f) => a + f.amount.toNumber(), 0) * 100) / 100 : null;
    const c = cc.get(o.id);
    return {
      orderId: o.id,
      po: o.poNumber,
      client: orderClientLabel(o) ?? '',
      project: o.project,
      calc,
      frozen: fr.map((f) => ({ id: f.id, head: f.head, label: OPENING_HEAD_LABEL[f.head] ?? f.head, amount: f.amount.toNumber(), kg: dec(f.kg), source: f.source, remarks: f.remarks, by: f.createdByName })),
      frozenTotal,
      changed: frozenTotal !== null && Math.abs(frozenTotal - calc.total - fr.filter((f) => f.source === 'MANUAL').reduce((a, f) => a + f.amount.toNumber(), 0)) > 1,
      costCentre: c ? { name: c.costCentre, requestedOn: ymd(c.requestedOn), createdOn: ymd(c.createdInTallyOn), remarks: c.remarks } : null,
    };
  });
  return {
    asOn,
    tagFrom,
    rows,
    totals: { calc: Math.round(rows.reduce((a, r) => a + r.calc.total, 0)), frozenOrders: rows.filter((r) => r.frozenTotal !== null).length, ccPending: rows.filter((r) => !r.costCentre?.createdOn).length },
  };
}

/** Freeze (or re-freeze) the computed opening cost of one order, or of every open order (orderId 0). */
export async function freezeOpeningCost(f: Form, user: AuthUser) {
  const { asOn } = await cfg();
  const only = f.int('orderId') ?? 0;
  const orders = (await openOrders()).filter((o) => !only || o.id === only);
  if (!orders.length) throw new UserError('Order not found.');
  const progress = await getPoProgressMany(orders.map((o) => o.id));
  let n = 0;
  for (const o of orders) {
    const calc = openingCost((progress.get(o.id)?.items ?? []).map((i) => ({ category: i.category, basis: i.basis, date: i.date, amount: i.amount, kg: i.kg })), asOn);
    for (const h of calc.byHead) {
      const key = { orderId_head_asOnDate: { orderId: o.id, head: h.head, asOnDate: asDate(asOn)! } };
      const old = await prisma.accOpeningCost.findUnique({ where: key });
      if (old && old.source === 'MANUAL') continue;
      const data = { amount: h.amount, kg: h.kg, source: 'APP', basis: `${h.lines} app cost item(s) dated before ${asOn}`, deletedAt: null, updatedAt: new Date() };
      const r = await prisma.accOpeningCost.upsert({ where: key, create: { orderId: o.id, head: h.head, asOnDate: asDate(asOn)!, ...data, createdByName: user.name }, update: data });
      await logEdit('acc_opening_costs', r.id, 'amount', old ? dec(old.amount) : 'NONE (New Record)', h.amount, user);
      n++;
    }
  }
  return n;
}

/** Manual adjustment line (e.g. a cost not in the app) – logged; removing = soft delete. */
export async function saveOpeningAdjustment(f: Form, user: AuthUser) {
  const { asOn } = await cfg();
  const orderId = f.id('orderId', 'Order');
  const amount = f.reqNum('amount', 'Amount');
  const remarks = f.req('remarks', 'Reason', 300);
  const key = { orderId_head_asOnDate: { orderId, head: 'MANUAL', asOnDate: asDate(asOn)! } };
  const old = await prisma.accOpeningCost.findUnique({ where: key });
  const r = await prisma.accOpeningCost.upsert({ where: key, create: { orderId, head: 'MANUAL', asOnDate: asDate(asOn)!, amount, source: 'MANUAL', remarks, createdByName: user.name }, update: { amount, remarks, deletedAt: null, updatedAt: new Date() } });
  await logEdit('acc_opening_costs', r.id, 'MANUAL', old ? { amount: dec(old.amount), remarks: old.remarks } : 'NONE (New Record)', { amount, remarks }, user);
}
export async function deleteOpeningLine(f: Form, user: AuthUser) {
  const id = f.id('id');
  const now = new Date();
  await prisma.accOpeningCost.update({ where: { id }, data: { deletedAt: now } });
  await logEdit('acc_opening_costs', id, 'deleted_at', null, now.toISOString(), user);
}

/** Tally cost centre per order (requested at kick-off; created in Tally by accounts). */
export async function saveCostCentre(f: Form, user: AuthUser) {
  const orderId = f.id('orderId', 'Order');
  const o = await prisma.order.findUnique({ where: { id: orderId }, select: { poNumber: true } });
  if (!o) throw new UserError('Order not found.');
  const data = { costCentre: f.str('costCentre', 120) ?? `CB-${o.poNumber}`.slice(0, 120), requestedOn: f.date('requestedOn'), createdInTallyOn: f.date('createdOn'), remarks: f.str('remarks', 300), updatedByName: user.name, updatedAt: new Date() };
  const old = await prisma.accOrderCostCentre.findUnique({ where: { orderId } });
  await prisma.accOrderCostCentre.upsert({ where: { orderId }, create: { orderId, ...data }, update: data });
  await logEdit('acc_order_cost_centres', orderId, 'ALL_FIELDS', old ?? 'NONE (New Record)', data, user);
}
/** Kick-off for every open order without a cost centre: request row with today's date (run once now). */
export async function requestAllCostCentres(user: AuthUser) {
  const orders = await openOrders();
  const have = new Set((await prisma.accOrderCostCentre.findMany({ select: { orderId: true } })).map((c) => c.orderId));
  const today = asDate(new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10))!;
  let n = 0;
  for (const o of orders) {
    if (have.has(o.id)) continue;
    await prisma.accOrderCostCentre.create({ data: { orderId: o.id, costCentre: `CB-${o.poNumber}`.slice(0, 120), requestedOn: today, updatedByName: user.name } });
    await logCreate('acc_order_cost_centres', o.id, { costCentre: `CB-${o.poNumber}`, requestedOn: ymd(today) }, user);
    n++;
  }
  return n;
}

// ---------------------------------------------------------------- voucher -> order tags
const TAG_TABLES = ['tl_purchase', 'tl_jobwork', 'tl_sales', 'tl_receipts'] as const;
type TagTable = (typeof TAG_TABLES)[number];
const TABLE_LABEL: Record<TagTable, string> = { tl_purchase: 'Purchase (T05)', tl_jobwork: 'Job work (T06)', tl_sales: 'Sales (T01)', tl_receipts: 'Receipt (T09)' };

export interface VoucherTagRow {
  table: TagTable;
  tableLabel: string;
  id: string;
  date: string;
  voucherNo: string | null;
  party: string | null;
  ref: string | null;
  text: string | null;
  amount: number | null;
  state: TagState;
  manual: { orderId: number; po: string; pct: number }[];
  suggested: { orderId: number; po: string; pct: number }[];
  href: string;
}

export async function voucherTagView(filter: { state?: string | null; table?: string | null } = {}) {
  const { tagFrom } = await cfg();
  const from = asDate(tagFrom)!;
  const ctx = await matchContext();
  const [pur, jw, sales, rec] = await Promise.all([
    prisma.tlPurchase.findMany({ omit: { raw: true }, where: { voucherDate: { gte: from } }, orderBy: [{ voucherDate: 'asc' }, { id: 'asc' }], take: 1500 }),
    prisma.tlJobwork.findMany({ omit: { raw: true }, where: { voucherDate: { gte: from } }, orderBy: [{ voucherDate: 'asc' }, { id: 'asc' }], take: 1500 }),
    prisma.tlSales.findMany({ omit: { raw: true }, where: { voucherDate: { gte: from } }, orderBy: [{ voucherDate: 'asc' }, { id: 'asc' }], take: 1500 }),
    prisma.tlReceipt.findMany({ omit: { raw: true }, where: { voucherDate: { gte: from }, ...REAL_RECEIPT_LINE }, orderBy: [{ voucherDate: 'asc' }, { id: 'asc' }], take: 1500 }),
  ]);
  const po = new Map(ctx.orders.map((o) => [o.id, o.poNumber]));
  const one = (id: number | null | undefined): Alloc[] => (id ? [{ orderId: id, share: 1 }] : []);
  const show = (a: Alloc[]) => a.map((x) => ({ orderId: x.orderId, po: po.get(x.orderId) ?? `#${x.orderId}`, pct: Math.round(x.share * 1000) / 10 }));
  const salesOrder = new Map<string, number>();
  const rows: VoucherTagRow[] = [];
  const push = (table: TagTable, id: bigint, date: Date, voucherNo: string | null, party: string | null, ref: string | null, text: string | null, amount: number | null, sugg: Alloc[]) => {
    const manual = ctx.linkMap.get(`${table}|${String(id)}`);
    rows.push({ table, tableLabel: TABLE_LABEL[table], id: String(id), date: ymd(date)!, voucherNo, party, ref, text, amount, state: tagState(manual, sugg), manual: show(manual ?? []), suggested: show(sugg), href: tallyHref(table, id) });
  };
  for (const p of pur) {
    const byIndent = ctx.indentRef.get(normRef(p.orderRef));
    let a: Alloc[];
    if (byIndent && byIndent.size) {
      const tot = [...byIndent.values()].reduce((s, v) => s + v, 0);
      a = [...byIndent].map(([orderId, kg]) => ({ orderId, share: tot > 0 ? kg / tot : 1 / byIndent.size }));
    } else a = one(ctx.poOrder(p.orderRef));
    push('tl_purchase', p.id, p.voucherDate, p.supplierInvoiceNo ?? p.voucherNo, p.partyName, p.orderRef, p.itemName ?? p.ledgerName, dec(p.amount), a);
  }
  for (const j of jw) push('tl_jobwork', j.id, j.voucherDate, j.supplierInvoiceNo ?? j.voucherNo, j.partyName, j.challanNo ?? j.orderRef, j.process ?? j.itemName, dec(j.amount), one(ctx.challanOrder.get(normRef(j.challanNo)) ?? ctx.poOrder(j.orderRef)));
  for (const s of sales) {
    const o = ctx.poOrder(s.orderRef) ?? ctx.invoiceOrder.get(normRef(s.voucherNo)) ?? null;
    if (o && s.voucherNo) salesOrder.set(normRef(s.voucherNo), o);
    push('tl_sales', s.id, s.voucherDate, s.voucherNo, s.partyName, s.orderRef, s.itemName, dec(s.taxableValue), one(o));
  }
  for (const r of rec) push('tl_receipts', r.id, r.voucherDate, r.voucherNo, r.partyName, r.billRef ?? r.orderRef, r.narration, dec(r.amount), one(salesOrder.get(normRef(r.billRef)) ?? ctx.invoiceOrder.get(normRef(r.billRef)) ?? ctx.poOrder(r.orderRef)));
  const counts = { TAGGED: 0, SUGGESTED: 0, UNMAPPED: 0 } as Record<TagState, number>;
  rows.forEach((r) => counts[r.state]++);
  // NOT_TAGGED = suggested + unmapped (the "not tagged" tile on Order cost mapping).
  const list = rows.filter((r) => (!filter.state || (filter.state === 'NOT_TAGGED' ? r.state !== 'TAGGED' : r.state === filter.state)) && (!filter.table || r.table === filter.table));
  return { tagFrom, counts, total: rows.length, listed: list.length, rows: list.slice(0, 300), more: Math.max(0, list.length - 300), loaded: pur.length + jw.length + sales.length + rec.length > 0 };
}

/** Confirm the suggestion as the tag (same shares). */
export async function acceptSuggestion(f: Form, user: AuthUser) {
  const table = f.oneOf('table', TAG_TABLES.map((t) => t.toUpperCase()) as unknown as readonly string[]).toLowerCase() as TagTable;
  const shares = String(f.req('shares', 'Shares', 400))
    .split(',')
    .map((x) => x.split(':'))
    .map(([o, p]) => ({ orderId: Number(o), pct: Number(p) }));
  await writeLinks(table, BigInt(f.req('id', 'Voucher', 30)), parseSplit(shares), user);
}

/** Tag / split by PO numbers typed in the form: po1 / pct1 … po3 / pct3. */
export async function tagVoucher(f: Form, user: AuthUser) {
  const table = f.oneOf('table', TAG_TABLES.map((t) => t.toUpperCase()) as unknown as readonly string[]).toLowerCase() as TagTable;
  const id = BigInt(f.req('id', 'Voucher', 30));
  const entries: { orderId: number; pct: number }[] = [];
  for (const k of [1, 2, 3]) {
    const p = f.str(`po${k}`, 120);
    if (!p) continue;
    const orderId = (await orderIdFromPo(p))!;
    entries.push({ orderId, pct: f.num(`pct${k}`, `Share ${k}`) ?? (k === 1 && !f.str('po2') ? 100 : 0) });
  }
  let shares: { orderId: number; share: number }[];
  try {
    shares = parseSplit(entries);
  } catch (e) {
    throw new UserError((e as Error).message);
  }
  await writeLinks(table, id, shares, user);
}

async function writeLinks(table: TagTable, id: bigint, shares: { orderId: number; share: number }[], user: AuthUser) {
  if (table === 'tl_jobwork') {
    const isTrading = tradingTest(sText(await accSettings(), 'TRADING_PARTIES'));
    const to = await prisma.order.findMany({ where: { id: { in: shares.map((s) => s.orderId) } }, select: { poNumber: true, client: true, endClient: true, project: true, docket: { select: { partyName: true } } } });
    const bad = to.find((o) => isTrading(o.client, o.endClient, o.project, o.docket?.partyName));
    if (bad) throw new UserError(`${bad.poNumber} is bought outside and supplied (trading) – no job-work, galvanising or labour bill is charged to it.`);
  }
  const old = await prisma.tlOrderLink.findMany({ where: { tlTable: table, tlRowId: id } });
  await prisma.$transaction(async (tx) => {
    await tx.tlOrderLink.deleteMany({ where: { tlTable: table, tlRowId: id } });
    for (const s of shares) await tx.tlOrderLink.create({ data: { tlTable: table, tlRowId: id, orderId: s.orderId, share: s.share, linkedByName: user.name } });
  });
  await logEdit('tl_order_links', Number(id), `${table}.tag`, old.map((l) => ({ orderId: l.orderId, share: l.share.toNumber() })), shares, user);
}
