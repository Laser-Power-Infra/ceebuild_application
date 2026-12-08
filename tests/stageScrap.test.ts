import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { barCardTotals, checkCardSplit, estimateBars, offcutPerBar, splitBarCard, splitExact } from '../src/lib/production/barSplit';
import { holeSlugKg, holesBookedHere, notchKg, parseNotchSize, pieceKg, rejectedKg, scrapAllowed, scrapStageOf, scrapTotalsBy, thicknessOfSection } from '../src/lib/production/stageScrap';

const sum = (xs: number[]) => Math.round(xs.reduce((a, b) => a + b, 0) * 1000) / 1000;

describe('bar card → orders split', () => {
  it('splitExact keeps the total exactly', () => {
    const p = splitExact(10, [1, 1, 1]);
    assert.equal(sum(p), 10);
    assert.deepEqual(p, [3.334, 3.333, 3.333]);
    assert.deepEqual(splitExact(5, [0, 0]), [2.5, 2.5]);
    assert.deepEqual(splitExact(0, [1, 2]), [0, 0]);
  });

  it('card totals: bars in − pieces out − offcut = kerf / end loss; scrap = end loss + rejected', () => {
    // 10 bars × 6000 mm × 4.5 kg/m = 270 kg in; 20 × 2400 + 10 × 1100 = 59,000 mm out = 265.5 kg; offcut 0.
    const t = barCardTotals({ barsUsed: 10, barLengthMm: 6000, kgPerM: 4.5, lines: [{ key: 'a', orderId: 1, markNo: 'A1', pcs: 20, lengthMm: 2400 }, { key: 'b', orderId: 2, markNo: 'B1', pcs: 10, lengthMm: 1100 }] });
    assert.equal(t.inputKg, 270);
    assert.equal(t.outputKg, 265.5);
    assert.equal(t.endLossKg, 4.5);
    assert.equal(t.scrapKg, 4.5);
  });

  it('offcut (≥ minimum usable) goes back to stock, never scrap; capped at what is left', () => {
    const t = barCardTotals({ barsUsed: 2, barLengthMm: 6000, kgPerM: 1, offcutMmPerBar: 500, lines: [{ key: 'a', orderId: 1, markNo: 'A', pcs: 4, lengthMm: 2700 }] });
    // in 12 kg, out 10.8 kg, offcut 1.0 kg, loss 0.2 kg
    assert.equal(t.offcutKg, 1);
    assert.equal(t.endLossKg, 0.2);
    const capped = barCardTotals({ barsUsed: 1, barLengthMm: 6000, kgPerM: 1, offcutMmPerBar: 2000, lines: [{ key: 'a', orderId: 1, markNo: 'A', pcs: 2, lengthMm: 2900 }] });
    assert.equal(capped.offcutKg, 0.2);
    assert.equal(capped.endLossKg, 0);
  });

  it('splits bars / input / loss by pcs × length and every column adds up to the card', () => {
    const c = { barsUsed: 7, barLengthMm: 6000, kgPerM: 3.4, offcutMmPerBar: 320, lines: [
      { key: '1', orderId: 1, markNo: 'SC-1', pcs: 11, lengthMm: 1730 },
      { key: '2', orderId: 2, markNo: 'CL-12', pcs: 9, lengthMm: 1290, rejectedPcs: 1 },
      { key: '3', orderId: 2, markNo: 'CL-13', pcs: 3, lengthMm: 655 },
    ] };
    const { totals, shares } = splitBarCard(c);
    for (const f of ['bars', 'inputKg', 'outputKg', 'rejectedKg', 'offcutKg', 'endLossKg'] as const) assert.equal(sum(shares.map((s) => s[f])), totals[f], f);
    assert.equal(sum(shares.map((s) => s.scrapKg)), totals.scrapKg);
    // Shares by pcs × length (rejected pieces included): 19030 : 12900 : 1965
    assert.ok(shares[0].bars > shares[1].bars && shares[1].bars > shares[2].bars);
    assert.equal(shares[1].rejectedKg, Math.round(1290 * 3.4) / 1000);
    assert.equal(shares[0].rejectedKg, 0);
    assert.ok(checkCardSplit(totals, shares).ok);
  });

  it('check flags a split that does not add up to the card', () => {
    const r = checkCardSplit({ bars: 5, inputKg: 100 }, [{ bars: 2, inputKg: 40 }, { bars: 2.5, inputKg: 60 }]);
    assert.equal(r.ok, false);
    assert.equal(r.diffs.length, 1);
    assert.equal(r.diffs[0].field, 'bars');
    assert.equal(r.diffs[0].diff, -0.5);
  });

  it('offcut per bar from the pattern and bars estimated from the card', () => {
    assert.equal(offcutPerBar([{ bars: 3, scrapMm: 450 }, { bars: 1, scrapMm: 120 }], 300), Math.round((3 * 450) / 4));
    assert.equal(offcutPerBar([], 300), 0);
    assert.equal(estimateBars(10, 30000, 60000), 5);
    assert.equal(estimateBars(0, 30000, 60000), 0);
  });
});

describe('scrap from stage entries', () => {
  it('stage of an operation', () => {
    assert.equal(scrapStageOf('CROPPING'), 'CUTTING');
    assert.equal(scrapStageOf('shearing'), 'CUTTING');
    assert.equal(scrapStageOf('PUNCHING'), 'HOLING');
    assert.equal(scrapStageOf('DRILLING'), 'HOLING');
    assert.equal(scrapStageOf('NOTCHING'), 'NOTCHING');
    assert.equal(scrapStageOf('BENDING'), 'OTHER');
  });

  it('thickness from the section key / label, channels unknown', () => {
    assert.equal(thicknessOfSection('ISA75X75X6'), 6);
    assert.equal(thicknessOfSection('L75X75X6'), 6);
    assert.equal(thicknessOfSection('FLAT50X8'), 8);
    assert.equal(thicknessOfSection('FL50X8'), 8);
    assert.equal(thicknessOfSection('FT75X40'), null);
    assert.equal(thicknessOfSection('ISMC100', 'ISMC 100x50'), null);
    assert.equal(thicknessOfSection(null, 'Flat 25x3'), 3);
    assert.equal(thicknessOfSection('PL10'), 10);
  });

  it('hole slug kg = holes × π d²/4 × t × 7.85 g/cm³ × pcs', () => {
    const r = holeSlugKg([{ kind: 'HOLE', count: null, positions: '50, 475', diaMm: 18, note: null }], 6, 100);
    const expect = Math.round(2 * Math.PI * 81 * 6 * 7.85e-6 * 100 * 1000) / 1000;
    assert.equal(r.kg, expect);
    assert.equal(r.missing, null);
  });

  it('hole size or thickness missing = size missing, never guessed', () => {
    assert.match(holeSlugKg([{ kind: 'HOLE', count: 2, positions: null, diaMm: null }], 6, 10).missing!, /size missing/);
    assert.equal(holeSlugKg([{ kind: 'HOLE', count: 2, positions: null, diaMm: null }], 6, 10).kg, 0);
    assert.match(holeSlugKg([{ kind: 'HOLE', count: 2, positions: null, diaMm: 18 }], null, 10).missing!, /thickness/);
    assert.match(holeSlugKg([], 6, 10).missing!, /no holes/);
  });

  it('notch kg = notches × width × depth × t × 7.85 × pcs; size from the note "W x D"', () => {
    assert.deepEqual(parseNotchSize('notch 40 x 25 mm'), { widthMm: 40, depthMm: 25 });
    assert.deepEqual(parseNotchSize('40X25'), { widthMm: 40, depthMm: 25 });
    assert.equal(parseNotchSize('cope at end A'), null);
    const r = notchKg([{ kind: 'NOTCH', count: 2, positions: null, diaMm: null, note: '40 x 25' }], 6, 10);
    assert.equal(r.kg, Math.round(2 * 40 * 25 * 6 * 7.85e-6 * 10 * 1000) / 1000);
    assert.match(notchKg([{ kind: 'NOTCH', count: 1, positions: null, diaMm: null, note: 'cope' }], 6, 10).missing!, /size missing/);
  });

  it('rejected pcs × piece kg; piece kg unknown = size missing', () => {
    assert.equal(pieceKg(1500, 4.5), 6.75);
    assert.equal(pieceKg(1500, null), null);
    assert.equal(rejectedKg(3, 6.75).kg, 20.25);
    assert.equal(rejectedKg(0, 6.75).kg, 0);
    assert.match(rejectedKg(2, null).missing!, /size missing/);
  });

  it('holes booked once when the route has punching and drilling', () => {
    assert.equal(holesBookedHere(['CROPPING', 'PUNCHING', 'DRILLING'], 'PUNCHING'), true);
    assert.equal(holesBookedHere(['CROPPING', 'PUNCHING', 'DRILLING'], 'DRILLING'), false);
    assert.equal(holesBookedHere(['CROPPING', 'DRILLING'], 'DRILLING'), true);
  });

  it('square bar pieces are never scrap', () => {
    assert.equal(scrapAllowed('SQ20'), false);
    assert.equal(scrapAllowed('X', 'SQUARE'), false);
    assert.equal(scrapAllowed('ISA50X50X6'), true);
  });

  it('totals by stage with scrap % of input', () => {
    const rows = [
      { date: '2026-12-09', source: 'STAGE_AUTO', stage: 'CUTTING', section: 'ISA 50x50x6', order: 'PO1', machine: 'CR-1', kg: 5, inputKg: 100 },
      { date: '2026-12-09', source: 'STAGE_AUTO', stage: 'CUTTING', section: 'ISA 50x50x6', order: 'PO2', machine: 'CR-1', kg: 3, inputKg: 50 },
      { date: '2026-12-08', source: 'STAGE_AUTO', stage: 'HOLING', section: 'ISA 50x50x6', order: 'PO1', machine: 'PU-1', kg: 1, inputKg: null },
      { date: '2026-12-08', source: 'ADMIN_CORRECTION', stage: null, section: null, order: null, machine: null, kg: -0.5, inputKg: null },
    ];
    const s = scrapTotalsBy(rows, 'stage');
    assert.equal(s[0].key, 'Cutting');
    assert.equal(s[0].kg, 8);
    assert.equal(s[0].pct, Math.round((8 / 150) * 10000) / 100);
    assert.equal(s.find((x) => x.key.startsWith('Holing'))!.pct, null);
    assert.ok(s.some((x) => x.key === 'Admin correction'));
    const d = scrapTotalsBy(rows, 'date');
    assert.equal(d[0].key, '2026-12-09');
    assert.equal(scrapTotalsBy(rows, 'machine').find((x) => x.key === '(not stated)')!.kg, -0.5);
  });
});
