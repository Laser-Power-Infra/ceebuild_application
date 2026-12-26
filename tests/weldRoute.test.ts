import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  bomLineEvidence,
  cardLineWeld,
  descriptionWeldWords,
  featureEvidence,
  isConfirmed,
  itemBomEvidence,
  opSequence,
  parseWeldConfirm,
  parseWeldNames,
  weldNameMatch,
  pieceRoutingEvidence,
  registerEvidence,
  weldDecision,
  weldWording,
  withWelding,
} from '../src/lib/planning/weldRoute';
import { emptyStageHelp, pickStage, FIRST_PIECE_NOTE } from '../src/lib/factory/stageEntry';

// Rule 221 (Puja 10-12-2026): welded marks found by rules only; wording alone is "to confirm", never applied.

test('weld wording: yes, negated, none', () => {
  assert.equal(weldWording('Hinge plate – welded with V1 & H1 (gate)'), 'YES');
  assert.equal(weldWording('WELDING'), 'YES');
  assert.equal(weldWording('weld-on hinge'), 'YES');
  assert.equal(weldWording('Not to be welded'), 'NO');
  assert.equal(weldWording('non-welded clamp'), 'NO');
  assert.equal(weldWording('Welding: No'), 'NO');
  assert.equal(weldWording('Welding nos as per drawing'), 'YES');
  assert.equal(weldWording('Cut, punch, stamp'), null);
  assert.equal(weldWording('Weldon'), null, 'a word that only starts with weld is not weld');
  assert.equal(weldWording(null), null);
});

test('description words: weld / fabricated assembly / frame (to confirm only)', () => {
  assert.deepEqual(descriptionWeldWords('Gate frame – fabricated assembly'), ['fabricated assembly', 'frame']);
  assert.deepEqual(descriptionWeldWords('Hinge pin / welded rod'), ['welded']);
  assert.deepEqual(descriptionWeldWords('Frames of the gate'), ['frame']);
  assert.deepEqual(descriptionWeldWords('Channel 75x40 cross arm'), []);
});

test('BOM line: weld / process columns are firm, description wording is to confirm', () => {
  // Weld column with a yes / a value
  let ev = bomLineEvidence({ description: 'Post', raw: { Mark: 'A1', Welding: 'Y' } });
  assert.deepEqual(ev, [{ source: 'BOM_COLUMN', detail: '"Welding" = Y' }]);
  ev = bomLineEvidence({ description: 'Post', raw: { 'Weld length (mm)': 150 } });
  assert.equal(ev[0].source, 'BOM_COLUMN');
  // Weld column saying no / blank = nothing
  assert.deepEqual(bomLineEvidence({ description: 'Post', raw: { 'Welded (Y/N)': 'N' } }), []);
  assert.deepEqual(bomLineEvidence({ description: 'Post', raw: { Welding: '-' } }), []);
  // Process / route / remarks column saying weld
  ev = bomLineEvidence({ description: 'Gate post', raw: { Process: 'Cut, Punch, Weld' } });
  assert.deepEqual(ev, [{ source: 'BOM_COLUMN', detail: '"Process" = Cut, Punch, Weld' }]);
  ev = bomLineEvidence({ description: 'Gate post', raw: { Remarks: 'welded to A1 at site end' } });
  assert.equal(ev[0].source, 'BOM_COLUMN');
  // A remark saying NOT welded is no evidence
  assert.deepEqual(bomLineEvidence({ description: 'Clamp', raw: { Remarks: 'not to be welded' } }), []);
  // Description wording only = to confirm (also when the description column is in raw)
  ev = bomLineEvidence({ description: 'Hinge pin / welded rod – welded to A1 post (gate hinge)', raw: { Description: 'Hinge pin / welded rod – welded to A1 post (gate hinge)', Mark: 'A1-KIT2' } });
  assert.equal(ev.length, 1);
  assert.equal(ev[0].source, 'DESCRIPTION');
  // Keys the app writes are never read (source note of a maintenance job, to-confirm list)
  assert.deepEqual(bomLineEvidence({ description: 'Flat', raw: { source: 'welded part added by job', toConfirm: ['welded?'] } }), []);
  // No raw at all
  assert.deepEqual(bomLineEvidence({ description: null, raw: null }), []);
});

test('register: PROCESS ROUTE / welding done / final stage are firm; descriptions to confirm', () => {
  assert.equal(registerEvidence({ route: ['CUTTING', 'PUNCHING', 'WELDING', 'GALVANISING'], routeRaw: 'Cut, Punch, Weld & Galv' })[0].source, 'REGISTER_ROUTE');
  assert.deepEqual(registerEvidence({ route: ['CUTTING'], processDone: { WELDING: { nos: 40, kg: 12 } } }), [{ source: 'REGISTER_DONE', detail: 'welding done 40 nos' }]);
  assert.deepEqual(registerEvidence({ route: ['CUTTING'], processDone: { WELDING: { nos: 'TBC', kg: null } } }), []);
  assert.equal(registerEvidence({ route: [], finalSfgStage: 'WELDING' })[0].source, 'REGISTER_STAGE');
  const d = registerEvidence({ route: ['CUTTING', 'PUNCHING'], memberDescription: 'Gate frame' });
  assert.equal(d.length, 1);
  assert.equal(d[0].source, 'DESCRIPTION');
  assert.deepEqual(registerEvidence({ route: ['CUTTING', 'PUNCHING', 'MARKING'] }), []);
});

test('quotation BOM line: own category WELDED firm; item type / auto category to confirm; other own category wins', () => {
  assert.deepEqual(itemBomEvidence({ lineFabCat: 'WELDED', bomFabType: 'PLAIN_CUT', autoFabCat: null, ref: 'item BOM #12 line A1' }), [{ source: 'BOM_FAB_CAT', detail: 'item BOM #12 line A1' }]);
  assert.deepEqual(itemBomEvidence({ lineFabCat: 'CLAMP_40', bomFabType: 'WELDED', autoFabCat: 'WELDED', ref: 'x' }), []);
  assert.deepEqual(
    itemBomEvidence({ lineFabCat: null, bomFabType: 'WELDED', autoFabCat: 'WELDED', ref: 'x' }).map((e) => e.source),
    ['ITEM_FAB_TYPE', 'FAB_CAT_AUTO'],
  );
  assert.deepEqual(itemBomEvidence({ lineFabCat: null, bomFabType: 'PLAIN_CUT', autoFabCat: 'CH_ANG', ref: 'x' }), []);
});

test('features and routing: WELD feature / weld joints are firm', () => {
  assert.equal(featureEvidence([{ kind: 'HOLE' }, { kind: 'WELD' }, { kind: 'weld' }], 'RDSS/ASSAM/22 mark V1')[0].detail, '2 WELD feature(s) – RDSS/ASSAM/22 mark V1');
  assert.deepEqual(featureEvidence([{ kind: 'HOLE' }, { kind: 'BEND' }], 'x'), []);
  assert.equal(pieceRoutingEvidence(2)[0].source, 'PIECE_ROUTING');
  assert.deepEqual(pieceRoutingEvidence(0), []);
  assert.deepEqual(pieceRoutingEvidence(null), []);
});

test('decision: any firm source = WELD; wording only = TO_CONFIRM; nothing = NONE; duplicates dropped', () => {
  const firm = { source: 'REGISTER_ROUTE' as const, detail: '"Cut, Weld"' };
  const word = { source: 'DESCRIPTION' as const, detail: 'BOM description: frame (Gate frame)' };
  const d = weldDecision([word, firm, firm]);
  assert.equal(d.state, 'WELD');
  assert.equal(d.firm.length, 1);
  assert.equal(d.toConfirm.length, 1);
  assert.equal(weldDecision([word]).state, 'TO_CONFIRM');
  assert.equal(weldDecision([]).state, 'NONE');
});

test('route: welding goes in stage order, after bending and before threading / marking, once', () => {
  assert.deepEqual(withWelding(['SHEARING', 'NUMBERING', 'PUNCHING'], 'SHEARING'), ['SHEARING', 'PUNCHING', 'NUMBERING', 'WELDING']);
  assert.deepEqual(withWelding(['CROPPING', 'BENDING', 'THREADING'], 'CROPPING'), ['CROPPING', 'NUMBERING', 'BENDING', 'WELDING', 'THREADING']);
  assert.deepEqual(withWelding(['CROPPING', 'WELDING'], 'CROPPING'), ['CROPPING', 'NUMBERING', 'WELDING']);
  // Route without a cutting stage gets the given cut op first
  assert.deepEqual(withWelding([], 'SHEARING'), ['SHEARING', 'NUMBERING', 'WELDING']);
});

test('card line: welding added only to open lines where no later stage is entered', () => {
  const route = [
    { op: 'SHEARING', label: 'Cutting (shearing)' },
    { op: 'PUNCHING', label: 'Holes Ø18' },
    { op: 'NUMBERING', label: 'Marking / numbering' },
    { op: 'ANNEALING', label: 'Annealing' },
  ];
  const add = cardLineWeld({ route, made: { SHEARING: 20, PUNCHING: 5 }, closed: false });
  assert.equal(add.action, 'ADD');
  assert.deepEqual(add.route, [
    { op: 'SHEARING', label: 'Cutting (shearing)' },
    { op: 'PUNCHING', label: 'Holes Ø18' },
    { op: 'NUMBERING', label: 'Marking / numbering' },
    { op: 'ANNEALING', label: 'Annealing' },
    { op: 'WELDING', label: 'Welding' },
  ]);
  // annealing is before welding (Puja 25-12-2026), so threading entered is the later stage
  const tRoute = [...route, { op: 'THREADING', label: 'Threading' }];
  const later = cardLineWeld({ route: tRoute, made: { SHEARING: 20, PUNCHING: 20, NUMBERING: 20, ANNEALING: 20, THREADING: 4 }, closed: false });
  assert.equal(later.action, 'LATER_DONE');
  assert.match(later.note, /Threading already entered \(4 pcs\)/);
  assert.deepEqual(later.route, tRoute, 'route unchanged');
  assert.equal(cardLineWeld({ route, made: {}, closed: true }).action, 'CLOSED');
  assert.equal(cardLineWeld({ route: [...route, { op: 'WELDING', label: 'Welding' }], made: {}, closed: false }).action, 'HAS');
  // an old line without marking keeps it that way (the welding job adds only the WELDING card operation; MARKING_ROUTE_1512 adds marking)
  const old = cardLineWeld({ route: route.filter((r) => r.op !== 'NUMBERING'), made: {}, closed: false });
  assert.deepEqual(old.route.map((r) => r.op), ['SHEARING', 'PUNCHING', 'ANNEALING', 'WELDING']);
});

test('card operations: cutting first, then shop order', () => {
  assert.deepEqual(opSequence(['NUMBERING', 'WELDING', 'SHEARING', 'PUNCHING']), ['SHEARING', 'PUNCHING', 'NUMBERING', 'WELDING']);
  assert.deepEqual(opSequence(['WELDING', 'CROPPING', 'BENDING', 'THREADING']), ['CROPPING', 'BENDING', 'WELDING', 'THREADING']);
});

test('confirm input: <PO>#<mark>|… any PO spelling, <PO>#* = all to-confirm marks of the order', () => {
  const list = parseWeldConfirm('OZ26826-003#K1| PO NO-OZ26826-003#a1-kit |PO AWAITED – ADV-33SETS#*|bad');
  assert.deepEqual(list, [
    { poKey: 'OZ26826003', mark: 'K1' },
    { poKey: 'OZ26826003', mark: 'A1-KIT' },
    { poKey: 'POAWAITEDADV33SETS', mark: '*' },
  ]);
  assert.equal(isConfirmed(list, 'OZ26826-003', 'k1'), true);
  assert.equal(isConfirmed(list, 'OZ26826-003', 'A1-KIT2'), false);
  assert.equal(isConfirmed(list, 'PO AWAITED – ADV-33SETS', 'V1'), true);
  assert.deepEqual(parseWeldConfirm(undefined), []);
  assert.deepEqual(parseWeldConfirm(true), []);
});

test('stage entry: empty later stage explains why, points to the route editor; first-piece note never blocks', () => {
  const weld = emptyStageHelp(pickStage('weld'));
  assert.ok(weld);
  assert.match(weld!.text, /No released mark has welding \/ assembly in its route/);
  assert.doesNotMatch(weld!.text, /WELD_ROUTE_1012/); // no maintenance job named on a screen (Puja 16-12-2026)
  assert.deepEqual(weld!.links.map((l) => l.href), ['/factory/production-plan']);
  const bend = emptyStageHelp(pickStage('bend'));
  assert.ok(bend);
  assert.doesNotMatch(bend!.text, /WELD_ROUTE_1012/);
  assert.deepEqual(bend!.links.map((l) => l.href), ['/factory/production-plan']);
  assert.equal(emptyStageHelp(pickStage('cut')), null);
  assert.equal(FIRST_PIECE_NOTE, 'First piece inspection is to be arranged per setup (never blocks the entry)');
});

test('name=: marks Puja names for welding – by mark or by a description the BOM line starts with (V cross arms, 10-12-2026)', () => {
  const list = parseWeldNames('*#desc:V CROSS ARM|LIL/SBPDCL/RDSS/GI Fabrication Material/2026-27/112#ht-007a/r03-385|bad|#x');
  assert.equal(list.length, 2);
  assert.equal(weldNameMatch(list, 'BD26Y-00023', 'HT-007A/R04-1476', ['V-CROSS ARM']), '*#desc:V CROSS ARM');
  assert.equal(weldNameMatch(list, 'BD26Y-00023', 'HT-007A/R18', ['BACK CLAMP FOR V CROSS ARM/ GUARDING CROSS ARM']), null);
  assert.equal(weldNameMatch(list, 'LIL/SBPDCL/RDSS/GI Fabrication Material/2026-27/112', 'HT-007A/R03-385', ['POLE TOP BRACKET']), 'LIL/SBPDCL/RDSS/GI Fabrication Material/2026-27/112#ht-007a/r03-385');
  assert.equal(weldNameMatch(list, 'OZ26826-003', 'HT-007A/R03-385', ['POLE TOP BRACKET']), null);
  const d = weldDecision([{ source: 'NAMED_BY_PUJA', detail: 'name=*#desc:V CROSS ARM' }]);
  assert.equal(d.state, 'WELD');
});
