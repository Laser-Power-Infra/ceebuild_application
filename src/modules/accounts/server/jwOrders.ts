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
import { JW_AUTO_LABEL, JW_RULE_LABEL, costPerOrder, jwAiAgree, type JwAiRead, gainBand, matchJwBill, perGalvaniser, type JwBill, type JwCandidate, type JwLinkedBill, type JwMatch, type JwOrderMove, type JwRule, type JwSale } from '@/lib/accounts/jwOrderMatch';
import { assignDockets, billKey, receiptOf, receiptsByBill, type InwardRow, type MoveDocket, type Receipt } from '@/lib/accounts/movementMap';
import { parseLegacyDate } from '@/lib/legacy/history';
import { legacyAmount } from '@/lib/legacy/s6Map';
import { tradingTest } from '@/lib/orders/trading';
import { accSettings, dec, sNum, sText, ymd } from './common';
import { partyIdsForTally } from './partyMap';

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
  /** Orders of the saved links with their share (one truck, several orders). */
  parts: { orderId: number; share: number }[];
  noOrderReason: string | null;
  match: JwMatch | null;
  /** Guessed link (sales / running kg): what the stronger rules (Tally ref, challan) say now – Puja 23-12-2026. */
  stronger?: JwMatch | null;
  /** Guessed link: all the rules' candidates again (incl. sales / running), for the AI's double check. */
  full?: JwMatch | null;
  /** Real receipt from the AD Report (the Tally date is the booking date). */
  receipt: Receipt | null;
}

export interface JwoOrder { id: number; po: string; client: string; poDate: string | null; closed: boolean; trading: boolean }

export interface JwoData {
  rows: JwoRow[];
  orders: Map<number, JwoOrder>;
  moves: JwOrderMove[];
  settings: { salesDays: number; windowDays: number; kgTolPct: number };
  notLoaded: string[];
  dockets: MoveDocket[];
  /** Linked bills whose returned docket names other orders (old links to look at again; never changed by the app). */
  differs: { key: string; party: string; billNo: string; date: string; linked: number[]; movement: number[]; parts: { orderId: number; share: number }[]; docket: string }[];
  agree: number;
  /** Bills already linked to an order of a trading party (nothing of it may be charged there; removed only by a person). */
  onTrading: JwoRow[];
}

export async function loadJwoData(): Promise<JwoData> {
  const s = await accSettings();
  const settings = { salesDays: sNum(s, 'JW_ORDER_SALES_DAYS', 30) ?? 30, windowDays: sNum(s, 'JW_LEGACY_WINDOW_DAYS', 60) ?? 60, kgTolPct: sNum(s, 'JW_ORDER_KG_TOL_PCT', 5) ?? 5 };
  const [bills, links, noOrders, orders, lgOrders, aliases, galv, gate, tjm, tdn, sales, saleLinks] = await Promise.all([
    prisma.tlJobwork.findMany({ omit: { raw: true }, orderBy: [{ voucherDate: 'asc' }, { id: 'asc' }] }),
    prisma.tlOrderLink.findMany({ where: { tlTable: TL } }),
    prisma.fixRecord.findMany({ where: { listKey: JWO_LIST }, orderBy: [{ fixedAt: 'asc' }, { id: 'asc' }] }).catch(() => []),
    prisma.order.findMany({ select: { id: true, poNumber: true, poDate: true, client: true, endClient: true, project: true, cancelStatus: true, docket: { select: { partyName: true } } } }),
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
  const isTrading = tradingTest(sText(s, 'TRADING_PARTIES'));
  const trading = new Set(orders.filter((o) => isTrading(o.client, o.docket?.partyName, o.endClient, o.project)).map((o) => o.id));
  const ordersOfRef = (ref: string): number[] => {
    const out = new Set<number>();
    for (const k of orderRefKeys(ref)) {
      const a = idx.alias.get(k);
      if (a) out.add(a);
      for (const id of idx.refs.get(k) ?? []) out.add(id);
    }
    return [...out];
  };
  const orderMap = new Map<number, JwoOrder>(orders.map((o) => [o.id, { id: o.id, po: o.poNumber, client: o.docket?.partyName ?? o.client ?? '', poDate: ymd(o.poDate), closed: !!o.cancelStatus && o.cancelStatus !== 'SUPPLY_HISTORY', trading: trading.has(o.id) }]));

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

  // A trading party's order takes no job-work bill (Puja 17-12-2026, KGN): its movements and sales are no candidates.
  for (const m of moves) m.orderIds = m.orderIds.filter((id) => !trading.has(id));

  // Tally sales linked to orders (kg, items).
  const saleById = new Map(sales.map((x) => [String(x.id), x]));
  const jwSales: JwSale[] = [];
  const lastSale = new Map<number, string>();
  const addSale = (x: (typeof sales)[number], orderId: number, share: number) => {
    if (/credit/i.test(x.voucherType ?? '') || trading.has(orderId)) return;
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

  const [dockets, inward] = await Promise.all([movementDockets(ordersOfRef), inwardReceipts()]);
  for (const x of dockets) for (const id of [...x.orders.keys()]) if (trading.has(id)) x.orders.delete(id);

  // Bills (party + bill no., as the job-work bill check groups them).
  const groups = new Map<string, JwoRow & { gstin: string | null; challans: Set<string>; narrs: Set<string>; hasKg: boolean }>();
  for (const b of bills) {
    const billNo = b.supplierInvoiceNo ?? b.voucherNo ?? b.guid;
    const key = `${String(b.partyName ?? '').toUpperCase().trim()}|${normRef(billNo)}`;
    const g = groups.get(key) ?? { key, party: b.partyName ?? '–', partyId: null, gstin: b.partyGstin ?? null, billNo, date: ymd(b.voucherDate)!, lineIds: [], refs: [], challans: new Set<string>(), narrs: new Set<string>(), orderRef: null, kg: null, hasKg: false, amount: 0, process: '', galv: false, state: 'PENDING' as const, orderId: null, linkedBy: null, parts: [], noOrderReason: null, match: null, receipt: null };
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
  const linkBy = new Map<string, { orderId: number; by: string | null; parts: { orderId: number; share: number }[] }>();
  for (const l of links) {
    const x = linkBy.get(String(l.tlRowId)) ?? { orderId: l.orderId, by: l.linkedByName, parts: [] };
    x.parts.push({ orderId: l.orderId, share: Number(l.share ?? 1) });
    x.orderId = x.parts.reduce((a, b) => (b.share > a.share ? b : a)).orderId;
    linkBy.set(String(l.tlRowId), x);
  }
  const noOrder = new Map<string, string | null>();
  for (const r of noOrders) {
    if (r.status === 'UNDONE' || r.status === 'REJECTED') noOrder.delete(r.rowKey);
    else if (r.action === 'NOT_APPLICABLE') noOrder.set(r.rowKey, r.reason);
    else noOrder.delete(r.rowKey);
  }
  const rows: JwoRow[] = [];
  const onHold = new Set<string>();
  // Speed 24-12-2026: app party of every bill's Tally party read in one go (was one read per party inside this loop).
  const pidOf = await partyIdsForTally([...groups.values()].map((g) => ({ name: g.party, gstin: g.gstin })));
  for (const g of groups.values()) {
    const { refs } = billChallanRefs([...g.challans], [...g.narrs]);
    g.refs = refs;
    g.galv = /galv|zinc|hdg|hot\s*dip/i.test(`${g.process} ${g.party}`);
    g.partyId = pidOf(g.party, g.gstin);
    g.receipt = receiptOf(inward.get(billKey(g.billNo)), g.date, (p) => sameParty(p, g.party), settings.windowDays);
    const l = g.lineIds.map((id) => linkBy.get(id)).find(Boolean);
    if (l) {
      g.orderId = l.orderId;
      g.linkedBy = l.by;
      g.parts = l.parts;
      g.state = String(l.by ?? '').startsWith('Auto') ? 'AUTO' : 'LINKED';
      // A link the app guessed from kg (sales after the bill / orders running then) is checked against the stronger
      // rules: Tally ref and challan only (no kg, no sales, no running orders).
      if (g.state === 'AUTO' && (String(l.by).includes(JW_RULE_LABEL.SALES) || String(l.by).includes(JW_RULE_LABEL.RUNNING))) {
        const pid0 = g.partyId;
        g.stronger = matchJwBill({ key: g.key, party: g.party, partyId: g.partyId, date: g.date, refs, orderRef: g.orderRef, kg: null, items: [] }, moves, [], { ordersOfRef, partyOk: (m) => (pid0 && m.partyId ? m.partyId === pid0 : sameParty(m.party, g.party)), salesDays: settings.salesDays, windowDays: settings.windowDays, kgTolPct: settings.kgTolPct, runningAt: () => false });
        g.full = matchJwBill({ key: g.key, party: g.party, partyId: g.partyId, date: g.date, refs, orderRef: g.orderRef, kg: g.hasKg ? g.kg : null, items: [g.process].filter(Boolean) }, moves, jwSales, { ordersOfRef, partyOk: (m) => (pid0 && m.partyId ? m.partyId === pid0 : sameParty(m.party, g.party)), salesDays: settings.salesDays, windowDays: settings.windowDays, kgTolPct: settings.kgTolPct, runningAt });
      }
    } else if (noOrder.has(g.key)) {
      g.state = 'NO_ORDER';
      g.noOrderReason = noOrder.get(g.key) ?? null;
    } else {
      const bill: JwBill = { key: g.key, party: g.party, partyId: g.partyId, date: g.date, refs, orderRef: g.orderRef, kg: g.hasKg ? g.kg : null, items: [g.process].filter(Boolean) };
      const pid = g.partyId;
      g.match = matchJwBill(bill, moves, jwSales, { ordersOfRef, partyOk: (m) => (pid && m.partyId ? m.partyId === pid : sameParty(m.party, g.party)), salesDays: settings.salesDays, windowDays: settings.windowDays, kgTolPct: settings.kgTolPct, runningAt });
      const refs2 = g.orderRef ? ordersOfRef(g.orderRef) : [];
      const named = refs2.some((id) => trading.has(id)) ? `Tally order ref "${g.orderRef}"` : isTrading(...g.narrs) ? 'the bill narration' : isTrading(g.receipt?.note) ? 'the AD Report remark' : null;
      if (named) {
        g.match = { state: 'UNCLEAR', rule: null, orderId: null, candidates: [], why: `${named} names a trading party (bought outside and supplied) – no job-work bill is charged there, and it is not put on another order by itself`, refNotInApp: null };
        onHold.add(g.key);
      }
    }
    const { gstin: _g, challans: _c, hasKg: _h, ...row } = g;
    rows.push(row);
  }
  // Material Transaction sheet (Puja 17-12-2026): after the Tally ref and the challan, before the guesses by kg.
  const open = rows.filter((r) => r.state === 'PENDING' && r.match && !onHold.has(r.key) && !(r.match.rule === 'REF' || (r.match.rule === 'CHALLAN' && r.match.state === 'LINK')));
  // Tally has the booking date and often no qty: the AD Report has the day and the kg that really came (Puja 17-12-2026).
  const came = (r: JwoRow) => ({ date: r.receipt?.date ?? r.date, kg: r.receipt?.kg ?? r.kg });
  const hits = assignDockets(
    open.map((r) => ({ key: r.key, ...came(r), partyOk: (m) => (r.partyId && m.partyId ? m.partyId === r.partyId : sameParty(m.party, r.party)) })),
    dockets,
    { days: sNum(s, 'JW_MOVE_DAYS', 5) ?? 5, kgTolPct: sNum(s, 'JW_MOVE_KG_TOL_PCT', 12) ?? 12 },
  );
  const knownMin = (sNum(s, 'JW_MOVE_KNOWN_PCT', 95) ?? 95) / 100;
  for (const r of open) {
    const h = hits.get(r.key);
    if (!h?.parts.length) continue;
    const why = `Material movement ${h.docket} (${h.date}), ${Math.round(h.kg)} kg back from the party${h.parts.length > 1 ? ` – ${h.parts.length} orders in the truck, shared by kg` : ''}`;
    const candidates = h.parts.map((p) => ({ orderId: p.orderId, rule: 'MOVEMENT' as const, why: `${why}: ${Math.round(p.share * 100)} %`, score: p.share }));
    if (h.known >= knownMin) r.match = { state: 'LINK', rule: 'MOVEMENT', orderId: h.parts[0].orderId, candidates, why, refNotInApp: null, parts: h.parts };
    else r.match = { state: 'UNCLEAR', rule: 'MOVEMENT', orderId: null, candidates, why: `${why}; the order of ${Math.round((1 - h.known) * 100)} % of it is not known`, refNotInApp: null };
  }
  // Check of the saved links against the same sheet (Puja 17-12-2026 "look at the old ones again").
  const saved = rows.filter((r) => (r.state === 'LINKED' || r.state === 'AUTO') && !String(r.linkedBy ?? '').includes(JW_RULE_LABEL.MOVEMENT));
  const usedDockets = new Set([...hits.values()].map((h) => `${h.docket}|${h.date}`));
  const back = assignDockets(
    saved.map((r) => ({ key: r.key, ...came(r), partyOk: (m) => (r.partyId && m.partyId ? m.partyId === r.partyId : sameParty(m.party, r.party)) })),
    dockets.filter((x) => !usedDockets.has(`${x.docket}|${x.date}`)),
    { days: sNum(s, 'JW_MOVE_DAYS', 5) ?? 5, kgTolPct: sNum(s, 'JW_MOVE_KG_TOL_PCT', 12) ?? 12 },
  );
  const differs: JwoData['differs'] = [];
  let agree = 0;
  for (const r of saved) {
    const h = back.get(r.key);
    if (!h?.parts.length || h.known < knownMin) continue;
    const linked = r.parts.map((p) => p.orderId);
    if (h.parts.some((p) => linked.includes(p.orderId))) agree++;
    else differs.push({ key: r.key, party: r.party, billNo: r.billNo, date: r.date, linked, movement: h.parts.map((p) => p.orderId), parts: h.parts, docket: h.docket });
  }
  rows.sort((a, b) => b.date.localeCompare(a.date));
  const notLoaded: string[] = [];
  if (!gate.length) notLoaded.push('AD Report gate sheet');
  if (!tjm.length && !tdn.length) notLoaded.push('Tally job-work movements / delivery notes');
  notLoaded.push('Server 242 job-work challans', 'challan nos. in mails');
  return { rows, orders: orderMap, moves, settings, notLoaded, dockets, differs, agree, onTrading: rows.filter((r) => (r.state === 'LINKED' || r.state === 'AUTO') && r.parts.some((p) => trading.has(p.orderId))) };
}

/** Receipts of the AD Report (IN-OUT tab as loaded) per bill no. */
async function inwardReceipts(): Promise<Map<string, Receipt[]>> {
  const rows = await safe(prisma.$queryRaw<Record<string, unknown>[]>(sql`SELECT * FROM lg_ad_inout`), []);
  const t = (r: Record<string, unknown>, k: string) => (r[k] === null || r[k] === undefined ? '' : String(r[k]).trim());
  return receiptsByBill(rows.map((r): InwardRow => {
    const unit = t(r, 'UNIT').toUpperCase();
    const q = legacyAmount(t(r, 'RECEIVE QTY')) || legacyAmount(t(r, 'BILL QTY'));
    const kg = q === null || !/^(KGS?|MTS?|TON|TONNE)$/.test(unit) ? null : unit.startsWith('K') || q >= 100 ? q : q * 1000; // a truck is never 100 MT: the figure is kg
    return { billNo: t(r, 'INVOICE NO') || null, party: t(r, 'PARTY NAME') || null, date: parseLegacyDate(t(r, 'RECEIVED DATE')), kg, note: `${t(r, 'DESCRIPTION OF GOODS')} ${t(r, 'REMARKS')}`.trim() || null };
  }));
}

/**
 * IN dockets of the legacy Material Transaction sheet (lg_movement_link S1) with their kg per app order. The sheet writes
 * the PO only on sales; every other line gets it from its planning line, else from the planning no. when that has one PO.
 */
export async function movementDockets(ordersOfRef: (ref: string) => number[]): Promise<MoveDocket[]> {
  const rows = await safe(prisma.$queryRaw<{ docket: string; d: Date; party_id: number | null; party_raw: string | null; po_no: string | null; order_id: number | null; kg: number | null }[]>(sql`
    SELECT m.challan_no AS docket, m.move_date AS d, m.party_id, max(m.party_raw) AS party_raw, o.po_no, o.order_id, sum(coalesce(m.kg_legacy, m.kg_std))::float AS kg
    FROM lg_movement_link m
    LEFT JOIN lg_planning_line pl ON pl.lg_row_id = m.planning_lg_row_id
    LEFT JOIN lg_planning p ON p.planning_no = split_part(m.planning_key, '@', 1)
    LEFT JOIN lg_order o ON o.id = coalesce(m.lg_order_id, CASE WHEN pl.po_count = 1 THEN pl.lg_order_id END,
      (SELECT min(x.lg_order_id) FROM lg_planning_orders x WHERE x.planning_id = p.id HAVING count(*) = 1))
    WHERE m.source = 'S1' AND m.direction = 'IN' AND m.challan_no IS NOT NULL AND m.move_date IS NOT NULL AND lg_row_active(m.lg_row_id)
    GROUP BY 1, 2, 3, 5, 6`), []);
  const by = new Map<string, MoveDocket>();
  for (const r of rows) {
    if (!r.kg) continue;
    const date = ymd(r.d)!;
    const k = `${r.docket}|${date}|${r.party_id ?? r.party_raw ?? ''}`;
    const x = by.get(k) ?? { docket: r.docket, date, partyId: r.party_id, party: r.party_raw, kg: 0, orders: new Map<number, number>() };
    x.kg += r.kg;
    const ids = r.order_id ? [Number(r.order_id)] : r.po_no ? ordersOfRef(r.po_no) : [];
    if (ids.length === 1) x.orders.set(ids[0], (x.orders.get(ids[0]) ?? 0) + r.kg);
    by.set(k, x);
  }
  return [...by.values()];
}

async function writeLinks(row: JwoRow, orderId: number, by: string, user: AuthUser, parts?: { orderId: number; share: number }[]) {
  const to = parts?.length ? parts : [{ orderId, share: 1 }];
  await prisma.$transaction(async (tx) => {
    for (const id of row.lineIds) for (const p of to) {
      await tx.$executeRaw`INSERT INTO tl_order_links (tl_table, tl_row_id, order_id, share, linked_by_name) VALUES (${TL}, ${BigInt(id)}, ${p.orderId}, ${p.share}, ${by}) ON CONFLICT (tl_table, tl_row_id, order_id) DO NOTHING`;
    }
    await tx.editLog.create({ data: { tableName: TL, recordId: Number(row.lineIds[0]), fieldName: 'order link', oldValue: null, newValue: `${row.party} bill ${row.billNo} -> order ${to.map((p) => `#${p.orderId}${p.share < 1 ? ` ${Math.round(p.share * 100)} %` : ''}`).join(', ')} (${by})${parts?.length ? ` – ${row.match?.why ?? ''}` : ''}`.slice(0, 4000), userId: user.id || null, userName: user.name } });
  });
}

/** Links every bill that has exactly one order by the rules (never a linked / no-order bill again). */
export async function runJwOrderAutoLink(user: AuthUser): Promise<{ linked: number; byRule: Record<string, number>; unclear: number; none: number; refNotInApp: number }> {
  const d = await loadJwoData();
  const byRule: Record<string, number> = {};
  let linked = 0;
  for (const r of d.rows) {
    if (r.state !== 'PENDING' || r.match?.state !== 'LINK' || !r.match.orderId || !r.match.rule) continue;
    await writeLinks(r, r.match.orderId, JW_AUTO_LABEL(r.match.rule), user, r.match.parts);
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
  if (d.orders.get(orderId)!.trading) throw new UserError('This order is bought outside and supplied (trading) – no job-work, galvanising or labour bill is charged to it.');
  if (r.match?.rule === 'REF' && r.match.candidates.length && !r.match.candidates.some((c) => c.orderId === orderId)) throw new UserError(`The Tally order ref "${r.orderRef}" names another order – it is never overridden.`);
  await unlinkJwBill(key, user, r);
  await writeLinks(r, orderId, user.name, user);
  return r;
}

/** A saved link that the movement sheet disagrees with takes the orders of its docket – only a bill a person has checked. */
export async function relinkToMovement(billNo: string, docket: string, why: string, user: AuthUser): Promise<string> {
  const d = await loadJwoData();
  const hit = d.differs.filter((x) => x.billNo === billNo && x.docket === docket);
  if (hit.length !== 1) return `${billNo}: NOT changed – the sheet no longer names docket ${docket} against this link`;
  const row = d.rows.find((x) => x.key === hit[0].key)!;
  const bad = hit[0].parts.find((p) => d.orders.get(p.orderId)?.trading);
  if (bad) return `${billNo}: NOT changed – trading order`;
  const name = (ids: { orderId: number; share: number }[]) => ids.map((p) => `${d.orders.get(p.orderId)?.po ?? `#${p.orderId}`} ${Math.round(p.share * 100)} %`).join(' + ');
  const before = name(row.parts);
  await unlinkJwBill(row.key, user, row);
  row.match = { state: 'LINK', rule: 'MOVEMENT', orderId: hit[0].parts[0].orderId, candidates: [], why, refNotInApp: null, parts: hit[0].parts };
  await writeLinks(row, hit[0].parts[0].orderId, user.name, user, hit[0].parts);
  return `${row.party} ${billNo}: ${before} -> ${name(hit[0].parts)} (${why})`;
}

/**
 * Puja 23-12-2026 ("code ke through mapping fix karo, according to the rules"): links the app made from a similar kg
 * (rule SALES / RUNNING – four checked by hand on 17-12 were all wrong) are put through the rules again in their order:
 * Tally order ref > challan / DC no. = our OUT challan > material movement sheet. A stronger rule that names other
 * orders moves the link there (unlink + link, both in edit_logs, reason kept). No stronger evidence = the link stays as
 * it is and is only listed (a saved link is never taken off by a rule run). Links made by a person are never touched,
 * nor trading (KGN) orders.
 */
export async function recheckGuessedLinks(user: AuthUser): Promise<string[]> {
  const d = await loadJwoData();
  const guessed = d.rows.filter((r) => r.state === 'AUTO' && (String(r.linkedBy).includes(JW_RULE_LABEL.SALES) || String(r.linkedBy).includes(JW_RULE_LABEL.RUNNING)));
  const po = (id: number) => d.orders.get(id)?.po ?? `#${id}`;
  const name = (ps: { orderId: number; share: number }[]) => ps.map((p) => `${po(p.orderId)}${p.share < 1 ? ` ${Math.round(p.share * 100)} %` : ''}`).join(' + ');
  const moved: string[] = [];
  const kept: string[] = [];
  const unclear: string[] = [];
  for (const r of guessed) {
    const linked = r.parts.map((p) => p.orderId);
    const st = r.stronger;
    let to: { orderId: number; share: number }[] | null = null;
    let rule: JwRule | null = null;
    let why = '';
    if (st?.state === 'LINK' && st.orderId && (st.rule === 'REF' || st.rule === 'CHALLAN')) {
      to = st.parts?.length ? st.parts : [{ orderId: st.orderId, share: 1 }];
      rule = st.rule;
      why = st.why;
    } else if (st?.state === 'UNCLEAR' && (st.rule === 'REF' || st.rule === 'CHALLAN') && st.candidates.length && !st.candidates.some((c) => linked.includes(c.orderId))) {
      unclear.push(`${r.party} ${r.billNo}: linked ${name(r.parts)}; ${st.why} (${st.candidates.map((c) => po(c.orderId)).join(', ')}) – Fix`);
      continue;
    } else {
      const df = d.differs.find((x) => x.key === r.key);
      if (df) {
        to = df.parts;
        rule = 'MOVEMENT';
        why = `Material movement ${df.docket}`;
      }
    }
    if (!to || !rule) {
      kept.push(`${r.party} ${r.billNo} -> ${name(r.parts)}`);
      continue;
    }
    if (to.some((p) => linked.includes(p.orderId)) && to.length === r.parts.length) {
      kept.push(`${r.party} ${r.billNo} -> ${name(r.parts)} (agrees with ${JW_RULE_LABEL[rule]})`);
      continue;
    }
    if (to.some((p) => d.orders.get(p.orderId)?.trading)) {
      unclear.push(`${r.party} ${r.billNo}: ${JW_RULE_LABEL[rule]} names a trading order – not moved`);
      continue;
    }
    const before = name(r.parts);
    await unlinkJwBill(r.key, user, r);
    r.match = { state: 'LINK', rule, orderId: to[0].orderId, candidates: [], why: `${why} (was ${before}, guessed from kg)`, refNotInApp: null, parts: to };
    await writeLinks(r, to[0].orderId, JW_AUTO_LABEL(rule), user, to.length > 1 || to[0].share < 1 ? to : undefined);
    moved.push(`${r.party} ${r.billNo}: ${before} -> ${name(to)} (${JW_RULE_LABEL[rule]})`);
  }
  return [
    `guessed links checked: ${guessed.length}; moved ${moved.length}, kept ${kept.length}, to Fix ${unclear.length}`,
    `moved: ${moved.join(' | ') || 'none'}`,
    `to Fix (stronger rule names other orders, not one clear): ${unclear.join(' | ') || 'none'}`,
    `kept (no stronger evidence): ${kept.join(' | ') || 'none'}`,
  ];
}

// ------------------------------------------------------------------ AI: assess, double check, justify, fix
// Puja 23-12-2026 ("ise AI hi assess kare aur double validate aur justify karke fix kare"): bills linked from a similar
// kg (Sales after the bill / Running orders) and unclear bills are put to the AI twice, independently (two prompts,
// candidates in a different order). Only when both readings name the SAME order, that order is one of the rules'
// candidates (party, dates, kg from the rules), it is not a trading order and its PO is not dated after the bill, the
// bill is linked there – "Auto – AI double-checked – <both reasons>", in edit_logs and as an AI fix in Puja's AI review
// list (Not OK = undone, the bill opens again). The AI never overrides a Tally ref and never moves a link made by a
// person. Readings that differ or "cannot tell" = the bill stays as it is, listed for Fix. acc_settings JW_ORDER_AI_MAX
// (default 30) bills a run; answers are cached per bill + facts, so an unchanged bill is never asked again.

const AI_SCHEMA = { type: 'object', properties: { orderId: { type: 'integer', nullable: true }, why: { type: 'string', nullable: true } }, required: ['orderId', 'why'] };

function aiFacts(r: JwoRow, d: JwoData, cands: JwCandidate[]) {
  const dmy = (x: string | null) => (x ? x.split('-').reverse().join('-') : '–');
  const line = (c: JwCandidate) => {
    const o = d.orders.get(c.orderId);
    return `#${c.orderId}: PO ${o?.po ?? '?'} · ${o?.client ?? '?'} · PO date ${dmy(o?.poDate ?? null)}${o?.closed ? ' · closed' : ''} · rule "${JW_RULE_LABEL[c.rule]}": ${c.why}${c.kg ? ` · ${Math.round(c.kg)} kg` : ''}`;
  };
  const bill = `Bill ${r.billNo} dated ${dmy(r.date)} from "${r.party}" (${r.galv ? 'galvanising' : 'job work'}${r.process ? `, ${r.process}` : ''}), ${r.kg ? `${Math.round(r.kg)} kg billed` : 'no kg on the bill'}, ₹${Math.round(r.amount)}; Tally order ref "${r.orderRef ?? ''}"; challan nos. on the bill: ${r.refs.join(', ') || 'none'}${r.receipt ? `; factory gate (AD Report) receipt ${dmy(r.receipt.date)}${r.receipt.kg ? ` ${Math.round(r.receipt.kg)} kg` : ''}${r.receipt.note ? ` – "${r.receipt.note}"` : ''}` : ''}.`;
  return { bill, line };
}

async function aiReadings(r: JwoRow, d: JwoData, cands: JwCandidate[]): Promise<{ a: JwAiRead; b: JwAiRead; fresh: boolean } | null> {
  const { geminiConfigured } = await import('@/lib/gemini');
  if (!geminiConfigured() || !cands.length) return null;
  const { accountsAiJson } = await import('@/lib/accounts/ai');
  const { createHash } = await import('node:crypto');
  const { bill, line } = aiFacts(r, d, cands);
  const listA = cands.map(line);
  const listB = [...cands].reverse().map(line);
  const h = (tag: string, list: string[]) => createHash('sha256').update(`${tag}|${r.key}|${bill}|${list.join(';')}`).digest('hex');
  try {
    const [a, b] = await Promise.all([
      accountsAiJson<JwAiRead>({
        purpose: 'jw_order_ai_a', guardPurpose: 'fix_suggest', lite: true, hash: h('a', listA),
        prompt: `A steel structure fabricator sends cut steel to galvanisers / job workers and gets their bills. This bill must be charged to the ONE customer order whose material it was.
${bill}
Candidate orders found by the rules:
${listA.join('\n')}
Pick the order id this bill belongs to. Weigh challan / docket evidence above kg; the kg sent should be close to the kg billed; the order must have been running on the bill date. Answer null when the evidence does not clearly point to one order. "why" = one short line with the facts you used.`,
        schema: AI_SCHEMA,
      }),
      accountsAiJson<JwAiRead>({
        purpose: 'jw_order_ai_b', guardPurpose: 'fix_suggest', lite: true, hash: h('b', listB),
        prompt: `You are an accounts auditor checking a job-work (galvanising) bill against customer orders. Be strict: only name an order if the facts prove it.
${bill}
Orders that could fit:
${listB.join('\n')}
Which single order id is this bill for? Check: same job worker, our challan / docket numbers, kg sent vs kg billed, order running on the bill date. Reply null if two or more fit about equally or none fits. "why" = the deciding facts in one line.`,
        schema: AI_SCHEMA,
      }),
    ]);
    return { a: a.data, b: b.data, fresh: !a.cached || !b.cached };
  } catch (e) {
    console.error('[jw orders ai]', e);
    return null;
  }
}

export async function runJwOrderAi(user: AuthUser): Promise<string[]> {
  const d = await loadJwoData();
  const max = Math.max(0, sNum(await accSettings(), 'JW_ORDER_AI_MAX', 30) ?? 30);
  const { saveFix } = await import('@/modules/fix/server/records');
  const po = (id: number) => d.orders.get(id)?.po ?? `#${id}`;
  const guessed = d.rows.filter((r) => r.state === 'AUTO' && (String(r.linkedBy).includes(JW_RULE_LABEL.SALES) || String(r.linkedBy).includes(JW_RULE_LABEL.RUNNING)));
  const unclear = d.rows.filter((r) => r.state === 'PENDING' && r.match?.state === 'UNCLEAR' && r.match.candidates.length);
  const moved: string[] = [];
  const confirmed: string[] = [];
  const linked: string[] = [];
  const left: string[] = [];
  let asked = 0;
  // A bill whose AI fix Puja marked "Not OK" (or any fix undone) is never put to the AI again.
  const undone = new Set((await prisma.fixRecord.findMany({ where: { listKey: JWO_LIST, status: 'UNDONE' }, select: { rowKey: true } }).catch(() => [])).map((x) => x.rowKey));
  for (const [kind, r] of [...guessed.map((r) => ['g', r] as const), ...unclear.map((r) => ['u', r] as const)]) {
    if (undone.has(r.key.slice(0, 300))) { left.push(`${r.party} ${r.billNo}: an earlier fix was undone – left for a person`); continue; }
    if (asked >= max) { left.push(`${r.party} ${r.billNo}: not asked this run (limit ${max})`); continue; }
    const base = kind === 'g' ? r.full?.candidates ?? [] : r.match!.candidates;
    // A guessed link's own order is always one of the choices.
    const cands = kind === 'g' && r.orderId && !base.some((c) => c.orderId === r.orderId) ? [...base, { orderId: r.orderId, rule: 'SALES' as JwRule, why: `linked now (${r.linkedBy})`, score: 0.5 }] : base;
    const x = await aiReadings(r, d, cands);
    if (!x) { left.push(`${r.party} ${r.billNo}: AI not available`); continue; }
    if (x.fresh) asked++;
    const no = jwAiAgree(r.date, cands, d.orders, x.a, x.b);
    if (no) { left.push(`${r.party} ${r.billNo}: ${no}${kind === 'g' ? ` – stays on ${po(r.orderId!)}` : ''} (Fix)`); continue; }
    const to = x.a.orderId!;
    const why = `AI double-checked: ${x.a.why ?? ''} | check: ${x.b.why ?? ''}`.slice(0, 900);
    if (kind === 'g' && r.orderId === to && r.parts.length <= 1) { confirmed.push(`${r.party} ${r.billNo} -> ${po(to)}`); continue; }
    const before = kind === 'g' ? r.parts.map((p) => po(p.orderId)).join(' + ') : null;
    if (kind === 'g') await unlinkJwBill(r.key, user, r);
    r.match = { state: 'LINK', rule: null, orderId: to, candidates: [], why: `${why}${before ? ` (was ${before})` : ''}`, refNotInApp: null };
    await writeLinks(r, to, `Auto – ${why}`.slice(0, 200), user);
    await saveFix({ listKey: JWO_LIST, rowKey: r.key, action: 'LINK', ruleOk: true, ruleNote: `${why}${before ? ` (was ${before}, guessed from kg)` : ''}`, targetRef: String(to), targetLabel: `PO ${po(to)}`, owner: 'Accounts', ai: true }, user);
    (kind === 'g' ? moved : linked).push(`${r.party} ${r.billNo}: ${before ? `${before} -> ` : ''}${po(to)} – ${why}`);
  }
  return [
    `AI asked for ${asked} bill(s) (limit ${max}); kg-guessed links: ${guessed.length}, unclear bills: ${unclear.length}`,
    `moved by AI (both readings agree, in Puja's AI review list): ${moved.join(' | ') || 'none'}`,
    `unclear bills linked by AI (in Puja's AI review list): ${linked.join(' | ') || 'none'}`,
    `guessed links confirmed by AI (unchanged): ${confirmed.join(' | ') || 'none'}`,
    `left as they are (Fix): ${left.join(' | ') || 'none'}`,
  ];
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
    for (const p of r.parts.length ? r.parts : [{ orderId: r.orderId, share: 1 }]) {
    const black = data.moves
      .filter((m) => m.dir === 'OUT' && m.orderIds.includes(p.orderId) && (r.partyId && m.partyId ? m.partyId === r.partyId : sameParty(m.party, r.party)) && Date.parse(m.date) <= d0 && Date.parse(m.date) >= d0 - data.settings.windowDays * 86_400_000)
      .reduce((t, m) => t + m.kg / m.orderIds.length, 0);
    linked.push({ party: r.party, orderId: p.orderId, date: r.date, amount: r.amount * p.share, kg: r.kg === null ? null : r.kg * p.share, blackKg: black > 0 ? black : null, galv: r.galv });
    }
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
