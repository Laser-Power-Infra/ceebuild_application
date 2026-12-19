import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BACKFILL_PREFIX,
  backfillNo,
  backfillNoSql,
  backfillTag,
  balance,
  boughtOutPoLine,
  callQty,
  consumedReason,
  poLineMark,
  qtyInUnit,
  setMarks,
  unitFactor,
  consumedShareSql,
  isBackfillNo,
  isConsumedShare,
  liftBackfilled,
  callSeq,
  itemSection,
  makeOf,
  marksForLine,
  matchPoLine,
  outcomeText,
  parseBackfillInput,
  parseLetter,
  rmCover,
  tokens,
  unitKey,
  type BomRowIn,
  type PoLineIn,
} from '../src/lib/inspection/inspectionBackfill';

// PO lines as a UPCL RDSS Rishikesh PO would print them (NC26Y-00008 – descriptions from Puja's backfill sheet).
const PO: PoLineIn[] = [
  { lineNo: 1, description: 'B-Class heavy duty GI pipe IS 1239, 150 mm dia, for road / nala crossings incl. bell mouth, bends, couplers', unit: 'KM', qty: 2 },
  { lineNo: 2, description: 'B-Class heavy duty GI pipe – 100 mm', unit: 'KM', qty: 3 },
  { lineNo: 3, description: 'Galvanised MS channel 125x65x6 mm (lid support mesh structure)', unit: 'KG', qty: 2000 },
  { lineNo: 4, description: 'GI earth strip 35x6 mm', unit: 'KG', qty: 800 },
  { lineNo: 5, description: 'GI earth strip 25x6 mm', unit: 'MTR', qty: 1500 },
  { lineNo: 6, description: 'Spike earthing rod MS 20x2500 mm IS 3043', unit: 'SETS', qty: 2000 },
  { lineNo: 7, description: '33 kV danger board with clamp, bolts & nuts', unit: 'SET', qty: 4 },
  { lineNo: 8, description: '11 kV danger board with clamp, N&B', unit: 'SET', qty: 6 },
  { lineNo: 9, description: '33 kV galvanised stay set 20 dia x 1800 mm, 2 turn buckles, anchor plate 300x300x8', unit: 'SET', qty: 10 },
  { lineNo: 10, description: '11 kV galvanised stay set 16 dia x 1800 mm, 2 turn buckles, anchor plate 200x200x6', unit: 'SET', qty: 10 },
  { lineNo: 11, description: 'Stay clamp 50x8 mm with nuts, bolts & washers, all galvanised', unit: 'SET', qty: 20 },
];
const SHEET: [number, string, string, string, number][] = [
  [1, 'GI PIPE 150MM DIA CLASS-B', 'B-Class heavy duty GI pipe IS 1239, 150 mm dia, road / nala crossings incl. bell mouth, bends, couplers', 'KM', 1.302],
  [2, 'GI PIPE 100MM DIA - CLASS-B', 'B-Class heavy duty GI pipe – 100 mm', 'KM', 1.8],
  [3, 'GALVANISED M.S. CHANNEL 125X65X6MM.', 'Galvanised MS channel 125x65x6 mm (lid support mesh structure)', 'KG', 1336.2],
  [4, 'GI EARTH STRIP 35X6MM', 'GI earth strip 35x6 mm', 'KG', 595.003],
  [5, 'GI EARTH STRIP 25X6MM', 'GI earth strip 25x6 mm', 'MTR', 1125],
  [6, 'MS EARTHING ROD (20X2500MM)', 'Spike earthing rod MS 20x2500 mm IS 3043', 'SET', 1500],
  [7, 'DANGER BOARD-33KV', '33 kV danger board with clamp, bolts & nuts', 'SET', 2],
  [8, 'DANGER BOARD-11KV', '11 kV danger board with clamp, N&B', 'SET', 4],
  [9, 'STAY SET (1.8 M X20 MM)', '33 kV galvanised stay set 20 dia x 1800 mm, 2 turn buckles, anchor plate 300x300x8', 'SET', 6],
  [10, 'STAY SET (1.8 M X16 MM)', '11 kV galvanised stay set 16 dia x 1800 mm, 2 turn buckles, anchor plate 200x200x6', 'SET', 8],
  [11, 'Stay Clamp', 'Stay clamp 50x8 mm with nuts, bolts & washers, all galvanised', 'SET', 14],
];
const line = (n: number) => {
  const [l, item, desc, uom, qty] = SHEET[n - 1];
  return { line: l, item, desc, uom, qty, poLine: null, marks: null, make: null };
};

test('units: KM / MTR / KG / MT / SET / NOS spellings', () => {
  assert.equal(unitKey('Km'), 'KM');
  assert.equal(unitKey('Mtr.'), 'MTR');
  assert.equal(unitKey('RMT'), 'MTR');
  assert.equal(unitKey('Kgs'), 'KG');
  assert.equal(unitKey('MT'), 'MT');
  assert.equal(unitKey('Sets'), 'SET');
  assert.equal(unitKey('Nos.'), 'NOS');
  assert.equal(unitKey(''), null);
});

test('tokens: metres to mm, voltage and IS refs are words, sizes split', () => {
  const t = tokens('STAY SET (1.8 M X20 MM)');
  assert.deepEqual([...t.nums].sort(), ['1800', '20']);
  assert.ok(t.words.has('STAY'));
  assert.ok(!t.words.has('SET'));
  const c = tokens('GALVANISED M.S. CHANNEL 125X65X6MM.');
  assert.deepEqual([...c.nums].sort(), ['125', '6', '65']);
  assert.ok(c.words.has('CHANNEL'));
  const d = tokens('33 kV danger board with clamp, bolts & nuts');
  assert.ok(d.words.has('33KV') && d.words.has('DANGER') && d.words.has('BOARD') && d.words.has('CLAMP'));
  assert.ok(!d.nums.has('33'));
  assert.ok(tokens('Spike earthing rod MS 20x2500 mm IS 3043').words.has('IS3043'));
  assert.ok(tokens('MS EARTHING ROD').words.has('EARTH'));
});

test('every sheet line of NC26Y-00008 finds exactly its PO line', () => {
  for (let n = 1; n <= 11; n++) {
    const m = matchPoLine(line(n), PO);
    assert.equal(m.lineNo, n, `sheet line ${n}: ${m.note}`);
  }
});

test('PO line match: unit must be as on the PO, ties go to To confirm, box override checked', () => {
  const wrongUnit = matchPoLine({ ...line(3), uom: 'NOS' }, PO);
  assert.equal(wrongUnit.lineNo, null);
  assert.match(wrongUnit.note, /unit \(KG\) is not NOS/);
  const twin = [...PO, { lineNo: 12, description: 'GI pipe 150 mm dia, class B (spare)', unit: 'KM', qty: 1 }];
  const tie = matchPoLine({ ...line(1), desc: null }, twin);
  assert.equal(tie.lineNo, null);
  assert.match(tie.note, /more than one PO line/);
  // The sheet description breaks the tie (IS 1239 / bell mouth are only on line 1).
  assert.equal(matchPoLine(line(1), twin).lineNo, 1);
  assert.equal(matchPoLine({ ...line(1), poLine: 12 }, twin).lineNo, 12);
  assert.equal(matchPoLine({ ...line(1), poLine: 3 }, twin).lineNo, null);
  assert.equal(matchPoLine({ ...line(1), poLine: 40 }, twin).lineNo, null);
  assert.equal(matchPoLine({ ...line(7), item: 'DANGER BOARD-66KV' }, PO).lineNo, null);
});

test('item section: channel / strip / pipe / rod; sets and boards have none', () => {
  assert.deepEqual(itemSection('GALVANISED M.S. CHANNEL 125X65X6MM.'), { key: 'ISMC125X65', lengthMm: null });
  assert.deepEqual(itemSection('GI EARTH STRIP 35X6MM'), { key: 'FLAT35X6', lengthMm: null });
  assert.deepEqual(itemSection('GI PIPE 150MM DIA CLASS-B'), { key: 'PIPE150NB', lengthMm: null });
  assert.deepEqual(itemSection('MS EARTHING ROD (20X2500MM)'), { key: 'RB20', lengthMm: 2500 });
  assert.equal(itemSection('STAY SET (1.8 M X20 MM)'), null);
  assert.equal(itemSection('DANGER BOARD-33KV'), null);
});

const row = (p: Partial<BomRowIn>): BomRowIn => ({ markNo: null, description: null, section: null, sectionKey: null, lengthMm: null, qtyPerSet: null, sets: null, totalQty: null, unitWtKg: null, notFabricated: false, ...p });
const BOM: BomRowIn[] = [
  row({ markNo: 'P150', description: 'GI PIPE 150 NB (B)', section: 'PIPE 150 NB', sectionKey: 'PIPE150NB', lengthMm: 6000, notFabricated: true }),
  row({ markNo: 'C1', description: 'LID SUPPORT CHANNEL', section: 'ISMC 125', sectionKey: 'ISMC125X65', lengthMm: 6000, qtyPerSet: 1 }),
  row({ markNo: 'ER1', description: 'EARTHING ROD', section: 'RD 20', sectionKey: 'RB20', lengthMm: 2500, qtyPerSet: 1 }),
  row({ markNo: 'SR20', description: 'STAY ROD 20 DIA X 1800', section: 'RD 20', sectionKey: 'RB20', lengthMm: 1800, qtyPerSet: 1 }),
  row({ markNo: 'DB33', description: 'DANGER BOARD 33KV', qtyPerSet: 1, notFabricated: true }),
  row({ markNo: 'S35', description: 'EARTH STRIP', section: 'FLAT 35X6', sectionKey: 'FLAT35X6', lengthMm: 3000 }),
  row({ markNo: 'S35B', description: 'EARTH STRIP', section: 'FLAT 35X6', sectionKey: 'FLAT35X6', lengthMm: 2000 }),
];
const std = (r: BomRowIn) => (r.sectionKey === 'ISMC125X65' && r.lengthMm ? 13.1 * (r.lengthMm / 1000) : null);

test('marks: pipes by length, channel by standard kg, rod by section + length, boards by words', () => {
  const p = marksForLine(line(1), PO[0].description, BOM, std);
  assert.ok(p.ok, p.note);
  assert.deepEqual(p.marks.map((m) => [m.mark, m.pcs]), [['P150', 217]]);
  const c = marksForLine(line(3), PO[2].description, BOM, std);
  assert.ok(c.ok, c.note);
  assert.deepEqual(c.marks.map((m) => [m.mark, m.pcs]), [['C1', 17]]);
  const r = marksForLine(line(6), PO[5].description, BOM, std);
  assert.deepEqual(r.marks.map((m) => [m.mark, m.pcs]), [['ER1', 1500]]);
  const b = marksForLine(line(7), PO[6].description, BOM, std);
  assert.deepEqual(b.marks.map((m) => [m.mark, m.pcs]), [['DB33', 2]]);
  const s = marksForLine(line(9), PO[8].description, BOM, std);
  assert.deepEqual(s.marks.map((m) => [m.mark, m.pcs]), [['SR20', 6]]);
});

test('marks: To confirm when the qty cannot be split or is not whole; box marks used as given', () => {
  const strip = marksForLine(line(4), PO[3].description, BOM, std);
  assert.equal(strip.ok, false);
  assert.match(strip.note, /2 marks/);
  const notWhole = marksForLine({ ...line(1), qty: 1.3 }, PO[0].description, BOM, std);
  assert.equal(notWhole.ok, false);
  assert.match(notWhole.note, /not whole/);
  const none = marksForLine(line(8), PO[7].description, BOM, std);
  assert.equal(none.ok, false);
  const named = marksForLine({ ...line(4), marks: [{ mark: 'S35', pcs: 60 }] }, PO[3].description, BOM, std);
  assert.deepEqual(named.marks.map((m) => [m.mark, m.pcs]), [['S35', 60]]);
  const bad = marksForLine({ ...line(4), marks: [{ mark: 'X9', pcs: 1 }] }, PO[3].description, BOM, std);
  assert.equal(bad.ok, false);
  assert.equal(marksForLine(line(1), PO[0].description, [], std).ok, false);
});

test('make: bought-out from the BOM line, box override wins', () => {
  const pipe = marksForLine(line(1), PO[0].description, BOM, std).marks;
  assert.equal(makeOf({ make: null }, pipe).make, 'BOUGHT');
  assert.equal(makeOf({ make: 'FAB' }, pipe).make, 'FAB');
  const ch = marksForLine(line(3), PO[2].description, BOM, std).marks;
  assert.equal(makeOf({ make: null }, ch).make, 'FAB');
});

test('input: JSON and key=value, letter id, tag from the call no.', () => {
  const ok = parseBackfillInput(
    { po: 'NC26Y-00008', call: 'CCPL NC26Y-00008 / 01 / 2026-27', date: '2026-09-19', letter: 'https://drive.google.com/file/d/1o7KKmIe0OE4rV6womodSv8AvyXv2VSiL/view', lines: [{ line: 1, item: 'GI PIPE 150MM DIA CLASS-B', uom: 'KM', qty: 1.302, marks: { p150: 217 } }] },
    '2026-12-11',
  );
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.input?.letter?.id, '1o7KKmIe0OE4rV6womodSv8AvyXv2VSiL');
  assert.equal(ok.input?.tag, 'Backfill – inspection call 01 (Puja 11-12-2026)');
  assert.equal(ok.input?.note, 'DI awaited');
  assert.deepEqual(ok.input?.lines[0].marks, [{ mark: 'P150', pcs: 217 }]);
  const kv = parseBackfillInput({ po: 'NC26Y-00008', call: 'X / 01 / Y', date: '2026-09-19', l2: 'GI PIPE 100MM DIA - CLASS-B|KM|1.8', l1: 'GI PIPE 150MM DIA CLASS-B|KM|1.302|1' }, '2026-12-11');
  assert.deepEqual(kv.errors, []);
  assert.deepEqual(kv.input?.lines.map((l) => [l.line, l.uom, l.qty, l.poLine]), [[1, 'KM', 1.302, 1], [2, 'KM', 1.8, null]]);
  const bad = parseBackfillInput({ po: '', call: 'c', date: '2027-01-01', letter: 'not a link', lines: [{ line: 1, item: 'x', uom: '', qty: 0 }, { line: 1, item: 'y', uom: 'KG', qty: 1 }] }, '2026-12-11');
  assert.equal(bad.input, null);
  assert.ok(bad.errors.some((e) => /po/.test(e)) && bad.errors.some((e) => /after today/.test(e)) && bad.errors.some((e) => /letter/.test(e)) && bad.errors.some((e) => /given twice/.test(e)));
  assert.equal(parseBackfillInput(null, '2026-12-11').input, null);
  assert.equal(parseLetter('1o7KKmIe0OE4rV6womodSv8AvyXv2VSiL')?.url, 'https://drive.google.com/file/d/1o7KKmIe0OE4rV6womodSv8AvyXv2VSiL/view');
  assert.equal(callSeq('CCPL NC26Y-00008 / 01 / 2026-27'), '01');
  assert.equal(backfillTag('CCPL/0034/2026-27', '2026-12-11'), 'Backfill – inspection call 0034 (Puja 11-12-2026)');
});

test('balances, RM cover order and the outcome text', () => {
  assert.equal(balance(217, 200), 17);
  assert.equal(balance(217, 300), 0);
  assert.deepEqual(rmCover(1000, 300, 500), { fromOrder: 300, fromFree: 500, inward: 200 });
  assert.deepEqual(rmCover(1000, 1200, 500), { fromOrder: 1000, fromFree: 0, inward: 0 });
  const t = outcomeText({ status: 'DONE', date: '2026-09-19', qty: 1.302, uom: 'KM', poLine: 1, make: 'BOUGHT', steps: ['inward 217 pcs'], note: 'DI awaited' });
  assert.match(t, /^Done: PO line 1 · 1.302 KM inspected \/ passed 19-09-2026 \(inward → inspected; inward 217 pcs\) · ready for dispatch – dispatch pending, DI awaited$/);
  assert.match(outcomeText({ status: 'TO_CONFIRM', date: '2026-09-19', qty: 1, uom: 'KG', poLine: null, make: null, steps: [], note: 'DI awaited', reason: 'no PO line' }), /^To confirm – nothing written: no PO line$/);
});

test('markers: BF-IC numbers per run, tag prefix, used-up lot shares (rule 227)', () => {
  const no = backfillNo('CCPL NC26Y-00008 / 01 / 2026-27', 512, 'OUT');
  assert.equal(no, 'BF-IC000801202627-512-OUT');
  assert.ok(isBackfillNo(no) && isBackfillNo('bf-ic1-2-RM'));
  assert.ok(!isBackfillNo('RCV-261205-191833') && !isBackfillNo(null));
  assert.match(backfillNoSql('c.challan_no'), /LIKE 'BF-IC%'/);
  assert.ok(backfillTag('CCPL NC26Y-00008 / 01 / 2026-27', '2026-12-11').startsWith(BACKFILL_PREFIX));
  const tag = backfillTag('X / 01 / Y', '2026-12-11');
  const reason = consumedReason(tag, 11, '3 free bar(s) used');
  assert.ok(isConsumedShare({ basis: 'MANUAL', orderId: 11, reason }));
  // The same reason on another order's share of the lot (re-allocation gives every share one reason) is not used up.
  assert.ok(!isConsumedShare({ basis: 'MANUAL', orderId: 9, reason }));
  assert.ok(!isConsumedShare({ basis: 'MANUAL', orderId: null, reason }));
  assert.ok(!isConsumedShare({ basis: 'PRIORITY', orderId: 11, reason }));
  assert.ok(!isConsumedShare({ basis: 'MANUAL', orderId: 11, reason: 'moved by hand [order 11]' }));
  assert.ok(!isConsumedShare({ active: false, basis: 'MANUAL', orderId: 11, reason }));
  assert.match(consumedShareSql('a'), /a\.basis = 'MANUAL'/);
  const bad = parseBackfillInput({ po: 'P', call: 'C', date: '2026-09-19', tag: 'my own text', lines: [{ line: 1, item: 'x', uom: 'KG', qty: 1 }] }, '2026-12-11');
  assert.ok(bad.errors.some((e) => /tag must start/.test(e)));
});

// ---------------------------------------------------------------- dry run #99 fixes (Puja 11-12-2026)
// PO lines of NC26Y-00008 as the dry-run report printed them (lines 2, 4–9 verbatim up to "…"); lines 1, 3, 10, 12 are
// known from the report only as "GI PIPE 150 – unit not KM", "MS EARTHING ROD – unit not SET", "DANGER BOARD-33KV – 10 / 12".
const REAL_PO: PoLineIn[] = [
  { lineNo: 1, description: '(MEH020045) - GI PIPE 150MM DIA - CLASS-B Remark: As per UPCL Approved GTP, Drawing', unit: 'MTR', qty: 2000 },
  { lineNo: 2, description: '(MEH020046) - GI PIPE 100MM DIA - CLASS-B Remark: As per UPCL Approved GTP, Drawing (7 KM)', unit: 'KM', qty: 7 },
  { lineNo: 3, description: '(MSH000003) - MS EARTHING ROD (20X2500MM) Remark: As per UPCL Approved GTP', unit: 'NOS', qty: 2000 },
  { lineNo: 4, description: '(MEH040011) - GI EARTH STRIP 35X6MM Remark: As per UPCL Approved GTP (1190 KG)', unit: 'KG', qty: 1190 },
  { lineNo: 5, description: '(MEH040012) - GI EARTH STRIP 25X6MM Remark: As per UPCL Approved GTP (2010 MTR)', unit: 'MTR', qty: 2010 },
  { lineNo: 6, description: '(MSH010033) - STAY SET(1.8 M X16 MM) Remark: As per UPCL Approved GTP, Drawing 11 kV Galvanized Stay Set Com', unit: 'SET', qty: 10 },
  { lineNo: 7, description: '(MSH010034) - STAY SET(1.8 M X20 MM) Remark: As per UPCL Approved GTP, Drawing (6 SETS)', unit: 'SET', qty: 6 },
  { lineNo: 8, description: '(MSS010166) - STAY CLAMP (50X8) Remark: As per UPCL Approved GTP, Drawing', unit: 'NOS', qty: 20 },
  { lineNo: 9, description: '(MSS011621) - GALVANISED M.S. CHANNEL 125X65X6MM. Remark: As per UPCL Approved GTP (1702.048 KG)', unit: 'KG', qty: 1702.048 },
  { lineNo: 10, description: '(MSS000010) - DANGER BOARD-33KV Remark: As per UPCL Approved GTP', unit: 'NOS', qty: 4 },
  { lineNo: 12, description: '(MSS000012) - DANGER BOARD 33KV with clamp Remark: As per UPCL Approved GTP', unit: 'NOS', qty: 2 },
];
const real = (n: number) => ({ ...line(n), desc: null });

test('PO match: a key word of the item must be on the PO line – never the voltage alone (sheet line 8 is not the 11 kV stay set)', () => {
  const db11 = matchPoLine(real(8), REAL_PO);
  assert.equal(db11.lineNo, null, db11.note);
  assert.ok(!db11.candidates.includes(6));
  assert.match(db11.note, /no PO line names "DANGER BOARD"/);
  // With an 11 kV danger board line (in NOS) it is that line, SET = NOS.
  const withDb11 = [...REAL_PO, { lineNo: 11, description: '(MSS000011) - DANGER BOARD-11KV Remark: As per UPCL Approved GTP', unit: 'NOS', qty: 6 }];
  const m = matchPoLine(real(8), withDb11);
  assert.equal(m.lineNo, 11, m.note);
  assert.equal(m.factor, 1);
  // A voltage / size alone never matches.
  assert.equal(matchPoLine({ item: '11KV', desc: null, uom: 'SET', poLine: null }, REAL_PO).lineNo, null);
  assert.equal(matchPoLine({ item: '125X65X6', desc: null, uom: 'KG', poLine: null }, REAL_PO).lineNo, null);
});

test('PO match on the real texts: KM = MTR, SET = NOS; danger board 33 kV ties on 10 / 12', () => {
  const want: Record<number, [number | null, number | null]> = { 1: [1, 1000], 2: [2, 1], 3: [9, 1], 4: [4, 1], 5: [5, 1], 6: [3, 1], 7: [null, null], 8: [null, null], 9: [7, 1], 10: [6, 1], 11: [8, 1] };
  for (let n = 1; n <= 11; n++) {
    const m = matchPoLine(real(n), REAL_PO);
    assert.deepEqual([m.lineNo, m.factor], want[n], `sheet line ${n}: ${m.note}`);
  }
  assert.match(matchPoLine(real(7), REAL_PO).note, /more than one PO line fits \(10, 12\)/);
  // KG never converts: a KG sheet line against a MTR PO line stays To confirm.
  const kg = matchPoLine({ item: 'GI EARTH STRIP 25X6MM', desc: null, uom: 'KG', poLine: null }, REAL_PO);
  assert.equal(kg.lineNo, null);
  assert.match(kg.note, /unit \(MTR\) is not KG/);
  // Box override: alias units accepted, KG ↔ MTR not.
  assert.equal(matchPoLine({ ...real(1), poLine: 1 }, REAL_PO).factor, 1000);
  assert.equal(matchPoLine({ ...real(4), poLine: 5 }, REAL_PO).lineNo, null);
});

test('units: KM ↔ MTR ×1000, SET ↔ NOS 1 = 1, KG never; qty converted with its text; call lines hold whole numbers', () => {
  assert.equal(unitFactor('KM', 'Mtr'), 1000);
  assert.equal(unitFactor('MTR', 'KM'), 0.001);
  assert.equal(unitFactor('SET', 'Nos'), 1);
  assert.equal(unitFactor('PCS', 'SETS'), 1);
  assert.equal(unitFactor('SETS', 'SET'), 1);
  assert.equal(unitFactor('KG', 'MTR'), null);
  assert.equal(unitFactor('KG', 'NOS'), null);
  assert.equal(unitFactor('KG', 'MT'), null);
  assert.deepEqual(qtyInUnit(1.302, 'KM', 'MTR'), { qty: 1302, uom: 'MTR', text: '1.302 KM = 1302 MTR' });
  assert.deepEqual(qtyInUnit(4, 'SET', 'NOS'), { qty: 4, uom: 'NOS', text: '4 SET = 4 NOS' });
  assert.deepEqual(qtyInUnit(1.8, 'KM', 'KM'), { qty: 1.8, uom: 'KM', text: null });
  assert.equal(qtyInUnit(595.003, 'KG', 'MTR'), null);
  assert.deepEqual(callQty(1302, 'MTR'), { qty: 1302, uom: 'MTR' });
  assert.deepEqual(callQty(1.8, 'KM'), { qty: 1800, uom: 'MTR' });
  assert.equal(callQty(595.003, 'KG'), null);
  const t = outcomeText({ status: 'DRY', date: '2026-09-19', qty: 1.302, uom: 'KM', poLine: 1, make: 'BOUGHT', steps: [], note: 'DI awaited', conv: '1.302 KM = 1302 MTR' });
  assert.match(t, /PO line 1 · 1\.302 KM = 1302 MTR inspected \/ passed 19-09-2026 \(inward → inspected\)/);
  assert.match(outcomeText({ status: 'TO_CONFIRM', date: '2026-09-19', qty: 1, uom: 'SET', poLine: 3, make: null, steps: [], note: 'n', reason: 'x', conv: '1 SET = 1 NOS' }), /^To confirm – nothing written: x \(qty 1 SET = 1 NOS\)$/);
});

// The planning-register DRAFT BOM of NC26Y-00008 (marks as in dry run #99; sizes / qty per set for the test).
const REAL_BOM: BomRowIn[] = [
  row({ markNo: 'GI-FLAT', description: 'GI EARTH FLAT', section: 'FLAT 35X6', sectionKey: 'FLAT35X6', lengthMm: 3000 }),
  row({ markNo: 'CHNL-125X65', description: 'CHANNEL', section: 'ISMC 125X65', sectionKey: 'ISMC125X65', lengthMm: 6000, qtyPerSet: 1 }),
  row({ markNo: 'TOP-CHNL-33KV', description: 'TOP CHANNEL 33KV', section: 'ISMC 125X65', sectionKey: 'ISMC125X65', lengthMm: 1500, qtyPerSet: 1 }),
  row({ markNo: 'DAN-BOARD-11KV', description: 'DANGER BOARD 11KV', qtyPerSet: 1 }),
  row({ markNo: 'STAY-33-ANCHOR-ROD', description: 'ANCHOR ROD 20 DIA X 1800', section: 'RD 20', sectionKey: 'RB20', lengthMm: 1800, qtyPerSet: 1 }),
  row({ markNo: 'STAY-11-ANCHOR-ROD', description: 'ANCHOR ROD 16 DIA X 1800', section: 'RD 16', sectionKey: 'RB16', lengthMm: 1800, qtyPerSet: 1 }),
  row({ markNo: 'STAY-33-TURN-BUCKLE', description: 'TURN BUCKLE', qtyPerSet: 2, notFabricated: true }),
  row({ markNo: 'STAY-11-TURN-BUCKLE', description: 'TURN BUCKLE', qtyPerSet: 2, notFabricated: true }),
  row({ markNo: 'STP-SC-2', description: 'STAY CLAMP 50X8', section: 'FLAT 50X8', sectionKey: 'FLAT50X8', lengthMm: 450, qtyPerSet: 1 }),
  row({ markNo: 'EW-ROD-20X2500', description: 'EARTHING ROD', section: 'RD 20', sectionKey: 'RB20', lengthMm: 2500, qtyPerSet: 1 }),
  row({ markNo: 'ROD-CLAMP', description: 'ROD CLAMP', section: 'FLAT 25X6', sectionKey: 'FLAT25X6', lengthMm: 300, qtyPerSet: 1 }),
];
const conv = (n: number, poLine: number) => {
  const p = REAL_PO.find((x) => x.lineNo === poLine)!;
  const c = qtyInUnit(line(n).qty, line(n).uom, p.unit)!;
  return { ...real(n), uom: c.uom, qty: c.qty };
};

test('a SET line takes every mark of its set (STAY-33-* / STAY-11-*), each × qty per set × sets', () => {
  const s20 = marksForLine(conv(9, 7), REAL_PO.find((x) => x.lineNo === 7)!.description, REAL_BOM, std);
  assert.ok(s20.ok, s20.note);
  assert.deepEqual(s20.marks.map((m) => [m.mark, m.pcs]), [['STAY-33-ANCHOR-ROD', 6], ['STAY-33-TURN-BUCKLE', 12]]);
  assert.match(s20.note, /set = mark prefix STAY-33/);
  assert.equal(makeOf({ make: null }, s20.marks).make, 'FAB');
  const s16 = marksForLine(conv(10, 6), REAL_PO.find((x) => x.lineNo === 6)!.description, REAL_BOM, std);
  assert.deepEqual(s16.marks.map((m) => [m.mark, m.pcs]), [['STAY-11-ANCHOR-ROD', 8], ['STAY-11-TURN-BUCKLE', 16]]);
});

test('set marks: assembly prefix, key-word prefix, alone; not decided = candidates', () => {
  const asmOf = (m: Record<string, string>) => (k: string) => m[k] ?? null;
  assert.deepEqual(setMarks(['A1'], ['A1', 'B7', 'C3'], new Set(['STAY']), asmOf({ A1: 'SS', B7: 'SS', C3: '4P' })), { ok: true, marks: ['A1', 'B7'], how: 'assembly prefix SS' });
  // BO (bought-out) is not a set.
  assert.equal(setMarks(['A1'], ['A1', 'B7'], new Set(), asmOf({ A1: 'BO', B7: 'BO' })).ok, true);
  assert.deepEqual((setMarks(['A1'], ['A1', 'B7'], new Set(), asmOf({ A1: 'BO', B7: 'BO' })) as { marks: string[] }).marks, ['A1']);
  const kw = setMarks(['STAY-ANCHOR-ROD'], ['STAY-ANCHOR-ROD', 'STAY-TURN-BUCKLE', 'CHNL-1'], new Set(['STAY']), () => null);
  assert.deepEqual(kw, { ok: true, marks: ['STAY-ANCHOR-ROD', 'STAY-TURN-BUCKLE'], how: 'mark prefix STAY' });
  const open = setMarks(['ROD-CLAMP'], ['ROD-CLAMP', 'ROD-PIN'], new Set(['STAY', 'CLAMP']), () => null);
  assert.equal(open.ok, false);
  assert.deepEqual((open as { candidates: string[] }).candidates, ['ROD-CLAMP', 'ROD-PIN']);
  const two = setMarks(['STAY-33-ANCHOR-ROD', 'STAY-11-TURN-BUCKLE'], REAL_BOM.map((r) => r.markNo!), new Set(['STAY']), () => null);
  assert.equal(two.ok, false);
  assert.match((two as { why: string }).why, /different sets/);
  // A SET line whose set is not decided = To confirm with the candidate marks (STP-SC-1 shares STP-SC-2's prefix, STP is
  // not a word of the item).
  const bom2 = [...REAL_BOM, row({ markNo: 'STP-SC-1', description: 'STAY PLATE', section: 'FLAT 50X8', sectionKey: 'FLAT50X8', lengthMm: 300, qtyPerSet: 1 })];
  const r = marksForLine({ item: 'Stay Clamp', desc: null, uom: 'SET', qty: 14, marks: null }, '(MSS010166) - STAY CLAMP (50X8)', bom2, std);
  assert.equal(r.ok, false);
  assert.equal(r.noMark, false);
  assert.match(r.note, /set's marks are not decided/);
  assert.equal(r.candidates.length, 2);
});

test('KG / MTR line over several marks or not whole: To confirm listing the marks with cut length and unit kg', () => {
  const ch = marksForLine(conv(3, 9), REAL_PO.find((x) => x.lineNo === 9)!.description, REAL_BOM, std);
  assert.equal(ch.ok, false);
  assert.match(ch.note, /2 marks – a KG qty cannot be split by rule/);
  assert.deepEqual(ch.candidates, ['CHNL-125X65 (ISMC125X65, cut 6000 mm, 78.6 kg/pc std)', 'TOP-CHNL-33KV (ISMC125X65, cut 1500 mm, 19.65 kg/pc std)']);
  assert.match(ch.note, /candidates CHNL-125X65 \(ISMC125X65, cut 6000 mm, 78\.6 kg\/pc std\); TOP-CHNL-33KV/);
  // 595.003 kg / 11.78 kg = 50.51 pieces – outside ±0.5 % of a whole number.
  const flatStd = (r: BomRowIn) => (r.sectionKey === 'FLAT35X6' ? 11.78 : null);
  const strip = marksForLine(conv(4, 4), REAL_PO.find((x) => x.lineNo === 4)!.description, REAL_BOM, flatStd);
  assert.equal(strip.ok, false);
  assert.match(strip.note, /not whole/);
  assert.deepEqual(strip.candidates, ['GI-FLAT (FLAT35X6, cut 3000 mm, 11.78 kg/pc std)']);
});

test('no BOM mark: bought-out / sale item by the master or the BOM = inward only against the PO line; else To confirm', () => {
  const rules = {
    categories: [
      { code: 'GI_PIPE', label: 'GI pipe', terms: ['GI PIPE'], unit: 'NOS' as const },
      { code: 'DANGER_BOARD', label: 'Danger board / plate', terms: ['DANGER BOARD', 'DANGER PLATE'], unit: 'NOS' as const },
    ],
    library: [],
    maxLenMm: 6000,
  };
  const p1 = REAL_PO.find((x) => x.lineNo === 1)!;
  const pipe = marksForLine(conv(1, 1), p1.description, REAL_BOM, std);
  assert.equal(pipe.ok, false);
  assert.equal(pipe.noMark, true);
  const bo = boughtOutPoLine(conv(1, 1), p1.description, REAL_BOM, rules);
  assert.ok(bo.ok, bo.why);
  assert.match(bo.why, /sale-item master: "GI PIPE"/);
  assert.equal(poLineMark(1), 'PO LINE 1');
  // Danger board 33 kV: no BOM mark (only DAN-BOARD-11KV, another voltage) – sale item by the master.
  const db33 = marksForLine({ item: 'DANGER BOARD-33KV', desc: null, uom: 'NOS', qty: 2, marks: null }, '(MSS000010) - DANGER BOARD-33KV', REAL_BOM, std);
  assert.equal(db33.noMark, true, db33.note);
  const db = boughtOutPoLine({ item: 'DANGER BOARD-33KV', make: null }, '(MSS000010) - DANGER BOARD-33KV', REAL_BOM, rules);
  assert.ok(db.ok);
  // A STAY SET whose BOM rows do not carry its sizes is NOT a "no BOM mark" line: To confirm with the STAY marks.
  const bare = REAL_BOM.map((r) => (r.markNo?.includes('ANCHOR') ? { ...r, description: 'ANCHOR ROD', section: null, sectionKey: null } : r));
  const stay = marksForLine(conv(9, 7), REAL_PO.find((x) => x.lineNo === 7)!.description, bare, std);
  assert.equal(stay.ok, false);
  assert.equal(stay.noMark, false);
  for (const m of ['STAY-33-ANCHOR-ROD', 'STAY-11-ANCHOR-ROD', 'STAY-33-TURN-BUCKLE', 'STAY-11-TURN-BUCKLE']) assert.ok(stay.candidates.some((c) => c.startsWith(`${m} (`)), m);
  // Not a sale item and no BOM mark = To confirm; the box make=BOUGHT decides it.
  const rod = { item: 'MS EARTHING ROD (20X2500MM)', make: null };
  assert.equal(boughtOutPoLine(rod, 'MS EARTHING ROD', [], rules).ok, false);
  assert.equal(boughtOutPoLine({ ...rod, make: 'BOUGHT' as const }, 'MS EARTHING ROD', [], rules).ok, true);
  assert.equal(boughtOutPoLine({ ...rod, make: 'FAB' as const }, 'MS EARTHING ROD', [], rules).ok, false);
  // A BOM row of the item without a mark no., bought-out by its Category = bought-out by the BOM (inward on its line).
  const noMarkRow = row({ markNo: null, description: 'GI PIPE 100 NB CLASS B', section: 'PIPE 100 NB', sectionKey: 'PIPE100NB', notFabricated: true });
  const p2 = REAL_PO.find((x) => x.lineNo === 2)!;
  const byBom = boughtOutPoLine({ item: 'GI PIPE 100MM DIA - CLASS-B', make: null }, p2.description, [...REAL_BOM, noMarkRow], { categories: [], library: [], maxLenMm: null });
  assert.ok(byBom.ok, byBom.why);
  assert.equal(byBom.rows.length, 1);
  assert.match(byBom.why, /BOM row\(s\) of the item without a mark no\./);
});

test('stage queue: backfilled pieces are done at every later stage, real work still waits', () => {
  // groups: cut, holing, bending, welding, numbering. 100 backfilled (cut + punched), 20 real cut not yet holed.
  assert.deepEqual(liftBackfilled([120, 100, 0, 0, 0], [100, 100, 0, 0, 0], 100), [120, 100, 100, 100, 100]);
  // Real cut 100 earlier, backfill added only punching 100: the later groups get the 100 too.
  assert.deepEqual(liftBackfilled([100, 100, 0, 0, 0], [0, 100, 0, 0, 0], 100), [100, 100, 100, 100, 100]);
  // Cutting only backfilled: every later group counts them.
  assert.deepEqual(liftBackfilled([50, 0, 0, 0, 0], [50, 0, 0, 0, 0], 50), [50, 50, 50, 50, 50]);
  assert.deepEqual(liftBackfilled([5, 1, 0, 0, 0], [0, 0, 0, 0, 0], 0), [5, 1, 0, 0, 0]);
});

test('ready only (inspection still to come): no call needed, tag keeps the backfill prefix, text never says inspected', () => {
  const r = parseBackfillInput({ po: 'UA26Y-00011', ready: true, date: '2026-11-16', lines: [{ line: 1, item: 'GALVANIZED FABRICATED STRUCTURAL MATERIALS', uom: 'MT', qty: 17.087, marks: { 'DP-6': 400 } }] }, '2026-12-19');
  assert.deepEqual(r.errors, []);
  assert.equal(r.input?.readyOnly, true);
  assert.ok(r.input?.tag.startsWith(BACKFILL_PREFIX));
  assert.ok(isBackfillNo(backfillNo(r.input!.call, 7, 'RM')));
  assert.ok(parseBackfillInput({ po: 'X', ready: true, call: 'CCPL/01', date: '2026-11-16', lines: [{ line: 1, item: 'x', uom: 'MT', qty: 1 }] }, '2026-12-19').errors.some((e) => /leave "call" out/.test(e)));
  assert.equal(parseBackfillInput({ po: 'X', call: 'c', date: '2026-11-16', lines: [{ line: 1, item: 'x', uom: 'MT', qty: 1 }] }, '2026-12-19').input?.readyOnly, false);
  const t = outcomeText({ status: 'DRY', date: '2026-11-16', qty: 17.087, uom: 'MT', poLine: 1, make: 'FAB', steps: [], note: 'DI awaited', readyOnly: true });
  assert.match(t, /ready for inspection by 16-11-2026/);
  assert.doesNotMatch(t, /inspected|passed/);
});
