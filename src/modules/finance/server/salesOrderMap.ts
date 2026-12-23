import 'server-only';
import { cache } from 'react';
import { createHash } from 'node:crypto';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { accountsAiJson } from '@/lib/accounts/ai';
import { geminiConfigured } from '@/lib/gemini';
import { TALLY_FROM_DATE } from '@/lib/finance/tally';
import { kgOfQty } from '@/lib/finance/takeover';
import { normRef } from '@/lib/finance/profit';
import { GST_STATE_CODES } from '@/lib/admin/gstin';
import {
  SM_RULE_LABEL,
  aliasProblem,
  hasOrderRef,
  orderRefKeys,
  aliasKeysToSave,
  buildRefIndex,
  clearBest,
  fifoSplit,
  itemOverlap,
  matchSalesVoucher,
  pendingOrderPairs,
  type SmDoc,
  type SmOrder,
  type SmResult,
  type SmVoucher,
} from '@/lib/finance/salesOrderMatch';
import { orderClientLabel } from '@/lib/orders/clientRef';
import { accSettings, sNum } from '@/modules/accounts/server/common';
import { pendingOrders } from '@/modules/cockpit/server/pending';
import { reconSettings } from './reconcile';
import { matchContextFresh, tallyHref } from './tally';
import { sameParty } from '@/lib/stores/tallyIncoming';
import { HISTORY_DOCKET_LABEL, clientRefOf, defaultTallyDocket, hasOwnSoRef, isOwnSoOnly } from '@/lib/finance/tallyHistory';
import { SALES_LINK_FIELDS, linkedByHand, linksToRestore } from '@/lib/finance/salesLinkRestore';

// Tally sales <-> app order mapping (Puja 06-12-2026).
//   * Every Tally sales voucher (T01, from 01-04-2025) is MAPPED (a link made by hand, or the finance module's own
//     match: order ref = PO no. / voucher no. = app invoice no.), AUTO-LINKED (rules, or AI – kept in the AI review
//     list for Puja), NO ORDER (scrap / misc sale) or PENDING (Fix screen for Billing).
//   * Rules in src/lib/finance/salesOrderMatch.ts. A rule that finds one order links it (tl_order_links,
//     linked_by_name "Auto – …"), records the fix and saves the Tally order ref as an alias on the order, so the next
//     invoices with that ref map by themselves. AI only ranks the candidates of unclear vouchers (SALES_MAP_AI_MAX per run).
//   * Reverse side: open app orders with a balance whose party has unmapped Tally sales – linking closes the balance
//     (pending orders count the Tally kg linked to the order as dispatched).

export const SALES_MAP_MIGRATION = '20261208180000_sales_order_map';
export const SMAP_LIST = 'smap';
export const smapRowKey = (guid: string) => `sm:${guid}`;
const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const AUTO_PREFIX = 'Auto – ';
const AI_PREFIX = 'AI – ';
/** Finance-module match (order ref = PO no. / voucher no. = app invoice) saved as a link, shown as Mapped. */
const RULE_PREFIX = 'Rule – ';
/** Approval queue source of "ref saved on the wrong order" flags. */
const ALIAS_FLAG_SOURCE = 'salesref';

export type SmState = 'MAPPED' | 'AUTO' | 'NO_ORDER' | 'PENDING';
export const SM_STATE_LABEL: Record<SmState, string> = { MAPPED: 'Mapped', AUTO: 'Auto-linked', NO_ORDER: 'No order (genuine)', PENDING: 'Pending fix' };

export interface SmRow {
  key: string;
  /** State of the Tally party (GSTIN), null when unknown. */
  partyState: string | null;
  ids: string[];
  voucherNo: string | null;
  date: string;
  voucherType: string | null;
  party: string | null;
  orderRef: string | null;
  dispatchRef: string | null;
  items: string[];
  kg: number | null;
  amount: number;
  href: string;
  state: SmState;
  /** Linked / matched order. */
  orderId: number | null;
  how: string;
  ai: boolean;
  noOrder: { reason: string; remark: string | null; by: string | null } | null;
  /** Rules' result (for pending rows: what the next run does / what the Fix screen offers). */
  match: SmResult;
  /** Stored link (tl_order_links): made by a person (HAND) or by the rules / AI (RULE); undefined = not stored. */
  stored?: 'HAND' | 'RULE';
}

export interface OrderLite {
  id: number;
  po: string;
  poDate: string | null;
  state: string | null;
  client: string;
  project: string | null;
  open: boolean;
  parties: string[];
  items: string[];
}

/** Fresh build (no per-request cache) – after creating an order in the same request. */
export async function salesMapDataFresh() {
  const [sales, links, ctx, rs, acc, orders, lgOrders, lines, invoices, dispatches, aliases, noOrders] = await Promise.all([
    prisma.tlSales
      .findMany({
        where: { voucherDate: { gte: new Date(TALLY_FROM_DATE) } },
        select: { id: true, guid: true, voucherNo: true, voucherDate: true, voucherType: true, partyName: true, partyGstin: true, orderRef: true, dispatchRef: true, itemName: true, qty: true, uom: true, taxableValue: true },
        orderBy: [{ voucherDate: 'asc' }, { id: 'asc' }],
      })
      .catch(() => []),
    prisma.tlOrderLink.findMany({ where: { tlTable: 'tl_sales' } }),
    matchContextFresh(),
    reconSettings(),
    accSettings(),
    prisma.order.findMany({
      where: { orderType: { not: 'REWORK' } },
      select: { id: true, poNumber: true, poDate: true, client: true, project: true, state: true, endClient: true, scheme: true, cancelStatus: true, docket: { select: { partyName: true } } },
    }),
    prisma.$queryRaw<{ order_id: number; po_no: string | null; tally_so_no: string | null; po_spellings: string | null; client: string | null }[]>`
      SELECT order_id, po_no, tally_so_no, po_spellings, client FROM lg_order WHERE order_id IS NOT NULL`.catch(() => []),
    prisma.orderLine.findMany({ select: { orderId: true, itemName: true, ourItemName: true } }).catch(() => []),
    prisma.invoice.findMany({ select: { id: true, orderId: true, invoiceNo: true, invoiceDate: true, wtKg: true } }),
    prisma.dispatch.findMany({ select: { orderId: true, invoiceNo: true, lrNo: true, ewayBillNo: true, dispatchDate: true, wtKg: true } }),
    prisma.$queryRaw<{ id: number; alias_key: string; order_id: number }[]>`SELECT id, alias_key, order_id FROM order_ref_aliases`.catch(() => null),
    prisma.$queryRaw<{ guid: string; reason: string; remark: string | null; by: string | null }[]>`SELECT tl_sales_guid AS guid, reason, remark, set_by_name AS by FROM tally_sale_no_order`.catch(() => null),
  ]);
  // Refs saved on an order that an Admin confirmed after a "wrong order" flag (Puja 06-12-2026) are followed again.
  const aliasDecisions = await prisma.approvalQueueItem
    .findMany({ where: { source: ALIAS_FLAG_SOURCE, refTable: 'order_ref_aliases' }, orderBy: { id: 'asc' }, select: { refId: true, status: true } })
    .catch(() => []);
  const aliasStatus = new Map(aliasDecisions.map((d) => [d.refId, d.status]));
  // Our Tally SO no. of a supply-history order (Puja's sheet): a voucher quoting only "CB-SO/…" links to that client PO.
  const histSo = await prisma.$queryRaw<{ order_id: number; tally_so_no: string }[]>`
    SELECT order_id, tally_so_no FROM order_supply_history WHERE nullif(btrim(tally_so_no), '') IS NOT NULL`.catch(() => []);
  const soBy = new Map<number, string[]>();
  for (const h of histSo) soBy.set(Number(h.order_id), [...(soBy.get(Number(h.order_id)) ?? []), ...h.tally_so_no.split(/[;,]+/).map((x) => x.trim()).filter(Boolean)]);
  const aliasIdByKey = new Map((aliases ?? []).map((a) => [a.alias_key, Number(a.id)]));
  const confirmedAlias = new Set((aliases ?? []).filter((a) => aliasStatus.get(Number(a.id)) === 'APPROVED').map((a) => a.alias_key));
  const migrated = aliases !== null && noOrders !== null;

  // Orders with their refs, parties and items.
  const lgBy = new Map<number, typeof lgOrders>();
  for (const l of lgOrders) lgBy.set(l.order_id, [...(lgBy.get(l.order_id) ?? []), l]);
  const itemsBy = new Map<number, string[]>();
  for (const l of lines) itemsBy.set(l.orderId, [...(itemsBy.get(l.orderId) ?? []), ...[l.itemName, l.ourItemName].filter((x): x is string => !!x)]);
  const olite: OrderLite[] = orders.map((o) => {
    const lg = lgBy.get(o.id) ?? [];
    return {
      id: o.id,
      po: o.poNumber,
      poDate: ymd(o.poDate),
      state: o.state ?? null,
      client: orderClientLabel(o) ?? o.client ?? '',
      project: o.project,
      open: !o.cancelStatus,
      parties: [o.client, o.docket?.partyName, ...lg.map((l) => l.client)].filter((x): x is string => !!x),
      items: itemsBy.get(o.id) ?? [],
    };
  });
  const smOrders: SmOrder[] = olite.map((o) => {
    const lg = lgBy.get(o.id) ?? [];
    return { id: o.id, po: o.po, refs: [...lg.flatMap((l) => [l.po_no, l.tally_so_no, ...String(l.po_spellings ?? '').split(/[|;\n]+/)]), ...(soBy.get(o.id) ?? [])].filter((x): x is string => !!x && !!x.trim()), parties: o.parties, items: o.items, open: o.open, state: o.state, poDate: o.poDate };
  });
  const orderById = new Map(olite.map((o) => [o.id, o]));
  const docs: SmDoc[] = [
    ...invoices.map((i) => ({ orderId: i.orderId, kind: 'INVOICE' as const, nos: [i.invoiceNo], date: ymd(i.invoiceDate), kg: i.wtKg == null ? null : Number(i.wtKg) })),
    ...dispatches.map((d) => ({ orderId: d.orderId, kind: 'DISPATCH' as const, nos: [d.invoiceNo, d.lrNo, d.ewayBillNo], date: ymd(d.dispatchDate), kg: d.wtKg == null ? null : Number(d.wtKg) })),
  ];
  const smById = new Map(smOrders.map((o) => [o.id, o]));
  const idx = buildRefIndex(smOrders, (aliases ?? []).map((a) => ({ key: a.alias_key, orderId: Number(a.order_id) })));
  const settings = { days: sNum(acc, 'SALES_MAP_DAYS', 7) ?? 7, qtyTolPct: rs.qtyTolPct };

  // Vouchers (one row per Tally voucher; every line of it maps to the same order).
  const byGuid = new Map<string, { ids: bigint[]; voucherNo: string | null; date: string; voucherType: string | null; party: string | null; state: string | null; orderRef: string | null; dispatchRef: string | null; items: Set<string>; kg: number; kgKnown: boolean; amount: number }>();
  for (const s of sales) {
    const c = byGuid.get(s.guid) ?? { ids: [], voucherNo: s.voucherNo, date: ymd(s.voucherDate)!, voucherType: s.voucherType, party: s.partyName, state: GST_STATE_CODES[String(s.partyGstin ?? '').trim().slice(0, 2)] ?? null, orderRef: null, dispatchRef: null, items: new Set<string>(), kg: 0, kgKnown: false, amount: 0 };
    c.ids.push(s.id);
    c.orderRef ??= s.orderRef?.trim() || null;
    c.dispatchRef ??= s.dispatchRef?.trim() || null;
    if (s.itemName) c.items.add(s.itemName);
    const kg = kgOfQty(s.qty == null ? null : Number(s.qty), s.uom);
    if (kg !== null) {
      c.kg += kg;
      c.kgKnown = true;
    }
    c.amount += s.taxableValue == null ? 0 : Number(s.taxableValue);
    byGuid.set(s.guid, c);
  }
  const linkBy = new Map<string, typeof links>();
  for (const l of links) linkBy.set(String(l.tlRowId), [...(linkBy.get(String(l.tlRowId)) ?? []), l]);
  const noBy = new Map((noOrders ?? []).map((n) => [n.guid, n]));

  const rows: SmRow[] = [];
  for (const [guid, v] of byGuid) {
    const sv: SmVoucher = { key: guid, voucherNo: v.voucherNo, date: v.date, voucherType: v.voucherType, party: v.party, state: v.state, orderRef: v.orderRef, dispatchRef: v.dispatchRef, items: [...v.items], kg: v.kgKnown ? v.kg : null };
    const base = { key: guid, partyState: v.state, ids: v.ids.map(String), voucherNo: v.voucherNo, date: v.date, voucherType: v.voucherType, party: v.party, orderRef: v.orderRef, dispatchRef: v.dispatchRef, items: sv.items, kg: sv.kg, amount: Math.round(v.amount * 100) / 100, href: tallyHref('tl_sales', v.ids[0]) };
    const ls = v.ids.flatMap((id) => linkBy.get(String(id)) ?? []);
    const none = { kind: 'NONE' as const, orderId: null, rule: null, why: '', candidates: [] };
    if (ls.length) {
      const by = ls[0].linkedByName ?? '';
      const auto = ls.every((l) => (l.linkedByName ?? '').startsWith(AUTO_PREFIX) || (l.linkedByName ?? '').startsWith(AI_PREFIX));
      const ai = ls.some((l) => (l.linkedByName ?? '').startsWith(AI_PREFIX));
      const orderIds = [...new Set(ls.map((l) => l.orderId))];
      const hand = ls.some((l) => linkedByHand(l.linkedByName));
      rows.push({ ...base, state: auto ? 'AUTO' : 'MAPPED', orderId: orderIds[0], how: auto || by.startsWith(RULE_PREFIX) ? by : `Linked by ${by || 'hand'}${orderIds.length > 1 ? ` (split over ${orderIds.length} orders)` : ''}`, ai, noOrder: null, match: none, stored: hand ? 'HAND' : 'RULE' });
      continue;
    }
    const no = noBy.get(guid);
    if (no) {
      rows.push({ ...base, state: 'NO_ORDER', orderId: null, how: `${no.reason === 'SCRAP' ? 'Scrap sale' : 'Misc sale'}${no.remark ? ` – ${no.remark}` : ''}`, ai: false, noOrder: { reason: no.reason, remark: no.remark, by: no.by }, match: none });
      continue;
    }
    // Order ref = PO no. / ref saved on the order. A ref saved on the WRONG order (another party / state, or the PO no.
    // names another order) is not followed – the matcher flags it for Admin (Puja 06-12-2026).
    let fin = hasOrderRef(v.orderRef) ? ctx.poOrder(v.orderRef) : null;
    if (fin) {
      const o = smById.get(fin);
      const viaPo = orderRefKeys(v.orderRef).some((k) => idx.refs.get(k)?.has(fin!));
      const viaConfirmed = orderRefKeys(v.orderRef).some((k) => confirmedAlias.has(k));
      if (o && !viaPo && !viaConfirmed && aliasProblem(sv, o, [])) fin = null;
    }
    const finInv = fin ? null : (ctx.invoiceOrder.get(normRef(v.voucherNo)) ?? null);
    if (fin || finInv) {
      rows.push({ ...base, state: 'MAPPED', orderId: fin ?? finInv, how: fin ? `Order ref ${v.orderRef} = PO no. / ref saved on the order` : `Voucher ${v.voucherNo} = app invoice`, ai: false, noOrder: null, match: none });
      continue;
    }
    const m = matchSalesVoucher(sv, smOrders, docs, idx, settings, confirmedAlias);
    rows.push({ ...base, state: 'PENDING', orderId: null, how: m.why, ai: false, noOrder: null, match: m });
  }
  rows.sort((a, b) => b.date.localeCompare(a.date));
  return { migrated, rows, orders: olite, orderById, idx, settings, aliasIdByKey, aliasStatus };
}
export const salesMapData = cache(salesMapDataFresh);

/** Tile counts (optionally for a period). */
export async function salesMapCounts(from?: string, to?: string) {
  const { rows, migrated } = await salesMapData();
  const r = rows.filter((x) => (!from || x.date >= from) && (!to || x.date <= to));
  const c = (s: SmState) => r.filter((x) => x.state === s);
  const amt = (xs: SmRow[]) => Math.round(xs.reduce((t, x) => t + (/credit/i.test(x.voucherType ?? '') ? -1 : 1) * x.amount, 0));
  return {
    migrated,
    total: r.length,
    mapped: c('MAPPED').length,
    auto: c('AUTO').length,
    aiAuto: c('AUTO').filter((x) => x.ai).length,
    pending: c('PENDING').length,
    noOrder: c('NO_ORDER').length,
    pendingAmount: amt(c('PENDING')),
    willAutoLink: c('PENDING').filter((x) => x.match.kind === 'AUTO' || x.match.kind === 'NO_ORDER').length,
  };
}

/** Reverse side: open app orders with a balance whose party has unmapped Tally sales. */
export async function ordersBilledInTally() {
  const { rows, orderById } = await salesMapData();
  const pend = (await pendingOrders(new Date().toISOString().slice(0, 10))).filter((p) => p.orderId && p.balanceMt > 0);
  const unmapped = rows.filter((r) => r.state === 'PENDING').map((r) => ({ key: r.key, party: r.party, kg: r.kg, date: r.date, candidates: r.match.candidates.map((c) => c.orderId) }));
  const pairs = pendingOrderPairs(
    pend.map((p) => ({ orderId: p.orderId!, po: p.po, balanceKg: Math.round(p.balanceMt * 1000), parties: orderById.get(p.orderId!)?.parties ?? [] })),
    unmapped,
  );
  const rowBy = new Map(rows.map((r) => [r.key, r]));
  return pairs.map((p) => ({ ...p, client: orderById.get(p.orderId)?.client ?? '', vouchers: p.vouchers.map((v) => ({ ...v, row: rowBy.get(v.key)! })) }));
}

// ------------------------------------------------------------------ writing

async function needTables() {
  const ok = await prisma.$queryRaw<{ a: string | null; b: string | null }[]>`SELECT to_regclass('order_ref_aliases')::text AS a, to_regclass('tally_sale_no_order')::text AS b`.catch(() => [{ a: null, b: null }]);
  return !!(ok[0]?.a && ok[0]?.b);
}

/** Link every line of the voucher to one order; save the Tally order ref as alias (when the tables exist). */
type SmData = Awaited<ReturnType<typeof salesMapData>>;
async function linkVoucher(r: SmRow, orderId: number, by: string, user: AuthUser, saveAlias: boolean, d: SmData) {
  return linkVoucherParts(r, [{ orderId, share: 1 }], by, user, saveAlias, d);
}

/** Link every line of the voucher to one or more orders (share of the voucher per order; shares add up to 1). */
async function linkVoucherParts(r: SmRow, parts: { orderId: number; share: number }[], by: string, user: AuthUser, saveAlias: boolean, d: SmData) {
  const { idx, orderById } = d;
  if (!parts.length) throw new UserError('Choose the order(s).');
  for (const p of parts) if (!orderById.get(p.orderId)) throw new UserError('Order not found.');
  const total = parts.reduce((t, p) => t + p.share, 0);
  if (Math.abs(total - 1) > 0.001) throw new UserError('The split must add up to the whole voucher.');
  const orderId = parts[0].orderId;
  const o = orderById.get(orderId)!;
  const ids = r.ids.map((x) => BigInt(x));
  const old = await prisma.tlOrderLink.findMany({ where: { tlTable: 'tl_sales', tlRowId: { in: ids } } });
  await prisma.$transaction([
    prisma.tlOrderLink.deleteMany({ where: { tlTable: 'tl_sales', tlRowId: { in: ids } } }),
    prisma.tlOrderLink.createMany({ data: ids.flatMap((id) => parts.map((p) => ({ tlTable: 'tl_sales', tlRowId: id, orderId: p.orderId, share: p.share, linkedByName: by.slice(0, 200) }))) }),
  ]);
  await prisma.$executeRaw`DELETE FROM tally_sale_no_order WHERE tl_sales_guid = ${r.key}`.catch(() => null);
  const keys = saveAlias ? aliasKeysToSave(r.orderRef, orderId, idx) : [];
  if (keys.length && (await needTables()))
    for (const k of keys)
      await prisma.$executeRaw`INSERT INTO order_ref_aliases (order_id, alias, alias_key, source, tl_sales_guid, set_by_name) VALUES (${orderId}, ${r.orderRef ?? k}, ${k}, 'TALLY_SALES', ${r.key}, ${user.name}) ON CONFLICT (alias_key) DO NOTHING`;
  await prisma.editLog.create({
    data: {
      tableName: 'tl_order_links',
      recordId: Number(r.ids[0]),
      fieldName: 'tl_sales.order',
      oldValue: old.length ? JSON.stringify(old.map((l) => ({ orderId: l.orderId, share: l.share.toNumber(), by: l.linkedByName }))) : null,
      newValue: JSON.stringify({ voucher: r.voucherNo, date: r.date, orderId, po: o.po, split: parts.length > 1 ? parts.map((p) => ({ po: orderById.get(p.orderId)?.po, share: p.share })) : undefined, by, aliases: keys }),
      ...auditUser(user),
    },
  });
  return o;
}

/**
 * Maintenance job TALLY_HISTORY (Puja 06-12-2026): link vouchers to orders by their Tally order ref (one fresh load,
 * the ref saved as alias). A voucher linked elsewhere by the rules / AI is moved (the old link is in edit_logs); a
 * voucher linked by a person or marked "no order" is never moved (fix list 6).
 */
export async function linkVouchersByRef(pairs: { guid: string; orderId: number }[], by: string, user: AuthUser): Promise<number> {
  if (!pairs.length) return 0;
  const d = await salesMapDataFresh();
  let n = 0;
  for (const p of pairs) {
    const r = d.rows.find((x) => x.key === p.guid);
    if (!r) continue;
    // A link made by a person is never moved by a job (Puja 06-12-2026, fix list 6) – it stays, Billing changes it on Fix.
    if (r.stored === 'HAND' || r.state === 'NO_ORDER' || (r.orderId === p.orderId && r.stored)) continue;
    await linkVoucher(r, p.orderId, by, user, true, d);
    n++;
  }
  return n;
}

/** Undo: the voucher opens again (links, the aliases it saved and a no-order mark removed). */
export async function unlinkVoucher(guid: string, user: AuthUser) {
  const { rows } = await salesMapData();
  const r = rows.find((x) => x.key === guid);
  if (!r) return;
  const ids = r.ids.map((x) => BigInt(x));
  const old = await prisma.tlOrderLink.findMany({ where: { tlTable: 'tl_sales', tlRowId: { in: ids } } });
  await prisma.tlOrderLink.deleteMany({ where: { tlTable: 'tl_sales', tlRowId: { in: ids } } });
  const al = await prisma.$queryRaw<{ alias_key: string; order_id: number }[]>`DELETE FROM order_ref_aliases WHERE tl_sales_guid = ${guid} RETURNING alias_key, order_id`.catch(() => []);
  const no = await prisma.$queryRaw<{ reason: string }[]>`DELETE FROM tally_sale_no_order WHERE tl_sales_guid = ${guid} RETURNING reason`.catch(() => []);
  await prisma.editLog.create({
    data: {
      tableName: 'tl_order_links',
      recordId: Number(r.ids[0]),
      fieldName: 'tl_sales.order',
      oldValue: JSON.stringify({ links: old.map((l) => ({ orderId: l.orderId, by: l.linkedByName })), aliases: al, noOrder: no.map((n) => n.reason) }),
      newValue: 'UNDONE – voucher open again',
      ...auditUser(user),
    },
  });
}

async function markNoOrder(r: SmRow, reason: 'SCRAP' | 'MISC', remark: string | null, user: AuthUser) {
  if (!(await needTables())) throw new UserError(`"No order" needs migration ${SALES_MAP_MIGRATION} on the server.`);
  await prisma.$executeRaw`INSERT INTO tally_sale_no_order (tl_sales_guid, reason, remark, set_by_name) VALUES (${r.key}, ${reason}, ${remark}, ${user.name})
    ON CONFLICT (tl_sales_guid) DO UPDATE SET reason = EXCLUDED.reason, remark = EXCLUDED.remark, set_by_name = EXCLUDED.set_by_name, set_at = now()`;
  await prisma.editLog.create({ data: { tableName: 'tally_sale_no_order', recordId: Number(r.ids[0]), fieldName: 'reason', oldValue: null, newValue: JSON.stringify({ voucher: r.voucherNo, reason, remark }), ...auditUser(user) } });
}

// ------------------------------------------------------------------ AI (only ranks the candidates of unclear vouchers)

export async function aiPick(r: SmRow, orderById: Map<number, OrderLite>): Promise<{ orderId: number; why: string } | null> {
  const cands = r.match.candidates.map((c) => orderById.get(c.orderId)).filter((o): o is OrderLite => !!o);
  if (!geminiConfigured() || cands.length < 2) return null;
  const list = cands.map((o) => `#${o.id}: PO ${o.po} · ${o.client}${o.project ? ` · ${o.project}` : ''}${o.open ? '' : ' · closed'} · items: ${o.items.slice(0, 6).join('; ') || '–'}`);
  try {
    const { data } = await accountsAiJson<{ orderId: number | null; why: string | null }>({
      purpose: 'fix_suggest_smap',
      guardPurpose: 'fix_suggest',
      lite: true,
      hash: createHash('sha256').update(`${r.key}|${r.orderRef}|${r.items.join(';')}|${r.kg}|${list.join(';')}`).digest('hex'),
      prompt: `A steel fabricator's Tally sales invoice must be mapped to one of its customer orders.
Invoice ${r.voucherNo ?? '?'} dated ${r.date}, buyer "${r.party ?? '?'}", order ref "${r.orderRef ?? ''}", dispatch ref "${r.dispatchRef ?? ''}", items: ${r.items.join('; ') || '–'}${r.kg ? `, ${Math.round(r.kg)} kg` : ''}.
Candidate orders:
${list.join('\n')}
Pick the ONE order id this invoice belongs to, or null when you cannot tell. Give a one-line reason.`,
      schema: { type: 'object', properties: { orderId: { type: 'integer', nullable: true }, why: { type: 'string', nullable: true } }, required: ['orderId'] },
    });
    return data.orderId && cands.some((o) => o.id === data.orderId) ? { orderId: data.orderId, why: data.why ?? 'AI pick' } : null;
  } catch {
    return null;
  }
}

/**
 * Auto-link run (after each Tally load and from the page): rule matches link, scrap is marked "no order", and AI
 * ranks up to SALES_MAP_AI_MAX unclear vouchers – its links are applied but stay in the AI review list for Puja.
 */
export async function runSalesOrderAutoLink(user: AuthUser, opts: { ai?: boolean } = {}) {
  const { saveFix } = await import('@/modules/fix/server/records');
  // Saved links first: a link lost without an Undo is put back (fix list 6); the rules then touch only open vouchers.
  const restored = await restoreLostSalesLinks(user);
  const data = restored ? await salesMapDataFresh() : await salesMapData();
  const acc = await accSettings();
  const aiMax = opts.ai === false ? 0 : Math.max(0, sNum(acc, 'SALES_MAP_AI_MAX', 20) ?? 0);
  const tables = await needTables();
  let linked = 0;
  let noOrder = 0;
  let ai = 0;
  let flagged = 0;
  let saved = 0;
  for (const r of data.rows) {
    // The finance module's own match (order ref = PO no. / voucher no. = app invoice) is saved as a link, so a later
    // rule change can never take it away again (fix list 6).
    if (r.state === 'MAPPED' && !r.stored && r.orderId) {
      await linkVoucher(r, r.orderId, `${RULE_PREFIX}${r.how}`, user, false, data);
      saved++;
      continue;
    }
    if (r.state !== 'PENDING') continue;
    const m = r.match;
    // Ref saved on the wrong order: flagged once for Admin (Approvals); not followed until an Admin approves it.
    for (const f of m.aliasFlags ?? []) {
      const aliasId = data.aliasIdByKey.get(f.key);
      if (!aliasId || data.aliasStatus.has(aliasId)) continue;
      const { submitForApproval } = await import('@/modules/controls/server/approvalQueue');
      const o = data.orderById.get(f.orderId);
      await submitForApproval(
        {
          source: ALIAS_FLAG_SOURCE,
          approvalType: 'SALES_REF_WRONG_ORDER',
          title: `Tally order ref "${r.orderRef}" saved on the wrong order? (PO ${o?.po ?? f.orderId})`,
          detail: `Tally voucher ${r.voucherNo ?? r.key} of ${r.date}, party ${r.party ?? '–'}: ${f.why}. Not followed. Approve = the ref is right for PO ${o?.po ?? f.orderId} (followed again); Reject = stays ignored – remove the ref from the order.`,
          refTable: 'order_ref_aliases',
          refId: aliasId,
          orderId: f.orderId,
          party: r.party,
          href: `/accounts/sales-map?q=${encodeURIComponent(r.orderRef ?? '')}`,
        },
        { id: user.id, name: user.name },
      );
      data.aliasStatus.set(aliasId, 'PENDING');
      flagged++;
    }
    if (m.kind === 'AUTO' && m.orderId) {
      const o = await linkVoucher(r, m.orderId, `${AUTO_PREFIX}${SM_RULE_LABEL[m.rule!]}`, user, true, data);
      await saveFix({ listKey: SMAP_LIST, rowKey: smapRowKey(r.key), action: 'LINK', ruleOk: true, ruleNote: m.why, targetRef: String(m.orderId), targetLabel: `PO ${o.po}`, owner: 'Billing' }, user);
      linked++;
    } else if (m.kind === 'NO_ORDER' && tables) {
      await markNoOrder(r, 'SCRAP', 'auto – scrap item', user);
      await saveFix({ listKey: SMAP_LIST, rowKey: smapRowKey(r.key), action: 'NOT_APPLICABLE', ruleOk: true, ruleNote: 'Scrap sale – no order', targetLabel: 'No order – scrap', owner: 'Billing' }, user);
      noOrder++;
    } else if (m.kind === 'SUGGEST' && ai < aiMax && !m.createRef && m.candidates[0].rule !== 'REF_SIBLING' && m.candidates.filter((c) => c.rule !== 'PARTY_ITEM').length >= 2) {
      // AI auto-links only among the rules' candidates; same-party-only candidates (fix list 7) wait for Billing.
      const p = await aiPick({ ...r, match: { ...m, candidates: m.candidates.filter((c) => c.rule !== 'PARTY_ITEM') } }, data.orderById);
      if (!p) continue;
      const o = await linkVoucher(r, p.orderId, `${AI_PREFIX}${p.why}`.slice(0, 200), user, true, data);
      await saveFix({ listKey: SMAP_LIST, rowKey: smapRowKey(r.key), action: 'LINK', ruleOk: true, ruleNote: p.why, targetRef: String(p.orderId), targetLabel: `PO ${o.po}`, owner: 'Billing', ai: true }, user);
      ai++;
    }
  }
  return { linked, noOrder, ai, flagged, restored, saved };
}

/**
 * Fix list 6 (Puja 06-12-2026): a saved / confirmed link (by hand, Fix, Link best, split, FIFO, rules or AI) is never
 * undone by a rule change or a re-run. Vouchers whose last edit_logs event is a link but which have no tl_order_links
 * row now (and no "no order" mark) get that link back – same orders, shares and "linked by". Idempotent: a restored
 * voucher has its link again; an Undo is the last event and is never reversed. Logged in edit_logs.
 */
export async function restoreLostSalesLinks(user: AuthUser): Promise<number> {
  const [d, logs] = await Promise.all([
    salesMapDataFresh(),
    prisma.editLog
      .findMany({ where: { tableName: 'tl_order_links', fieldName: { in: [...SALES_LINK_FIELDS] } }, select: { id: true, recordId: true, fieldName: true, newValue: true, userName: true }, orderBy: { id: 'asc' } })
      .catch(() => []),
  ]);
  if (!logs.length) return 0;
  const storedKeys = new Set(d.rows.filter((r) => r.stored).map((r) => r.key));
  const poId = new Map<string, number>();
  for (const o of d.orders) if (!poId.has(normRef(o.po))) poId.set(normRef(o.po), o.id);
  const todo = linksToRestore(
    logs,
    d.rows.map((r) => ({ key: r.key, ids: r.ids, linked: storedKeys.has(r.key), noOrder: r.state === 'NO_ORDER' })),
    (id) => d.orderById.has(id),
    (po) => poId.get(normRef(po)) ?? null,
  );
  let n = 0;
  for (const t of todo) {
    const r = d.rows.find((x) => x.key === t.key)!;
    // Re-check just before writing: a link made meanwhile is never replaced.
    const now = await prisma.tlOrderLink.count({ where: { tlTable: 'tl_sales', tlRowId: { in: r.ids.map((x) => BigInt(x)) } } });
    if (now) continue;
    await prisma.tlOrderLink.createMany({
      data: t.rowIds.flatMap((id) => t.parts.map((p) => ({ tlTable: 'tl_sales', tlRowId: BigInt(id), orderId: p.orderId, share: p.share, linkedByName: t.by.slice(0, 200) }))),
      skipDuplicates: true,
    });
    const o = d.orderById.get(t.parts[0].orderId);
    await prisma.editLog.create({
      data: {
        tableName: 'tl_order_links',
        recordId: Number(r.ids[0]),
        fieldName: 'tl_sales.order',
        oldValue: null,
        newValue: JSON.stringify({
          voucher: r.voucherNo,
          date: r.date,
          orderId: t.parts[0].orderId,
          po: o?.po,
          split: t.parts.length > 1 ? t.parts.map((p) => ({ po: d.orderById.get(p.orderId)?.po, share: p.share })) : undefined,
          by: t.by,
          restored: `link lost without an Undo – put back from edit_logs #${t.logId}`,
        }),
        ...auditUser(user),
      },
    });
    n++;
  }
  return n;
}

// ------------------------------------------------------------------ used by the Fix provider

export async function salesMapRow(guid: string) {
  const d = await salesMapData();
  return { d, r: d.rows.find((x) => x.key === guid) ?? null };
}
export { linkVoucher, linkVoucherParts, markNoOrder };

// ------------------------------------------------------------------ Pending-fix actions (Puja 06-12-2026)
// Link best (one tap when the top candidate is clear), Mark no order (reason), Split by kg, FIFO split for Laser
// orders of the same state (old data, "Assumed"), Create order from Tally (Office confirms, then all its invoices link).
// Every action: tl_order_links by the user (who / when), edit_logs, and a fix record on the "smap" list.

const LASER = /laser\s*power/i;
const ASSUMED = 'Assumed – first order executed first';

/** Balance (kg) per open app order (pending orders view). */
export const orderBalances = cache(async () => {
  const pend = await pendingOrders(new Date().toISOString().slice(0, 10)).catch(() => []);
  return new Map(pend.filter((p) => p.orderId).map((p) => [p.orderId!, Math.round(p.balanceMt * 1000)]));
});

async function fixRecord(r: SmRow, action: 'LINK' | 'NOT_APPLICABLE', label: string, note: string | null, user: AuthUser, ruleOk = true, targetRef: string | null = null, reason: string | null = null) {
  const { saveFix } = await import('@/modules/fix/server/records');
  await saveFix({ listKey: SMAP_LIST, rowKey: smapRowKey(r.key), action, ruleOk, ruleNote: note, targetRef, targetLabel: label, reason, owner: 'Billing' }, user);
}

async function pendingRow(guid: string) {
  const { d, r } = await salesMapRow(guid);
  if (!r) throw new UserError('This Tally sale is no longer in the list.');
  return { d, r };
}

/** "Link best": the top candidate when it is clear (see clearBest). */
export async function linkBestAction(guid: string, user: AuthUser) {
  const { d, r } = await pendingRow(guid);
  const best = r.match.kind === 'AUTO' && r.match.orderId ? { orderId: r.match.orderId, rule: r.match.rule!, why: r.match.why } : clearBest(r.match.candidates);
  if (!best) throw new UserError('No clear best order – open Fix and choose.');
  const o = await linkVoucher(r, best.orderId, `${user.name} – link best: ${SM_RULE_LABEL[best.rule]}`, user, true, d);
  await fixRecord(r, 'LINK', `PO ${o.po}`, best.why, user, true, String(best.orderId));
  return `Voucher ${r.voucherNo} linked to PO ${o.po}.`;
}

/** "Mark no order": scrap applies at once; a misc sale (not a scrap item) waits for Admin. */
export async function markNoOrderAction(guid: string, reason: string | null, user: AuthUser) {
  const { r } = await pendingRow(guid);
  const { isScrapSale } = await import('@/lib/finance/salesOrderMatch');
  const scrap = isScrapSale({ items: r.items, voucherType: r.voucherType });
  if (!reason && !scrap) throw new UserError('Give the reason (what was sold).');
  if (r.state === 'MAPPED' || r.state === 'AUTO') await unlinkVoucher(r.key, user);
  await markNoOrder(r, scrap ? 'SCRAP' : 'MISC', reason, user);
  await fixRecord(r, 'NOT_APPLICABLE', scrap ? 'No order – scrap' : 'No order – misc', scrap ? 'Scrap sale – no order' : 'Misc sale – no order (not a scrap item)', user, scrap, null, reason);
  return scrap ? 'Marked: no order – scrap sale.' : 'Marked: no order – misc sale (waits for Admin).';
}

/** Split of one voucher over several orders by kg (Office types the kg per order). */
export async function splitAction(guid: string, parts: { orderId: number; kg: number }[], user: AuthUser) {
  const { d, r } = await pendingRow(guid);
  const ps = parts.filter((p) => p.orderId && p.kg > 0);
  if (ps.length < 2) throw new UserError('A split needs two or more orders with kg.');
  const total = ps.reduce((t, p) => t + p.kg, 0);
  if (r.kg && Math.abs(total - r.kg) / r.kg > (d.settings.qtyTolPct || 1) / 100) throw new UserError(`The kg add up to ${Math.round(total)}, the voucher is ${Math.round(r.kg)} kg.`);
  const shares = ps.map((p) => ({ orderId: p.orderId, share: Math.round((p.kg / total) * 10000) / 10000 }));
  shares[shares.length - 1].share = Math.round((1 - shares.slice(0, -1).reduce((t, p) => t + p.share, 0)) * 10000) / 10000;
  await linkVoucherParts(r, shares, `${user.name} – split by kg`, user, false, d);
  const label = ps.map((p) => `PO ${d.orderById.get(p.orderId)?.po} ${Math.round(p.kg)} kg`).join(' + ');
  await fixRecord(r, 'LINK', label, 'Split by kg', user, true, ps.map((p) => p.orderId).join('+'));
  return `Voucher ${r.voucherNo} split: ${label}.`;
}

/** Laser orders of the voucher's party that could hold it (candidates + same party with the item), for FIFO. */
export async function fifoPreview(r: SmRow, d: SmData) {
  if (!r.party || !LASER.test(r.party) || !r.kg) return null;
  const bal = await orderBalances();
  const cand = new Set(r.match.candidates.filter((c) => c.rule !== 'REF_SIBLING').map((c) => c.orderId));
  const pool = d.orders.filter((o) => (cand.has(o.id) || (o.parties.some((p) => sameParty(p, r.party)) && itemOverlap(r.items, o.items) > 0)) && LASER.test(o.client + o.parties.join(' ')));
  const withBal = pool.filter((o) => (bal.get(o.id) ?? 0) > 0);
  if (!withBal.length) return null;
  return fifoSplit(r.kg, withBal.map((o) => ({ orderId: o.id, poDate: o.poDate, balanceKg: bal.get(o.id) ?? 0, state: o.state })));
}

/** FIFO split (Laser old data, same state only) – recorded as "Assumed". */
export async function fifoAction(guid: string, user: AuthUser) {
  const { d, r } = await pendingRow(guid);
  const f = await fifoPreview(r, d);
  if (!f) throw new UserError('No FIFO split: not a Laser sale, no order with a balance, or the orders are in different states – choose on Fix.');
  await linkVoucherParts(r, f.parts.map((p) => ({ orderId: p.orderId, share: p.share })), `${ASSUMED} (${user.name})`, user, false, d);
  const label = f.parts.map((p) => `PO ${d.orderById.get(p.orderId)?.po} ${Math.round(p.kg)} kg`).join(' + ');
  await fixRecord(r, 'LINK', label, f.note, user, true, f.parts.map((p) => p.orderId).join('+'));
  return `Voucher ${r.voucherNo}: ${label} – ${f.note}.`;
}

// ---- Create order from Tally

export interface TallyOrderDraft {
  guid: string;
  poNumber: string;
  poDate: string;
  party: string;
  vouchers: { guid: string; voucherNo: string | null; date: string; kg: number | null; amount: number }[];
  lines: { item: string; qty: number; uom: string | null; rate: number | null; value: number }[];
  dockets: { id: number; label: string }[];
  /** Docket the form opens with (fix list 2): the party's docket made on or before the PO date, else "No offer – supply history". */
  defaultDocketId: number | null;
  historyDocketId: number | null;
  /** The Tally ref is only our own SO no. (CB-SO/…): the client PO no. must be typed (fix list 4). */
  ownSoRef: string | null;
  states: string[];
}

/** Prefill from the Tally invoices: party, PO no. (Tally order ref / exact ref to create), items + qty of every pending
 * invoice of the party with the same order ref. */
export async function tallyOrderDraft(guid: string): Promise<TallyOrderDraft> {
  const { d, r } = await pendingRow(guid);
  if (!r.party) throw new UserError('The Tally sale has no party.');
  // Our own Tally SO no. is never the PO no. of the order (fix list 4): the client's part of the ref, else typed.
  const ownSoRef = isOwnSoOnly(r.orderRef) ? (r.orderRef ?? '').trim() : null;
  const ref = ownSoRef ? '' : (r.match.createRef ?? (hasOwnSoRef(r.orderRef) ? clientRefOf(r.orderRef) : r.orderRef) ?? '');
  const key = normRef(r.orderRef);
  const same = d.rows.filter((x) => x.state === 'PENDING' && x.party && sameParty(x.party, r.party) && (key ? normRef(x.orderRef) === key : x.key === r.key));
  const ids = same.flatMap((x) => x.ids.map((i) => BigInt(i)));
  const lines = await prisma.tlSales.findMany({ where: { id: { in: ids } }, select: { itemName: true, qty: true, uom: true, rate: true, taxableValue: true } });
  const by = new Map<string, { item: string; qty: number; uom: string | null; value: number }>();
  for (const l of lines) {
    const k = `${(l.itemName ?? '–').trim()}|${l.uom ?? ''}`;
    const c = by.get(k) ?? { item: (l.itemName ?? '–').trim(), qty: 0, uom: l.uom, value: 0 };
    c.qty += l.qty == null ? 0 : Number(l.qty);
    c.value += l.taxableValue == null ? 0 : Number(l.taxableValue);
    by.set(k, c);
  }
  const dockets = await prisma.dockerPartyName.findMany({ select: { id: true, docketNoQtnNo: true, partyName: true, createdAt: true }, orderBy: { id: 'desc' }, take: 3000 });
  // Old PO without an offer (Puja 06-12-2026): docket "No offer – supply history (old PO)", made on first use.
  const { historyDocketId } = await import('@/modules/finance/server/tallyHistoryOrders');
  const hist = await historyDocketId(true);
  const states = [...new Set(d.orders.filter((o) => o.parties.some((p) => sameParty(p, r.party))).map((o) => o.state).filter((x): x is string => !!x))];
  const poDate = same.map((x) => x.date).sort()[0] ?? r.date;
  const partyDockets = dockets.filter((k) => sameParty(k.partyName, r.party) && k.id !== hist);
  const dmy = (s: string) => s.split('-').reverse().join('-');
  return {
    guid,
    poNumber: ref,
    poDate,
    party: r.party,
    vouchers: same.map((x) => ({ guid: x.key, voucherNo: x.voucherNo, date: x.date, kg: x.kg, amount: x.amount })).sort((a, b) => a.date.localeCompare(b.date)),
    lines: [...by.values()].map((l) => ({ ...l, qty: Math.round(l.qty * 1000) / 1000, value: Math.round(l.value * 100) / 100, rate: l.qty ? Math.round((l.value / l.qty) * 100) / 100 : null })),
    dockets: [
      ...(hist ? [{ id: hist, label: HISTORY_DOCKET_LABEL }] : []),
      ...partyDockets.map((k) => ({ id: k.id, label: `${k.docketNoQtnNo ?? `#${k.id}`} · ${k.partyName ?? ''} · ${dmy(k.createdAt.toISOString().slice(0, 10))}` })),
    ],
    defaultDocketId: defaultTallyDocket(partyDockets.map((k) => ({ id: k.id, date: k.createdAt.toISOString().slice(0, 10) })), hist, poDate),
    historyDocketId: hist,
    ownSoRef,
    states,
  };
}

/** Office confirms the draft: the order is created (PO lines from Tally) and every invoice of the draft links to it. */
export async function createOrderFromTally(f: { guid: string; poNumber: string; poDate: string; docketId: number; state: string }, user: AuthUser) {
  const draft = await tallyOrderDraft(f.guid);
  // "PO NO-PF25Y-00267" is booked as PF25Y-00267 (Puja 06-12-2026).
  const poNumber = (await import('@/lib/orders/poNumber')).stripPoLabel(f.poNumber);
  if (!poNumber) throw new UserError('Give the PO no.');
  // Our own Tally SO no. is never an order's PO no. (fix list 4).
  if (hasOwnSoRef(poNumber)) throw new UserError(`"${poNumber}" is Ceebuild's own Tally SO no., not the client's PO no. – type the client PO no. (or link the invoice to the client PO on Fix).`);
  if (!f.state.trim()) throw new UserError('State is mandatory on every PO.');
  const { historyDocketId, tagSupplyHistory } = await import('@/modules/finance/server/tallyHistoryOrders');
  const history = f.docketId === (await historyDocketId(false));
  if (!history && !draft.dockets.some((k) => k.id === f.docketId)) throw new UserError('Choose the docket (offer) of this party.');
  const { createOrderInTx } = await import('@/modules/orders/server/mutations');
  const id = await prisma.$transaction(
    async (tx) => {
      // Order lines = the Tally lines, unit and qty as billed (Nos / Mtr / Set kept – fix list 5).
      const { id } = await createOrderInTx(
        tx,
        { docketId: f.docketId, poNumber, poDate: f.poDate, client: draft.party, remarks: `Created from Tally sales ${draft.vouchers.map((v) => v.voucherNo).join(', ')} – confirmed by ${user.name}`, poSource: 'TALLY', tallyLines: draft.lines.map((l) => ({ item: l.item, uom: l.uom, qty: l.qty, rate: l.rate })) },
        user,
      );
      await tx.order.update({ where: { id }, data: { state: f.state.trim() } });
      if (history) await tagSupplyHistory(tx, id, { ref: poNumber, lastDate: draft.vouchers.map((v) => v.date).sort().at(-1) ?? f.poDate, status: 'Created from Tally (no offer)', note: null, poCopyPending: true, poDateSource: 'typed on Create order from Tally', tallySoNo: null, mcNo: null, mcDate: null }, user.name);
      if (draft.lines.length)
        await tx.orderPoLine.createMany({ data: draft.lines.map((l, i) => ({ orderId: id, lineNo: i + 1, description: l.item.slice(0, 500), unit: l.uom, qty: l.qty, unitRate: l.rate, lineValue: l.value })) });
      return id;
    },
    { timeout: 60_000 },
  );
  const d = await salesMapDataFresh();
  let linked = 0;
  for (const v of draft.vouchers) {
    const r = d.rows.find((x) => x.key === v.guid);
    if (!r || r.state !== 'PENDING') continue;
    await linkVoucher(r, id, `${user.name} – order created from Tally`, user, true, d);
    await fixRecord(r, 'LINK', `PO ${poNumber} (created from Tally)`, 'Order created from the Tally invoices', user, true, String(id));
    linked++;
  }
  return `Order PO ${poNumber} created from Tally; ${linked} invoice(s) linked.`;
}
