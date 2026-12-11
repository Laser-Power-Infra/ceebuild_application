import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BACKFILL_PREFIX,
  backfillNo,
  backfillNoSql,
  backfillTag,
  balance,
  consumedReason,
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
  assert.match(wrongUnit.note, /unit is not NOS/);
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

test('stage queue: backfilled pieces are done at every later stage, real work still waits', () => {
  // groups: cut, holing, bending, welding, numbering. 100 backfilled (cut + punched), 20 real cut not yet holed.
  assert.deepEqual(liftBackfilled([120, 100, 0, 0, 0], [100, 100, 0, 0, 0], 100), [120, 100, 100, 100, 100]);
  // Real cut 100 earlier, backfill added only punching 100: the later groups get the 100 too.
  assert.deepEqual(liftBackfilled([100, 100, 0, 0, 0], [0, 100, 0, 0, 0], 100), [100, 100, 100, 100, 100]);
  // Cutting only backfilled: every later group counts them.
  assert.deepEqual(liftBackfilled([50, 0, 0, 0, 0], [50, 0, 0, 0, 0], 50), [50, 50, 50, 50, 50]);
  assert.deepEqual(liftBackfilled([5, 1, 0, 0, 0], [0, 0, 0, 0, 0], 0), [5, 1, 0, 0, 0]);
});
