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
import {
  SM_RULE_LABEL,
  aliasKeysToSave,
  buildRefIndex,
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
import { matchContext, tallyHref } from './tally';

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

export type SmState = 'MAPPED' | 'AUTO' | 'NO_ORDER' | 'PENDING';
export const SM_STATE_LABEL: Record<SmState, string> = { MAPPED: 'Mapped', AUTO: 'Auto-linked', NO_ORDER: 'No order (genuine)', PENDING: 'Pending fix' };

export interface SmRow {
  key: string;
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
}

interface OrderLite {
  id: number;
  po: string;
  client: string;
  project: string | null;
  open: boolean;
  parties: string[];
  items: string[];
}

export const salesMapData = cache(async () => {
  const [sales, links, ctx, rs, acc, orders, lgOrders, lines, invoices, dispatches, aliases, noOrders] = await Promise.all([
    prisma.tlSales
      .findMany({
        where: { voucherDate: { gte: new Date(TALLY_FROM_DATE) } },
        select: { id: true, guid: true, voucherNo: true, voucherDate: true, voucherType: true, partyName: true, orderRef: true, dispatchRef: true, itemName: true, qty: true, uom: true, taxableValue: true },
        orderBy: [{ voucherDate: 'asc' }, { id: 'asc' }],
      })
      .catch(() => []),
    prisma.tlOrderLink.findMany({ where: { tlTable: 'tl_sales' } }),
    matchContext(),
    reconSettings(),
    accSettings(),
    prisma.order.findMany({
      where: { orderType: { not: 'REWORK' } },
      select: { id: true, poNumber: true, client: true, project: true, state: true, endClient: true, scheme: true, cancelStatus: true, docket: { select: { partyName: true } } },
    }),
    prisma.$queryRaw<{ order_id: number; po_no: string | null; tally_so_no: string | null; po_spellings: string | null; client: string | null }[]>`
      SELECT order_id, po_no, tally_so_no, po_spellings, client FROM lg_order WHERE order_id IS NOT NULL`.catch(() => []),
    prisma.orderLine.findMany({ select: { orderId: true, itemName: true, ourItemName: true } }).catch(() => []),
    prisma.invoice.findMany({ select: { id: true, orderId: true, invoiceNo: true, invoiceDate: true, wtKg: true } }),
    prisma.dispatch.findMany({ select: { orderId: true, invoiceNo: true, lrNo: true, ewayBillNo: true, dispatchDate: true, wtKg: true } }),
    prisma.$queryRaw<{ alias_key: string; order_id: number }[]>`SELECT alias_key, order_id FROM order_ref_aliases`.catch(() => null),
    prisma.$queryRaw<{ guid: string; reason: string; remark: string | null; by: string | null }[]>`SELECT tl_sales_guid AS guid, reason, remark, set_by_name AS by FROM tally_sale_no_order`.catch(() => null),
  ]);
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
      client: orderClientLabel(o) ?? o.client ?? '',
      project: o.project,
      open: !o.cancelStatus,
      parties: [o.client, o.docket?.partyName, ...lg.map((l) => l.client)].filter((x): x is string => !!x),
      items: itemsBy.get(o.id) ?? [],
    };
  });
  const smOrders: SmOrder[] = olite.map((o) => {
    const lg = lgBy.get(o.id) ?? [];
    return { id: o.id, po: o.po, refs: lg.flatMap((l) => [l.po_no, l.tally_so_no, ...String(l.po_spellings ?? '').split(/[|;\n]+/)]).filter((x): x is string => !!x && !!x.trim()), parties: o.parties, items: o.items, open: o.open };
  });
  const orderById = new Map(olite.map((o) => [o.id, o]));
  const docs: SmDoc[] = [
    ...invoices.map((i) => ({ orderId: i.orderId, kind: 'INVOICE' as const, nos: [i.invoiceNo], date: ymd(i.invoiceDate), kg: i.wtKg == null ? null : Number(i.wtKg) })),
    ...dispatches.map((d) => ({ orderId: d.orderId, kind: 'DISPATCH' as const, nos: [d.invoiceNo, d.lrNo, d.ewayBillNo], date: ymd(d.dispatchDate), kg: d.wtKg == null ? null : Number(d.wtKg) })),
  ];
  const idx = buildRefIndex(smOrders, (aliases ?? []).map((a) => ({ key: a.alias_key, orderId: Number(a.order_id) })));
  const settings = { days: sNum(acc, 'SALES_MAP_DAYS', 7) ?? 7, qtyTolPct: rs.qtyTolPct };

  // Vouchers (one row per Tally voucher; every line of it maps to the same order).
  const byGuid = new Map<string, { ids: bigint[]; voucherNo: string | null; date: string; voucherType: string | null; party: string | null; orderRef: string | null; dispatchRef: string | null; items: Set<string>; kg: number; kgKnown: boolean; amount: number }>();
  for (const s of sales) {
    const c = byGuid.get(s.guid) ?? { ids: [], voucherNo: s.voucherNo, date: ymd(s.voucherDate)!, voucherType: s.voucherType, party: s.partyName, orderRef: null, dispatchRef: null, items: new Set<string>(), kg: 0, kgKnown: false, amount: 0 };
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
    const sv: SmVoucher = { key: guid, voucherNo: v.voucherNo, date: v.date, voucherType: v.voucherType, party: v.party, orderRef: v.orderRef, dispatchRef: v.dispatchRef, items: [...v.items], kg: v.kgKnown ? v.kg : null };
    const base = { key: guid, ids: v.ids.map(String), voucherNo: v.voucherNo, date: v.date, voucherType: v.voucherType, party: v.party, orderRef: v.orderRef, dispatchRef: v.dispatchRef, items: sv.items, kg: sv.kg, amount: Math.round(v.amount * 100) / 100, href: tallyHref('tl_sales', v.ids[0]) };
    const ls = v.ids.flatMap((id) => linkBy.get(String(id)) ?? []);
    const none = { kind: 'NONE' as const, orderId: null, rule: null, why: '', candidates: [] };
    if (ls.length) {
      const by = ls[0].linkedByName ?? '';
      const auto = ls.every((l) => (l.linkedByName ?? '').startsWith(AUTO_PREFIX) || (l.linkedByName ?? '').startsWith(AI_PREFIX));
      const ai = ls.some((l) => (l.linkedByName ?? '').startsWith(AI_PREFIX));
      const orderIds = [...new Set(ls.map((l) => l.orderId))];
      rows.push({ ...base, state: auto ? 'AUTO' : 'MAPPED', orderId: orderIds[0], how: auto ? by : `Linked by ${by || 'hand'}${orderIds.length > 1 ? ` (split over ${orderIds.length} orders)` : ''}`, ai, noOrder: null, match: none });
      continue;
    }
    const no = noBy.get(guid);
    if (no) {
      rows.push({ ...base, state: 'NO_ORDER', orderId: null, how: `${no.reason === 'SCRAP' ? 'Scrap sale' : 'Misc sale'}${no.remark ? ` – ${no.remark}` : ''}`, ai: false, noOrder: { reason: no.reason, remark: no.remark, by: no.by }, match: none });
      continue;
    }
    const fin = ctx.poOrder(v.orderRef);
    const finInv = fin ? null : (ctx.invoiceOrder.get(normRef(v.voucherNo)) ?? null);
    if (fin || finInv) {
      rows.push({ ...base, state: 'MAPPED', orderId: fin ?? finInv, how: fin ? `Order ref ${v.orderRef} = PO no. / ref saved on the order` : `Voucher ${v.voucherNo} = app invoice`, ai: false, noOrder: null, match: none });
      continue;
    }
    const m = matchSalesVoucher(sv, smOrders, docs, idx, settings);
    rows.push({ ...base, state: 'PENDING', orderId: null, how: m.why, ai: false, noOrder: null, match: m });
  }
  rows.sort((a, b) => b.date.localeCompare(a.date));
  return { migrated, rows, orders: olite, orderById, idx, settings };
});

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
  const { idx, orderById } = d;
  const o = orderById.get(orderId);
  if (!o) throw new UserError('Order not found.');
  const ids = r.ids.map((x) => BigInt(x));
  const old = await prisma.tlOrderLink.findMany({ where: { tlTable: 'tl_sales', tlRowId: { in: ids } } });
  await prisma.$transaction([
    prisma.tlOrderLink.deleteMany({ where: { tlTable: 'tl_sales', tlRowId: { in: ids } } }),
    prisma.tlOrderLink.createMany({ data: ids.map((id) => ({ tlTable: 'tl_sales', tlRowId: id, orderId, share: 1, linkedByName: by.slice(0, 200) })) }),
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
      newValue: JSON.stringify({ voucher: r.voucherNo, date: r.date, orderId, po: o.po, by, aliases: keys }),
      ...auditUser(user),
    },
  });
  return o;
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

async function aiPick(r: SmRow, orderById: Map<number, OrderLite>): Promise<{ orderId: number; why: string } | null> {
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
  const data = await salesMapData();
  const acc = await accSettings();
  const aiMax = opts.ai === false ? 0 : Math.max(0, sNum(acc, 'SALES_MAP_AI_MAX', 20) ?? 0);
  const tables = await needTables();
  let linked = 0;
  let noOrder = 0;
  let ai = 0;
  for (const r of data.rows) {
    if (r.state !== 'PENDING') continue;
    const m = r.match;
    if (m.kind === 'AUTO' && m.orderId) {
      const o = await linkVoucher(r, m.orderId, `${AUTO_PREFIX}${SM_RULE_LABEL[m.rule!]}`, user, true, data);
      await saveFix({ listKey: SMAP_LIST, rowKey: smapRowKey(r.key), action: 'LINK', ruleOk: true, ruleNote: m.why, targetRef: String(m.orderId), targetLabel: `PO ${o.po}`, owner: 'Billing' }, user);
      linked++;
    } else if (m.kind === 'NO_ORDER' && tables) {
      await markNoOrder(r, 'SCRAP', 'auto – scrap item', user);
      await saveFix({ listKey: SMAP_LIST, rowKey: smapRowKey(r.key), action: 'NOT_APPLICABLE', ruleOk: true, ruleNote: 'Scrap sale – no order', targetLabel: 'No order – scrap', owner: 'Billing' }, user);
      noOrder++;
    } else if (m.kind === 'SUGGEST' && ai < aiMax && m.candidates.length >= 2) {
      const p = await aiPick(r, data.orderById);
      if (!p) continue;
      const o = await linkVoucher(r, p.orderId, `${AI_PREFIX}${p.why}`.slice(0, 200), user, true, data);
      await saveFix({ listKey: SMAP_LIST, rowKey: smapRowKey(r.key), action: 'LINK', ruleOk: true, ruleNote: p.why, targetRef: String(p.orderId), targetLabel: `PO ${o.po}`, owner: 'Billing', ai: true }, user);
      ai++;
    }
  }
  return { linked, noOrder, ai };
}

// ------------------------------------------------------------------ used by the Fix provider

export async function salesMapRow(guid: string) {
  const d = await salesMapData();
  return { d, r: d.rows.find((x) => x.key === guid) ?? null };
}
export { linkVoucher, markNoOrder };
