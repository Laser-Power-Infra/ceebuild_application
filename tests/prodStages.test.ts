import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultPriority, entryUrl, markStages, orderRoute, parseRouteEdit, priorityRank, readyQty, stockMissing, topPriority } from '../src/lib/planning/prodStages';
import { planBars, sortOpen, type OpenLine } from '../src/lib/planning/dailyPlan';
import { supplierLength } from '../src/lib/planning/indentView';

// M14 gaps (Puja build guide 01-12-2026): route beyond cutting, priority, QR link, stock missing, 10 mm rule.

test('route: stage order cutting -> punching / drilling -> notching -> bending -> welding -> threading -> marking', () => {
  assert.deepEqual(orderRoute(['NUMBERING', 'WELDING', 'PUNCHING', 'BENDING', 'THREADING', 'NOTCHING', 'DRILLING'], 'CROPPING'), ['CROPPING', 'PUNCHING', 'DRILLING', 'NUMBERING', 'NOTCHING', 'BENDING', 'WELDING', 'THREADING']);
  // Duplicates / other cut ops / OTHER dropped, exactly one cutting stage first.
  assert.deepEqual(orderRoute(['SHEARING', 'PUNCHING', 'PUNCHING', 'OTHER', 'CROPPING'], 'SHEARING'), ['SHEARING', 'PUNCHING', 'NUMBERING']);
  // Marking is the last stage of EVERY route (Puja 15-12-2026), also when nobody listed it.
  assert.deepEqual(orderRoute([], 'SHEARING'), ['SHEARING', 'NUMBERING']);
  assert.deepEqual(orderRoute(['PUNCHING', 'BENDING'], 'SHEARING'), ['SHEARING', 'PUNCHING', 'NUMBERING', 'BENDING']);
});

test('route edit: codes parsed, ordered; unknown code rejected', () => {
  assert.deepEqual(parseRouteEdit('numbering, punching > bending', 'CROPPING'), ['CROPPING', 'PUNCHING', 'NUMBERING', 'BENDING']);
  assert.deepEqual(parseRouteEdit(['BENDING'], 'SHEARING'), ['SHEARING', 'NUMBERING', 'BENDING']);
  assert.throws(() => parseRouteEdit('PUNCHING, PAINTING', 'CROPPING'), /PAINTING/);
});

test('ready pieces per stage: previous stage done less made here; outside job work = cleared pieces', () => {
  assert.equal(readyQty({ planned: 50, made: 10, isFirst: true, prevMade: null }), 40);
  assert.equal(readyQty({ planned: 50, made: 10, isFirst: false, prevMade: 30 }), 20);
  assert.equal(readyQty({ planned: 50, made: 30, isFirst: false, prevMade: 30 }), 0);
  // previous stage over-made: never more than planned
  assert.equal(readyQty({ planned: 50, made: 0, isFirst: false, prevMade: 60 }), 50);
  // threaded mark: only pieces back and fit-checked
  assert.equal(readyQty({ planned: 50, made: 5, isFirst: false, prevMade: 50, outsideCleared: 20 }), 15);
});

test('stage-wise done / balance per mark (nos and kg), summed over card lines', () => {
  const st = markStages(100, 2.5, [
    { route: ['CROPPING', 'PUNCHING', 'NUMBERING'], made: { CROPPING: 60, PUNCHING: 40, NUMBERING: 10 } },
    { route: ['CROPPING', 'PUNCHING', 'NUMBERING'], made: { CROPPING: 40, PUNCHING: 0, NUMBERING: 0 } },
  ]);
  assert.deepEqual(st.map((s) => [s.op, s.doneNos, s.balanceNos, s.doneKg, s.balanceKg]), [
    ['CROPPING', 100, 0, 250, 0],
    ['PUNCHING', 40, 60, 100, 150],
    ['NUMBERING', 10, 90, 25, 225],
  ]);
  const out = markStages(10, null, [{ route: ['CROPPING', 'NUMBERING'], made: { CROPPING: 10, NUMBERING: 2 }, outsideCleared: 6 }]);
  assert.deepEqual(out.map((s) => [s.label, s.doneNos, s.balanceNos, s.doneKg]), [['Cropping', 10, 0, null], ['Marking / numbering', 2, 8, null], ['Threading (outside)', 6, 4, null]]);
});

test('default priority from due date and forecast slip; manual rank order', () => {
  assert.equal(defaultPriority({ due: '2026-12-10', forecast: { status: 'red', slipDays: 5, forecastDate: '2026-12-15' } }, 30).priority, 'HIGH');
  assert.equal(defaultPriority({ due: '2026-12-10', forecast: { status: 'amber', slipDays: -2, forecastDate: '2026-12-08' } }, 30).priority, 'HIGH');
  assert.equal(defaultPriority({ due: '2027-03-10', forecast: { status: 'green', slipDays: -60, forecastDate: '2027-01-09' } }, 30).priority, 'LOW');
  assert.equal(defaultPriority({ due: '2027-01-10', forecast: { status: 'green', slipDays: -20, forecastDate: '2026-12-21' } }, 30).priority, 'NORMAL');
  assert.equal(defaultPriority({ due: null, forecast: null }, 30).priority, 'NORMAL');
  assert.deepEqual([priorityRank('HIGH'), priorityRank('NORMAL'), priorityRank('LOW')], [1, 2, 3]);
  assert.equal(topPriority(['LOW', 'HIGH', 'NORMAL']), 'HIGH');
});

test('plan fills bars in priority order: High order gets the pieces first', () => {
  const L = (o: Partial<OpenLine>): OpenLine => ({ key: 'k', orderId: 1, poNumber: 'PO1', markNo: 'M1', lengthMm: 1000, open: 6, reservedRank: 2, priority: null, deliveryDue: null, planDate: null, partCode: null, ...o });
  const lines = [L({ key: 'normal', orderId: 1, priority: priorityRank('NORMAL'), deliveryDue: '2026-12-05' }), L({ key: 'high', orderId: 2, priority: priorityRank('HIGH'), deliveryDue: '2027-02-01' })];
  assert.deepEqual(sortOpen(lines).map((l) => l.key), ['high', 'normal']);
  const cut = planBars(6000, 1, lines, { kerfMm: 0, endAllowanceMm: 0 });
  assert.equal(cut.alloc.get('high'), 6);
  assert.equal(cut.alloc.get('normal'), undefined);
});

test('10 mm rule: cut length = exact BOM length; a custom bar indented at the 10 mm-rounded length always takes its pieces', () => {
  const kerf = 3;
  for (const len of [997, 1234, 2345, 2350, 1999, 666]) {
    for (const k of [1, 2, 3]) {
      const ordered = supplierLength(k * len + (k - 1) * kerf, 'CUSTOM', { stepMm: 10, maxBarMm: 7000 }).lengthMm;
      assert.equal(ordered % 10, 0);
      assert.ok(ordered - (k * len + (k - 1) * kerf) < 10, 'rounded up, no own cutting margin');
      const cut = planBars(ordered, 1, [{ key: 'a', orderId: 1, poNumber: 'P', markNo: 'M', lengthMm: len, open: k, reservedRank: 0, priority: null, deliveryDue: null, planDate: null, partCode: null }], { kerfMm: kerf, endAllowanceMm: 0 });
      assert.equal(cut.alloc.get('a'), k, `${k} x ${len} on ${ordered}`);
      // pieces are cut at the BOM length, never rounded
      assert.deepEqual(cut.patterns[0].cuts, Array(k).fill(len));
    }
  }
});

test('stock missing: sections with open balance and no bar available', () => {
  const rows = stockMissing([
    { sectionKey: 'A', label: 'ISA 50', openPieces: 10, openKg: 100, orders: ['P1'], bars: [] },
    { sectionKey: 'B', label: 'ISMC 100', openPieces: 5, openKg: 500, orders: ['P1'], bars: [{ available: 0, nos: 4 }] },
    { sectionKey: 'C', label: 'Flat 50x8', openPieces: 5, openKg: 50, orders: ['P1'], bars: [{ available: 2, nos: 4 }] },
    { sectionKey: 'D', label: 'Flat 25x3', openPieces: 0, openKg: 0, orders: [], bars: [] },
  ]);
  assert.deepEqual(rows.map((r) => [r.sectionKey, r.reason]), [['B', 'ALL_ON_PLANS'], ['A', 'NO_STOCK']]);
});

test('QR link of a card line opens Production Entry pre-filled', () => {
  assert.equal(entryUrl('https://ceebuild.gmdalui.co.in/', { card: 'PC-261202-001', line: 42 }), 'https://ceebuild.gmdalui.co.in/production/daily?card=PC-261202-001&line=42');
  assert.equal(entryUrl('http://x', { card: 'PC-1' }), 'http://x/production/daily?card=PC-1');
});

test('planned route of an uncarded mark: edited > drawing > register > cutting only, stage order', async () => {
  const { plannedRoute } = await import('../src/lib/planning/prodStages');
  assert.deepEqual(plannedRoute({ cutOp: 'CROPPING', edited: ['BENDING', 'PUNCHING'], drawingOps: ['CROPPING', 'DRILLING'] }), { ops: ['CROPPING', 'PUNCHING', 'NUMBERING', 'ANNEALING', 'BENDING'], source: 'EDITED' });
  assert.deepEqual(plannedRoute({ cutOp: 'CROPPING', drawingOps: ['SHEARING', 'NUMBERING', 'DRILLING'], registerOps: ['BENDING'] }), { ops: ['SHEARING', 'DRILLING', 'NUMBERING'], source: 'DRAWING' });
  assert.deepEqual(plannedRoute({ cutOp: 'SHEARING', registerOps: ['PUNCHING', 'BENDING'] }), { ops: ['SHEARING', 'PUNCHING', 'NUMBERING', 'ANNEALING', 'BENDING'], source: 'REGISTER' });
  assert.deepEqual(plannedRoute({ cutOp: 'CROPPING' }), { ops: ['CROPPING', 'NUMBERING'], source: 'CUT_ONLY' });
  // Annealing (Puja 26-12-2026): before bending; off by setting; register ANIL added to a drawing route.
  assert.deepEqual(plannedRoute({ cutOp: 'SHEARING', registerOps: ['PUNCHING', 'BENDING'], annealBeforeBending: false }).ops, ['SHEARING', 'PUNCHING', 'NUMBERING', 'BENDING']);
  assert.deepEqual(plannedRoute({ cutOp: 'CROPPING', drawingOps: ['PUNCHING'], registerOps: ['ANNEALING'] }).ops, ['CROPPING', 'PUNCHING', 'NUMBERING', 'ANNEALING']);
});

test('card line without marking (MARKING_ROUTE_1512): marking added before bending, labels kept; closed lines only with reopen', async () => {
  const { cardLineMarking } = await import('../src/lib/planning/prodStages');
  const r = [{ op: 'SHEARING', label: 'Cutting (shearing)' }, { op: 'PUNCHING', label: 'Punching' }, { op: 'BENDING', label: 'Bending' }];
  const add = cardLineMarking({ route: r, closed: false });
  assert.equal(add.action, 'ADD');
  assert.deepEqual(add.route.map((x) => x.op), ['SHEARING', 'PUNCHING', 'NUMBERING', 'BENDING']);
  assert.equal(add.route[0].label, 'Cutting (shearing)');
  assert.equal(add.route[2].label, 'Marking / numbering');
  assert.equal(add.reopen, false);
  assert.equal(cardLineMarking({ route: add.route, closed: false }).action, 'HAS');
  assert.equal(cardLineMarking({ route: r, closed: true }).action, 'CLOSED');
  const re = cardLineMarking({ route: r, closed: true, reopen: true });
  assert.equal(re.action, 'ADD');
  assert.equal(re.reopen, true);
  // reopen never touches an open line's status.
  assert.equal(cardLineMarking({ route: r, closed: false, reopen: true }).reopen, false);
});
