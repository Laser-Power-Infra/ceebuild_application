import { test } from 'node:test';
import assert from 'node:assert/strict';
import { singlePieceOf, noRuleReason, pieceKg, ASSEMBLY_REASON, BOUGHT_OUT_REASON } from '../src/lib/costing/singlePiece';
import { generalNoteFinish, offerFinishText } from '../src/lib/finish';

// CEE-000545 (Puja 07-12-2026): the enquiry lines as received.
test('singlePieceOf: CEE-000545 cut pieces by section + length', () => {
  const ch = singlePieceOf('Cross Arm channel for Single Pole (Section - ISMC 200x75x6.2 and Length - 900mm)', 'Nos');
  assert.deepEqual([ch?.key, ch?.section, ch?.family, ch?.lengthMm, ch?.formulaKgm], ['ISMC200X75', 'ISMC 200x75', 'CHANNEL', 900, null]);

  const pl = singlePieceOf('Welded Plate for Cross Arm (Section - PL. 200 x 12 and Length - 330mm)', 'Nos');
  assert.deepEqual([pl?.key, pl?.family, pl?.lengthMm, pl?.formulaKgm], ['FLAT200X12', 'PLATE', 330, 18.84]);
  assert.equal(pieceKg(pl!.formulaKgm!, pl!.lengthMm), 6.217);

  const rows: [string, string, number, number][] = [
    ['Tension Plate for Cross Arm (Section - PL. 80 x 15 and Length - 235mm)', 'FLAT80X15', 235, 9.42],
    ['Stiffner Plate for Cross Arm (Section - PL. 70 x 8 and Length - 200mm)', 'FLAT70X8', 200, 4.396],
    ['Stifner Plate for Cross Arm (Section - PL. 100 x 8 and Length - 200mm)', 'FLAT100X8', 200, 6.28],
    ['Stifner Plate for Cross Arm (Section - PL. 65 x 8 and Length - 200mm)', 'FLAT65X8', 200, 4.082],
  ];
  for (const [name, key, len, kgm] of rows) {
    const p = singlePieceOf(name, 'Nos');
    assert.deepEqual([p?.key, p?.lengthMm, p?.formulaKgm], [key, len, kgm], name);
  }

  const cleat = singlePieceOf('Stay Cleat for Pole (Section - ISA. 110 x 110 x 16 and Length - 90mm)', 'Nos');
  assert.deepEqual([cleat?.key, cleat?.family, cleat?.lengthMm, cleat?.formulaKgm], ['ISA110X110X16', 'ANGLE', 90, null]);
});

test('singlePieceOf: assemblies, bought-outs and lines by weight are not one piece', () => {
  assert.equal(singlePieceOf('Full Threaded 16 MM Eye Bolt', 'Nos'), null);
  assert.equal(singlePieceOf('Nuts & Bolts', 'Kgs'), null);
  assert.equal(singlePieceOf('33KV Stay set Complete (4 stay per pole)', 'Sets'), null);
  assert.equal(singlePieceOf('Stay clamps for Stay Set (4 stay per pole)', 'Sets'), null);
  assert.equal(singlePieceOf('Danger Board', 'Sets'), null);
  assert.equal(singlePieceOf('Earthing complete with 40mm GI Pipe, 2.5 mts long alongwith Batonite complete with brick masonary.', 'Sets'), null);
  assert.equal(singlePieceOf('Anti-Climbing Device with Barbed Wire', 'Sets'), null);
  assert.equal(singlePieceOf('120kN Tension Insulators', 'Nos'), null);
  // Per kg / m = plain supply route, not a piece.
  assert.equal(singlePieceOf('ISMC 200x75 Length 900mm', 'KG'), null);
  // No length, two sections, two lengths.
  assert.equal(singlePieceOf('Cross arm ISMC 100', 'Nos'), null);
  assert.equal(singlePieceOf('Bracket ISA 50x50x6 and Flat 50x6 Length 300mm', 'Nos'), null);
  assert.equal(singlePieceOf('Plate PL 100x8 Length 200mm / Length 250mm', 'Nos'), null);
});

test('singlePieceOf: other wordings', () => {
  assert.equal(singlePieceOf('MS Flat 50x6, 1.5 m long', 'Nos')?.lengthMm, 1500);
  assert.equal(singlePieceOf('Base plate PL 200x200x12', 'Nos')?.key, 'FLAT200X12');
  assert.equal(singlePieceOf('Base plate PL 200x200x12', 'Nos')?.lengthMm, 200);
  assert.equal(singlePieceOf('Round bar RB 16, L = 450', 'Nos')?.key, 'RB16');
  assert.equal(singlePieceOf('GI pipe 40 NB Length - 3 m', 'Nos')?.key, 'PIPE40NB');
});

test('noRuleReason: per line reason when no rule makes the BOM', () => {
  assert.equal(noRuleReason('Full Threaded 16 MM Eye Bolt'), BOUGHT_OUT_REASON);
  assert.equal(noRuleReason('Nuts & Bolts'), BOUGHT_OUT_REASON);
  assert.equal(noRuleReason('Single suspension Pilot H/W fittings'), BOUGHT_OUT_REASON);
  assert.equal(noRuleReason('120kN Tension Insulators'), BOUGHT_OUT_REASON);
  assert.equal(noRuleReason('Anti-Climbing Device with Barbed Wire'), BOUGHT_OUT_REASON);
  assert.equal(noRuleReason('33KV Stay set Complete (4 stay per pole)'), ASSEMBLY_REASON);
  assert.equal(noRuleReason('Danger Board'), ASSEMBLY_REASON);
  assert.equal(noRuleReason('Earthing complete with 40mm GI Pipe, 2.5 mts long'), ASSEMBLY_REASON);
});

test('generalNoteFinish: one finish for all items from the enquiry general note', () => {
  assert.equal(generalNoteFinish(['All items shall be hot dip galvanised as per IS 2629.', 'Delivery 4 weeks']), 'HDG');
  assert.equal(generalNoteFinish(['Material: MS as per IS 2062', 'Finish: HDG']), 'HDG');
  assert.equal(generalNoteFinish(['GI items']), 'HDG');
  assert.equal(generalNoteFinish(['Supply of 33 kV line materials', 'Price FOR site']), null);
  // Mixed or an option = not one finish -> left unset.
  assert.equal(generalNoteFinish(['Quote galvanised vs painted']), null);
  assert.equal(generalNoteFinish(['Cross arms hot dip galvanised', 'Danger board painted']), null);
  assert.equal(generalNoteFinish(['Black MS, not galvanised']), 'MS_BLACK');
  assert.equal(generalNoteFinish([]), null);
});

test('blanket HDG skips items that are never galvanised (Puja 07-12-2026: as per IS)', async () => {
  const { neverHdg } = await import('../src/lib/finish');
  assert.match(neverHdg('Supply of 120kN Tension Insulators')!, /IS 731/);
  assert.match(neverHdg('Danger Board')!, /IS 2551/);
  assert.match(neverHdg('Single suspension Pilot H/W fittings with clamp &PA rod')!, /aluminium/i);
  assert.equal(neverHdg('Earthing complete with 40mm GI Pipe, 2.5 mts long alongwith Batonite complete with brick masonary.'), null);
  for (const t of ['Cross Arm channel for Single Pole (Section - ISMC 200x75x6.2 and Length - 900mm)', 'Full Threaded 16 MM Eye Bolt', 'Nuts & Bolts', '33KV Stay set Complete (4 stay per pole)', 'Anti-Climbing Device with Barbed Wire']) assert.equal(neverHdg(t), null, t);
});

test('offer finish text: Other prints its note; HDG prints only a "Remark:" note (never internal notes)', () => {
  assert.equal(offerFinishText('OTHER', 'GI barbed wire IS 278'), 'Finish: Other (as specified) – GI barbed wire IS 278'.replace('Other (as specified)', offerFinishText('OTHER', null)!.replace('Finish: ', '')));
  assert.equal(offerFinishText('HDG', 'from enquiry general note'), offerFinishText('HDG', null));
  assert.match(offerFinishText('HDG', 'Remark: 8 turns assumed')!, /– 8 turns assumed$/);
  assert.equal(offerFinishText(null, 'Remark: x'), null);
});
