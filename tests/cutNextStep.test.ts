import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  allocateJobBars,
  barCutText,
  cardBarGroups,
  holeDiaFromLabel,
  holesFromFeatures,
  holesFromPositions,
  holesFromRouteLabels,
  holesFromRouting,
  holesFromSteps,
  jobCardBarGroups,
  nextStep,
  pickHoles,
  type CardLineLite,
  type JobLineLite,
} from '../src/lib/planning/cutNextStep';

// Next step against every bar cut on the printed cards (Puja 10-12-2026): hole count + dia from stored data only.

const F = (o: Partial<{ kind: string; diaMm: number | null; count: number | null; positions: string | null; itemBomId: number | null; toConfirm: boolean; source: string }>) => ({ kind: 'HOLE', diaMm: null, count: null, positions: null, itemBomId: null, ...o });

test('holes with a dia: "Punch 2 × Ø18", the rest of the route in short form', () => {
  const holes = holesFromPositions([{ diaMm: 18 }, { diaMm: 18 }]);
  const s = nextStep({ route: ['CROPPING', 'PUNCHING', 'BENDING', 'NUMBERING'], routeSource: 'DRAWING', holes });
  assert.equal(s.next, 'Punch 2 × Ø18');
  // marking before bending (15-12-2026)
  assert.deepEqual(s.then, ['Marking', 'Bend']);
  assert.equal(s.text, 'Punch 2 × Ø18, then Marking → Bend');
  // Two dias on one piece, drilling on the route (feature rows: count, else the positions counted).
  const f = holesFromFeatures([F({ diaMm: 22, count: 4 }), F({ diaMm: 18, positions: '50, 475' })]);
  assert.equal(nextStep({ route: ['SHEARING', 'DRILLING', 'NUMBERING'], holes: f }).text, 'Drill 2 × Ø18 + 4 × Ø22, then Marking');
});

test('holes without a dia: "dia: see part drawing"; no hole data: "holes: see part drawing" – never a guessed dia', () => {
  assert.equal(nextStep({ route: ['CROPPING', 'PUNCHING', 'NUMBERING'], holes: holesFromRouting(2) }).text, 'Punch 2 holes – dia: see part drawing, then Marking');
  assert.equal(nextStep({ route: ['CROPPING', 'PUNCHING', 'NUMBERING'], holes: null }).text, 'Punch – holes: see part drawing, then Marking');
  // A feature row with a count but no dia.
  assert.equal(nextStep({ route: ['CROPPING', 'PUNCHING'], holes: holesFromFeatures([F({ count: 1 })]) }).text, 'Punch 1 hole – dia: see part drawing');
  // Dia from the card's route label only: the count is not made up.
  assert.equal(holeDiaFromLabel('Holes Ø17.5'), 17.5);
  assert.equal(nextStep({ route: ['CROPPING', 'PUNCHING'], holes: holesFromRouteLabels([{ op: 'PUNCHING', label: 'Holes Ø18' }]) }).text, 'Punch Ø18 holes – count: see part drawing');
  // A value still to confirm says so.
  assert.equal(nextStep({ route: ['CROPPING', 'PUNCHING'], holes: holesFromFeatures([F({ diaMm: 18, count: 2, source: 'STANDARD' })]) }).text, 'Punch 2 × Ø18 (to confirm)');
});

test('punching and drilling both on the route: up to 26 mm punched, larger drilled', () => {
  const holes = holesFromSteps([{ key: 'CUT', perPiece: 0 }, { key: 'HOLE_18', perPiece: 2 }, { key: 'HOLE_30', perPiece: 2 }]);
  const s = nextStep({ route: ['CROPPING', 'PUNCHING', 'DRILLING', 'NUMBERING'], holes });
  assert.equal(s.text, 'Punch 2 × Ø18, then Drill 2 × Ø30 → Marking');
  // A held job line (drawing missing) gives no hole data.
  assert.equal(holesFromSteps([{ key: 'CUT', perPiece: 0 }], 'Drawing missing – link the approved drawing for this mark'), null);
});

test('bend-only route, marking only, outside threading', () => {
  assert.equal(nextStep({ route: ['SHEARING', 'BENDING'], routeSource: 'REGISTER' }).text, 'Bend');
  assert.equal(nextStep({ route: ['SHEARING', 'BENDING', 'NUMBERING'] }).text, 'Marking, then Bend');
  assert.equal(nextStep({ route: ['CROPPING', 'NUMBERING'] }).text, 'Marking only');
  assert.equal(nextStep({ route: ['SHEARING', 'NUMBERING'], outsideProcess: 'THREADING' }).text, 'Threading – outside job work (G.M. Dalui), then Marking');
});

test('cutting-only route: cut only when the route says so; "route not on record" when nothing is known', () => {
  assert.equal(nextStep({ route: ['CROPPING'], routeSource: 'EDITED' }).text, 'Cut only – no further step');
  assert.equal(nextStep({ route: ['CROPPING'], routeSource: 'CUT_ONLY' }).text, 'Route not on record – see part drawing');
  // a cutting-only route now ends with marking (15-12-2026): still "route not on record"; a known route says marking
  assert.equal(nextStep({ route: ['CROPPING', 'NUMBERING'], routeSource: 'CUT_ONLY' }).text, 'Route not on record – see part drawing');
  assert.equal(nextStep({ route: ['CROPPING', 'NUMBERING'], routeSource: 'EDITED' }).text, 'Marking only');
  assert.equal(nextStep({ route: null, holes: holesFromPositions([{ diaMm: 18 }]) }).text, 'Route not on record – see part drawing (holes on record: 1 × Ø18)');
});

test('hole sources: first with a hole wins, a "none" only when nothing has a hole', () => {
  const none = holesFromPositions([]);
  const feats = holesFromFeatures([F({ diaMm: 22, count: 2 })]);
  assert.deepEqual(pickHoles(none, feats, holesFromRouting(4)), feats);
  assert.deepEqual(pickHoles(none, null, null), none);
  assert.equal(pickHoles(null, undefined), null);
  // Rows typed on the job plan win; else only the latest item BOM's rows (copies are not added twice).
  assert.deepEqual(holesFromFeatures([F({ diaMm: 18, count: 2, itemBomId: 3 }), F({ diaMm: 18, count: 2, itemBomId: 7 })])!.groups, [{ diaMm: 18, count: 2 }]);
  assert.deepEqual(holesFromFeatures([F({ diaMm: 18, count: 2, itemBomId: 7 }), F({ diaMm: 14, count: 1, itemBomId: null })])!.groups, [{ diaMm: 14, count: 1 }]);
  // Routing 0 is the default, not a record.
  assert.equal(holesFromRouting(0), null);
});

const line = (o: Partial<CardLineLite>): CardLineLite => ({ orderId: 1, poNumber: 'PO-A', markNo: 'M1', partNo: null, bomLineId: 1, cutLengthMm: 1000, route: [{ op: 'CROPPING' }], routeSource: 'DRAWING', outsideProcess: null, holeSources: null, ...o });

test('mixed bar of two orders: each cut with its own works order no. + mark (Part No. first) and its own next step', () => {
  const lines = [
    line({ orderId: 1, poNumber: 'PO-A', markNo: 'SC-1', partNo: '4P-5', bomLineId: 11, cutLengthMm: 1476, route: [{ op: 'CROPPING' }, { op: 'PUNCHING' }, { op: 'NUMBERING' }], holeSources: { partDrawing: holesFromPositions([{ diaMm: 18 }, { diaMm: 18 }]) } }),
    line({ orderId: 2, poNumber: 'PO-B', markNo: 'CL-12', bomLineId: 22, cutLengthMm: 385, route: [{ op: 'CROPPING' }, { op: 'BENDING' }, { op: 'NUMBERING' }] }),
    line({ orderId: 1, poNumber: 'PO-A', markNo: 'SC-9', bomLineId: 19, cutLengthMm: 75, route: [{ op: 'CROPPING' }, { op: 'PUNCHING', label: 'Holes Ø14' }] }),
  ];
  const t = (key: string, orderId: number, poNumber: string, markNo: string, lengthMm: number) => ({ key, orderId, poNumber, markNo, lengthMm });
  const tags = [t('11', 1, 'PO-A', 'SC-1', 1476), t('11', 1, 'PO-A', 'SC-1', 1476), t('11', 1, 'PO-A', 'SC-1', 1476), t('22', 2, 'PO-B', 'CL-12', 385), t('22', 2, 'PO-B', 'CL-12', 385), t('22', 2, 'PO-B', 'CL-12', 385), t('19', 1, 'PO-A', 'SC-9', 75), t('19', 1, 'PO-A', 'SC-9', 75)];
  const cuts = tags.map((x) => x.lengthMm);
  const g = cardBarGroups({ barLengthMm: 5940, pattern: [{ cuts, tags, bars: 1, scrapMm: 30, scrapPct: 0.51 }, { cuts, tags, bars: 3, scrapMm: 30, scrapPct: 0.51 }], lines });
  assert.equal(g[0].head, 'Bar 1 (5940)');
  assert.equal(g[1].head, 'Bars 2–4 (5940)');
  assert.deepEqual(g[0].cuts.map(barCutText), [
    '1476 × 3 [WO-1 4P-5 · SC-1] → Punch 2 × Ø18, then Marking',
    '385 × 3 [WO-2 CL-12] → Marking, then Bend',
    '75 × 2 [WO-1 SC-9] → Punch Ø14 holes – count: see part drawing',
  ]);
  // Rule 241 (Puja 11-12-2026): the client PO no. is never printed on a cut.
  assert.ok(!g.flatMap((x) => x.cuts.map(barCutText)).some((s) => s.includes('PO-')));
  // A plan without tags keeps "[–]"; the next step only where one mark has that length on the card.
  const old = cardBarGroups({ barLengthMm: 6000, pattern: [{ cuts: [1476, 1476, 999], bars: 2 }], lines });
  assert.deepEqual(old[0].cuts.map(barCutText), ['1476 × 2 [–] → Punch 2 × Ø18, then Marking', '999 × 1 [–]']);
});

test('combined job card with two patterns: each job its own pattern and bar count, bars numbered on', () => {
  const jl = (o: Partial<JobLineLite>): JobLineLite => ({ key: 'k', orderId: 1, poNumber: 'PO-A', markNo: 'M1', partNo: null, lengthMm: 1000, pieces: 0, next: null, ...o });
  const jobs = jobCardBarGroups([
    {
      jobNo: 'J-1-3',
      barLengthMm: 6000,
      bars: 3,
      pattern: [1870, 1870, 2200],
      lines: [jl({ key: 'a', markNo: 'A-1', lengthMm: 1870, pieces: 4, next: 'Punch 2 × Ø18, then Marking' }), jl({ key: 'b', markNo: 'A-2', lengthMm: 1870, pieces: 2, next: 'Bend' }), jl({ key: 'c', markNo: 'A-3', partNo: 'BO-1', lengthMm: 2200, pieces: 3, next: 'Marking only' })],
    },
    { jobNo: 'J-2-1', barLengthMm: 6000, bars: 2, pattern: [2900, 2900], lines: [jl({ key: 'd', orderId: 2, poNumber: 'PO-B', markNo: 'B-7', lengthMm: 2900, pieces: 4, next: 'Cut only – no further step' })] },
  ]);
  assert.deepEqual(jobs.map((j) => [j.jobNo, j.bars]), [['J-1-3', 3], ['J-2-1', 2]]);
  assert.deepEqual(jobs[0].groups.map((g) => g.head), ['Bars 1–2 (6000)', 'Bar 3 (6000)']);
  assert.deepEqual(jobs[0].groups[0].cuts.map(barCutText), ['1870 × 2 [WO-1 A-1] → Punch 2 × Ø18, then Marking', '2200 × 1 [WO-1 BO-1 · A-3] → Marking only']);
  assert.deepEqual(jobs[0].groups[1].cuts.map(barCutText), ['1870 × 2 [WO-1 A-2] → Bend', '2200 × 1 [WO-1 BO-1 · A-3] → Marking only']);
  // The second job's own pattern, numbered after the first job's bars.
  assert.deepEqual(jobs[1].groups.map((g) => g.head), ['Bars 4–5 (6000)']);
  assert.deepEqual(jobs[1].groups[0].cuts.map(barCutText), ['2900 × 2 [WO-2 B-7] → Cut only – no further step']);
});

test('job bars: a slot no line covers stays "[–]"', () => {
  const r = allocateJobBars([1000, 1000], 2, [{ key: 'a', lengthMm: 1000, pieces: 3 }]);
  assert.deepEqual(r, [{ cuts: [1000, 1000], tags: ['a', 'a'], bars: 1 }, { cuts: [1000, 1000], tags: ['a', null], bars: 1 }]);
});
