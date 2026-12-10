import { test } from 'node:test';
import assert from 'node:assert/strict';
import { comingPcs, comingToStage, nothingYetNote, pickStageView } from '../src/lib/factory/stageComing';

// Rule 221 (Puja 10-12-2026): "Coming to <stage>" – route position vs pieces made per stage on the card line.

const route = (...ops: string[]) => ops.map((op) => ({ op, label: op }));
const WELD = ['WELDING'];

test('coming: pieces still at earlier stages, passed per stage, where they are now', () => {
  const c = comingToStage({ route: route('SHEARING', 'PUNCHING', 'BENDING', 'WELDING', 'NUMBERING'), made: { SHEARING: 40, PUNCHING: 25 }, planned: 50, stageOps: WELD });
  assert.ok(c);
  assert.equal(c!.op, 'WELDING');
  assert.equal(c!.total, 50);
  assert.equal(c!.coming, 50, 'nothing bent yet: all 50 still to come');
  assert.equal(c!.ready, 0);
  assert.equal(c!.passedText, 'cut 40 · holed 25 · bent 0');
  assert.equal(c!.nowText, '25 at bending · 15 at holing · 10 to cut');
  assert.equal(c!.prevOp, 'BENDING');
});

test('coming: pieces already past the previous stage are ready (main list), the rest are coming', () => {
  const c = comingToStage({ route: route('CROPPING', 'PUNCHING', 'WELDING'), made: { CROPPING: 30, PUNCHING: 20, WELDING: 5 }, planned: 30, stageOps: WELD });
  assert.ok(c);
  assert.equal(c!.madeHere, 5);
  assert.equal(c!.ready, 15, '20 holed − 5 welded');
  assert.equal(c!.coming, 10, '30 − 20 holed');
  assert.equal(c!.nowText, '10 at holing');
});

test('coming: none when everything passed the previous stage, the stage is not on the route, or it is the first stage', () => {
  assert.equal(comingToStage({ route: route('SHEARING', 'BENDING', 'WELDING'), made: { SHEARING: 10, BENDING: 10 }, planned: 10, stageOps: WELD }), null);
  assert.equal(comingToStage({ route: route('SHEARING', 'PUNCHING', 'NUMBERING'), made: {}, planned: 10, stageOps: WELD }), null);
  assert.equal(comingToStage({ route: route('SHEARING', 'PUNCHING'), made: {}, planned: 10, stageOps: ['CROPPING', 'SHEARING'] }), null);
  assert.equal(comingToStage({ route: route('SHEARING', 'WELDING'), made: {}, planned: 0, stageOps: WELD }), null);
});

test('coming: a stage with two operations (holing = punching / drilling) takes its first on the route', () => {
  const c = comingToStage({ route: route('CROPPING', 'DRILLING', 'NUMBERING'), made: { CROPPING: 4 }, planned: 12, stageOps: ['PUNCHING', 'DRILLING'] });
  assert.ok(c);
  assert.equal(c!.op, 'DRILLING');
  assert.equal(c!.coming, 8);
  assert.equal(c!.ready, 4);
  assert.equal(c!.nowText, '8 to cut');
});

test('coming: over-made entries are clamped to the planned pieces; a stage made ahead of the previous one is not counted twice', () => {
  const c = comingToStage({ route: route('SHEARING', 'BENDING', 'WELDING'), made: { SHEARING: 70, BENDING: 20, WELDING: 30 }, planned: 50, stageOps: WELD });
  assert.ok(c);
  assert.equal(c!.passedText, 'cut 50 · bent 20');
  assert.equal(c!.ready, 0);
  assert.equal(c!.coming, 20, '50 − max(20 bent, 30 welded)');
});

test('coming: threaded mark – pieces at the outside job work after cutting until cleared back', () => {
  const c = comingToStage({ route: route('SHEARING', 'NUMBERING'), made: { SHEARING: 40 }, planned: 40, stageOps: ['NUMBERING'], outsideCleared: 25 });
  assert.ok(c);
  assert.equal(c!.passedText, 'cut 40 · threaded 25');
  assert.equal(c!.nowText, '15 at threading (outside)');
  assert.equal(c!.ready, 25);
  assert.equal(c!.coming, 15);
});

test('tab: Coming opens by default when nothing is ready; the URL wins; cutting has no Coming tab', () => {
  assert.equal(pickStageView(null, { stageKey: 'weld', readyLines: 0 }), 'coming');
  assert.equal(pickStageView(undefined, { stageKey: 'weld', readyLines: 3 }), 'lines');
  assert.equal(pickStageView('lines', { stageKey: 'weld', readyLines: 0 }), 'lines');
  assert.equal(pickStageView('coming', { stageKey: 'bend', readyLines: 5 }), 'coming');
  assert.equal(pickStageView('coming', { stageKey: 'cut', readyLines: 0 }), 'lines');
  assert.equal(pickStageView('junk', { stageKey: 'mark', readyLines: 0 }), 'coming');
  assert.equal(nothingYetNote('Welding / assembly', 40), 'Nothing at welding / assembly yet – 40 pcs coming (see below)');
  assert.equal(comingPcs([{ coming: 15 }, { coming: 25 }]), 40);
});
