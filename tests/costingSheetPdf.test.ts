import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { computeCosting, type CostLineInput, type RateRow } from '../src/lib/costing/calc';
import { costBuildUp, costingPdfName, costingSheetModel, inrFmt, legacyOffer, renderCostingSheetPdf, type SheetHeader } from '../src/lib/costing/sheetPdf';
import { can, pathCapability } from '../src/lib/auth/permissions';

const D = '2026-11-30';
let rid = 0;
const rate = (kind: string, subject: string, value: number, unit: string): RateRow => ({ id: ++rid, kind, subject, value, unit, effectiveFrom: '2026-11-25' });
const RATES: RateRow[] = [
  rate('RM_RATE', 'FLAT25X3', 49.8, 'Rs/kg'),
  rate('FAB_RATE', 'CLAMP_30_25', 2.85, 'Rs/kg'),
  rate('GALV_RATE', 'DEFAULT', 4.03, 'Rs/kg black'),
  rate('ZINC_PCT', 'DEFAULT', 3.8, '%'),
  rate('ZINC_RATE', 'DEFAULT', 389, 'Rs/kg'),
  rate('GALV_TRANSPORT', 'DEFAULT', 0.5, 'Rs/kg'),
  rate('FREIGHT_MT', 'ASSAM', 5000, 'Rs/MT'),
  rate('INTEREST_PCT', 'DEFAULT', 1, '%'),
  rate('CREDIT_DAYS', 'DEFAULT', 45, 'days'),
  rate('LC_BG_PCT', 'DEFAULT', 0.5, '%'),
  rate('INSPECTION', 'DEFAULT', 0.25, 'Rs/kg'),
  rate('PACKING', 'DEFAULT', 0.3, 'Rs/kg'),
  rate('VA_PCT', 'DEFAULT', 12, '%'),
  rate('MIN_VA_PCT', 'DEFAULT', 8, '%'),
  rate('WASTAGE_PCT', 'DEFAULT', 2, '%'),
];
const line = (rowNo: number, lengthMm: number, sets: number): CostLineInput => ({
  rowNo,
  markNo: `ES${rowNo}`,
  description: 'GI earthing strip',
  section: 'Flat 25x3',
  sectionKey: 'FLAT25X3',
  lengthMm,
  qtyPerSet: 1,
  kgPerM: 0.589,
  unitWtKg: null,
  category: 'STRUCTURE',
  scope: 'IN_SCOPE',
  nonBillable: false,
  rateKey: null,
  sets,
  group: null,
  fabCat: 'CLAMP_30_25',
});
const cost = (galvanised: boolean) =>
  computeCosting({
    lines: [line(1, 1000, 500), line(2, 2500, 500)],
    galvanised,
    billingBasis: galvanised ? 'GALV' : 'BLACK',
    destState: 'Assam',
    vaPct: null,
    quoteDate: D,
    sectionKgm: { FLAT25X3: 0.589 },
    purchaseItems: { FLAT25X3: 'Flat 25x3' },
    planWastagePct: {},
    rates: RATES,
  });
const header = (o: Partial<SheetHeader> = {}): SheetHeader => ({
  docketNo: 'CEE-000540',
  partyName: 'Laser Power & Infra Limited',
  itemId: 5777,
  itemName: 'GI Earthing Strip 25x3',
  qty: '500',
  uom: 'SET',
  finish: 'Hot-dip galvanised',
  costingId: 34,
  status: 'DRAFT',
  preparedBy: 'Minmoy Dholey',
  bomId: 15,
  billingBasis: 'GALV',
  ...o,
});

test('cost build-up heads add up to the stored structure cost (galvanising split into labour + zinc + transport)', () => {
  const res = cost(true);
  const bu = costBuildUp(res, res.ratesUsed);
  // Heads are stored per set rounded to paise: at most half a paisa per head per set apart.
  assert.ok(Math.abs(bu.headsTotal - res.structure.cost) <= 0.005 * 9 * 1000, `${bu.headsTotal} vs ${res.structure.cost}`);
  // The sheet shows that difference as a rounding row, so the build-up still ends on the stored cost.
  const m = costingSheetModel({ header: header(), detail: { quoteDate: D, result: res }, bomLines: [] });
  const heads = m.buildUp.slice(0, m.buildUp.findIndex((b) => b.head === 'Structure cost')).filter((b) => !b.sub || b.head.startsWith('less') || b.head.startsWith('rounding'));
  assert.ok(Math.abs(heads.reduce((a, b) => a + (b.amount ?? 0), 0) - res.structure.cost) < 0.02);
  assert.ok(bu.galv > 0);
  assert.ok(Math.abs(bu.galvLabour + bu.zinc + bu.galvTransport - bu.galv) < 0.02);
  // zinc = 3.8% x Rs 389 x black kg; transport = Rs 0.5 x black kg
  assert.ok(Math.abs(bu.zinc - 0.038 * 389 * res.structure.blackWtKg) <= 0.01 * 1000); // per-line split, paise per set x 1000 sets
  assert.ok(Math.abs(bu.galvTransport - 0.5 * res.structure.blackWtKg) <= 0.01 * 1000);
  assert.ok(Math.abs(bu.galvLabour - 4.03 * res.structure.blackWtKg) <= 0.01 * 1000); // galv / weights stored per set (paise, grams) x 1000 sets
  assert.ok(bu.freight > 0 && bu.interest > 0 && bu.lcbg > 0);
});

test('MS (black) costing: no galvanising labour / zinc / transport', () => {
  const res = cost(false);
  const bu = costBuildUp(res, res.ratesUsed);
  assert.equal(bu.galv, 0);
  assert.equal(bu.zinc, 0);
  assert.equal(bu.galvTransport, 0);
  const m = costingSheetModel({ header: header({ finish: 'MS (black)', billingBasis: 'BLACK' }), detail: { quoteDate: D, result: res }, bomLines: [] });
  assert.ok(m.buildUp.some((b) => b.head === 'Galvanising' && b.amount === 0));
  assert.ok(!m.buildUp.some((b) => b.head === 'zinc'));
});

test('sheet model: header, BOM with lengths, totals and offer in the enquiry unit match the costing', () => {
  const res = cost(true);
  const m = costingSheetModel({
    header: header(),
    detail: { quoteDate: D, result: res, ratesUsed: res.ratesUsed },
    bomLines: [
      { rowNo: 1, description: 'Strip 1 m', lengthMm: 1000 },
      { rowNo: 2, description: 'Strip 2.5 m', lengthMm: 2500 },
    ],
  });
  assert.equal(m.status, 'DRAFT');
  assert.ok(m.header.some(([k, v]) => k === 'Costing' && v.startsWith('#34 – DRAFT')));
  const rows = m.bom.rows.filter((r): r is { cells: string[]; flagged: boolean } => 'cells' in r);
  assert.equal(rows.length, 2);
  assert.equal(rows[1].cells[2], 'Strip 2.5 m');
  assert.equal(rows[1].cells[4], '2500');
  const final = m.buildUp.find((b) => b.head === 'Final price (before GST)')!;
  assert.equal(final.amount, res.grandSell);
  assert.equal(m.buildUp.find((b) => b.head === 'Structure cost')!.amount, res.structure.cost);
  // No stored offer (older costing): worked out with offerRate, per set = Rs/kg x kg/set.
  const o = legacyOffer({ quoteDate: D, result: res }, { qty: '500', uom: 'SET' })!;
  assert.equal(o.unit, 'SET');
  assert.equal(o.kgPerUnit, Math.round((res.structure.billedWtKg / 500) * 1000) / 1000);
  assert.ok(m.offer.some(([k]) => k === 'Offer rate per set'));
  assert.ok(m.offer.some(([k]) => k === 'Note'));
  assert.ok(m.rates.some((r) => r[0] === 'Zinc rate' && r[3] === '2026-11-25'));
});

test('costing PDF renders, A4, internal mark in the footer; file name is safe', async () => {
  const res = cost(true);
  const m = costingSheetModel({ header: header({ status: 'APPLIED' }), detail: { quoteDate: D, result: res }, bomLines: [] });
  const bytes = await renderCostingSheetPdf([m, m], {
    title: 'Costing – CEE-000540',
    generatedBy: 'test',
    generatedAt: '30 Nov 2026',
    summary: { heading: 'CEE-000540', lines: [], rows: [{ itemId: 5777, item: 'strip', qty: '500 SET', costing: '#34 draft', ratePerKg: 86.14, offerRate: '52.63/m', value: 1000 }], total: 1000 },
  });
  const doc = await PDFDocument.load(bytes);
  assert.ok(doc.getPageCount() >= 3);
  const { width, height } = doc.getPage(0).getSize();
  assert.ok(Math.abs(width - 595.28) < 1 && Math.abs(height - 841.89) < 1);
  assert.equal(doc.getSubject(), 'INTERNAL – not for the customer');
  assert.equal(costingPdfName('CEE-000533', 5758, 18), 'Costing_CEE-000533_item5758_C18.pdf');
  assert.equal(costingPdfName('CEE/000 533', null, null), 'Costing_CEE_000_533_all-items.pdf');
  assert.equal(inrFmt(1062178.66), '10,62,178.66');
});

test('costing PDF route: costing.view only (Production refused by the proxy rule)', () => {
  assert.equal(pathCapability('/api/costing/5758/pdf'), 'costing.view');
  assert.equal(pathCapability('/api/costing/docket/395/pdf'), 'costing.view');
  assert.ok(!can('Production', 'costing.view'));
  // Puja 07-12-2026: cost calculation only Admin / Management / logins with Costing access (Tanmay, Arpan).
  for (const r of ['Admin', 'Management', 'User+Costing', 'Costing']) assert.ok(can(r, 'costing.view'), r);
  for (const r of ['User', 'Viewer', 'Accounts', 'Execution', 'Guest']) assert.ok(!can(r, 'costing.view'), r);
  assert.ok(can('User+Costing', 'costing.edit') && !can('User', 'costing.edit'));
  assert.equal(pathCapability('/costing/enquiries'), 'dockets.view');
  assert.equal(pathCapability('/costing/enquiries/12/offer'), 'costing.view');
});
