import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  contractFor,
  DEFAULT_RECON,
  partyMatches,
  processKey,
  qtyToKg,
  reconcileJobwork,
  reconcilePurchase,
  sectionMatches,
  type AppJobMove,
  type AppPoLine,
  type JobContract,
  type TallyJobRow,
  type TallyPurchaseRow,
} from '../src/lib/finance/reconcile';
import { markFeatureCounts, unitLabour, type ContractLine, type ProdCount } from '../src/lib/finance/profit';

const asOf = '2026-12-02';
const po = (o: Partial<AppPoLine>): AppPoLine => ({ id: 1, orderId: 5, poNumber: '42008150', indentNo: 'IND-1', ref: 'CB/PO/101', refDate: '2026-11-01', vendor: 'Aanchal Ispat Pvt Ltd', sectionKey: 'ISA50X50X6', sectionLabel: 'Angle 50x50x6', kg: 1000, rate: 49.8, ...o });
const tp = (o: Partial<TallyPurchaseRow>): TallyPurchaseRow => ({ id: 't1', date: '2026-11-10', voucherNo: 'P-1', party: 'AANCHAL ISPAT', ref: 'CB/PO/101', item: 'MS Angle 50 x 50 x 6', qtyKg: 1000, amount: 49800, isRm: true, ...o });

test('helpers: section, party, unit, process', () => {
  assert.equal(sectionMatches('MS Angle 50 x 50 x 6 mm', 'ISA50X50X6'), true);
  assert.equal(sectionMatches('MS Angle 50 x 50 x 5', 'ISA50X50X6'), false);
  assert.equal(sectionMatches('ISMC 100', 'ISMC100X50'), true);
  assert.equal(sectionMatches('Channel 100', 'ISA100X100X8'), false);
  assert.equal(partyMatches('M/s Aanchal Ispat Pvt. Ltd.', 'AANCHAL ISPAT'), true);
  assert.equal(partyMatches('Sinha Galvanisers', 'Bineet Enterprise'), false);
  assert.equal(qtyToKg(1.5, 'MT'), 1500);
  assert.equal(qtyToKg(1500, 'Kgs'), 1500);
  assert.equal(processKey('Hot dip galvanizing'), 'GALV');
});

test('purchase: clean match gives no exception', () => {
  const r = reconcilePurchase([po({})], [tp({})], DEFAULT_RECON, asOf);
  assert.equal(r.exceptions.length, 0);
  assert.equal(r.counts.matchedGroups, 1);
});

test('purchase: both directions', () => {
  const r = reconcilePurchase([po({ ref: 'CB/PO/202', refDate: '2026-10-01' })], [tp({ ref: 'CB/PO/999' }), tp({ id: 't2', ref: null, isRm: false, item: 'Freight' })], DEFAULT_RECON, asOf);
  const kinds = r.exceptions.map((e) => e.kind).sort();
  assert.deepEqual(kinds, ['PO_NO_PURCHASE', 'PURCHASE_NO_PO']);
  assert.equal(r.counts.tallyOther, 1);
  // a recent PO line is waiting, not flagged
  const w = reconcilePurchase([po({ refDate: '2026-11-25' })], [], DEFAULT_RECON, asOf);
  assert.equal(w.exceptions.length, 0);
  assert.equal(w.counts.waiting, 1);
});

test('purchase: qty and rate beyond tolerance; short inside wait not flagged', () => {
  const r = reconcilePurchase([po({})], [tp({ qtyKg: 1100, amount: 1100 * 52 })], DEFAULT_RECON, asOf);
  assert.deepEqual(r.exceptions.map((e) => e.kind).sort(), ['QTY_DIFF', 'RATE_DIFF']);
  const q = r.exceptions.find((e) => e.kind === 'QTY_DIFF')!;
  assert.equal(q.diffPct, 10);
  const short = reconcilePurchase([po({ refDate: '2026-11-25' })], [tp({ qtyKg: 500, amount: 500 * 49.8 })], DEFAULT_RECON, asOf);
  assert.equal(short.exceptions.length, 0);
  const inTol = reconcilePurchase([po({})], [tp({ qtyKg: 1005, amount: 1005 * 50 })], DEFAULT_RECON, asOf);
  assert.equal(inTol.exceptions.length, 0);
});

test('purchase: section-wise compare inside one PO, and PO line without ref matched by supplier + section', () => {
  const app = [po({ id: 1 }), po({ id: 2, sectionKey: 'ISMC100X50', sectionLabel: 'ISMC 100x50', kg: 2000 })];
  const r = reconcilePurchase(app, [tp({}), tp({ id: 't2', item: 'ISMC 100 x 50', qtyKg: 1500, amount: 1500 * 49.8 })], DEFAULT_RECON, asOf);
  assert.equal(r.exceptions.length, 1);
  assert.equal(r.exceptions[0].kind, 'QTY_DIFF');
  assert.equal(r.exceptions[0].section, 'ISMC 100x50');
  const nr = reconcilePurchase([po({ ref: null })], [tp({ ref: null })], DEFAULT_RECON, asOf);
  assert.equal(nr.exceptions.length, 0);
});

const mv = (o: Partial<AppJobMove>): AppJobMove => ({ id: 'G:1', kind: 'GALV', direction: 'IN', challanNo: 'GC-101', partyRef: null, date: '2026-11-05', party: 'Sinha Galvanisers', partyId: 7, orderIds: [5], poNumbers: ['42008150'], kg: 1000, pieces: 200, process: 'GALVANISING', ...o });
const tj = (o: Partial<TallyJobRow>): TallyJobRow => ({ id: 'j1', date: '2026-11-20', voucherNo: 'JW-1', party: 'SINHA GALVANISERS', partyId: 7, challanNo: 'GC 101', ref: null, process: 'Galvanising', qtyKg: 1000, amount: 4030, ...o });
const kc: JobContract[] = [{ partyId: 7, process: 'GALVANISING', rateBasis: 'KG', rate: 4.03, effectiveFrom: '2026-04-01', validTo: null }];

test('job work: clean match against contract', () => {
  const r = reconcileJobwork([mv({ id: 'G:0', direction: 'OUT' }), mv({})], [tj({})], kc, DEFAULT_RECON, asOf);
  assert.equal(r.exceptions.length, 0);
  assert.equal(r.counts.matchedRows, 1);
});

test('job work: both directions, qty, rate and missing contract', () => {
  const r = reconcileJobwork([mv({ id: 'G:2', challanNo: 'GC-102', date: '2026-10-01' })], [tj({ challanNo: 'XX-55' })], kc, DEFAULT_RECON, asOf);
  assert.deepEqual(r.exceptions.map((e) => e.kind).sort(), ['JW_NO_MOVEMENT', 'MOVEMENT_NO_CHARGE']);
  const q = reconcileJobwork([mv({})], [tj({ qtyKg: 1100, amount: 1100 * 4.5 })], kc, DEFAULT_RECON, asOf);
  assert.deepEqual(q.exceptions.map((e) => e.kind).sort(), ['JW_QTY_DIFF', 'JW_RATE_DIFF']);
  assert.equal(q.exceptions.find((e) => e.kind === 'JW_RATE_DIFF')!.expected, 4433);
  const n = reconcileJobwork([mv({})], [tj({ partyId: 99 })], kc, DEFAULT_RECON, asOf);
  assert.deepEqual(n.exceptions.map((e) => e.kind), ['JW_NO_CONTRACT']);
  // matched by PO + party when Tally has no challan no.
  const p = reconcileJobwork([mv({})], [tj({ challanNo: null, ref: 'PO 42008150' })], kc, DEFAULT_RECON, asOf);
  assert.equal(p.exceptions.length, 0);
  // recent return is waiting
  const w = reconcileJobwork([mv({ date: '2026-11-28' })], [], kc, DEFAULT_RECON, asOf);
  assert.equal(w.counts.waiting, 1);
  assert.equal(w.exceptions.length, 0);
});

test('contractFor: latest line, per-process, validity', () => {
  const lines: JobContract[] = [...kc, { partyId: 7, process: null, rateBasis: 'KG', rate: 4.2, effectiveFrom: '2026-10-01', validTo: null }, { partyId: 7, process: 'THREADING', rateBasis: 'PIECE', rate: 3, effectiveFrom: '2026-01-01', validTo: '2026-03-31' }];
  assert.equal(contractFor(lines, 7, '2026-11-01', 'galvanizing')!.rate, 4.2);
  assert.equal(contractFor(lines, 7, '2026-09-01', 'galvanizing')!.rate, 4.03);
  assert.equal(contractFor(lines, 7, '2026-11-01', 'threading')!.rate, 4.2);
  assert.equal(contractFor(lines, 8, '2026-11-01', null), null);
});

test('fabrication labour per piece / hole / cut / metre of weld', () => {
  const cl = (o: Partial<ContractLine>): ContractLine => ({ partyId: 1, partyName: 'Contractor', process: null, rateBasis: 'PIECE', rate: 2, effectiveFrom: '2026-01-01', validTo: null, sizeFromMm: null, sizeToMm: null, ...o });
  const pe = (o: Partial<ProdCount>): ProdCount => ({ date: '2026-11-10', ref: 'PE', markNo: 'M1', operation: 'CROPPING', pieces: 100, sectionKey: 'ISA50X50X6', holesPerPc: 4, weldMPerPc: null, ...o });
  const lines = [cl({ rateBasis: 'CUT', rate: 1.5 }), cl({ rateBasis: 'HOLE', process: 'HOLING / PUNCHING', rate: 0.5 }), cl({ rateBasis: 'RM_WELD', rate: 20 }), cl({ rateBasis: 'PIECE', process: 'BENDING', rate: 3, sizeFromMm: 60, sizeToMm: 200 })];
  const r = unitLabour(lines, [pe({}), pe({ operation: 'PUNCHING' }), pe({ operation: 'WELDING' }), pe({ operation: 'BENDING' })]);
  const amt = (b: string) => r.items.filter((i) => i.basis === b).reduce((a, i) => a + i.amount, 0);
  assert.equal(amt('CUT'), 150);
  assert.equal(amt('HOLE'), 200);
  assert.equal(amt('RM_WELD'), 0);
  assert.equal(amt('PIECE'), 0); // section 50 mm outside the 60–200 band
  assert.equal(r.missing.length, 1);
  assert.match(r.missing[0], /Weld length of mark M1/);
  assert.deepEqual(markFeatureCounts([]), { holesPerPc: null, weldMPerPc: null });
  assert.deepEqual(markFeatureCounts([{ kind: 'HOLE', count: null, positions: '50, 475, 1600', weldLength: null }, { kind: 'WELD', count: 2, positions: null, weldLength: 150 }]), { holesPerPc: 3, weldMPerPc: 0.3 });
});
