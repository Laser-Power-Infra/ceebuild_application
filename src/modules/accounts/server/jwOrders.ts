import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { normRef } from '@/lib/finance/profit';
import { kgOfQty } from '@/lib/finance/takeover';
import { buildRefIndex, orderRefKeys, type SmOrder } from '@/lib/finance/salesOrderMatch';
import { sameParty } from '@/lib/stores/tallyIncoming';
import { billChallanRefs } from '@/lib/accounts/jwLegacyMatch';
import { JW_AUTO_LABEL, JW_RULE_LABEL, costPerOrder, gainBand, matchJwBill, perGalvaniser, type JwBill, type JwLinkedBill, type JwMatch, type JwOrderMove, type JwSale } from '@/lib/accounts/jwOrderMatch';
import { accSettings, dec, sNum, ymd } from './common';
import { partyIdForTally } from './partyMap';

// Job-work / galvanising bills (Tally T06) -> app orders (Puja 06-12-2026). Links live in tl_order_links
// (tl_table 'tl_jobwork', one row per bill line); "no order" (repairs, trials, own use) is a Fix record of list
// JWO_LIST. Rules: src/lib/accounts/jwOrderMatch.ts. A linked bill is never re-matched; a Tally ref is never overridden.

export const JWO_LIST = 'jworder';
const sql = Prisma.sql;
const TL = 'tl_jobwork';
const safe = <T,>(p: Promise<T>, fb: T) => p.catch((e) => { console.error('[jw orders]', e); return fb; });

export interface JwoRow {
  key: string;
  party: string;
  partyId: number | null;
  billNo: string;
  date: string;
  lineIds: string[];
  refs: string[];
  orderRef: string | null;
  kg: number | null;
  amount: number;
  process: string;
  galv: boolean;
  state: 'LINKED' | 'AUTO' | 'NO_ORDER' | 'PENDING';
  orderId: number | null;
  linkedBy: string | null;
  noOrderReason: string | null;
  match: JwMatch | null;
}

export interface JwoOrder { id: number; po: string; client: string; poDate: string | null; closed: boolean }

export interface JwoData {
  rows: JwoRow[];
  orders: Map<number, JwoOrder>;
  moves: JwOrderMove[];
  settings: { salesDays: number; windowDays: number; kgTolPct: number };
  notLoaded: string[];
}

export async function loadJwoData(): Promise<JwoData> {
  const s = await accSettings();
  const settings = { salesDays: sNum(s, 'JW_ORDER_SALES_DAYS', 30) ?? 30, windowDays: sNum(s, 'JW_LEGACY_WINDOW_DAYS', 60) ?? 60, kgTolPct: sNum(s, 'JW_ORDER_KG_TOL_PCT', 5) ?? 5 };
  const [bills, links, noOrders, orders, lgOrders, aliases, galv, gate, tjm, tdn, sales, saleLinks] = await Promise.all([
    prisma.tlJobwork.findMany({ orderBy: [{ voucherDate: 'asc' }, { id: 'asc' }] }),
    prisma.tlOrderLink.findMany({ where: { tlTable: TL } }),
    prisma.fixRecord.findMany({ where: { listKey: JWO_LIST }, orderBy: [{ fixedAt: 'asc' }, { id: 'asc' }] }).catch(() => []),
    prisma.order.findMany({ select: { id: true, poNumber: true, poDate: true, client: true, cancelStatus: true, docket: { select: { partyName: true } } } }),
    safe(prisma.$queryRaw<{ id: number; order_id: number | null; po_no: string | null; tally_so_no: string | null; po_spellings: string | null }[]>(sql`SELECT id::int, order_id, po_no, tally_so_no, po_spellings FROM lg_order`), []),
    safe(prisma.$queryRaw<{ alias_key: string; order_id: number }[]>(sql`SELECT alias_key, order_id FROM order_ref_aliases`), []),
    safe(prisma.$queryRaw<{ id: number; order_id: number; challan_no: string; direction: string; challan_date: Date; black: number | null; galv: number | null; vendor_id: number | null }[]>(sql`
      SELECT id, order_id, challan_no, direction, challan_date, black_wt_kg::float AS black, galv_wt_kg::float AS galv, vendor_id FROM galv_challans`), []),
    safe(prisma.$queryRaw<{ lg_row_id: number; move_date: Date | null; challan_no: string | null; party_id: number | null; party_raw: string | null; move_type: string; kg: number | null; lg_order_ids: string | null }[]>(sql`
      SELECT lg_row_id::int AS lg_row_id, move_date, challan_no, party_id, party_raw, move_type, kg::float AS kg, lg_order_ids FROM lg_s6_movement
      WHERE move_type IN ('GI_OUT', 'GI_IN', 'JOB_OUT', 'JOB_IN')`), []),
    safe(prisma.$queryRaw<{ guid: string; line_no: number; voucher_date: Date; direction: string | null; party_name: string | null; challan_no: string | null; voucher_no: string | null; order_ref: string | null; kg: number | null }[]>(sql`
      SELECT guid, line_no, voucher_date, direction, party_name, challan_no, voucher_no, order_ref,
        coalesce(weight_kg, CASE WHEN upper(coalesce(uom, '')) LIKE 'KG%' THEN qty WHEN upper(coalesce(uom, '')) IN ('MT', 'TON', 'TONNE') THEN qty * 1000 END)::float AS kg
      FROM tl_jobwork_movement`), []),
    safe(prisma.$queryRaw<{ guid: string; line_no: number; voucher_date: Date; party_name: string | null; voucher_no: string | null; order_ref: string | null; kg: number | null }[]>(sql`
      SELECT guid, line_no, voucher_date, party_name, voucher_no, order_ref,
        coalesce(weight_kg, CASE WHEN upper(coalesce(uom, '')) LIKE 'KG%' THEN qty WHEN upper(coalesce(uom, '')) IN ('MT', 'TON', 'TONNE') THEN qty * 1000 END)::float AS kg
      FROM tl_delivery_note`), []),
    prisma.tlSales.findMany({ select: { id: true, guid: true, voucherDate: true, itemName: true, qty: true, uom: true, voucherType: true, orderRef: true } }).catch(() => []),
    prisma.tlOrderLink.findMany({ where: { tlTable: 'tl_sales' } }),
  ]);

  // Orders + refs (PO no., legacy PO / Tally SO / spellings, saved aliases).
  const lgBy = new Map<number, typeof lgOrders>();
  const lgToOrder = new Map<number, number>();
  for (const l of lgOrders) if (l.order_id) {
    lgBy.set(l.order_id, [...(lgBy.get(l.order_id) ?? []), l]);
    lgToOrder.set(Number(l.id), l.order_id);
  }
  const smOrders: SmOrder[] = orders.map((o) => ({ id: o.id, po: o.poNumber, refs: (lgBy.get(o.id) ?? []).flatMap((l) => [l.po_no, l.tally_so_no, ...String(l.po_spellings ?? '').split(/[|;\n]+/)]).filter((x): x is string => !!x && !!x.trim()), parties: [o.client, o.docket?.partyName].filter((x): x is string => !!x), items: [], open: !o.cancelStatus, state: null }));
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
  const orderMap = new Map<number, JwoOrder>(orders.map((o) => [o.id, { id: o.id, po: o.poNumber, client: o.docket?.partyName ?? o.client ?? '', poDate: ymd(o.poDate), closed: !!o.cancelStatus && o.cancelStatus !== 'SUPPLY_HISTORY' }]));

  // Movements with their orders.
  const parties = await prisma.partyMaster.findMany({ select: { id: true, name: true } });
  const pname = new Map(parties.map((p) => [p.id, p.name]));
  const moves: JwOrderMove[] = [];
  for (const g of galv) {
    const out = g.direction === 'OUT';
    const kg = out ? (g.black ?? g.galv) : (g.galv ?? g.black);
    if (kg) moves.push({ id: `APP:G${g.id}`, source: 'App', dir: out ? 'OUT' : 'IN', date: ymd(g.challan_date)!, partyId: g.vendor_id, party: g.vendor_id ? (pname.get(g.vendor_id) ?? null) : null, challanNo: g.challan_no, kg, orderIds: [g.order_id] });
  }
  for (const r of gate) {
    if (!r.kg || !r.move_date) continue;
    const ids = [...new Set(String(r.lg_order_ids ?? '').split(/[^0-9]+/).filter(Boolean).map((x) => lgToOrder.get(Number(x))).filter((x): x is number => !!x))];
    moves.push({ id: `GATE:${r.lg_row_id}`, source: 'Gate sheet', dir: r.move_type.endsWith('_OUT') ? 'OUT' : 'IN', date: ymd(r.move_date)!, partyId: r.party_id, party: r.party_id ? (pname.get(r.party_id) ?? r.party_raw) : r.party_raw, challanNo: r.challan_no, kg: r.kg, orderIds: ids });
  }
  for (const t of tjm) if (t.kg) moves.push({ id: `TALLY:M:${t.guid}:${t.line_no}`, source: 'Tally', dir: /^IN/i.test(t.direction ?? '') ? 'IN' : 'OUT', date: ymd(t.voucher_date)!, partyId: null, party: t.party_name, challanNo: t.challan_no ?? t.voucher_no, kg: t.kg, orderIds: t.order_ref ? ordersOfRef(t.order_ref) : [] });
  for (const t of tdn) if (t.kg) moves.push({ id: `TALLY:D:${t.guid}:${t.line_no}`, source: 'Tally', dir: 'OUT', date: ymd(t.voucher_date)!, partyId: null, party: t.party_name, challanNo: t.voucher_no, kg: t.kg, orderIds: t.order_ref ? ordersOfRef(t.order_ref) : [] });

  // Tally sales linked to orders (kg, items).
  const saleById = new Map(sales.map((x) => [String(x.id), x]));
  const jwSales: JwSale[] = [];
  const lastSale = new Map<number, string>();
  const addSale = (x: (typeof sales)[number], orderId: number, share: number) => {
    if (/credit/i.test(x.voucherType ?? '')) return;
    const kg = kgOfQty(x.qty == null ? null : Number(x.qty), x.uom);
    const date = ymd(x.voucherDate)!;
    if (date > (lastSale.get(orderId) ?? '')) lastSale.set(orderId, date);
    if (kg) jwSales.push({ orderId, date, kg: kg * share, items: x.itemName ? [x.itemName] : [] });
  };
  const linkedSale = new Set<string>();
  for (const l of saleLinks) {
    const x = saleById.get(String(l.tlRowId));
    if (!x) continue;
    linkedSale.add(String(l.tlRowId));
    addSale(x, l.orderId, Number(l.share ?? 1));
  }
  // Sales not on the sales map yet: their own Tally order ref, when it names exactly one order (fix list 8).
  for (const x of sales) {
    if (linkedSale.has(String(x.id)) || !x.orderRef) continue;
    const ids = ordersOfRef(x.orderRef);
    if (ids.length === 1) addSale(x, ids[0], 1);
  }
  const runningAt = (orderId: number, date: string) => {
    const o = orderMap.get(orderId);
    if (!o || o.closed) return false;
    if (o.poDate && o.poDate > date) return false;
    const last = lastSale.get(orderId);
    return !last || Date.parse(last) >= Date.parse(date) - settings.windowDays * 86_400_000;
  };

  // Bills (party + bill no., as the job-work bill check groups them).
  const groups = new Map<string, JwoRow & { gstin: string | null; challans: Set<string>; narrs: Set<string>; hasKg: boolean }>();
  for (const b of bills) {
    const billNo = b.supplierInvoiceNo ?? b.voucherNo ?? b.guid;
    const key = `${String(b.partyName ?? '').toUpperCase().trim()}|${normRef(billNo)}`;
    const g = groups.get(key) ?? { key, party: b.partyName ?? '–', partyId: null, gstin: b.partyGstin ?? null, billNo, date: ymd(b.voucherDate)!, lineIds: [], refs: [], challans: new Set<string>(), narrs: new Set<string>(), orderRef: null, kg: null, hasKg: false, amount: 0, process: '', galv: false, state: 'PENDING' as const, orderId: null, linkedBy: null, noOrderReason: null, match: null };
    g.lineIds.push(String(b.id));
    if (b.challanNo) g.challans.add(b.challanNo);
    if (b.narration) g.narrs.add(b.narration);
    g.orderRef ??= b.orderRef?.trim() || null;
    const kg = dec(b.qtyKg);
    if (kg !== null) {
      g.kg = (g.kg ?? 0) + kg;
      g.hasKg = true;
    }
    g.amount += dec(b.amount) ?? 0;
    g.process = g.process || String(b.process ?? b.itemName ?? '');
    groups.set(key, g);
  }
  const linkBy = new Map<string, { orderId: number; by: string | null }>();
  for (const l of links) linkBy.set(String(l.tlRowId), { orderId: l.orderId, by: l.linkedByName });
  const noOrder = new Map<string, string | null>();
  for (const r of noOrders) {
    if (r.status === 'UNDONE' || r.status === 'REJECTED') noOrder.delete(r.rowKey);
    else if (r.action === 'NOT_APPLICABLE') noOrder.set(r.rowKey, r.reason);
    else noOrder.delete(r.rowKey);
  }
  const rows: JwoRow[] = [];
  const pidCache = new Map<string, Promise<number | null>>();
  for (const g of groups.values()) {
    const { refs } = billChallanRefs([...g.challans], [...g.narrs]);
    g.refs = refs;
    g.galv = /galv|zinc|hdg|hot\s*dip/i.test(`${g.process} ${g.party}`);
    const pk = `${g.party.toUpperCase().trim()}|${g.gstin ?? ''}`;
    if (!pidCache.has(pk)) pidCache.set(pk, partyIdForTally(g.party, g.gstin).catch(() => null));
    g.partyId = await pidCache.get(pk)!;
    const l = g.lineIds.map((id) => linkBy.get(id)).find(Boolean);
    if (l) {
      g.orderId = l.orderId;
      g.linkedBy = l.by;
      g.state = String(l.by ?? '').startsWith('Auto') ? 'AUTO' : 'LINKED';
    } else if (noOrder.has(g.key)) {
      g.state = 'NO_ORDER';
      g.noOrderReason = noOrder.get(g.key) ?? null;
    } else {
      const bill: JwBill = { key: g.key, party: g.party, partyId: g.partyId, date: g.date, refs, orderRef: g.orderRef, kg: g.hasKg ? g.kg : null, items: [g.process].filter(Boolean) };
      const pid = g.partyId;
      g.match = matchJwBill(bill, moves, jwSales, { ordersOfRef, partyOk: (m) => (pid && m.partyId ? m.partyId === pid : sameParty(m.party, g.party)), salesDays: settings.salesDays, windowDays: settings.windowDays, kgTolPct: settings.kgTolPct, runningAt });
    }
    const { gstin: _g, challans: _c, hasKg: _h, ...row } = g;
    rows.push(row);
  }
  rows.sort((a, b) => b.date.localeCompare(a.date));
  const notLoaded: string[] = [];
  if (!gate.length) notLoaded.push('AD Report gate sheet');
  if (!tjm.length && !tdn.length) notLoaded.push('Tally job-work movements / delivery notes');
  notLoaded.push('Server 242 job-work challans', 'challan nos. in mails');
  return { rows, orders: orderMap, moves, settings, notLoaded };
}

async function writeLinks(row: JwoRow, orderId: number, by: string, user: AuthUser) {
  await prisma.$transaction(async (tx) => {
    for (const id of row.lineIds) {
      await tx.$executeRaw`INSERT INTO tl_order_links (tl_table, tl_row_id, order_id, share, linked_by_name) VALUES (${TL}, ${BigInt(id)}, ${orderId}, 1, ${by}) ON CONFLICT (tl_table, tl_row_id, order_id) DO NOTHING`;
    }
    await tx.editLog.create({ data: { tableName: TL, recordId: Number(row.lineIds[0]), fieldName: 'order link', oldValue: null, newValue: `${row.party} bill ${row.billNo} -> order #${orderId} (${by})`.slice(0, 4000), userId: user.id || null, userName: user.name } });
  });
}

/** Links every bill that has exactly one order by the rules (never a linked / no-order bill again). */
export async function runJwOrderAutoLink(user: AuthUser): Promise<{ linked: number; byRule: Record<string, number>; unclear: number; none: number; refNotInApp: number }> {
  const d = await loadJwoData();
  const byRule: Record<string, number> = {};
  let linked = 0;
  for (const r of d.rows) {
    if (r.state !== 'PENDING' || r.match?.state !== 'LINK' || !r.match.orderId || !r.match.rule) continue;
    await writeLinks(r, r.match.orderId, JW_AUTO_LABEL(r.match.rule), user);
    byRule[JW_RULE_LABEL[r.match.rule]] = (byRule[JW_RULE_LABEL[r.match.rule]] ?? 0) + 1;
    linked++;
  }
  const pend = d.rows.filter((r) => r.state === 'PENDING' && r.match?.state !== 'LINK');
  return { linked, byRule, unclear: pend.filter((r) => r.match?.state === 'UNCLEAR').length, none: pend.filter((r) => r.match?.state === 'NONE').length, refNotInApp: pend.filter((r) => r.match?.refNotInApp).length };
}

export async function jwoRow(key: string): Promise<{ d: JwoData; r: JwoRow | null }> {
  const d = await loadJwoData();
  return { d, r: d.rows.find((x) => x.key === key) ?? null };
}

/** Manual link (Fix screen). A bill whose Tally ref names an app order keeps that order (never overridden). */
export async function linkJwBill(key: string, orderId: number, user: AuthUser): Promise<JwoRow> {
  const { d, r } = await jwoRow(key);
  if (!r) throw new UserError('This bill is no longer in the list.');
  if (!d.orders.has(orderId)) throw new UserError('Choose the app order.');
  if (r.match?.rule === 'REF' && r.match.candidates.length && !r.match.candidates.some((c) => c.orderId === orderId)) throw new UserError(`The Tally order ref "${r.orderRef}" names another order – it is never overridden.`);
  await unlinkJwBill(key, user, r);
  await writeLinks(r, orderId, user.name, user);
  return r;
}

export async function unlinkJwBill(key: string, user: AuthUser, row?: JwoRow | null): Promise<void> {
  const r = row ?? (await jwoRow(key)).r;
  if (!r) return;
  const n = await prisma.tlOrderLink.deleteMany({ where: { tlTable: TL, tlRowId: { in: r.lineIds.map((x) => BigInt(x)) } } });
  if (n.count) await prisma.editLog.create({ data: { tableName: TL, recordId: Number(r.lineIds[0]), fieldName: 'order link', oldValue: `order #${r.orderId}`, newValue: 'removed', userId: user.id || null, userName: user.name } });
}

// ------------------------------------------------------------------ back-mapping figures

export async function jwOrderFigures(d?: JwoData) {
  const data = d ?? (await loadJwoData());
  const linked: (JwLinkedBill & { galv: boolean })[] = [];
  for (const r of data.rows) {
    if (!r.orderId || (r.state !== 'LINKED' && r.state !== 'AUTO')) continue;
    // Black kg sent for this order to this party in the window before the bill (OUT movements).
    const d0 = Date.parse(r.date);
    const black = data.moves
      .filter((m) => m.dir === 'OUT' && m.orderIds.includes(r.orderId!) && (r.partyId && m.partyId ? m.partyId === r.partyId : sameParty(m.party, r.party)) && Date.parse(m.date) <= d0 && Date.parse(m.date) >= d0 - data.settings.windowDays * 86_400_000)
      .reduce((t, m) => t + m.kg / m.orderIds.length, 0);
    linked.push({ party: r.party, orderId: r.orderId, date: r.date, amount: r.amount, kg: r.kg, blackKg: black > 0 ? black : null, galv: r.galv });
  }
  const galv = linked.filter((b) => b.galv);
  const per = perGalvaniser(galv);
  const bands = new Map<string, ReturnType<typeof gainBand>>();
  for (const p of per) {
    const gains = galv.filter((b) => b.party.toUpperCase().trim() === p.party.toUpperCase().trim() && b.kg && b.blackKg).map((b) => ((b.kg! - b.blackKg!) / b.blackKg!) * 100);
    bands.set(p.party, gainBand(gains));
  }
  // Rate contract (Satya's GI master / vendor rate contracts) of each galvaniser on today's date.
  const { rateContractOn } = await import('@/modules/vendor/server/master');
  const today = new Date().toISOString().slice(0, 10);
  const contracts = new Map<string, number | null>();
  for (const p of per) {
    const pid = data.rows.find((r) => r.party === p.party)?.partyId ?? null;
    const c = pid ? await rateContractOn(prisma, pid, today).catch(() => null) : null;
    contracts.set(p.party, c ? c.rate.toNumber() : null);
  }
  return {
    perOrder: costPerOrder(linked).map((x) => ({ ...x, order: data.orders.get(x.orderId) ?? null })),
    perGalvaniser: per.map((p) => ({ ...p, band: bands.get(p.party) ?? null, contractRsPerKg: contracts.get(p.party) ?? null })),
  };
}

export function jwoCounts(rows: JwoRow[]) {
  return {
    bills: rows.length,
    linked: rows.filter((r) => r.state === 'LINKED').length,
    auto: rows.filter((r) => r.state === 'AUTO').length,
    noOrder: rows.filter((r) => r.state === 'NO_ORDER').length,
    pending: rows.filter((r) => r.state === 'PENDING').length,
    ready: rows.filter((r) => r.state === 'PENDING' && r.match?.state === 'LINK').length,
  };
}
export const jwoFixHref = (key: string) => `/fix?list=${JWO_LIST}&k=${encodeURIComponent(key)}&back=${encodeURIComponent('/accounts/jw-orders')}`;
