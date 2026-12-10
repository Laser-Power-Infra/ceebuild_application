import { test } from 'node:test';
import assert from 'node:assert/strict';
import { markKey, parseTrailQuery, stageColumns, trailScope, type ScopeLine } from '../src/lib/stores/materialTrail';

// Material trail (backlog 3.2, Puja 08/09-12-2026): heat no. / RM lot / mark / PO -> receipt -> bars -> stages -> ...

test('search box: lot id only when a lot is named; mark key upper case', () => {
  assert.equal(parseTrailQuery('x'), null);
  assert.equal(parseTrailQuery('  '), null);
  assert.deepEqual(parseTrailQuery('lot #12'), { text: 'lot #12', lotId: 12, mark: 'LOT #12' });
  assert.equal(parseTrailQuery('#12')!.lotId, 12);
  assert.equal(parseTrailQuery('Lot 7')!.lotId, 7);
  // A bare number can be a heat no. or a PO: not taken as a lot id.
  assert.equal(parseTrailQuery('531')!.lotId, null);
  assert.deepEqual(parseTrailQuery(' sc-1 '), { text: 'sc-1', lotId: null, mark: 'SC-1' });
  assert.equal(markKey('  cl  12 '), 'CL 12');
});

const lines: ScopeLine[] = [
  { cardLineId: 1, orderId: 531, markNo: 'SC-1', sectionKey: 'ISA65X65X6' },
  { cardLineId: 2, orderId: 531, markNo: 'SC-2', sectionKey: 'ISA65X65X6' },
  { cardLineId: 3, orderId: 531, markNo: 'CL-12', sectionKey: 'Flat 50x8' },
  { cardLineId: 4, orderId: 533, markNo: 'SC-1', sectionKey: 'ISA65X65X6' },
];

test('lot named on a cutting entry beats the allocation; other lots map by order + section ("Assumed")', () => {
  const s = trailScope({
    query: parseTrailQuery('H12345')!,
    lots: [
      { id: 40, sectionKey: 'ISA65X65X6', receivedOrderId: 531, allocatedOrderIds: [531] },
      { id: 41, sectionKey: 'FLAT 50X8', receivedOrderId: 531, allocatedOrderIds: [] },
    ],
    lines,
    namedEntries: [{ cardLineId: 1, orderId: 531, markNo: null, text: 'cut from lot #40' }],
    poOrderIds: [],
  });
  // Lot 40 is named on SC-1's entry: only that mark, not every ISA mark of the order.
  assert.equal(s.get('531|SC-1')!.basis, 'LOT_ON_ENTRY');
  assert.ok(!s.has('531|SC-2'));
  // Lot 41 (no entry names it, no allocation): marks of the receipt's order with the same section.
  assert.equal(s.get('531|CL-12')!.basis, 'LOT_RECEIVED');
  assert.ok(!s.has('533|SC-1'));
});

test('allocation basis, mark and PO searches', () => {
  const byLot = trailScope({ query: parseTrailQuery('lot #40')!, lots: [{ id: 40, sectionKey: 'isa 65x65x6', receivedOrderId: 531, allocatedOrderIds: [531, 533] }], lines, namedEntries: [], poOrderIds: [] });
  assert.deepEqual([...byLot.values()].map((x) => `${x.orderId}|${x.mark}|${x.basis}`).sort(), ['531|SC-1|LOT_ALLOCATED', '531|SC-2|LOT_ALLOCATED', '533|SC-1|LOT_ALLOCATED']);
  const byMark = trailScope({ query: parseTrailQuery('sc-1')!, lots: [], lines, namedEntries: [], poOrderIds: [] });
  assert.deepEqual([...byMark.keys()].sort(), ['531|SC-1', '533|SC-1']);
  const byPo = trailScope({ query: parseTrailQuery('LPIL/533')!, lots: [], lines, namedEntries: [], poOrderIds: [533] });
  assert.deepEqual([...byPo.values()].map((x) => x.basis), ['PO']);
});

test('stage columns in shop order, unknown operations last', () => {
  assert.deepEqual(stageColumns(['NUMBERING', 'CROPPING', 'X_OP', 'PUNCHING', 'CROPPING']).map((c) => c.op), ['CROPPING', 'PUNCHING', 'NUMBERING', 'X_OP']);
  assert.equal(stageColumns(['NUMBERING'])[0].label, 'Marking / numbering');
});
