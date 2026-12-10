import { test } from 'node:test';
import assert from 'node:assert/strict';
import { barFit, openShort, parseM1M2Input, piecesPerBar, rowEvidence, splitByLots } from '../src/lib/orders/m1m2Short';

test('balance pieces split over the Aanchal 1340 lots by allocated bars × 4', () => {
  const r = splitByLots([{ lotId: 13, bars: 6 }, { lotId: 14, bars: 66 }], 4, [{ id: 101, pcs: 205 }, { id: 102, pcs: 82 }]);
  assert.deepEqual(r.byEntry.get(101), [{ lotId: 13, pcs: 24 }, { lotId: 14, pcs: 181 }]);
  assert.deepEqual(r.byEntry.get(102), [{ lotId: 14, pcs: 82 }]);
  assert.equal(r.over, 0);
  const short = splitByLots([{ lotId: 13, bars: 6 }, { lotId: 14, bars: 65 }], 4, [{ id: 101, pcs: 205 }, { id: 102, pcs: 82 }]);
  assert.deepEqual(short.byEntry.get(102), [{ lotId: 14, pcs: 79 }]);
  assert.equal(short.over, 3);
  assert.equal(splitByLots([], 4, [{ id: 1, pcs: 5 }]).over, 5);
});
import { markStages, offCardStageInput } from '../src/lib/planning/prodStages';

test('Flat 75x6 6000 mm: 4 × 1450 + kerf fits, 5 do not', () => {
  const f = barFit(6000, 1450, 4, 3);
  assert.equal(f.fits, true);
  assert.equal(f.usedMm, 5812);
  assert.equal(f.leftMm, 188);
  assert.equal(barFit(6000, 1450, 5, 3).fits, false);
  assert.equal(piecesPerBar(6000, 1450, 3), 4);
  assert.equal(piecesPerBar(5000, 1450, 3), 3);
  assert.equal(piecesPerBar(0, 1450, 3), 0);
});

test('short supply less pieces already cut stays open, never below 0', () => {
  assert.equal(openShort(225, 20), 205);
  assert.equal(openShort(90, 8), 82);
  assert.equal(openShort(10, 12), 0);
});

test('store row #27 named as the bars of the entry – a bare 27 is not proof', () => {
  assert.equal(rowEvidence([{ source: 'remark', text: 'cut from Store #27 (kept)' }], 27).length, 1);
  assert.equal(rowEvidence([{ source: 'log', text: '0 – 7 bar(s) used by stock row 27' }], 27).length, 1);
  assert.equal(rowEvidence([{ source: 'remark', text: '28 pcs verbal instruction of puja mam' }, { source: 'x', text: 'row #270' }, { source: 'y', text: 'qty 27' }], 27).length, 0);
});

test('job input: values read, nothing guessed', () => {
  const i = parseM1M2Input('date=2026-12-08; M1=180; m2 = 70; row27=Used; shift=b; labour=in-house; M1short=225', ['M1', 'M2'], '2026-12-09');
  assert.equal(i.date, '2026-12-08');
  assert.deepEqual(i.pcs, { M1: 180, M2: 70 });
  assert.equal(i.row27, 'USED');
  assert.deepEqual(i.short, { M1: 225 });
  assert.equal(i.shift, 'B');
  assert.equal(i.labourBy, 'INHOUSE');
  assert.deepEqual(i.errors, []);
  assert.deepEqual(parseM1M2Input('').errors, []);
  assert.ok(parseM1M2Input('M1=20').errors.some((e) => e.includes('cutting date')));
  assert.ok(parseM1M2Input('date=2026-12-31; M1=1', ['M1', 'M2'], '2026-12-09').errors.some((e) => e.includes('future')));
  assert.equal(parseM1M2Input('row27=maybe; X=1; M1short=2.5').errors.length, 3);
  assert.deepEqual(parseM1M2Input('E123=m2; E7 = M1').entryMark, { 123: 'M2', 7: 'M1' });
  assert.equal(parseM1M2Input('E5=B1').errors.length, 1);
  assert.equal(parseM1M2Input('fill=true').fill, true);
  assert.equal(parseM1M2Input('fill=maybe').errors.length, 1);
  // Balance to the short supply: 225 / 90 less the pieces found (entry #10 20 / 8).
  assert.equal(openShort(225, 20), 205);
  assert.equal(openShort(90, 8), 82);
});

test('manual entry mapped to the BOM counts at the route cutting stage (galvanising OUT list)', () => {
  const off = offCardStageInput(['SHEARING'], { CROPPING: 20 });
  assert.deepEqual(off.made, { SHEARING: 20 });
  const st = markStages(500, 4.0, [{ route: ['SHEARING'], made: { SHEARING: 0 } }, off]);
  assert.equal(st[st.length - 1].doneNos, 20);
  // A mark with holes: cut pieces are not ready at the last stage (punching) yet.
  const off2 = offCardStageInput(['SHEARING', 'PUNCHING'], { CROPPING: 8, BENDING: 3 });
  assert.deepEqual(off2.made, { SHEARING: 8 });
  const st2 = markStages(200, null, [{ route: ['SHEARING', 'PUNCHING'], made: {} }, off2]);
  assert.equal(st2[st2.length - 1].doneNos, 0);
});
