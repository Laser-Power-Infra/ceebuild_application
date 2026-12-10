import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { NO_CUT_FILTER, cardCutRows, cardMatchesCut, cutFilterFields, cutFilterOn, cutFilterOptions, cutFilterQs, cutMatch, cutMatchAny, cutSecKey, readCutFilter, resolveCutFilter, sectionOnly, shownOf, withCutFilter, type CutRow } from '../src/lib/factory/cutFilter';

// Stage entry › Cutting – section + cut-length filter (Puja 10-12-2026).
const rows: CutRow[] = [
  { section: 'Angle 50x50x6', lengthMm: 1476 },
  { section: 'Angle 50x50x6', lengthMm: 860 },
  { section: 'ISA 50 × 50 × 6', lengthMm: 1476 },
  { section: 'ISMC 75x40', lengthMm: 2440 },
  { section: 'Flat 50x8', lengthMm: 420 },
  { section: 'Flat 50x8', lengthMm: null },
];

describe('cutFilter – section key', () => {
  it('the same section written differently has one key (case, spaces, x / ×, family name)', () => {
    assert.equal(cutSecKey('Angle 50x50x6'), 'ISA50X50X6');
    assert.equal(cutSecKey('ISA 50 × 50 × 6'), 'ISA50X50X6');
    assert.equal(cutSecKey('isa50X50x6'), 'ISA50X50X6');
    assert.equal(cutSecKey('ISMC 75x40'), cutSecKey('ismc 75 × 40'));
    assert.equal(cutSecKey('Flat 50x8'), 'FLAT50X8');
    assert.equal(cutSecKey(''), '');
    assert.equal(cutSecKey(null), '');
  });

  it('fsec / flen from the URL: blank or bad = no filter; fsec is normalised', () => {
    assert.deepEqual(readCutFilter({}), { sec: null, len: null });
    assert.deepEqual(readCutFilter({ fsec: '', flen: '' }), { sec: null, len: null });
    assert.deepEqual(readCutFilter({ fsec: 'Angle 50x50x6', flen: '1476' }), { sec: 'ISA50X50X6', len: 1476 });
    assert.deepEqual(readCutFilter({ fsec: 'ISA50X50X6', flen: 'abc' }), { sec: 'ISA50X50X6', len: null });
    assert.deepEqual(readCutFilter({ flen: '-5' }), { sec: null, len: null });
    assert.equal(cutFilterOn({ sec: null, len: null }), false);
    assert.equal(cutFilterOn({ sec: null, len: 860 }), true);
  });
});

describe('cutFilter – matching', () => {
  it('section by key, length exact in mm', () => {
    const f = { sec: 'ISA50X50X6', len: 1476 };
    assert.equal(cutMatch(f, 'ISA 50 × 50 × 6', 1476), true);
    assert.equal(cutMatch(f, 'Angle 50x50x6', 1477), false);
    assert.equal(cutMatch(f, 'ISMC 75x40', 1476), false);
    assert.equal(cutMatch({ sec: null, len: 1476 }, 'ISMC 75x40', 1476), true);
    assert.equal(cutMatch({ sec: null, len: null }, 'anything', null), true);
  });

  it('a bar card shows when its section matches and an OPEN line has the length; a finished card by any line', () => {
    const card = { section: 'Angle 50x50x6', completed: false, lineItems: [{ cutLengthMm: 1476, balance: 0 }, { cutLengthMm: 860, balance: 4 }] };
    assert.equal(cardMatchesCut({ sec: 'ISA50X50X6', len: null }, card), true);
    assert.equal(cardMatchesCut({ sec: 'ISA50X50X6', len: 860 }, card), true);
    assert.equal(cardMatchesCut({ sec: 'ISA50X50X6', len: 1476 }, card), false, '1476 is done on this card – not open');
    assert.equal(cardMatchesCut({ sec: 'ISMC75X40', len: null }, card), false);
    const done = { ...card, completed: true, lineItems: [{ cutLengthMm: 1476, balance: 0 }] };
    assert.equal(cardMatchesCut({ sec: null, len: 1476 }, done), true);
    assert.deepEqual(cardCutRows(card), [{ section: 'Angle 50x50x6', lengthMm: 860 }]);
    assert.deepEqual(cardCutRows({ section: 'Flat 50x8', completed: false, lineItems: [] }), [{ section: 'Flat 50x8', lengthMm: null }]);
  });
});

describe('cutFilter – dropdown options', () => {
  it('every section once (first label), lengths of all sections when none is chosen', () => {
    const o = cutFilterOptions(rows, { sec: null, len: null });
    assert.deepEqual(o.sections, [
      { key: 'ISA50X50X6', label: 'Angle 50x50x6' },
      { key: 'FLAT50X8', label: 'Flat 50x8' },
      { key: 'ISMC75X40', label: 'ISMC 75x40' },
    ]);
    assert.deepEqual(o.lengths, [420, 860, 1476, 2440]);
  });

  it('lengths of the chosen section only; a chosen section with no row stays in the list', () => {
    assert.deepEqual(cutFilterOptions(rows, { sec: 'ISA50X50X6', len: null }).lengths, [860, 1476]);
    assert.deepEqual(cutFilterOptions(rows, { sec: 'FLAT50X8', len: null }).lengths, [420]);
    const o = cutFilterOptions(rows, { sec: 'RB16', len: null });
    assert.ok(o.sections.some((s) => s.key === 'RB16'));
    assert.deepEqual(o.lengths, []);
  });

  it('a length not cut on the chosen section is dropped; the section stays', () => {
    assert.deepEqual(resolveCutFilter({ sec: 'ISMC75X40', len: 1476 }, rows), { sec: 'ISMC75X40', len: null });
    assert.deepEqual(resolveCutFilter({ sec: 'ISA50X50X6', len: 1476 }, rows), { sec: 'ISA50X50X6', len: 1476 });
    assert.deepEqual(resolveCutFilter({ sec: null, len: 9999 }, rows), { sec: null, len: null });
  });

  it('query string for links and _back', () => {
    assert.equal(cutFilterQs({ sec: null, len: null }), '');
    assert.equal(cutFilterQs({ sec: 'ISA50X50X6', len: 1476 }), '&fsec=ISA50X50X6&flen=1476');
    assert.equal(cutFilterQs({ sec: 'FLAT50X1.6', len: null }), '&fsec=FLAT50X1.6');
    // The back URL with the card op + hash still parses to the filter (the save redirect adds &msg= before the hash).
    const u = new URL(`/receive?home=production&stage=cut${cutFilterQs({ sec: 'ISA50X50X6', len: 1476 })}&op=12#entry-12`, 'http://x');
    u.searchParams.set('msg', 'Saved.');
    assert.equal(u.searchParams.get('fsec'), 'ISA50X50X6');
    assert.equal(u.searchParams.get('flen'), '1476');
    assert.equal(u.hash, '#entry-12');
  });
});

describe('cutFilter – every cutting list (production plan, order Production tab, Today on the floor)', () => {
  it('a card / job / group with several cut lengths: section by key, a chosen length on any of its lines', () => {
    const f = { sec: 'ISA50X50X6', len: 860 };
    assert.equal(cutMatchAny(f, 'Angle 50x50x6', [1476, 860]), true);
    assert.equal(cutMatchAny(f, 'ISA 50 × 50 × 6', [1476]), false);
    assert.equal(cutMatchAny(f, 'ISMC 75x40', [860]), false);
    assert.equal(cutMatchAny({ sec: 'ISA50X50X6', len: null }, 'Angle 50x50x6', []), true, 'no length chosen: the section alone');
    assert.equal(cutMatchAny({ sec: null, len: 860 }, 'Flat 50x8', []), false, 'no line, a length chosen: not shown');
    assert.equal(cutMatchAny(NO_CUT_FILTER, null, []), true);
  });

  it('a list without cut lengths looks at the section only', () => {
    assert.deepEqual(sectionOnly({ sec: 'FLAT50X8', len: 420 }), { sec: 'FLAT50X8', len: null });
    assert.equal(cutMatch(sectionOnly({ sec: 'FLAT50X8', len: 420 }), 'Flat 50x8', null), true);
  });

  it('links keep the other values and the #anchor; the filter off removes fsec / flen', () => {
    const f = { sec: 'ISA50X50X6', len: 1476 };
    assert.equal(withCutFilter('/factory/production-plan?tab=orders&type=cropping#machine-types', f), '/factory/production-plan?tab=orders&type=cropping&fsec=ISA50X50X6&flen=1476#machine-types');
    assert.equal(withCutFilter('/plan?m=UP-1', { sec: 'FLAT50X8', len: null }), '/plan?m=UP-1&fsec=FLAT50X8');
    assert.equal(withCutFilter('/orders/12?tab=production&fsec=FLAT50X8&flen=420', NO_CUT_FILTER), '/orders/12?tab=production');
    assert.equal(withCutFilter('/factory/machine-plan', f), '/factory/machine-plan?fsec=ISA50X50X6&flen=1476');
    // A filter picked on one screen carries over: the next screen reads the same values back.
    const u = new URL(withCutFilter('/factory/production-plan?tab=next5', f), 'http://x');
    assert.deepEqual(readCutFilter({ fsec: u.searchParams.get('fsec'), flen: u.searchParams.get('flen') }), f);
  });

  it('form fields for a back link, and the "N of M" count', () => {
    assert.deepEqual(cutFilterFields(NO_CUT_FILTER), {});
    assert.deepEqual(cutFilterFields({ sec: 'ISMC75X40', len: 2440 }), { fsec: 'ISMC75X40', flen: '2440' });
    assert.equal(shownOf(3, 9, 'cards'), '3 of 9 cards');
    assert.equal(shownOf(9, 9, 'cards'), '9 cards');
  });
});
