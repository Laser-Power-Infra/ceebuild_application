import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kgmInfo, kgmOf } from '../src/modules/stores/ui/ManualInwardRows';

// Master as the RM inward form builds it (key + label); 145x6 is NOT in the master.
const master: Record<string, number> = { FLAT100X6: 4.71, 'Flat / plate 100x6': 4.71, ISA40X40X5: 2.95, 'Angle 40x40x5': 2.95 };

{
  test('flat / plate not in the master: width × thk × 0.00785', () => {
    assert.equal(kgmOf('Flat / plate 145x6', master), 6.83);
    assert.equal(kgmOf('flat/plate 145 x 6', master), 6.83);
    assert.equal(kgmOf('MS Flat 145x6 mm', master), 6.83);
    assert.equal(kgmOf('145x6 plate', master), 6.83);
    assert.equal(kgmOf('Plate 145x6', master), 6.83);
    assert.equal(kgmOf('plate 605x6', master), 28.496);
    assert.equal(kgmOf('PL 320 x 6 mm', master), 15.072);
    assert.equal(kgmOf('FL 75X6', master), 3.533);
  });
  test('master value first', () => {
    assert.equal(kgmOf('Flat / plate 100x6', master), 4.71);
    assert.equal(kgmOf('ISA 40x40x5', master), 2.95);
  });
  test('round / square bar and pipe with class by formula / IS 1239', () => {
    assert.equal(kgmOf('RD 16', master), 1.58);
    assert.equal(kgmOf('SQ 12', master), 1.13);
    assert.equal(kgmOf('Pipe 20 NB (B)', master), 1.56);
  });
  test('angle / channel not in the master: IS 808 table; odd angle approx', () => {
    assert.equal(kgmOf('ISA 65x65x6', master), 5.8);
    assert.equal(kgmOf('Angle 100x100x8', master), 12.1);
    assert.equal(kgmOf('ISMC 175', master), 19.6);
    assert.equal(kgmOf('ISMC 250x80', master), 30.6);
    assert.deepEqual(kgmInfo('ISA 75x50x6', master), { kgm: 5.605, approx: true });
  });
  test('unknown: plate by thickness only (kg/m²), pipe without class', () => {
    assert.equal(kgmOf('PL 6', master), null);
    assert.equal(kgmOf('Pipe 20 NB', master), null);
  });
}

test('typedSectionKey: master wording / size first / MS prefix', async () => {
  const { typedSectionKey } = await import('../src/lib/bom/itemStdWeight');
  assert.equal(typedSectionKey('Flat / plate 145x6').key, 'FLAT145X6');
  assert.equal(typedSectionKey('145 x 6 flat').key, 'FLAT145X6');
  assert.equal(typedSectionKey('MS Round bar 16 (black)').key, 'RB16');
});
