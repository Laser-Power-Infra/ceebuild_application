import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gateFor, orderSummary, trailFor, type Gate, type Move } from '../src/lib/accounts/contractorTrail';

const moves: Move[] = [
  { stage: 'GI_OUT', orderId: 1, mark: 'SC-1', date: '2026-10-27', challan: 'CB/123', party: 'Solitare Metallic', pcs: 500, kg: 500, source: 'legacy gal out' },
  { stage: 'GI_OUT', orderId: 1, mark: 'SC-1', date: '2026-10-29', challan: 'CB/130', party: 'Solitare Metallic', pcs: 500, kg: 500, source: 'legacy gal out' },
  { stage: 'GI_IN', orderId: 1, mark: 'SC-1', date: '2026-11-05', challan: null, party: 'SOLITARE METALLIC COMPANY', pcs: 500, kg: 520, source: 'legacy gal in' },
  { stage: 'SEGREGATION', orderId: 1, mark: 'SC-1', date: '2026-11-06', challan: null, party: null, pcs: 500, kg: null, source: 'legacy segregation' },
];
const gates: Gate[] = [
  { flow: 'GALV_OUT', date: '2026-10-27', docNo: 'CB-123', party: 'Solitare', kg: 510, ref: 'kanta slip 77 / CB-123' },
  { flow: 'GALV_IN', date: '2026-11-05', docNo: 'J-9', party: 'SOLITARE METALLIC COMPANY', kg: 525, ref: 'gate in J-9' },
];

test('gate record by challan no., else same flow + party + date; segregation is internal', () => {
  assert.equal(gateFor(moves[0], gates)?.ref, 'kanta slip 77 / CB-123');
  assert.equal(gateFor(moves[1], gates), null);
  assert.equal(gateFor(moves[2], gates)?.ref, 'gate in J-9');
  const t = trailFor({ date: '2026-10-27', mark: 'SC-1' }, 1, moves, gates, { afterDays: 60, gateDays: 1 });
  assert.equal(t.length, 4);
  assert.equal(t[3].gate, 'internal – no gate');
});

test('order summary counts each stage and names the mismatch', () => {
  const t = trailFor({ date: '2026-10-27', mark: 'SC-1' }, 1, moves, gates, { afterDays: 60, gateDays: 1 });
  const [s] = orderSummary([{ orderId: 1, kg: 500, nos: 500, trail: t }]);
  assert.equal(s.counts.GI_OUT, 2);
  assert.equal(s.giOutPcs, 1000);
  assert.match(s.flags.join(' '), /GI-out 1000 pcs, billed 500 pcs/);
  assert.match(s.flags.join(' '), /without a gate/);
});
