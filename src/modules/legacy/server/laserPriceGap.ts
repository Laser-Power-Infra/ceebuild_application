import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { ORDER_STATS } from '@/modules/orders/server/query';
import { DEFAULT_RECON } from '@/lib/finance/reconcile';
import { referenceCosts, referenceFinishLabel, type ReferenceSkip } from '@/modules/costing/server/referenceCost';
import {
  checkGrn,
  compareLine,
  dedupeLines,
  gapCatOf,
  totalsByCat,
  type GapCat,
  type GapLine,
  type GapLineIn,
  type GrnLineIn,
  type GrnOrderCheck,
  type OurCost,
} from '@/lib/legacy/laserPriceGap';

// Rule 63 (Puja 21-12-2026): price gap of Laser's market purchases vs our cost, and GRN check of Ceebuild's Laser POs.
// Reads the loaded snapshot rows of rule 245 (laser_purchase_rows) – nothing written. Rules: src/lib/legacy/laserPriceGap.ts.

const sql = Prisma.sql;

type Data = Record<string, string | number | boolean | null>;
const normH = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
/** First cell whose header (key "<letter>:<header>") is one of the names, in column order. */
function cell(data: Data, ...names: string[]): string | number | boolean | null {
  const want = new Set(names.map(normH));
  const keys = Object.keys(data)
    .filter((k) => k.includes(':') && want.has(normH(k.slice(k.indexOf(':') + 1))))
    .sort((a, b) => a.split(':')[0].length - b.split(':')[0].length || a.localeCompare(b));
  return keys.length ? data[keys[0]] : null;
}
const numOf = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const x = typeof v === 'number' ? v : Number(String(v).replace(/,/g, ''));
  return Number.isFinite(x) ? x : null;
};
const strOf = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());

interface RawRow {
  tab: string;
  vrno: string | null;
  item_code: string | null;
  item_name: string | null;
  uom: string | null;
  order_id: number | null;
  data: Data;
}

async function rowsOf(snapshotId: number, tabs: string[], onlyCeebuild = false): Promise<RawRow[]> {
  return prisma.$queryRaw<RawRow[]>(sql`SELECT tab, vrno, item_code, item_name, uom, order_id, data FROM laser_purchase_rows
    WHERE snapshot_id = ${snapshotId} AND tab IN (${Prisma.join(tabs)}) AND vrno IS NOT NULL
    ${onlyCeebuild ? sql`AND order_id IS NOT NULL` : sql``} ORDER BY tab, row_no`);
}

/**
 * Our cost per target item type: the latest applied Ceebuild costing (a real offer) first; an item type without one takes
 * its latest approved drawing from the Approved Drawing Library costed for one set today (Puja 22-12-2026, referenceCost.ts).
 */
export async function ourCosts(): Promise<{ costs: Map<GapCat, OurCost>; skipped: ReferenceSkip[] }> {
  const out = await appliedCosts();
  const ref = await referenceCosts((t) => gapCatOf(t));
  for (const [k, r] of ref.costs) {
    const cat = k as GapCat;
    if (out.has(cat)) continue;
    out.set(cat, {
      cat,
      perKg: r.costPerKg,
      perUnit: r.costPerSet,
      kgPerUnit: r.kgPerSet,
      source: `approved drawing ${r.drawingNo} R${r.revision} (${r.utility}, ${r.itemType}) costed for 1 set today · ${referenceFinishLabel(r.finish)} · ex-works${r.blankLines.length ? ` · ${r.blankLines.length} line(s) not costed` : ''}`,
      quoteDate: null,
    });
  }
  return { costs: out, skipped: ref.skipped };
}

/** Latest applied Ceebuild costing per target item type (cost total / billed kg, / sets). */
async function appliedCosts(): Promise<Map<GapCat, OurCost>> {
  const r = await prisma.$queryRaw<
    { quote_date: Date | null; cost_total: string | null; sets: string | null; black: string | null; galv: string | null; basis: string | null; party_name: string | null; our_name: string | null; docket: string | null }[]
  >(sql`SELECT ic.quote_date, ic.cost_total::text, ic.sets::text, ic.black_wt_kg::text AS black, ic.galv_wt_kg::text AS galv, ic.billing_basis AS basis,
      it.item_name_party AS party_name, it.our_item_name AS our_name, it.docket_no_qtn_no AS docket
    FROM item_costings ic JOIN "iteam-table" it ON it.id = ic.item_id
    WHERE ic.applied ORDER BY ic.quote_date DESC NULLS LAST, ic.id DESC`).catch(() => []);
  const out = new Map<GapCat, OurCost>();
  for (const x of r) {
    const name = strOf(x.our_name) || strOf(x.party_name);
    const cat = gapCatOf(name) ?? gapCatOf(x.party_name);
    if (!cat || out.has(cat)) continue;
    const cost = numOf(x.cost_total);
    const sets = numOf(x.sets);
    const kg = numOf(x.basis === 'GALV' ? x.galv : x.black);
    if (!(cost && cost > 0)) continue;
    const date = x.quote_date ? x.quote_date.toISOString().slice(0, 10) : null;
    out.set(cat, {
      cat,
      perKg: kg && kg > 0 ? cost / kg : null,
      perUnit: sets && sets > 0 ? cost / sets : null,
      kgPerUnit: kg && sets && sets > 0 ? kg / sets : null,
      source: `${x.docket ? `docket ${x.docket} · ` : ''}“${name || '–'}”${date ? ` · quoted ${date.slice(8, 10)}-${date.slice(5, 7)}-${date.slice(0, 4)}` : ''}`,
      quoteDate: date,
    });
  }
  return out;
}

export interface PriceGapData {
  tab: string;
  lines: GapLine[];
  totals: ReturnType<typeof totalsByCat>;
  costs: Map<GapCat, OurCost>;
  /** Approved drawings of a target type that could not be costed (reason shown on the page). */
  skipped: ReferenceSkip[];
}

/** Target-item PO lines of the snapshot (Bal MC vs contract = every PO line with qty + value; else PO detail). */
export async function priceGap(snapshotId: number): Promise<PriceGapData> {
  let tab = 'bal-mc';
  let raw = await rowsOf(snapshotId, [tab]);
  if (!raw.length) {
    tab = 'po-detail';
    raw = await rowsOf(snapshotId, [tab]);
  }
  const ins: (GapLineIn & { cat: GapCat })[] = [];
  for (const r of raw) {
    const name = strOf(r.item_name ?? cell(r.data, 'ITEM_NAME', 'ITEM NAME'));
    const cat = gapCatOf(name);
    if (!cat) continue;
    ins.push({
      cat,
      vrno: strOf(r.vrno),
      itemCode: strOf(r.item_code) || null,
      itemName: name,
      uom: strOf(r.uom ?? cell(r.data, 'UM', 'AUM', 'UOM')) || null,
      qty: numOf(cell(r.data, 'NET ORD QTY')),
      valueCr: numOf(cell(r.data, 'ORDER VALUE', '_ORDER VALUE')),
      orderId: r.order_id === null ? null : Number(r.order_id),
    });
  }
  const { costs, skipped } = await ourCosts();
  const lines = dedupeLines(ins).map((l) => compareLine(l, l.cat, costs.get(l.cat) ?? null));
  return { tab, lines, totals: totalsByCat(lines, costs), costs, skipped };
}

export interface GrnCheckData {
  tolPct: number;
  orders: GrnOrderCheck[];
}

/** Laser POs that are Ceebuild orders: Laser DI / GRN (kg) against what we sent. */
export async function grnCheck(snapshotId: number): Promise<GrnCheckData> {
  const raw = await rowsOf(snapshotId, ['po-detail', 'pending-grn'], true);
  // One line per VRNO + item: PO detail first (whole PO), Pending GRN vs DI only for lines PO detail lacks.
  const byKey = new Map<string, GrnLineIn & { orderId: number }>();
  for (const r of raw.sort((a, b) => (a.tab === 'po-detail' ? 0 : 1) - (b.tab === 'po-detail' ? 0 : 1))) {
    const k = `${strOf(r.vrno).toUpperCase()}|${strOf(r.item_code || r.item_name).toUpperCase()}`;
    if (byKey.has(k)) continue;
    byKey.set(k, {
      orderId: Number(r.order_id),
      vrno: strOf(r.vrno),
      itemName: strOf(r.item_name),
      uom: strOf(r.uom ?? cell(r.data, 'AUM', 'UM', 'TRANUM')) || null,
      netDi: numOf(cell(r.data, 'NET DI')),
      grnQty: numOf(cell(r.data, 'GRN QTY')),
      from: r.tab === 'po-detail' ? 'PO detail' : 'Pending GRN vs DI',
    });
  }
  const ids = [...new Set([...byKey.values()].map((l) => l.orderId))];
  const tol = (await prisma.$queryRaw<{ t: number | null }[]>(sql`SELECT qty_tol_pct::float AS t FROM recon_settings WHERE id = 1`).catch(() => []))[0]?.t;
  const tolPct = tol ?? DEFAULT_RECON.qtyTolPct;
  if (!ids.length) return { tolPct, orders: [] };
  const st = await prisma.$queryRaw<{ id: number; po: string; disp_wt: number | null; tally_kg: number | null; app_disp_wt: number | null }[]>(sql`
    SELECT o.id, o.po_number AS po, s.disp_wt::float AS disp_wt, s.tally_kg::float AS tally_kg, s.app_disp_wt::float AS app_disp_wt
    FROM orders o ${ORDER_STATS} WHERE o.id IN (${Prisma.join(ids)})`);
  const orders = st.map((o) =>
    checkGrn(
      {
        orderId: o.id,
        po: o.po,
        lines: [...byKey.values()].filter((l) => l.orderId === o.id),
        sentKg: o.disp_wt,
        tallyKg: o.tally_kg,
        appKg: o.app_disp_wt,
      },
      tolPct,
    ),
  );
  const rank = { GRN_EXCESS: 0, GRN_SHORT: 1, NOT_KG: 2, NO_GRN_DATA: 3, NOT_SENT: 4, OK: 5 } as const;
  orders.sort((a, b) => rank[a.verdict] - rank[b.verdict] || Math.abs(b.diffKg ?? 0) - Math.abs(a.diffKg ?? 0));
  return { tolPct, orders };
}
