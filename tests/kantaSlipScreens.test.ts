import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isKantaStage,
  isSlipRefKind,
  kantaBrief,
  kantaFill,
  kantaNote,
  KANTA_STAGE_LABEL,
  KANTA_STAGES,
  mergeKantaNote,
  movementNet,
  refKindTakesStage,
  SLIP_REF_KINDS,
  SLIP_REF_STAGES,
  SLIP_REF_TABLE,
  type SlipLite,
} from '../src/lib/factory/kantaSlip';

// Rule 218 (Puja 10-12-2026): the kanta slip box on every screen with photos and notes.

const slip = (s: Partial<SlipLite>): SlipLite => ({ kind: 'EMPTY', weightKg: null, printedNetKg: null, slipNo: null, vehicleNo: null, confirmed: true, ...s });
const complete = movementNet([slip({ kind: 'LOADED', weightKg: 18450, slipNo: '77', vehicleNo: 'WB 23 A 1234' }), slip({ kind: 'EMPTY', weightKg: 8200, slipNo: '76', vehicleNo: 'WB23A1234' })]);
const pending = movementNet([slip({ kind: 'LOADED', weightKg: 18450 })]);

test('new stages and ref kinds: free text, each kind has its table and the stages it takes', () => {
  for (const s of ['PRODUCTION', 'SCRAP_SALE', 'VEHICLE_TRIP', 'CASH_PURCHASE']) {
    assert.ok(isKantaStage(s), s);
    assert.ok(KANTA_STAGE_LABEL[s as keyof typeof KANTA_STAGE_LABEL], `label ${s}`);
  }
  for (const k of ['PRODUCTION_ENTRY', 'SCRAP_SALE', 'VEHICLE_INDENT', 'CASH_PURCHASE']) assert.ok(isSlipRefKind(k), k);
  assert.equal(isSlipRefKind('RM_RECEIPT_ORDER'), false);
  for (const k of SLIP_REF_KINDS) {
    assert.match(SLIP_REF_TABLE[k].table, /^[a-z_]+$/, k);
    assert.match(SLIP_REF_TABLE[k].id, /^[a-z_]+$/, k);
    assert.ok(SLIP_REF_STAGES[k].length > 0, k);
  }
  // Every stage can be linked to some record.
  for (const s of KANTA_STAGES) assert.ok(SLIP_REF_KINDS.some((k) => SLIP_REF_STAGES[k].includes(s)), s);
  // Production entries are the card / stage / other entries (production_entry.entry_id).
  assert.deepEqual(SLIP_REF_TABLE.PRODUCTION_ENTRY, { table: 'production_entry', id: 'entry_id' });
});

test('a record takes only the slips of its own stage(s)', () => {
  assert.ok(refKindTakesStage('RM_RECEIPT', 'RM_INWARD'));
  assert.ok(refKindTakesStage('GALV_CHALLAN', 'GALV_IN'));
  assert.ok(refKindTakesStage('GALV_CHALLAN', 'GALV_OUT'));
  assert.ok(refKindTakesStage('PRODUCTION_ENTRY', 'PRODUCTION'));
  assert.ok(refKindTakesStage('VEHICLE_INDENT', 'VEHICLE_TRIP'));
  assert.equal(refKindTakesStage('RM_RECEIPT', 'DISPATCH'), false);
  assert.equal(refKindTakesStage('SCRAP_SALE', 'RM_INWARD'), false);
  assert.equal(refKindTakesStage('NOPE', 'RM_INWARD'), false);
  assert.equal(refKindTakesStage('DISPATCH', 'NOPE'), false);
});

test('net fill: weight = net, vehicle / slip no. only when empty, kanta line merged into the note', () => {
  assert.equal(kantaFill(pending, { net: '' }), null);
  const f = kantaFill(complete, { net: '9000', vehicle: '', slipNo: '', note: 'Unloaded at bay 2' })!;
  assert.equal(f.net, '10250');
  assert.equal(f.vehicle, 'WB23A1234');
  assert.equal(f.slipNo, '77 / 76');
  assert.equal(f.note, 'Unloaded at bay 2 · Kanta net 10250 kg (loaded 18450 − empty 8200, slip 77 / 76)');
  // Typed vehicle / slip no. are kept; only the asked fields come back.
  const g = kantaFill(complete, { vehicle: 'OD02X9', slipNo: 'S-1' })!;
  assert.deepEqual(g, { vehicle: 'OD02X9', slipNo: 'S-1' });
  // A second fill replaces the earlier kanta line, never adds a second one.
  const again = kantaFill({ ...complete, netKg: 10300, loadedKg: 18500 }, { note: f.note })!;
  assert.equal(again.note, 'Unloaded at bay 2 · Kanta net 10300 kg (loaded 18500 − empty 8200, slip 77 / 76)');
});

test('kanta note text is the one the first kanta screens wrote', () => {
  assert.equal(kantaNote(complete), 'Kanta net 10250 kg (loaded 18450 − empty 8200, slip 77 / 76)');
  assert.equal(mergeKantaNote('', 'Kanta net 1 kg (loaded 2 − empty 1)'), 'Kanta net 1 kg (loaded 2 − empty 1)');
  assert.equal(mergeKantaNote('x · Kanta net 5 kg (loaded 6 − empty 1)', 'Kanta net 1 kg (loaded 2 − empty 1)'), 'x · Kanta net 1 kg (loaded 2 − empty 1)');
});

test('list cell text', () => {
  assert.equal(kantaBrief(null), 'No kanta slip');
  assert.equal(kantaBrief(movementNet([])), 'No kanta slip');
  assert.equal(kantaBrief(complete), `Net ${(10250).toLocaleString('en-IN')} kg`);
  assert.equal(kantaBrief(pending), 'Slip pending – empty vehicle slip');
});
