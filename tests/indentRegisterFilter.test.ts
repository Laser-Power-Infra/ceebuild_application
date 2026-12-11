import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { LotUsed, RegisterRow } from '../src/lib/rm/indentRegister';
import {
  ANY,
  NONE,
  NO_PO,
  NO_REGISTER_FILTER,
  clearFacet,
  clearFilters,
  filterRegister,
  hasRegisterFilter,
  parseRegisterFilter,
  registerFilterChips,
  registerFilterParams,
  registerFilterText,
  registerView,
  withRegisterFilter,
  type RegisterFilter,
} from '../src/lib/rm/indentRegisterFilter';

// RM indent register filters (Puja 11-12-2026: "Add section filters on the RM indent page – rather give all possible
// filters on the tab for RM indent"). Rows as the register builds them (issued indents only, tracked by indent no.).

let n = 0;
function row(over: Partial<RegisterRow>): RegisterRow {
  n++;
  return {
    key: `k${n}`,
    orderId: 26,
    indentId: 10,
    indentNo: 'IND-26-1',
    indentKind: 'PRIMARY',
    indentStatus: 'ISSUED',
    indentStatusLabel: 'Issued',
    sectionKey: 'FLAT50X6',
    sectionLabel: 'Flat 50x6',
    lengthMm: 6000,
    lengthType: 'Standard 6 m',
    marks: [],
    qty: 10,
    qtyUnit: 'bars',
    qtyFromStock: 0,
    qtyAlreadyCut: 0,
    qtyToBuy: 10,
    requiredKg: 1000,
    fromStockKg: 0,
    alreadyCutKg: 0,
    toBuyKg: 1000,
    receivedKg: 0,
    supplyStatus: 'To buy',
    status: 'To buy',
    orderedTo: 'Not yet ordered',
    orderedToKeys: ['Not yet ordered'],
    poRef: null,
    deliveryDate: null,
    lots: [],
    holdReason: null,
    lineIds: [n],
    ...over,
  };
}
const lot = (kind: LotUsed['kind'], name: string): LotUsed => ({ kind, lot: name, lengthMm: 6000, bars: 2, pcs: 4, kg: 70, markNo: null, assignedAt: '2026-12-05', assignedBy: 'Satya', basis: 'Planned on IND-26-1' });

const HOLD = 'BOM/drawing on hold – awaiting client confirmation';
const rows: RegisterRow[] = [
  row({ marks: ['M1', 'M2'], requiredKg: 8478, toBuyKg: 8478, orderedTo: 'Ordered to Aanchal', orderedToKeys: ['Aanchal'], poRef: 'R-PO-138', status: 'Ordered', supplyStatus: 'Ordered', deliveryDate: '2026-12-20' }),
  row({ sectionKey: 'FLAT40X5', sectionLabel: 'Flat 40x5', marks: ['SC-1'], requiredKg: 500, toBuyKg: 500, holdReason: HOLD, status: 'Hold' }),
  row({ sectionKey: 'ISA40X40X5', sectionLabel: 'ISA 40x40x5', lengthMm: 5400, lengthType: 'Custom cut length', marks: ['M4'], requiredKg: 2100, toBuyKg: 2100, orderedTo: 'Local purchase – Avirup', orderedToKeys: ['Local purchase – Avirup'], deliveryDate: '2026-12-02' }),
  row({ lengthType: 'Store stock length', qtyFromStock: 27, qtyToBuy: 0, requiredKg: 381.51, fromStockKg: 381.51, toBuyKg: 0, status: 'Met from stock', supplyStatus: 'Met from stock', orderedTo: 'From stock', orderedToKeys: ['From stock'], marks: ['M3'], lots: [lot('STORE', 'Store row #23'), lot('STORE', 'Store row #69')] }),
  row({ orderId: 29, indentId: 20, indentNo: 'IND-29-1', indentKind: 'SUPPLEMENTARY', sectionKey: 'FLAT75X6', sectionLabel: 'Flat 75x6', lengthMm: 5500, lengthType: 'Custom cut length', marks: ['F-1'], requiredKg: 1050, toBuyKg: 1050, status: 'Received', supplyStatus: 'Received', orderedTo: 'Ordered to Aanchal', orderedToKeys: ['Aanchal'], poRef: 'R-PO-201, R-PO-205' }),
  row({ orderId: 29, indentId: 21, indentNo: 'IND-29-2', sectionKey: 'ISA75X75X6', sectionLabel: 'ISA 75x75x6', lengthMm: 1200, lengthType: 'Received bars (given to the order)', qtyUnit: 'bars', requiredKg: 408, fromStockKg: 408, toBuyKg: 0, status: 'Met from stock', supplyStatus: 'Met from stock', orderedToKeys: ['From stock'], lots: [lot('RECEIVED', 'Received lot – Aanchal 04-12-2026, indent IND-30-1, ISA 75x75x6 5000 mm')] }),
];
const F = (p: Partial<RegisterFilter>): RegisterFilter => ({ ...NO_REGISTER_FILTER, ...p });
const keys = (rs: RegisterRow[]) => rs.map((r) => `${r.indentNo}|${r.sectionLabel}|${r.lengthMm}`);

test('section multi-select: any of the chosen sections; the tab counts and totals follow the filter', () => {
  const v = registerView(rows, F({ sec: ['FLAT50X6', 'ISA40X40X5'] }));
  assert.deepEqual(keys(v.shown), ['IND-26-1|Flat 50x6|6000', 'IND-26-1|ISA 40x40x5|5400', 'IND-26-1|Flat 50x6|6000']);
  assert.equal(v.counts.All, 3);
  assert.equal(v.counts['To buy'], 1);
  assert.equal(v.counts.Ordered, 1);
  assert.equal(v.counts['Met from stock'], 1);
  assert.equal(v.counts.Hold, 0);
  assert.deepEqual(v.totals, { requiredKg: 10959.51, fromStockKg: 381.51, alreadyCutKg: 0, toBuyKg: 10578 });
  // Section choices: every section of the register with its count on the other filters (labels, sorted).
  assert.deepEqual(
    v.choices.sec.map((c) => [c.label, c.count]),
    [
      ['Flat 40x5', 1],
      ['Flat 50x6', 2],
      ['Flat 75x6', 1],
      ['ISA 40x40x5', 1],
      ['ISA 75x75x6', 1],
    ],
  );
  // With a tab, the table is the tab; the tab chips keep counting every tab.
  const t = registerView(rows, F({ sec: ['FLAT50X6', 'ISA40X40X5'], tab: 'Met from stock' }));
  assert.equal(t.shown.length, 1);
  assert.equal(t.counts.All, 3);
  assert.deepEqual(t.totals, { requiredKg: 381.51, fromStockKg: 381.51, alreadyCutKg: 0, toBuyKg: 0 });
});

test('length from / to, length type, MT range', () => {
  assert.deepEqual(keys(filterRegister(rows, F({ lmin: 5000, lmax: 5600 }))), ['IND-26-1|ISA 40x40x5|5400', 'IND-29-1|Flat 75x6|5500']);
  assert.deepEqual(keys(filterRegister(rows, F({ lmax: 1200 }))), ['IND-29-2|ISA 75x75x6|1200']);
  assert.equal(filterRegister(rows, F({ ltype: ['Custom cut length'] })).length, 2);
  assert.equal(filterRegister(rows, F({ ltype: ['Store stock length', 'Received bars (given to the order)'] })).length, 2);
  assert.deepEqual(keys(filterRegister(rows, F({ mtmin: 1, mtmax: 2.1 }))), ['IND-26-1|ISA 40x40x5|5400', 'IND-29-1|Flat 75x6|5500']);
});

test('indent no., indent type, ordered to, supplier PO (several per line), mark text', () => {
  assert.equal(filterRegister(rows, F({ ind: ['IND-29-1', 'IND-29-2'] })).length, 2);
  assert.deepEqual(keys(filterRegister(rows, F({ ityp: 'SUPPLEMENTARY' }))), ['IND-29-1|Flat 75x6|5500']);
  assert.equal(filterRegister(rows, F({ ityp: 'PRIMARY' })).length, 5);
  assert.equal(filterRegister(rows, F({ oto: ['Aanchal'] })).length, 2);
  assert.equal(filterRegister(rows, F({ oto: ['Local purchase – Avirup', 'Not yet ordered'] })).length, 2);
  assert.deepEqual(keys(filterRegister(rows, F({ po: ['R-PO-205'] }))), ['IND-29-1|Flat 75x6|5500']);
  assert.equal(filterRegister(rows, F({ po: [NO_PO] })).length, 4);
  // Mark: text inside a mark, symbols ignored (sc1 = SC-1).
  assert.deepEqual(keys(filterRegister(rows, F({ mark: 'sc1' }))), ['IND-26-1|Flat 40x5|6000']);
  assert.equal(filterRegister(rows, F({ mark: 'M' })).length, 3);
  const v = registerView(rows, F({}));
  assert.deepEqual(v.choices.ind.map((c) => [c.value, c.count]), [['IND-26-1', 4], ['IND-29-1', 1], ['IND-29-2', 1]]);
  assert.deepEqual(v.choices.ityp.map((c) => [c.value, c.count]), [['PRIMARY', 5], ['SUPPLEMENTARY', 1]]);
  assert.deepEqual(v.choices.po.map((c) => [c.value, c.count]), [[NO_PO, 4], ['R-PO-138', 1], ['R-PO-201', 1], ['R-PO-205', 1]]);
});

test('hold reason, due date (lines with a date only), stock lot kind', () => {
  assert.equal(filterRegister(rows, F({ hold: ANY })).length, 1);
  assert.equal(filterRegister(rows, F({ hold: NONE })).length, 5);
  assert.equal(filterRegister(rows, F({ hold: HOLD })).length, 1);
  assert.deepEqual(keys(filterRegister(rows, F({ dfrom: '2026-12-10' }))), ['IND-26-1|Flat 50x6|6000']);
  assert.deepEqual(keys(filterRegister(rows, F({ dto: '2026-12-10' }))), ['IND-26-1|ISA 40x40x5|5400']);
  assert.equal(filterRegister(rows, F({ dfrom: '2026-12-01', dto: '2026-12-31' })).length, 2);
  assert.equal(filterRegister(rows, F({ lot: ANY })).length, 2);
  assert.equal(filterRegister(rows, F({ lot: NONE })).length, 4);
  assert.deepEqual(keys(filterRegister(rows, F({ lot: 'RECEIVED' }))), ['IND-29-2|ISA 75x75x6|1200']);
  const v = registerView(rows, F({ sec: ['FLAT50X6'] }));
  assert.deepEqual(v.choices.lot.map((c) => [c.value, c.count]), [[ANY, 1], [NONE, 1], ['STORE', 1], ['RECEIVED', 0], ['ALLOCATED', 0]]);
  assert.deepEqual(v.choices.hold.map((c) => c.value), [ANY, NONE, HOLD]);
});

test('search: every word in the line’s own words (indent, section, marks, supplier, lot) – no client data needed', () => {
  assert.equal(filterRegister(rows, F({ q: 'aanchal' })).length, 3);
  assert.deepEqual(keys(filterRegister(rows, F({ q: 'store #69' }))), ['IND-26-1|Flat 50x6|6000']);
  assert.deepEqual(keys(filterRegister(rows, F({ q: 'IND-29 flat' }))), ['IND-29-1|Flat 75x6|5500']);
  assert.equal(filterRegister(rows, F({ q: 'N926Y-00023' })).length, 0);
});

test('filters combine; facet counts skip their own facet', () => {
  const f = F({ sec: ['FLAT50X6'], oto: ['Aanchal'] });
  assert.deepEqual(keys(filterRegister(rows, f)), ['IND-26-1|Flat 50x6|6000']);
  const v = registerView(rows, f);
  // Ordered-to counts on Flat 50x6 only; section counts on Aanchal only.
  assert.deepEqual(v.choices.oto.find((c) => c.value === 'From stock')!.count, 1);
  assert.deepEqual(v.choices.sec.find((c) => c.value === 'FLAT75X6')!.count, 1);
  assert.deepEqual(v.choices.sec.find((c) => c.value === 'FLAT40X5')!.count, 0);
});

test('URL: params round-trip, other params kept, junk ignored, order page tab kept apart', () => {
  const f = F({ tab: 'To buy', sec: ['FLAT50X6', 'ISA40X40X5'], lmin: 1000, ltype: ['Custom cut length'], ind: ['IND-26-1'], ityp: 'PRIMARY', oto: ['Local purchase – Avirup'], po: [NO_PO], mark: 'M3', hold: ANY, dfrom: '2026-12-01', dto: '2026-12-31', lot: 'STORE', mtmin: 0.5, mtmax: 9, q: 'aanchal 6000' });
  const href = withRegisterFilter('/orders/26?tab=indent#x', f);
  assert.ok(href.startsWith('/orders/26?tab=indent&rt=To+buy&rsec=FLAT50X6&rsec=ISA40X40X5'));
  assert.ok(href.endsWith('#x'));
  const back = parseRegisterFilter(href.slice(href.indexOf('?'), href.indexOf('#')));
  assert.deepEqual(back, f);
  // Replacing: the old register params go, the rest stay.
  assert.equal(withRegisterFilter(href, NO_REGISTER_FILTER), '/orders/26?tab=indent#x');
  assert.equal(withRegisterFilter('/planning/indent', NO_REGISTER_FILTER, { tab: 'indent' }), '/planning/indent?tab=indent');
  // Page search params (Next.js record) read the same.
  assert.deepEqual(parseRegisterFilter({ rsec: ['A', 'B'], rlmin: '1000', rt: 'Hold' }), F({ sec: ['A', 'B'], lmin: 1000, tab: 'Hold' }));
  assert.deepEqual(parseRegisterFilter('?rt=Bogus&rlmin=-5&rmtmax=x&rdf=11-12-2026&rlot=WHAT&rityp=DRAFT&tab=bom'), NO_REGISTER_FILTER);
  assert.deepEqual(registerFilterParams(NO_REGISTER_FILTER), []);
});

test('chips, clear one, clear all (tab kept), filter text for Excel', () => {
  const f = F({ tab: 'Ordered', sec: ['FLAT50X6'], lmin: 1000, hold: NONE, dfrom: '2026-12-01', q: 'aanchal' });
  const labels = new Map([['FLAT50X6', 'Flat 50x6']]);
  assert.deepEqual(registerFilterChips(f, labels).map((c) => c.text), ['Section: Flat 50x6', 'Length 1000 – … mm', 'Not on hold', 'Due 01-12-2026 – …', 'Search "aanchal"']);
  assert.equal(registerFilterText(f, labels), 'Tab: Ordered · Section: Flat 50x6 · Length 1000 – … mm · Not on hold · Due 01-12-2026 – … · Search "aanchal"');
  assert.deepEqual(clearFacet(f, 'len'), { ...f, lmin: null, lmax: null });
  assert.deepEqual(clearFacet(f, 'sec').sec, []);
  assert.equal(clearFacet(f, 'tab').tab, 'All');
  assert.equal(hasRegisterFilter(f), true);
  assert.deepEqual(clearFilters(f), F({ tab: 'Ordered' }));
  assert.equal(hasRegisterFilter(F({ tab: 'Hold' })), false);
  assert.equal(registerFilterText(NO_REGISTER_FILTER), 'No filter');
  // No client data in a chip: there is no order / party / PO filter at all.
  assert.ok(!Object.keys(NO_REGISTER_FILTER).some((k) => /order|client|party|docket/i.test(k)));
});
