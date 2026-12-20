import { test } from 'node:test';
import assert from 'node:assert/strict';
import { markToleranceFromAnswer, type ToleranceAnswer } from '../src/lib/planning/toleranceRead';
import { offcutCutText, offcutRelease } from '../src/lib/wa/offcutCut';

const ans = (g: Partial<NonNullable<ToleranceAnswer['general']>> | null, marks: ToleranceAnswer['marks'] = [], ignored: string[] = []): ToleranceAnswer => ({
  general: g ? { found: true, text: '±1%', type: 'PCT', plus: 1, minus: 1, readFrom: 'NOTE', confidence: 'HIGH', ...g } : null,
  marks,
  ignored,
});

test('tolerance read: clear general note → CONFIRMED for every mark of the sheet', () => {
  const t = markToleranceFromAnswer(ans({}), 'EPC-PD-2023-HT-029/910', 'EPC-PD-2023-HT-029', '00')!;
  assert.equal(t.status, 'CONFIRMED');
  assert.deepEqual([t.type, t.plus, t.minus, t.readFrom, t.appliesToLength], ['PCT', 1, 1, 'NOTE', true]);
});

test('tolerance read: the mark’s own dimension tolerance wins; holes from both ends = not on the overall length', () => {
  const t = markToleranceFromAnswer(ans({}, [{ markNo: '910', text: '1737 +0.5', type: 'MM', plus: 0.5, minus: 0, holesFromBothEnds: false, confidence: 'HIGH' }]), 'EPC-PD-2023-HT-029/910', 'X', null)!;
  assert.deepEqual([t.type, t.plus, t.readFrom], ['MM', 0.5, 'DIMENSION']);
  const h = markToleranceFromAnswer(ans({}, [{ markNo: '909', text: '', type: '', plus: 0, minus: 0, holesFromBothEnds: true, confidence: 'HIGH' }]), 'HT-029/909', 'X', null)!;
  assert.equal(h.appliesToLength, false);
});

test('tolerance read: none on the sheet = NONE (weight tolerance ignored); low confidence / out of range = TO_CONFIRM', () => {
  const n = markToleranceFromAnswer(ans(null, [], ['±5% on weight']), 'A1', 'X', null)!;
  assert.equal(n.status, 'NONE');
  assert.match(n.note, /ignored: ±5% on weight/);
  assert.equal(markToleranceFromAnswer(ans({ confidence: 'LOW' }), 'A1', 'X', null)!.status, 'TO_CONFIRM');
  assert.equal(markToleranceFromAnswer(ans({ plus: 25 }), 'A1', 'X', null)!.status, 'TO_CONFIRM');
});

test('offcut cut message: length, pieces, mark; holes → part drawing via Tanmay', () => {
  const t = offcutCutText({ allocationId: 7, poNumber: 'LIL/112', markNo: 'HT-029/910', source: 'Store offcut #5', sectionKey: 'L50X50X6', sourceLengthMm: 1800, bars: 1, cutLengthMm: 1737, pcs: 1, hasHoles: true, drawingLink: 'https://x/orders/3?tab=drawings' }, { name: 'Tanmoy', mobile: '8509735514' });
  assert.match(t, /1737 mm ke 1 piece katwaiye/);
  assert.match(t, /Tanmoy \(8509735514\) se is mark ki part drawing/);
  assert.match(t, /reply kijiye/);
});

test('offcut cut messages go one at a time per number: next only when nothing is open', () => {
  assert.deepEqual(offcutRelease([{ id: 1, toNumber: '9', status: 'SENT' }, { id: 2, toNumber: '9', status: 'WAITING_PREV' }]), []);
  assert.deepEqual(offcutRelease([{ id: 3, toNumber: '9', status: 'WAITING_PREV' }, { id: 2, toNumber: '9', status: 'WAITING_PREV' }]), [2]);
});
