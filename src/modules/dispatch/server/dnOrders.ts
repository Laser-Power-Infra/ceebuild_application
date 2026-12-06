import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { kgOfQty } from '@/lib/finance/takeover';
import { GST_STATE_CODES } from '@/lib/admin/gstin';
import { buildRefIndex, orderRefKeys, type SmOrder } from '@/lib/finance/salesOrderMatch';
import { sameParty } from '@/lib/stores/tallyIncoming';
import { DN_AUTO_LABEL, DN_RULE_LABEL, matchDeliveryNote, type DnDispatch, type DnInvoice, type DnMatch, type DnNote, type DnOrder } from '@/lib/dispatch/dnOrderMatch';
import { unbilledSettings } from './unbilled';

// Tally delivery notes -> app orders (Puja 06-12-2026, fix list 9). Links live in tl_order_links (tl_table
// 'tl_delivery_note', one row per note line); "no order" (sample, replacement, own use …) is a Fix record of list
// DNO_LIST. Rules: src/lib/dispatch/dnOrderMatch.ts. A linked note is never re-matched; a Tally ref is never overridden.
// Runs in the scheduler job unbilled-dispatch and from the page (/accounts/dn-orders).

export const DNO_LIST = 'dnorder';
export const DNO_HREF = '/accounts/dn-orders';
const sql = Prisma.sql;
const TL = 'tl_delivery_note';
const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const safe = <T,>(p: Promise<T>, fb: T) => p.catch((e) => { console.error('[dn orders]', e); return fb; });

export interface DnoRow extends DnNote {
  lineIds: string[];
  state: 'LINKED' | 'AUTO' | 'NO_ORDER' | 'PENDING';
  orderId: number | null;
  linkedBy: string | null;
  noOrderReason: string | null;
  /** App dispatch of the same party / date found (kg shown when it differs). */
  inApp: boolean;
  match: DnMatch | null;
}
export interface DnoOrder { id: number; po: string; client: string; poDate: string | null; state: string | null; closed: boolean }
export interface DnoData {
  rows: DnoRow[];
  orders: Map<number, DnoOrder>;
  settings: { dupDays: number; invoiceDays: number; tolPct: number };
  loaded: boolean;
}

export async function loadDnoData(): Promise<DnoData> {
  const us = await unbilledSettings();
  const settings = { dupDays: us.dupDays, invoiceDays: us.invoiceDays, tolPct: us.tolPct };
  const [notes, links, fixes, orders, lgOrders, aliases, lines, poLines, disp, sales, saleLinks, gst] = await Promise.all([
    safe(
      prisma.$queryRaw<{ id: bigint; guid: string; no: string | null; d: Date; party: string | null; order_ref: string | null; vehicle: string | null; item: string | null; qty: number | null; uom: string | null; wkg: number | null }[]>(sql`
        SELECT id, guid, voucher_no AS no, voucher_date AS d, party_name AS party, order_ref, vehicle_no AS vehicle, item_name AS item, qty::float AS qty, uom, weight_kg::float AS wkg
        FROM tl_delivery_note ORDER BY voucher_date, id`),
      [],
    ),
    prisma.tlOrderLink.findMany({ where: { tlTable: TL } }),
    prisma.fixRecord.findMany({ where: { listKey: DNO_LIST }, orderBy: [{ fixedAt: 'asc' }, { id: 'asc' }] }).catch(() => []),
    prisma.order.findMany({ where: { orderType: { not: 'REWORK' } }, select: { id: true, poNumber: true, poDate: true, client: true, state: true, cancelStatus: true, docket: { select: { partyName: true } } } }),
    safe(prisma.$queryRaw<{ order_id: number | null; po_no: string | null; tally_so_no: string | null; po_spellings: string | null; client: string | null }[]>(sql`SELECT order_id, po_no, tally_so_no, po_spellings, client FROM lg_order`), []),
    safe(prisma.$queryRaw<{ alias_key: string; order_id: number }[]>(sql`SELECT alias_key, order_id FROM order_ref_aliases`), []),
    prisma.orderLine.findMany({ select: { orderId: true, itemName: true, ourItemName: true } }).catch(() => []),
    prisma.orderPoLine.findMany({ select: { orderId: true, description: true } }).catch(() => []),
    prisma.dispatch.findMany({ select: { id: true, orderId: true, dispatchDate: true, wtKg: true, vehicleNo: true, order: { select: { client: true, docket: { select: { partyName: true } } } } } }).catch(() => []),
    prisma.tlSales.findMany({ select: { id: true, guid: true, voucherNo: true, voucherDate: true, voucherType: true, partyName: true, qty: true, uom: true } }).catch(() => []),
    prisma.tlOrderLink.findMany({ where: { tlTable: 'tl_sales' }, select: { tlRowId: true, orderId: true } }),
    // State of each Tally party from the GSTIN on its sales.
    safe(prisma.$queryRaw<{ party: string; gstin: string | null; n: number }[]>(sql`
      SELECT upper(trim(party_name)) AS party, party_gstin AS gstin, count(*)::int AS n FROM tl_sales WHERE party_name IS NOT NULL AND party_gstin IS NOT NULL GROUP BY 1, 2`), []),
  ]);

  // Orders + refs (as the sales map), items, balances.
  const lgBy = new Map<number, typeof lgOrders>();
  for (const l of lgOrders) if (l.order_id) lgBy.set(l.order_id, [...(lgBy.get(l.order_id) ?? []), l]);
  const smOrders: SmOrder[] = orders.map((o) => ({ id: o.id, po: o.poNumber, refs: (lgBy.get(o.id) ?? []).flatMap((l) => [l.po_no, l.tally_so_no, ...String(l.po_spellings ?? '').split(/[|;\n]+/)]).filter((x): x is string => !!x && !!x.trim()), parties: [], items: [], open: !o.cancelStatus, state: o.state }));
  const idx = buildRefIndex(smOrders, aliases.map((a) => ({ key: a.alias_key, orderId: Number(a.order_id) })));
  const ordersOfRef = (ref: string): number[] => {
    const out = new Set<number>();
    for (const k of orderRefKeys(ref)) {
      const a = idx.alias.get(k);
      if (a) out.add(a);
      for (const id of idx.refs.get(k) ?? []) out.add(id);
    }
    return [...out];
  };
  const itemsBy = new Map<number, string[]>();
  for (const l of lines) itemsBy.set(l.orderId, [...(itemsBy.get(l.orderId) ?? []), ...[l.itemName, l.ourItemName].filter((x): x is string => !!x)]);
  for (const l of poLines) if (l.description) itemsBy.set(l.orderId, [...(itemsBy.get(l.orderId) ?? []), l.description]);
  const { orderBalances } = await import('@/modules/finance/server/salesOrderMap');
  const bal = await orderBalances().catch(() => new Map<number, number>());
  const dnOrders: DnOrder[] = orders.map((o) => ({
    id: o.id,
    po: o.poNumber,
    parties: [o.client, o.docket?.partyName, ...(lgBy.get(o.id) ?? []).map((l) => l.client)].filter((x): x is string => !!x),
    state: o.state ?? null,
    poDate: ymd(o.poDate),
    open: !o.cancelStatus,
    items: itemsBy.get(o.id) ?? [],
    balanceKg: bal.has(o.id) ? bal.get(o.id)! : null,
  }));
  const orderMap = new Map<number, DnoOrder>(orders.map((o) => [o.id, { id: o.id, po: o.poNumber, client: o.docket?.partyName ?? o.client ?? '', poDate: ymd(o.poDate), state: o.state ?? null, closed: !!o.cancelStatus && o.cancelStatus !== 'SUPPLY_HISTORY' }]));

  // App dispatches and Tally sales invoices (kg, order from the sales map).
  const dispatches: DnDispatch[] = disp.filter((x) => x.wtKg && Number(x.wtKg) > 0).map((x) => ({ id: `D${x.id}`, orderId: x.orderId, date: ymd(x.dispatchDate)!, party: x.order.docket?.partyName ?? x.order.client ?? null, kg: Number(x.wtKg), vehicle: x.vehicleNo }));
  const saleOrder = new Map<string, number>();
  for (const l of saleLinks) saleOrder.set(String(l.tlRowId), l.orderId);
  const invBy = new Map<string, DnInvoice>();
  for (const s of sales) {
    if (/credit/i.test(s.voucherType ?? '')) continue;
    const i = invBy.get(s.guid) ?? { id: s.guid, no: s.voucherNo, date: ymd(s.voucherDate)!, party: s.partyName, kg: 0, orderIds: [] };
    i.kg += kgOfQty(s.qty == null ? null : Number(s.qty), s.uom) ?? 0;
    const oid = saleOrder.get(String(s.id));
    if (oid && !i.orderIds.includes(oid)) i.orderIds.push(oid);
    invBy.set(s.guid, i);
  }
  const invoices = [...invBy.values()].filter((i) => i.kg > 0);

  // Party state: most common GSTIN state of the party's Tally sales.
  const stateOf = new Map<string, { state: string; n: number }>();
  for (const g of gst) {
    const st = GST_STATE_CODES[String(g.gstin ?? '').trim().slice(0, 2)];
    if (!st) continue;
    const cur = stateOf.get(g.party);
    if (!cur || g.n > cur.n) stateOf.set(g.party, { state: st, n: g.n });
  }

  // Notes (one row per Tally voucher).
  const byGuid = new Map<string, DnoRow>();
  for (const l of notes) {
    const r = byGuid.get(l.guid) ?? { key: l.guid, no: l.no, date: ymd(l.d)!, party: l.party, partyState: l.party ? (stateOf.get(l.party.trim().toUpperCase())?.state ?? null) : null, orderRef: null, kg: null, items: [], vehicle: null, lineIds: [], state: 'PENDING' as const, orderId: null, linkedBy: null, noOrderReason: null, inApp: false, match: null };
    r.lineIds.push(String(l.id));
    r.orderRef ??= l.order_ref?.trim() || null;
    r.vehicle ??= l.vehicle?.trim() || null;
    if (l.item && !r.items.includes(l.item)) r.items.push(l.item);
    const kg = l.wkg ?? kgOfQty(l.qty, l.uom);
    if (kg != null) r.kg = (r.kg ?? 0) + kg;
    byGuid.set(l.guid, r);
  }
  const linkBy = new Map<string, { orderId: number; by: string | null }>();
  for (const l of links) linkBy.set(String(l.tlRowId), { orderId: l.orderId, by: l.linkedByName });
  const noOrder = new Map<string, string | null>();
  for (const f of fixes) {
    if (f.status === 'UNDONE' || f.status === 'REJECTED') noOrder.delete(f.rowKey);
    else if (f.action === 'NOT_APPLICABLE') noOrder.set(f.rowKey, f.reason);
    else noOrder.delete(f.rowKey);
  }
  const opts = { ordersOfRef, sameParty: (a: string | null, b: string | null) => sameParty(a, b), ...settings };
  const rows: DnoRow[] = [];
  for (const r of byGuid.values()) {
    const l = r.lineIds.map((id) => linkBy.get(id)).find(Boolean);
    r.inApp = dispatches.some((d) => sameParty(d.party, r.party) && Math.abs(Date.parse(d.date) - Date.parse(r.date)) <= settings.dupDays * 86_400_000);
    if (l) {
      r.orderId = l.orderId;
      r.linkedBy = l.by;
      r.state = String(l.by ?? '').startsWith('Auto') ? 'AUTO' : 'LINKED';
    } else if (noOrder.has(r.key)) {
      r.state = 'NO_ORDER';
      r.noOrderReason = noOrder.get(r.key) ?? null;
    }
    // Rules also for linked rows (the kg difference with the app dispatch stays visible).
    r.match = matchDeliveryNote(r, dnOrders, dispatches, invoices, opts);
    rows.push(r);
  }
  rows.sort((a, b) => b.date.localeCompare(a.date));
  return { rows, orders: orderMap, settings, loaded: notes.length > 0 };
}

async function writeLinks(row: DnoRow, orderId: number, by: string, user: AuthUser) {
  await prisma.$transaction(async (tx) => {
    for (const id of row.lineIds)
      await tx.$executeRaw`INSERT INTO tl_order_links (tl_table, tl_row_id, order_id, share, linked_by_name) VALUES (${TL}, ${BigInt(id)}, ${orderId}, 1, ${by.slice(0, 200)}) ON CONFLICT (tl_table, tl_row_id, order_id) DO NOTHING`;
    await tx.editLog.create({ data: { tableName: TL, recordId: Number(row.lineIds[0]), fieldName: 'order link', oldValue: null, newValue: `${row.party ?? '?'} delivery note ${row.no ?? row.key} -> order #${orderId} (${by})${row.match?.kgDiff ? ` · kg differs: app ${row.match.kgDiff.appKg} vs Tally ${Math.round(row.kg ?? 0)}` : ''}`.slice(0, 4000), userId: user.id || null, userName: user.name } });
  });
}

/** Links every note with exactly one order by the rules (a linked / no-order note is never matched again). */
export async function runDnOrderAutoLink(user: AuthUser): Promise<{ linked: number; byRule: Record<string, number>; unclear: number; none: number; kgDiff: number }> {
  const d = await loadDnoData();
  const { saveFix } = await import('@/modules/fix/server/records');
  const byRule: Record<string, number> = {};
  let linked = 0;
  for (const r of d.rows) {
    const m = r.match;
    if (r.state !== 'PENDING' || m?.state !== 'LINK' || !m.orderId || !m.rule || !d.orders.has(m.orderId)) continue;
    await writeLinks(r, m.orderId, DN_AUTO_LABEL(m.rule), user);
    await saveFix({ listKey: DNO_LIST, rowKey: r.key, action: 'LINK', ruleOk: true, ruleNote: m.why.slice(0, 300), targetRef: String(m.orderId), targetLabel: `PO ${d.orders.get(m.orderId)!.po}`, owner: 'Accounts + Dispatch' }, { ...user, name: `${DN_AUTO_LABEL(m.rule)} (${user.name})` });
    byRule[DN_RULE_LABEL[m.rule]] = (byRule[DN_RULE_LABEL[m.rule]] ?? 0) + 1;
    linked++;
  }
  const pend = d.rows.filter((r) => r.state === 'PENDING' && r.match?.state !== 'LINK');
  return { linked, byRule, unclear: pend.filter((r) => r.match?.state === 'UNCLEAR').length, none: pend.filter((r) => r.match?.state === 'NONE').length, kgDiff: d.rows.filter((r) => r.match?.kgDiff).length };
}

export async function dnoRow(key: string): Promise<{ d: DnoData; r: DnoRow | null }> {
  const d = await loadDnoData();
  return { d, r: d.rows.find((x) => x.key === key) ?? null };
}

/** Manual link (Fix screen). A note whose Tally ref names an app order keeps that order (never overridden). */
export async function linkDn(key: string, orderId: number, user: AuthUser): Promise<DnoRow> {
  const { d, r } = await dnoRow(key);
  if (!r) throw new UserError('This delivery note is no longer in the list.');
  if (!d.orders.has(orderId)) throw new UserError('Choose the app order.');
  if (r.match?.rule === 'REF' && r.match.candidates.length && !r.match.candidates.some((c) => c.orderId === orderId)) throw new UserError(`The Tally order ref "${r.orderRef}" names another order – it is never overridden.`);
  await unlinkDn(key, user, r);
  await writeLinks(r, orderId, user.name, user);
  return r;
}

export async function unlinkDn(key: string, user: AuthUser, row?: DnoRow | null): Promise<void> {
  const r = row ?? (await dnoRow(key)).r;
  if (!r) return;
  const n = await prisma.tlOrderLink.deleteMany({ where: { tlTable: TL, tlRowId: { in: r.lineIds.map((x) => BigInt(x)) } } });
  if (n.count) await prisma.editLog.create({ data: { tableName: TL, recordId: Number(r.lineIds[0]), fieldName: 'order link', oldValue: `order #${r.orderId}`, newValue: 'removed', userId: user.id || null, userName: user.name } });
}

export function dnoCounts(rows: DnoRow[]) {
  const of = (s: DnoRow['state']) => rows.filter((r) => r.state === s).length;
  return {
    notes: rows.length,
    notInApp: rows.filter((r) => !r.inApp).length,
    kgDiff: rows.filter((r) => r.match?.kgDiff).length,
    linked: of('LINKED'),
    auto: of('AUTO'),
    noOrder: of('NO_ORDER'),
    pending: of('PENDING'),
    ready: rows.filter((r) => r.state === 'PENDING' && r.match?.state === 'LINK').length,
  };
}
export const dnoFixHref = (key: string) => `/fix?list=${DNO_LIST}&k=${encodeURIComponent(key)}&back=${encodeURIComponent(DNO_HREF)}`;
