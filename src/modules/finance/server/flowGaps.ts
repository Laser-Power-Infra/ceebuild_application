import 'server-only';
import { cache } from 'react';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { twoWay, compareStock, type GapSide, type TwoWay } from '@/lib/factory/tallyGaps';
import { isSteelItem, lineKg, sectionFromItem } from '@/lib/stores/tallyIncoming';
import { reconSettings } from '@/modules/finance/server/reconcile';
import { partyResolver } from '@/modules/accounts/server/partyMap';
import { BACKFILL_NO_PREFIX } from '@/lib/inspection/inspectionBackfill';

// Tally vs app over the whole process flow, both ways (Puja 05-12-2026: "both way mapping krna h"; "gap page separate
// ni chahie – koi missing entry reflect as a pending entry under the respective sections"; "jo entries yha h wo tally
// m ni wo pending marked dikhenge and vice versa"; "sirf production kyun – complete process flow se"). Each stage of
// the flow has its Tally source and its app source; what is in Tally but not in the app is pending in the section that
// makes the app entry, what is in the app but not in Tally is pending for Accounts (Tally entry). Read only.

export type FlowKey = 'so' | 'po' | 'grn' | 'jwout' | 'jwbill' | 'dn' | 'inv' | 'eway' | 'rcpt';
export interface FlowDef {
  key: FlowKey;
  step: number;
  title: string;
  tallyName: string;
  appName: string;
  /** Section (page) where a Tally entry missing in the app is pending. */
  appHref: string;
  appSection: string;
  /** Unit of the compared figure. */
  unit: 'kg' | '₹' | null;
  money: boolean;
}

export const FLOWS: FlowDef[] = [
  { key: 'so', step: 1, title: 'Sales orders', tallyName: 'Tally sales order', appName: 'Order', appHref: '/orders', appSection: 'Sales & Execution → Orders', unit: null, money: false },
  { key: 'po', step: 2, title: 'Purchase orders', tallyName: 'Tally PO', appName: 'Indent PO / annexure', appHref: '/purchase/section', appSection: 'Purchase → Purchase Desk', unit: null, money: false },
  { key: 'grn', step: 3, title: 'Material receipts (steel)', tallyName: 'Tally GRN', appName: 'RM receipt', appHref: '/receive?home=purchase&tab=enter', appSection: 'Production → Receive → Material inwards', unit: 'kg', money: false },
  { key: 'jwout', step: 4, title: 'Job-work challans out (galvanising / threading)', tallyName: 'Tally job-work out', appName: 'GI / outside challan', appHref: '/factory/galvanising/challans', appSection: 'Production → Galvanising Challans / Outside Job Work', unit: 'kg', money: false },
  { key: 'jwbill', step: 5, title: 'Job-work bills', tallyName: 'Tally job-work bill (T06)', appName: 'GI / outside challan', appHref: '/accounts/bill-match', appSection: 'Accounts → Job-work Bill Check', unit: 'kg', money: false },
  { key: 'dn', step: 6, title: 'Dispatches (delivery notes)', tallyName: 'Tally delivery note', appName: 'Dispatch', appHref: '/execution', appSection: 'Sales & Execution → Inspection, DI & Dispatch', unit: 'kg', money: false },
  { key: 'eway', step: 7, title: 'E-way bills', tallyName: 'Tally e-way bill', appName: 'Dispatch e-way bill', appHref: '/execution', appSection: 'Sales & Execution → Inspection, DI & Dispatch', unit: null, money: false },
  { key: 'inv', step: 8, title: 'Sales invoices', tallyName: 'Tally invoice (T01)', appName: 'Invoice', appHref: '/billing', appSection: 'Accounts → Billing & Collection', unit: 'kg', money: false },
  { key: 'rcpt', step: 9, title: 'Collections', tallyName: 'Tally receipt', appName: 'Collection', appHref: '/billing', appSection: 'Accounts → Billing & Collection', unit: '₹', money: true },
];

export interface FlowResult {
  def: FlowDef;
  since: string | null;
  r: TwoWay;
  note: string | null;
}

const sql = Prisma.sql;
const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : '');
const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const minDate = (xs: GapSide[]) => (xs.length ? xs.reduce((m, x) => (x.date && x.date < m ? x.date : m), xs[0].date) : null);

async function tl<T>(p: Promise<T[]>): Promise<{ rows: T[]; ok: boolean }> {
  try {
    return { rows: await p, ok: true };
  } catch {
    return { rows: [], ok: false };
  }
}

/** Tally lines grouped into vouchers (one guid = one voucher): kg summed, items joined. */
function vouchers(rows: { guid: string; voucher_no: string | null; d: Date; party_name: string | null; docs: (string | null)[]; kg: number | null; item: string | null }[], label: string): GapSide[] {
  const m = new Map<string, GapSide & { items: Set<string> }>();
  for (const r of rows) {
    const cur = m.get(r.guid);
    if (cur) {
      if (r.kg !== null) cur.kg = (cur.kg ?? 0) + r.kg;
      for (const d of r.docs) if (d && !cur.docs.includes(d)) cur.docs.push(d);
      if (r.item) cur.items.add(r.item);
      continue;
    }
    m.set(r.guid, { key: r.guid, date: ymd(r.d), party: r.party_name, docs: [r.voucher_no, ...r.docs], kg: r.kg, label: `${label} ${r.voucher_no ?? ''}`.trim(), items: new Set(r.item ? [r.item] : []) });
  }
  return [...m.values()].map(({ items, ...x }) => ({ ...x, kg: x.kg === null ? null : Math.round(x.kg), detail: [...items].slice(0, 3).join(', ') || null }));
}

async function appSide(key: FlowKey): Promise<GapSide[]> {
  switch (key) {
    case 'so': {
      const o = await prisma.order.findMany({ select: { id: true, poNumber: true, client: true, poDate: true, createdAt: true, project: true } });
      return o.map((x) => ({ key: `O${x.id}`, date: ymd(x.poDate ?? x.createdAt), party: x.client, docs: [x.poNumber], kg: null, label: `Order ${x.poNumber}`, detail: x.project }));
    }
    case 'po': {
      const [ann, parties, lines] = await Promise.all([
        prisma.purchaseAnnexure.findMany({ where: { status: { not: 'CANCELLED' } }, select: { id: true, annexureNo: true, tallyPoNo: true, tallyPoDate: true, createdAt: true, vendorId: true, totalKg: true } }),
        prisma.partyMaster.findMany({ select: { id: true, name: true } }),
        prisma.rmIndentLine.findMany({ where: { orderRef: { not: null } }, select: { id: true, orderRef: true, orderedToName: true, orderDate: true, wtKg: true, sectionKey: true } }),
      ]);
      const pn = new Map(parties.map((p) => [p.id, p.name]));
      const out: GapSide[] = ann.map((a) => ({ key: `PA${a.id}`, date: ymd(a.tallyPoDate ?? a.createdAt), party: pn.get(a.vendorId) ?? null, docs: [a.tallyPoNo], kg: n(a.totalKg), label: `Annexure ${a.annexureNo} (PO ${a.tallyPoNo})` }));
      // Indent lines ordered with our PO no. and no annexure for that PO: one entry per PO no.
      const annPos = new Set(ann.map((a) => a.tallyPoNo.toUpperCase().replace(/[^A-Z0-9]/g, '')));
      const byPo = new Map<string, GapSide>();
      for (const l of lines) {
        const k = l.orderRef!.toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (!k || annPos.has(k)) continue;
        const cur = byPo.get(k);
        if (cur) {
          cur.kg = (cur.kg ?? 0) + (n(l.wtKg) ?? 0);
          continue;
        }
        byPo.set(k, { key: `PI${k}`, date: ymd(l.orderDate), party: l.orderedToName, docs: [l.orderRef], kg: n(l.wtKg), label: `Indent PO ${l.orderRef}`, detail: l.sectionKey });
      }
      return [...out, ...[...byPo.values()].filter((x) => x.date)];
    }
    case 'grn': {
      // Rule 227: inspection-backfill receipts (BF-IC…) record RM used long ago – no Tally GRN to match.
      const rs = await prisma.rmReceipt.findMany({ where: { NOT: { receiptNo: { startsWith: BACKFILL_NO_PREFIX, mode: 'insensitive' } } }, select: { id: true, receiptNo: true, receiptDate: true, supplier: true, invoiceNo: true, vehicleNo: true, lots: { select: { sectionKey: true, wtKg: true } } } });
      return rs.map((r) => ({ key: `R${r.id}`, date: ymd(r.receiptDate), party: r.supplier, docs: [r.invoiceNo], kg: r.lots.some((l) => l.wtKg !== null) ? Math.round(r.lots.reduce((s, l) => s + (n(l.wtKg) ?? 0), 0)) : null, label: `Receipt ${r.receiptNo}`, detail: [...new Set(r.lots.map((l) => l.sectionKey))].join(', ') }));
    }
    case 'jwout':
    case 'jwbill': {
      const [g, o] = await Promise.all([
        // Rule 227: inspection-backfill galvanising lots (BF-IC…) – the real job-work OUT is Tally's own.
        prisma.galvChallan.findMany({ where: { direction: 'OUT', NOT: { challanNo: { startsWith: BACKFILL_NO_PREFIX, mode: 'insensitive' } } }, select: { id: true, challanNo: true, challanDate: true, jobWorker: true, blackWtKg: true, order: { select: { poNumber: true } } } }),
        prisma.outsideChallan.findMany({ where: { direction: 'OUT', kind: 'JOB_WORK' }, select: { id: true, challanNo: true, challanDate: true, partyName: true, lines: { select: { weightKg: true } } } }),
      ]);
      return [
        ...g.map((c) => ({ key: `G${c.id}`, date: ymd(c.challanDate), party: c.jobWorker, docs: [c.challanNo], kg: n(c.blackWtKg), label: `GI challan ${c.challanNo}`, detail: c.order.poNumber })),
        ...o.map((c) => ({ key: `X${c.id}`, date: ymd(c.challanDate), party: c.partyName, docs: [c.challanNo], kg: c.lines.some((l) => l.weightKg !== null) ? Math.round(c.lines.reduce((s, l) => s + (n(l.weightKg) ?? 0), 0)) : null, label: `Outside challan ${c.challanNo}`, detail: 'threading / outside job' })),
      ];
    }
    case 'dn':
    case 'eway': {
      const d = await prisma.dispatch.findMany({ select: { id: true, dispatchDate: true, invoiceNo: true, lrNo: true, ewayBillNo: true, vehicleNo: true, wtKg: true, order: { select: { poNumber: true, client: true } } } });
      const rows = key === 'eway' ? d.filter((x) => x.ewayBillNo) : d;
      return rows.map((x) => ({ key: `D${x.id}`, date: ymd(x.dispatchDate), party: x.order.client, docs: key === 'eway' ? [x.ewayBillNo] : [x.invoiceNo, x.lrNo, x.ewayBillNo], kg: key === 'eway' ? null : n(x.wtKg), label: `Dispatch ${ymd(x.dispatchDate)}${x.vehicleNo ? ` · ${x.vehicleNo}` : ''}`, detail: x.order.poNumber }));
    }
    case 'inv': {
      const v = await prisma.invoice.findMany({ select: { id: true, invoiceNo: true, invoiceDate: true, wtKg: true, order: { select: { poNumber: true, client: true } } } });
      return v.map((x) => ({ key: `I${x.id}`, date: ymd(x.invoiceDate), party: x.order.client, docs: [x.invoiceNo], kg: n(x.wtKg), label: `Invoice ${x.invoiceNo}`, detail: x.order.poNumber }));
    }
    case 'rcpt': {
      const c = await prisma.collection.findMany({ select: { id: true, receiptDate: true, amount: true, reference: true, invoice: { select: { invoiceNo: true } }, order: { select: { poNumber: true, client: true } } } });
      return c.map((x) => ({ key: `C${x.id}`, date: ymd(x.receiptDate), party: x.order.client, docs: [x.reference, x.invoice?.invoiceNo], kg: n(x.amount), label: `Collection ${x.reference ?? ''}`.trim(), detail: x.order.poNumber }));
    }
  }
}

async function tallySide(key: FlowKey, since: string): Promise<{ rows: GapSide[]; ok: boolean; table: string }> {
  const from = new Date(`${since}T00:00:00Z`);
  // Tally party names linked on Accounts > Tally party names are compared as their app party (unlinked stay as is).
  const party = await partyResolver();
  type R = { guid: string; voucher_no: string | null; d: Date; party_name: string | null; a: string | null; b: string | null; item_name: string | null; qty: number | null; uom: string | null; wkg: number | null };
  const q = (table: string, p: Promise<R[]>, label: string, filter: (r: R) => boolean = () => true, useQtyAsKg = false) =>
    tl(p).then(({ rows, ok }) => ({
      ok,
      table,
      rows: vouchers(
        rows.filter(filter).map((r) => ({ guid: r.guid, voucher_no: r.voucher_no, d: r.d, party_name: party(r.party_name), docs: [r.a, r.b], kg: useQtyAsKg ? r.qty : lineKg(r.wkg, r.qty, r.uom), item: r.item_name })),
        label,
      ),
    }));
  switch (key) {
    case 'so':
      return q('tl_so_lines', prisma.$queryRaw<R[]>(sql`SELECT guid, voucher_no, voucher_date AS d, party_name, order_ref AS a, NULL AS b, item_name, qty::float AS qty, uom, weight_kg::float AS wkg FROM tl_so_lines WHERE voucher_date >= ${from}`), 'SO');
    case 'po':
      return q('tl_po_lines', prisma.$queryRaw<R[]>(sql`SELECT guid, voucher_no, voucher_date AS d, party_name, order_ref AS a, NULL AS b, item_name, qty::float AS qty, uom, weight_kg::float AS wkg FROM tl_po_lines WHERE voucher_date >= ${from}`), 'PO', (r) => isSteelItem(r.item_name));
    case 'grn':
      return q('tl_grn', prisma.$queryRaw<R[]>(sql`SELECT guid, voucher_no, voucher_date AS d, party_name, challan_no AS a, order_ref AS b, item_name, qty::float AS qty, uom, weight_kg::float AS wkg FROM tl_grn WHERE voucher_date >= ${from}`), 'GRN', (r) => isSteelItem(r.item_name));
    case 'jwout':
      return q('tl_jobwork_movement', prisma.$queryRaw<R[]>(sql`SELECT guid, voucher_no, voucher_date AS d, party_name, challan_no AS a, order_ref AS b, item_name, qty::float AS qty, uom, weight_kg::float AS wkg FROM tl_jobwork_movement WHERE voucher_date >= ${from} AND upper(coalesce(direction, 'OUT')) LIKE 'OUT%'`), 'Job-work out');
    case 'jwbill':
      return q('tl_jobwork', prisma.$queryRaw<R[]>(sql`SELECT guid, voucher_no, voucher_date AS d, party_name, challan_no AS a, supplier_invoice_no AS b, item_name, qty_kg::float AS qty, 'KG' AS uom, NULL::float AS wkg FROM tl_jobwork WHERE voucher_date >= ${from}`), 'Job-work bill');
    case 'dn':
      // Puja 21-12-2026 ("ye bhi dekhna"): a scrap delivery note is a scrap sale, not a dispatch of an order; a delivery
      // note already linked to its order (Accounts › Delivery notes → orders, tl_order_links) is the dispatch record of
      // that order (backward) – neither waits for an app dispatch entry. Only unlinked order material stays pending.
      return q('tl_delivery_note', prisma.$queryRaw<R[]>(sql`SELECT dn.guid, dn.voucher_no, dn.voucher_date AS d, dn.party_name, dn.order_ref AS a, dn.vehicle_no AS b, dn.item_name, dn.qty::float AS qty, dn.uom, dn.weight_kg::float AS wkg
        FROM tl_delivery_note dn WHERE dn.voucher_date >= ${from} AND coalesce(dn.item_name, '') !~* 'scrap'
          AND NOT EXISTS (SELECT 1 FROM tl_delivery_note d2 JOIN tl_order_links l ON l.tl_table = 'tl_delivery_note' AND l.tl_row_id = d2.id WHERE d2.guid = dn.guid)`), 'Delivery note');
    case 'eway':
      return q('tl_eway', prisma.$queryRaw<R[]>(sql`SELECT guid, voucher_no, voucher_date AS d, party_name, eway_bill_no AS a, vehicle_no AS b, NULL AS item_name, NULL::float AS qty, NULL AS uom, NULL::float AS wkg FROM tl_eway WHERE voucher_date >= ${from}`), 'E-way');
    case 'inv':
      return q('tl_sales', prisma.$queryRaw<R[]>(sql`SELECT guid, voucher_no, voucher_date AS d, party_name, dispatch_ref AS a, order_ref AS b, item_name, qty::float AS qty, uom, NULL::float AS wkg FROM tl_sales WHERE voucher_date >= ${from} AND coalesce(voucher_type, '') NOT ILIKE '%credit%'`), 'Invoice');
    case 'rcpt':
      return q('tl_receipts', prisma.$queryRaw<R[]>(sql`SELECT guid, voucher_no, voucher_date AS d, party_name, bill_ref AS a, order_ref AS b, NULL AS item_name, amount::float AS qty, NULL AS uom, NULL::float AS wkg FROM tl_receipts WHERE voucher_date >= ${from}`), 'Receipt', () => true, true);
  }
}

/** One stage of the flow, both ways. Tally is compared only from the app's first entry of that stage. */
export const flowGaps = cache(async (key: FlowKey): Promise<FlowResult> => {
  const def = FLOWS.find((f) => f.key === key)!;
  const [app, rs] = await Promise.all([appSide(key), reconSettings()]);
  const since = minDate(app.filter((a) => a.date));
  if (!since) return { def, since: null, r: { pairs: [], tallyOnly: [], appOnly: [] }, note: `No ${def.appName.toLowerCase()} in the app yet – nothing to compare.` };
  const t = await tallySide(key, since);
  const today = new Date().toISOString().slice(0, 10);
  const r = twoWay(t.rows, app, { tolPct: Number(rs.qtyTolPct), dayWindow: key === 'rcpt' ? 3 : 5, since, today, waitDays: key === 'jwbill' ? rs.jwWaitDays : rs.poWaitDays });
  // A job-work / collection / e-way side the app does not hold: no "app-only" pending from a Tally table not loaded.
  const note = !t.ok ? `Tally ${t.table} not loaded – entries in the app cannot be checked yet.` : !t.rows.length ? `No Tally ${t.table} entries since ${since}.` : null;
  return { def, since, r: t.ok && t.rows.length ? r : { ...r, appOnly: [] }, note };
});

export async function allFlowGaps(): Promise<FlowResult[]> {
  return Promise.all(FLOWS.map((f) => flowGaps(f.key).catch(() => ({ def: f, since: null, r: { pairs: [], tallyOnly: [], appOnly: [] }, note: 'Could not be checked.' }))));
}

/** Steel stock by section, both ways: latest Tally month-end (T13) vs the app's store stock (full bars + offcuts). */
export const stockGaps = cache(async () => {
  const rs = await reconSettings();
  const latest = await tl(prisma.$queryRaw<{ d: Date }[]>(sql`SELECT max(as_on_date) AS d FROM tl_stock`));
  const asOn = latest.rows[0]?.d ?? null;
  const [tRows, store, sm] = await Promise.all([
    asOn ? tl(prisma.$queryRaw<{ item_name: string; closing: number | null; ckg: number | null; uom: string | null }[]>(sql`SELECT item_name, closing_qty::float AS closing, closing_weight_kg::float AS ckg, uom FROM tl_stock WHERE as_on_date = ${asOn}`)) : Promise.resolve({ rows: [], ok: false }),
    prisma.rmStoreStock.findMany({ where: { active: true, qty: { gt: 0 } }, select: { sectionKey: true, lengthMm: true, qty: true } }),
    prisma.sectionMaster.findMany({ select: { sectionKey: true, kgPerM: true } }),
  ]);
  const kgm = new Map(sm.map((s) => [s.sectionKey, Number(s.kgPerM)]));
  const app = new Map<string, number>();
  let noWeight = 0;
  for (const s of store) {
    const k = kgm.get(s.sectionKey);
    if (!k) {
      noWeight++;
      continue;
    }
    app.set(s.sectionKey, (app.get(s.sectionKey) ?? 0) + (s.lengthMm / 1000) * s.qty * k);
  }
  const tally = new Map<string, number>();
  const unknown: string[] = [];
  for (const r of tRows.rows) {
    if (!isSteelItem(r.item_name)) continue;
    const kg = r.ckg ?? lineKg(null, r.closing, r.uom);
    if (!kg) continue;
    const sec = sectionFromItem(r.item_name);
    if (!sec) {
      unknown.push(r.item_name);
      continue;
    }
    tally.set(sec, (tally.get(sec) ?? 0) + kg);
  }
  const rows = compareStock(tally, app, Number(rs.qtyTolPct)).map((x) => ({ ...x, tallyKg: x.tallyKg === null ? null : Math.round(x.tallyKg), appKg: x.appKg === null ? null : Math.round(x.appKg) }));
  return { asOn: asOn ? ymd(asOn) : null, loaded: tRows.ok && tRows.rows.length > 0, rows, unknown: unknown.slice(0, 20), noWeight };
});
