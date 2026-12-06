import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  TALLY_PIECE_ISSUE,
  bomIndentLines,
  bomIndentNo,
  cycleStatus,
  draftIndentLines,
  indentPlanKind,
  mapOrderCycle,
  orderKind,
  pickBomSource,
  poKeyIndex,
  tallyPieces,
  SIZE_PENDING_KEY,
} from '../src/lib/legacy/bomBackfill';
import { poNoKey } from '../src/lib/orders/poNumber';

test('source order: register > quotation > Tally; none = null', () => {
  assert.equal(pickBomSource({ REGISTER: true, QUOTATION: true, TALLY_SALES: true }), 'REGISTER');
  assert.equal(pickBomSource({ QUOTATION: true, TALLY_SALES: true }), 'QUOTATION');
  assert.equal(pickBomSource({ TALLY_SALES: true }), 'TALLY_SALES');
  assert.equal(pickBomSource({}), null);
});

test('order kind and indent kind', () => {
  assert.equal(orderKind(null), 'LIVE');
  assert.equal(orderKind('CANCELLED'), 'CANCELLED');
  assert.equal(orderKind('SUPPLY_HISTORY'), 'SUPPLY_HISTORY');
  assert.equal(orderKind('SHORT_CLOSED'), 'CLOSED');
  const base = { hasIndent: false, kind: 'LIVE' as const, sold: false, source: 'REGISTER' as const, registerIndentable: true };
  assert.equal(indentPlanKind(base), 'DRAFT_FROM_BOM');
  assert.equal(indentPlanKind({ ...base, sold: true }), 'LEGACY_REGISTER');
  assert.equal(indentPlanKind({ ...base, sold: true, registerIndentable: false }), 'LEGACY_BOM');
  assert.equal(indentPlanKind({ ...base, kind: 'SUPPLY_HISTORY', source: 'TALLY_SALES' }), 'LEGACY_BOM');
  assert.equal(indentPlanKind({ ...base, hasIndent: true }), 'HAS_INDENT');
  assert.equal(indentPlanKind({ ...base, source: null }), 'NONE');
});

test('Tally pieces: one per item, shares applied, no marks / lengths, section only from a size', () => {
  const sectionOf = (item: string) => (/50\s*X\s*6/i.test(item) ? { section: 'FLAT 50X6', sectionKey: 'FLAT50X6' } : null);
  const p = tallyPieces(
    [
      { itemName: 'MS Flat 50x6', qty: 2, uom: 'MT', share: 1, voucherNo: 'S1', voucherDate: '2026-04-01' },
      { itemName: 'MS Flat 50x6', qty: 500, uom: 'Kg', share: 0.5, voucherNo: 'S2', voucherDate: '2026-04-05' },
      { itemName: 'DTR fencing set', qty: 10, uom: 'Nos', share: 1, voucherNo: 'S3', voucherDate: '2026-04-06' },
      { itemName: 'MS FLAT', qty: 100, uom: 'Kg', share: 1, voucherNo: 'S4', voucherDate: '2026-04-06' },
    ],
    sectionOf,
    () => 2.355,
  );
  assert.equal(p.length, 4);
  const flat = p.find((x) => x.description === 'MS Flat 50x6' && x.raw.billedUom === 'MT')!;
  assert.equal(flat.totalWtKg, 2000);
  assert.equal(flat.sectionKey, 'FLAT50X6');
  assert.equal(flat.markNo, null);
  assert.equal(flat.lengthMm, null);
  assert.equal(flat.totalQty, null);
  const kgLine = p.find((x) => x.raw.billedUom === 'Kg' && x.description === 'MS Flat 50x6')!;
  assert.equal(kgLine.totalWtKg, 250);
  const nos = p.find((x) => x.description === 'DTR fencing set')!;
  assert.equal(nos.totalQty, 10);
  assert.equal(nos.totalWtKg, null);
  const generic = p.find((x) => x.description === 'MS FLAT')!;
  assert.equal(generic.sectionKey, null);
  for (const x of p) assert.equal(x.issues, TALLY_PIECE_ISSUE);
});

test('LG-<order>-BOM: one line per section, bars only when lengths known', () => {
  assert.equal(bomIndentNo(17), 'LG-17-BOM');
  const lines = bomIndentLines(
    [
      { sectionKey: 'ISA50X50X6', section: 'Angle 50x50x6', lengthMm: 1000, totalQty: 10, totalWtKg: 45, kgPerM: 4.5 },
      { sectionKey: 'ISA50X50X6', section: 'Angle 50x50x6', lengthMm: 2000, totalQty: 5, totalWtKg: 45, kgPerM: 4.5 },
      { sectionKey: 'FLAT50X6', section: 'Flat 50x6', lengthMm: null, totalQty: null, totalWtKg: 2000, kgPerM: 2.355 },
      { sectionKey: null, section: null, lengthMm: null, totalQty: null, totalWtKg: 100, kgPerM: null },
    ],
    () => null,
    6000,
  );
  assert.equal(lines.length, 3);
  const a = lines.find((l) => l.sectionKey === 'ISA50X50X6')!;
  assert.equal(a.kg, 90);
  assert.equal(a.bars, Math.ceil(90 / (6 * 4.5)));
  assert.equal(lines.find((l) => l.sectionKey === 'FLAT50X6')!.bars, 0);
  const pend = lines.find((l) => l.sectionKey === SIZE_PENDING_KEY)!;
  assert.equal(pend.kg, 100);
  assert.equal(pend.bars, 0);
});

test('DRAFT indent lines: section + length rounded up to the step, over-length kept whole', () => {
  const { lines, skipped } = draftIndentLines(
    [
      { markNo: 'A1', sectionKey: 'ISA50X50X6', section: 'Angle', lengthMm: 1234, totalQty: 4, kgPerM: 4.5 },
      { markNo: 'A2', sectionKey: 'ISA50X50X6', section: 'Angle', lengthMm: 1235, totalQty: 2, kgPerM: 4.5 },
      { markNo: 'B1', sectionKey: 'ISMC100X50', section: 'Channel', lengthMm: 7500, totalQty: 1, kgPerM: 9.56 },
      { markNo: 'C1', sectionKey: null, section: null, lengthMm: 100, totalQty: 1, kgPerM: null },
      { markNo: 'C2', sectionKey: 'FLAT50X6', section: 'Flat', lengthMm: 100, totalQty: 1.5, kgPerM: null },
    ],
    () => null,
    { stepMm: 10, maxBarMm: 7000 },
  );
  assert.equal(skipped.length, 2);
  const a = lines.find((l) => l.sectionKey === 'ISA50X50X6')!;
  assert.equal(a.barLengthMm, 1240);
  assert.equal(a.bars, 6);
  assert.equal(a.forMark, 'A1, A2');
  assert.equal(lines.find((l) => l.sectionKey === 'ISMC100X50')!.lineType, 'OVERLENGTH');
});

test('PO key index: ambiguous keys left out', () => {
  const { index, ambiguous } = poKeyIndex(
    [
      { id: 1, poKey: poNoKey('PO NO-PF25Y-00267') },
      { id: 2, poKey: poNoKey('LCC-42008150') },
    ],
    [{ orderId: 3, key: poNoKey('LCC 42008150') }],
  );
  assert.equal(index.get(poNoKey('PF25Y-00267')), 1);
  assert.ok(ambiguous.has(poNoKey('LCC42008150')));
});

test('legacy cycle: PO from the line, one-fit purchase, to confirm, old stock, FIFO sales', () => {
  const lines = [
    { indentLineId: 1, indentId: 9, registerLineId: 11, mark: 'A1', sectionKey: 'ISA50X50X6', kg: 600, poRef: 'R-PO-1', supplier: 'Aanchal' },
    { indentLineId: 2, indentId: 9, registerLineId: 12, mark: 'A2', sectionKey: 'ISA50X50X6', kg: 400, poRef: 'R-PO-1', supplier: 'Aanchal' },
    { indentLineId: 3, indentId: 9, registerLineId: 13, mark: 'F1', sectionKey: 'FLAT50X6', kg: 1000, poRef: null, supplier: null },
    { indentLineId: 4, indentId: 9, registerLineId: 14, mark: 'C1', sectionKey: 'ISMC100X50', kg: 500, poRef: null, supplier: null },
    { indentLineId: 5, indentId: 9, registerLineId: 15, mark: 'R1', sectionKey: 'RB16', kg: 100, poRef: null, supplier: null },
  ];
  const purchases = [
    { id: '100', voucherNo: 'P1', date: '2026-04-01', party: 'Aanchal', orderRef: 'R-PO-1', rate: 49.8, kg: 1000, sectionKeys: ['ISA50X50X6'] },
    { id: '101', voucherNo: 'P2', date: '2026-04-05', party: 'Avirup', orderRef: null, rate: 52, kg: 1005, sectionKeys: ['FLAT50X6'] },
    { id: '102', voucherNo: 'P3', date: '2026-04-06', party: 'X', orderRef: null, rate: 50, kg: 500, sectionKeys: ['ISMC100X50'] },
    { id: '103', voucherNo: 'P4', date: '2026-04-07', party: 'Y', orderRef: null, rate: 50, kg: 500, sectionKeys: ['ISMC100X50'] },
    { id: '104', voucherNo: 'P5', date: '2026-01-01', party: 'Z', orderRef: null, rate: 50, kg: 100, sectionKeys: ['RB16'] },
  ];
  const sales = [
    { id: '900', date: '2026-04-20', kg: 1500 },
    { id: '901', date: '2026-04-10', kg: 1000 },
  ];
  const out = mapOrderCycle(lines, purchases, sales, { firstSaleDate: '2026-04-10', poWaitDays: 15, qtyTolPct: 1, poKey: poNoKey });
  const by = (id: number) => out.find((l) => l.indentLineId === id)!;
  assert.equal(by(1).poStatus, 'PO_MAPPED');
  assert.equal(by(1).receivedKg, 600);
  assert.equal(by(2).receivedKg, 400);
  assert.equal(by(3).poStatus, 'PO_MAPPED');
  assert.equal(by(3).newPo?.supplier, 'Avirup');
  assert.equal(by(4).poStatus, 'PO_TO_CONFIRM');
  assert.equal(by(4).candidates.length, 2);
  assert.equal(by(4).status, 'PO_TO_CONFIRM');
  assert.equal(by(5).poStatus, 'OLD_STOCK');
  // FIFO: 901 (10-04, 1000 kg) first, then 900: 600 + 400 + 1000 + 500 = 2500 = all sales; R1 gets nothing.
  assert.deepEqual(by(1).salesIds, ['901']);
  assert.deepEqual(by(2).salesIds, ['901']);
  assert.equal(by(3).soldKg, 1000);
  assert.equal(by(3).status, 'CLOSED');
  assert.equal(by(5).soldKg, 0);
  assert.equal(by(5).status, 'OPEN');
});

test('cycle status: closed within tolerance, gaps in words, never scrap', () => {
  assert.equal(cycleStatus({ purchasedKg: 1000, assignedKg: 1005, soldKg: 1000 }, 1).status, 'CLOSED');
  const bought = cycleStatus({ purchasedKg: 1200, assignedKg: 1000, soldKg: 1000 }, 1);
  assert.equal(bought.status, 'OPEN');
  assert.match(bought.gap, /accumulated stock/);
  assert.doesNotMatch(bought.gap, /scrap\b(?! from)/);
  assert.match(cycleStatus({ purchasedKg: 0, assignedKg: 1000, soldKg: 1000 }, 1).gap, /from old stock/);
});
