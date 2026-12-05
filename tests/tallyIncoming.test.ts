import { test } from 'node:test';
import assert from 'node:assert/strict';
import { indexByPo, guessSection, isSteelItem, lineKg, matchReceipt, sameParty, sectionFromItem, type AppReceiptRef, type IndentRef } from '../src/lib/stores/tallyIncoming';

test('steel items and the size in the Tally item name', () => {
  assert.ok(isSteelItem('MS ANGLE'));
  assert.ok(!isSteelItem('HEX BOLT M16 X 60'));
  assert.ok(!isSteelItem('ZINC INGOT'));
  assert.equal(sectionFromItem('ANGLE'), null, 'no size');
  assert.equal(sectionFromItem('MS ANGLE 50X50X6'), 'ISA50X50X6');
  assert.equal(sectionFromItem('M.S. ANGLE 65 X 65 X 6 MM'), 'ISA65X65X6');
  assert.equal(sectionFromItem('ANGLE IS 2062 E250'), null, 'grade numbers are not a size');
  assert.equal(sectionFromItem('ANGLE 50X50X6 IS 2062 E250 BR'), 'ISA50X50X6');
});

test('section backward-mapped from the indent of the same PO, same family, split by kg', () => {
  const byPo = new Map<string, IndentRef[]>([
    ['CB123', [
      { poNo: 'CB/PO/123', sectionKey: 'ISA50X50X6', kg: 3000, orderNo: 'LPIL-1' },
      { poNo: 'CB/PO/123', sectionKey: 'ISA65X65X6', kg: 1000, orderNo: 'LPIL-2' },
      { poNo: 'CB/PO/123', sectionKey: 'ISMC100X50', kg: 2000, orderNo: 'LPIL-1' },
    ]],
    ['CB124', [{ poNo: 'CB/PO/124', sectionKey: 'ISA75X75X6', kg: 500, orderNo: 'UPCL-9' }]],
  ]);
  const one = guessSection('ANGLE', 'PO No. CB/PO/124', byPo);
  assert.equal(one.basis, 'INDENT');
  assert.deepEqual(one.sections, [{ sectionKey: 'ISA75X75X6', share: 1 }]);
  assert.deepEqual(one.orders, ['UPCL-9']);
  const split = guessSection('ANGLE', 'CB/PO/123', byPo);
  assert.equal(split.basis, 'INDENT_SPLIT');
  assert.deepEqual(split.sections, [{ sectionKey: 'ISA50X50X6', share: 0.75 }, { sectionKey: 'ISA65X65X6', share: 0.25 }]);
  assert.deepEqual(split.orders, ['LPIL-1', 'LPIL-2'], 'channel line of the PO left out');
  assert.equal(guessSection('MS ANGLE 50X50X6', 'CB/PO/123', byPo).basis, 'ITEM');
  assert.equal(guessSection('ANGLE', '', byPo).basis, 'NONE');
  assert.match(guessSection('FLAT', 'CB/PO/124', byPo).note, /no flat/);
});

test('TC status from the app receipt: invoice match, section within 7 days, else not in the app', () => {
  const rs: AppReceiptRef[] = [
    { id: 1, receiptNo: 'GRN-1', supplier: 'Aanchal Ispat Pvt Ltd', invoiceNo: 'AI/1001', date: '2026-12-01', tcOk: true, sectionKeys: ['ISA50X50X6'] },
    { id: 2, receiptNo: 'GRN-2', supplier: 'Avirup Steel', invoiceNo: null, date: '2026-12-03', tcOk: false, sectionKeys: ['ISA65X65X6'] },
  ];
  assert.ok(sameParty('AANCHAL ISPAT PRIVATE LIMITED', 'Aanchal Ispat Pvt Ltd'));
  assert.equal(matchReceipt({ party: 'AANCHAL ISPAT PRIVATE LIMITED', docNos: ['AI-1001'], date: '2026-12-02', sectionKeys: [] }, rs).state, 'TC_RECEIVED');
  assert.equal(matchReceipt({ party: 'Avirup Steels', docNos: ['X9'], date: '2026-12-05', sectionKeys: ['ISA65X65X6'] }, rs).state, 'TC_PENDING');
  assert.equal(matchReceipt({ party: 'Avirup Steels', docNos: ['X9'], date: '2026-12-20', sectionKeys: ['ISA65X65X6'] }, rs).state, 'NOT_IN_APP');
});

test('kg of a Tally line', () => {
  assert.equal(lineKg(1250, 1.25, 'MT'), 1250);
  assert.equal(lineKg(null, 1.25, 'MT'), 1250);
  assert.equal(lineKg(null, 12, 'Qtl'), 1200);
  assert.equal(lineKg(null, 40, 'NOS'), null);
});

test('indent lines indexed by our PO no. the way the Tally order ref is read', () => {
  const m = indexByPo([{ poNo: 'CB/PO/124', sectionKey: 'ISA75X75X6', kg: 1, orderNo: null }, { poNo: '', sectionKey: 'X', kg: 1, orderNo: null }]);
  assert.equal(guessSection('ANGLE', 'P.O. No: CB/PO/124 dated 01-12-2026', m).sections[0]?.sectionKey, 'ISA75X75X6');
  assert.equal(m.size, 1);
});
