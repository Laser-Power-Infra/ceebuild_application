import { test } from 'node:test';
import assert from 'node:assert/strict';
import { barsToBuy, canSupply, indentLinePieces, lineBalance, lineCoverage, matchStock, requestsOf, type DemandPiece, type StockRowIn, type Substitution } from '../src/lib/rm/stockToIndents';

const S = { kerfMm: 3, endAllowanceMm: 0, minOffcutMm: 300, maxScrapPct: 15 };
let n = 0;
const dem = (p: Partial<DemandPiece>): DemandPiece => {
  const d = { lineId: ++n, orderId: 1, poNumber: 'PO-1', indentNo: 'IND-1-1', markNo: 'A1', sectionKey: 'FLAT40X5', lengthMm: 1000, pcs: 10, rank: null, deliveryDue: null, ...p };
  return { ...d, key: p.key ?? `${d.lineId}|${d.markNo}|${d.lengthMm}` };
};
const row = (p: Partial<StockRowIn>): StockRowIn => ({ stockId: 1, ref: `Store #${p.stockId ?? 1}`, source: 'FREE', sectionKey: 'FLAT40X5', section: 'Flat 40x5', lengthMm: 6000, qty: 5, ...p });
const totalBars = (r: ReturnType<typeof matchStock>, ref: string) => r.uses.filter((u) => u.ref === ref).reduce((a, u) => a + u.bars, 0);

test('same section only: another section is never used without a substitution', () => {
  const r = matchStock([dem({ sectionKey: 'FLAT40X5' })], [row({ sectionKey: 'FLAT45X5', section: 'Flat 45x5' })], [], S);
  assert.equal(r.uses.length, 0);
  assert.equal(r.left[0].barsLeft, 5);
});

test('substitution only for its order and only one way (need 40x5 <- use 45x5, never the reverse)', () => {
  const subs: Substitution[] = [{ orderId: 7, needKey: 'FLAT40X5', useKey: 'FLAT45X5' }];
  assert.equal(canSupply('FLAT40X5', 'FLAT45X5', 7, subs), 'SUB');
  assert.equal(canSupply('FLAT45X5', 'FLAT40X5', 7, subs), null);
  assert.equal(canSupply('FLAT40X5', 'FLAT45X5', 8, subs), null);
  assert.equal(canSupply('ISA65X65X6', 'ISA65X65X6', 8, subs), 'SAME');
  const r = matchStock(
    [dem({ orderId: 7, poNumber: 'PO-112', sectionKey: 'FLAT40X5', lengthMm: 1997, pcs: 3 }), dem({ orderId: 8, poNumber: 'PO-X', sectionKey: 'FLAT40X5', lengthMm: 1997, pcs: 3 })],
    [row({ stockId: 2, ref: 'Store #2', sectionKey: 'FLAT45X5', qty: 3 })],
    subs,
    S,
  );
  assert.ok(r.uses.length > 0);
  assert.ok(r.uses.every((u) => u.orderId === 7 && u.substitution));
  // reverse: an order needing 45x5 cannot take 40x5 stock
  const rev = matchStock([dem({ orderId: 7, sectionKey: 'FLAT45X5', lengthMm: 1000 })], [row({ sectionKey: 'FLAT40X5' })], subs, S);
  assert.equal(rev.uses.length, 0);
});

test('a bar over the scrap limit is not taken but listed as an option', () => {
  // 1500 offcut for one 1200 piece: left 300 -> back to the store; 1000 offcut for 800: 200 scrap = 20 % > 15 %
  const r = matchStock([dem({ lengthMm: 800, pcs: 1 })], [row({ stockId: 3, ref: 'Store #3', source: 'OFFCUT', lengthMm: 1000, qty: 2 })], [], S);
  assert.equal(r.uses.length, 0);
  assert.equal(r.options.length, 1);
  assert.equal(r.options[0].scrapPct, 20);
  assert.equal(r.left[0].barsLeft, 2);
  const ok = matchStock([dem({ lengthMm: 1197, pcs: 1 })], [row({ stockId: 4, ref: 'Store #4', source: 'OFFCUT', lengthMm: 1500, qty: 1 })], [], S);
  assert.equal(ok.uses.length, 1);
  assert.equal(ok.uses[0].remnantTo, 'OFFCUT_STORE');
  assert.equal(ok.uses[0].scrapPct, 0.2); // pieces 1197 + kerf 3, remnant 300 back to store
});

test('never the same bar twice: bars used never exceed the row and each piece is supplied once', () => {
  const d = [dem({ lengthMm: 1997, pcs: 50 }), dem({ orderId: 2, poNumber: 'PO-2', lengthMm: 2997, pcs: 50 })];
  const r = matchStock(d, [row({ stockId: 5, ref: 'Store #5', qty: 7 }), row({ stockId: 6, ref: 'Store #6', source: 'OFFCUT', lengthMm: 3000, qty: 4 })], [], S);
  assert.ok(totalBars(r, 'Store #5') <= 7);
  assert.ok(totalBars(r, 'Store #6') <= 4);
  const given = new Map<string, number>();
  for (const u of r.uses) for (const [k, v] of Object.entries(u.pieces)) given.set(k, (given.get(k) ?? 0) + v);
  for (const x of d) assert.ok((given.get(x.key) ?? 0) <= x.pcs);
  // one order per bar: every use carries cuts of its own order only
  for (const u of r.uses) assert.ok(u.cuts.every((c) => c.orderId === u.orderId));
  // offcuts are offered first
  assert.equal(r.uses[0].source, 'OFFCUT');
  // one request per stock row -> order
  const reqs = requestsOf(r.uses);
  assert.equal(new Set(reqs.map((q) => `${q.ref}|${q.orderId}`)).size, reqs.length);
});

test('a row kept for one order is never used for another order', () => {
  const r = matchStock([dem({ orderId: 3, sectionKey: 'FLAT75X6', lengthMm: 1450, pcs: 20 })], [row({ stockId: 9, ref: 'Store #9', sectionKey: 'FLAT75X6', qty: 7, onlyOrderId: 99, onlyNote: 'Kept for OZ26826-003' })], [], S);
  assert.equal(r.uses.length, 0);
  assert.equal(r.left[0].reason, 'Kept for OZ26826-003');
  const own = matchStock([dem({ orderId: 99, sectionKey: 'FLAT75X6', lengthMm: 1450, pcs: 8 })], [row({ stockId: 9, ref: 'Store #9', sectionKey: 'FLAT75X6', qty: 7, onlyOrderId: 99 })], [], S);
  assert.ok(own.uses.length > 0 && own.uses.every((u) => u.orderId === 99));
});

test('PO coverage: PO no. / marked order / received covers; routed by rule or held stays open', () => {
  const base = { bars: 10, bufferBars: 0, orderRef: null, orderedToKind: 'NOT_ORDERED', orderedToName: null, orderedByName: null, orderedBars: null, receivedBars: 0, purchaseStatus: null, erpKg: 0, wtKg: 100 };
  assert.equal(lineCoverage({ ...base, orderRef: 'R-PO-138', orderedToKind: 'SUPPLIER', orderedToName: 'Aanchal' }).fraction, 1);
  assert.equal(lineCoverage({ ...base, orderRef: 'R-PO-138', orderedBars: 4 }).fraction, 0.4);
  assert.equal(lineCoverage({ ...base, orderedToKind: 'SUPPLIER', orderedToName: 'Aanchal', orderedByName: 'Supplier routing rule' }).fraction, 0);
  assert.equal(lineCoverage({ ...base, orderedToKind: 'LOCAL_PURCHASE', orderedToName: 'Avirup', orderedByName: 'Puja' }).fraction, 1);
  assert.equal(lineCoverage({ ...base, orderedToKind: 'HELD' }).basis, 'Held – below 2 MT');
  assert.equal(lineCoverage({ ...base, receivedBars: 5 }).fraction, 0.5);
  assert.equal(lineCoverage({ ...base, erpKg: 100 }).fraction, 1);
  assert.equal(lineCoverage({ ...base, orderedToKind: 'STOCK' }).fraction, 1);
});

test('indent line pieces from the bar patterns, else the BOM marks', () => {
  const lines = [
    { id: 1, sectionKey: 'FLAT40X5', barLengthMm: 6000, lineType: 'STANDARD', forMark: null, piecesPerBar: null, bars: 3 },
    { id: 2, sectionKey: 'ISA65X65X6', barLengthMm: 4710, lineType: 'CUSTOM', forMark: 'M1, M2', piecesPerBar: 1, bars: 5 },
  ];
  const pats = [{ sectionKey: 'FLAT40X5', barLengthMm: 6000, lineType: 'STANDARD', cuts: [{ markNo: 'A1', lengthMm: 2000 }, { markNo: 'A1', lengthMm: 2000 }, { markNo: 'B2', lengthMm: 1990 }], count: 3 }];
  const bom = [{ markNo: 'M1', lengthMm: 4700, qty: 4 }, { markNo: 'M2', lengthMm: 4705, qty: 3 }, { markNo: 'M2', lengthMm: 300, qty: 9 }];
  const out = indentLinePieces(lines, pats, bom);
  assert.deepEqual(out.get(1)!.map((p) => [p.markNo, p.pcs, p.source]), [['A1', 6, 'PLAN'], ['B2', 3, 'PLAN']]);
  const l2 = out.get(2)!;
  assert.equal(l2.reduce((a, p) => a + p.pcs, 0), 5); // capped at bars × 1
  assert.ok(l2.every((p) => p.lengthMm >= 4700 && p.source === 'BOM'));
});

test('balance to buy and line balance', () => {
  assert.equal(barsToBuy([{ markNo: 'A', lengthMm: 2000, qty: 6 }], 6000, { kerfMm: 3, endAllowanceMm: 0, nestPlusMm: 20 }), 2);
  assert.equal(barsToBuy([{ markNo: 'A', lengthMm: 2000, qty: 0 }], 6000, { kerfMm: 3, endAllowanceMm: 0 }), 0);
  assert.equal(barsToBuy([{ markNo: 'A', lengthMm: 7000, qty: 2 }], 6000, { kerfMm: 3, endAllowanceMm: 0 }), 2);
  assert.deepEqual(lineBalance(10, 4), { fromStock: 4, balance: 6 });
  assert.deepEqual(lineBalance(3, 9), { fromStock: 3, balance: 0 });
});
