import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  GALV_JOB_TAG,
  MEASURE_FLAG,
  OLD_CLAMP_CHECK,
  PAINT_NOTE,
  REUSE_BRIEF,
  SECTION_FLAG,
  UPCL_FLAG,
  barPatterns,
  cleanLocation,
  cleanMark,
  galvRef,
  galvRefToken,
  galvSection,
  keepForOf,
  keepForOk,
  keptOut,
  matchPlanMark,
  offcutBlocked,
  openOverLines,
  overrideHit,
  parseCsv,
  parseGalvCsv,
  parseOverride,
  piecesBriefFormula,
  piecesPerSource,
  planReuseLine,
  rowFlags,
  rowWeight,
  sectionMatch,
  skipReason,
  sourceCut,
  splitOverLines,
  stockNote,
  typePrefixOf,
  upclPosOf,
  type ReuseBrief,
} from '../src/lib/factory/galvReuse1112';
import { sectionMasterIndex } from '../src/lib/bom/parse';
import { cutPieceUse, holdReasonOf, isGalvanisedPiece } from '../src/lib/factory/readyParts';
import { matchOpenStock, type StockSource, type UncoveredNeed } from '../src/lib/satya/openStock';

const CSV = [
  'GALV READY STOCK – ABSOLUTE PARTS,,,,,,,,',
  'Sr No,Mark No,Section,Length,Qty,Location,WEIGHT,CAN BE MAPPED AGAINST (Claude),REMARK (Claude)',
  '1,",01-01",FL 50x6,1445,92,"""S""",,,',
  '2,108 A3,75X6,2340,1,J,27.4,OZ26D08-001 A3,"as is, 16 short? no"',
  '3,DTR-2A,ISMC 100x50,2200,5,\'Q\',,"NC26Y-00008 / NC26Y-00016",',
  '4,STP-SC-1,FL 50x6,,30,S,,,length not written',
  ',,,,,,,,',
  '5,X-1,FL 50x6,500,,S,,,',
  '',
].join('\r\n');

test('CSV: quotes, commas inside quotes, CRLF, BOM', () => {
  const rows = parseCsv('﻿a,"b,c","d ""q"""\r\n1,2,3');
  assert.deepEqual(rows, [
    ['a', 'b,c', 'd "q"'],
    ['1', '2', '3'],
  ]);
});

test('GALV sheet: header after a title row, comma-stripped marks, quoted locations, blank length, Claude columns', () => {
  const p = parseGalvCsv(CSV);
  assert.equal(p.headerLine, 2);
  assert.equal(p.columns?.notes.length, 2);
  const [r1, r2, r3, r4, blank, r5] = p.rows;
  assert.equal(r1.mark, '01-01');
  assert.equal(r1.location, 'S');
  assert.equal(r1.lengthMm, 1445);
  assert.equal(r1.qty, 92);
  assert.equal(r2.weightKg, 27.4);
  assert.deepEqual(r2.notes.map((n) => n.label), ['CAN BE MAPPED AGAINST', 'REMARK']);
  assert.equal(r3.location, 'Q');
  assert.deepEqual(upclPosOf(r3.mappedAgainst), ['NC26Y-00008', 'NC26Y-00016']);
  assert.equal(r4.lengthMm, null);
  assert.equal(blank.blank, true);
  assert.equal(skipReason(blank), 'blank row');
  assert.equal(skipReason(r5), 'no quantity');
  assert.equal(skipReason(r1), null);
  assert.deepEqual(rowFlags(r4, { sectionKnown: true }), [MEASURE_FLAG]);
  assert.deepEqual(rowFlags(r2, { sectionKnown: false }), [SECTION_FLAG]);
  assert.deepEqual(rowFlags(r3, { sectionKnown: true }), [UPCL_FLAG]);
});

test('clean mark / location', () => {
  assert.equal(cleanMark(' ,01-01 '), '01-01');
  assert.equal(cleanMark(',,'), null);
  assert.equal(cleanLocation('"S"'), 'S');
  assert.equal(cleanLocation("  'J' "), 'J');
  assert.equal(cleanLocation(''), null);
});

test('weight: sheet WEIGHT, else standard, else unknown (never invented)', () => {
  assert.deepEqual(rowWeight({ weightKg: 27.4, lengthMm: 2340, qty: 1 }, 6.8), { kg: 27.4, basis: 'sheet WEIGHT' });
  assert.equal(rowWeight({ weightKg: null, lengthMm: 1000, qty: 10 }, 2.355).kg, 23.55);
  assert.equal(rowWeight({ weightKg: null, lengthMm: null, qty: 10 }, 2.355).kg, null);
  assert.equal(rowWeight({ weightKg: null, lengthMm: 1000, qty: 10 }, null).kg, null);
});

test('stock note: [GALVANISED], UPCL keep-for, MEASURE & WEIGH on hold, idempotent key', () => {
  const p = parseGalvCsv(CSV);
  const upcl = stockNote(p.rows[2], { flags: [UPCL_FLAG], kg: null, kgBasis: 'x', upcl: ['NC26Y-00008', 'NC26Y-00016'] });
  assert.ok(isGalvanisedPiece(upcl));
  assert.equal(cutPieceUse(upcl), 'SAME_MARK');
  assert.deepEqual(keepForOf(upcl), ['NC26Y00008', 'NC26Y00016']);
  assert.ok(upcl.includes(galvRefToken(3)));
  assert.ok(!upcl.includes(galvRefToken(33)));
  assert.ok(upcl.endsWith(GALV_JOB_TAG));
  const unmeasured = stockNote(p.rows[3], { flags: [MEASURE_FLAG], kg: null, kgBasis: 'x', upcl: [] });
  assert.equal(cutPieceUse(unmeasured), 'HOLD');
  assert.match(holdReasonOf(unmeasured), /^MEASURE & WEIGH – length not on the GALV sheet/);
  assert.equal(galvRef(375), 'GALV-SrNo-375');
});

test('UPCL rows are never matched to another order by the open-stock match', () => {
  const src: StockSource = { kind: 'CUT_PIECE', id: 1, sectionKey: 'ISMC100X50', grade: null, lengthMm: 2200, nos: 5, markNo: 'TOP-CHNL-11KV', use: 'SAME_MARK', keepFor: ['NC26Y00008', 'NC26Y00016'] };
  const need = (po: string): UncoveredNeed => ({ orderId: po === 'NC26Y-00008' ? 1 : 2, poNumber: po, bomPieceId: 1, markNo: 'TOP-CHNL-11KV', sectionKey: 'ISMC100X50', grade: null, cutLengthMm: 2200, openPcs: 3, unitWtKg: null, partCode: null, priorityRank: 1, due: null });
  assert.equal(matchOpenStock([src], [need('OZ26D08-001')], { allowanceMm: 3, sameGrade: false }).length, 0);
  assert.equal(matchOpenStock([src], [need('NC26Y-00008')], { allowanceMm: 3, sameGrade: false })[0]?.pcs, 3);
  assert.ok(keepForOk([], 'ANY'));
  assert.ok(!keepForOk(['NC26Y00008'], 'N926Y-00023'));
});

test('sections: same key, sheet short form 75X6 = Flat 75x6 / Angle 75x75x6', () => {
  assert.equal(sectionMatch('FLAT50X6', 'FLAT50X6'), 'SAME');
  assert.equal(sectionMatch('75X6', 'ISA75X75X6'), 'SHORT');
  assert.equal(sectionMatch('FLAT75X6', '75X6'), 'SHORT');
  assert.equal(sectionMatch('75X6', 'ISA75X75X8'), null);
  assert.equal(sectionMatch('FLAT50X6', 'FLAT75X6'), null);
});

test('pieces per source and offcut: kerf per cut, last piece may end at the piece end, as is', () => {
  assert.equal(piecesPerSource(1445, 130, 3), 10);
  assert.equal(piecesPerSource(150, 150, 3), 1);
  assert.equal(piecesPerSource(421, 50, 3), 8);
  assert.equal(piecesBriefFormula(421, 50, 3), 7);
  assert.equal(piecesPerSource(305, 150, 3), 2);
  assert.equal(piecesPerSource(2324, 2340, 3), 0);
  // 1445 → 10 × 130 + 1 × 100: 1400 + 11 cuts × 3 = 1433 → 12 mm (0.83 %)
  const k = sourceCut(1445, [...Array(10).fill(130), 100], 3);
  assert.deepEqual([k.fits, k.offcutMm, k.offcutPct], [true, 12, 0.83]);
  assert.deepEqual(sourceCut(150, [150], 3), { fits: true, usedMm: 150, offcutMm: 0, offcutPct: 0, cuts: 0, asIs: true });
  assert.equal(sourceCut(421, Array(8).fill(50), 3).offcutMm, 0);
  assert.equal(sourceCut(305, [150, 150], 3).offcutMm, 0);
  assert.deepEqual([sourceCut(2370, [2340], 3).offcutMm, sourceCut(2370, [2340], 3).offcutPct], [27, 1.14]);
  assert.equal(sourceCut(2324, [2340], 3).fits, false);
  // FCH-2 2000 → 1940: 57 mm = 2.85 % – above the 2 % rule
  const t = sourceCut(2000, [1940], 3);
  assert.deepEqual([t.offcutMm, t.offcutPct, offcutBlocked(t.offcutPct)], [57, 2.85, true]);
  assert.equal(offcutBlocked(2), false);
});

test('override: refs with a reason; without a reason nothing is overridden', () => {
  const o = parseOverride({ override: 'GALV-SrNo-346 app-fch-2', reason: 'Puja OK' });
  assert.ok(overrideHit(o.refs, ['APP-FCH-2']));
  assert.ok(overrideHit(o.refs, ['GALV-SrNo-346']));
  assert.ok(!overrideHit(o.refs, ['GALV-SrNo-34']));
  const bad = parseOverride({ override: 'APP-FCH-2' });
  assert.equal(bad.refs.size, 0);
  assert.match(bad.error ?? '', /reason/);
  assert.equal(parseOverride(null).refs.size, 0);
});

test('kept out of reuse: FL 75x6 × 1350, 2800 / 2680 posts, long 50x6 angles', () => {
  assert.match(keptOut('FLAT75X6', 1350) ?? '', /M2/);
  assert.match(keptOut('ISA75X75X6', 2800) ?? '', /post/);
  assert.match(keptOut('ISA50X50X6', 3000) ?? '', /long 50x6/);
  assert.equal(keptOut('ISA50X50X6', 1780), null);
  assert.equal(keptOut('FLAT75X6', 1870), null);
});

const brief = (ref: string) => REUSE_BRIEF.find((b) => b.ref === ref)!;
const base = (b: ReuseBrief, o: Partial<Parameters<typeof planReuseLine>[0]> = {}) =>
  planReuseLine({ brief: b, sourceMm: b.sourceMm, available: typeof b.sourcePcs === 'number' ? b.sourcePcs : 1, bomMm: new Map(), open: new Map(), kerfMm: 3, override: null, galvanised: true, ...o });

test('reuse line: 1445 × 92 → 920 FH-1 + 92 FLP-2, paint note on order 26', () => {
  const r = base(brief('GALV-SrNo-375'), { bomMm: new Map([['FH1', [130]], ['FLP2', [100]]]), open: new Map([['FH1', 2000], ['FLP2', 500]]), orderNote: PAINT_NOTE });
  assert.equal(r.status, 'PROPOSED');
  assert.deepEqual(r.marks.map((m) => [m.mark, m.pcs]), [['FH-1', 920], ['FLP-2', 92]]);
  assert.deepEqual([r.offcutMm, r.offcutPct], [12, 0.83]);
  assert.ok(r.checks.includes(PAINT_NOTE));
});

test('reuse line: open qty caps the source pieces (never over-allocated, mismatch reported)', () => {
  const r = base(brief('GALV-SrNo-375'), { bomMm: new Map([['FH1', [130]], ['FLP2', [100]]]), open: new Map([['FH1', 500], ['FLP2', 500]]) });
  assert.equal(r.sourcePcs, 50);
  assert.match(r.mismatches.join(' '), /FH-1: open qty 500/);
  const none = base(brief('GALV-SrNo-375'), { bomMm: new Map([['FH1', [130]], ['FLP2', [100]]]), open: new Map([['FH1', null], ['FLP2', 5]]) });
  assert.equal(none.status, 'BLOCKED');
  assert.match(none.why ?? '', /not set/);
});

test('reuse line: FCH-2 trim 2000 → 1940 blocked by the 2 % rule unless overridden', () => {
  const b = brief('APP-FCH-2');
  const args = { bomMm: new Map([['FCH2', [1940]]]), open: new Map<string, number | null>([['FCH2', 10]]) };
  const blocked = base(b, args);
  assert.equal(blocked.status, 'BLOCKED');
  assert.match(blocked.why ?? '', /2\.85 % > 2 %/);
  const ok = base(b, { ...args, override: 'Puja 11-12' });
  assert.equal(ok.status, 'PROPOSED');
  assert.ok(ok.checks.some((c) => c.includes('override')));
  assert.ok(ok.checks.includes('Modification: trim to 1940'));
});

test('reuse line: old clamps get the hole check; SC-9B 8 per piece (brief formula 7 reported)', () => {
  const r = base(brief('GALV-SrNo-330'), { bomMm: new Map([['L1KIT2', [50]]]), open: new Map([['L1KIT2', 100]]) });
  assert.equal(r.status, 'PROPOSED');
  assert.equal(r.marks[0].pcs, 56);
  assert.ok(r.checks.includes(OLD_CLAMP_CHECK));
  assert.match(r.mismatches.join(' '), /brief formula/);
  const s = base(brief('GALV-SrNo-346'), { available: 30, bomMm: new Map([['L1KIT1', [150]]]), open: new Map([['L1KIT1', 200]]) });
  assert.deepEqual([s.sourcePcs, s.marks[0].pcs], [13, 26]);
});

test('reuse line: 2324 pieces HOLD (16 mm short), mark not on the BOM blocked, source missing blocked', () => {
  const h = base(brief('GALV-SrNo-18'), { bomMm: new Map([['A3', [2340]]]), open: new Map([['A3', 54]]) });
  assert.equal(h.status, 'HOLD');
  assert.match(h.why ?? '', /16 mm short/);
  const nb = base(brief('GALV-SrNo-17'), { bomMm: new Map(), open: new Map() });
  assert.equal(nb.status, 'BLOCKED');
  const ns = base(brief('GALV-SrNo-16'), { available: null, sourceMm: null, sourceProblem: 'stock row #5: no free piece', bomMm: new Map([['A3', [2340]]]), open: new Map([['A3', 54]]) });
  assert.equal(ns.status, 'BLOCKED');
  assert.match(ns.why ?? '', /no free piece/);
  const kept = base(brief('GALV-SrNo-17'), { bomMm: new Map([['B2', [1870]]]), open: new Map([['B2', 57]]), keptOut: UPCL_FLAG });
  assert.equal(kept.status, 'BLOCKED');
});

test('reuse line: FL 40x5 bars already assigned – info only (no request), offcut per bar shown', () => {
  const r = base(brief('BARS-FCV-1'), { bomMm: new Map([['FCV1', [2350]]]), open: new Map([['FCV1', 20]]) });
  assert.equal(r.status, 'ASSIGNED');
  assert.equal(r.marks[0].pcs, 20);
  assert.equal(r.offcutMm, 1294);
});

test('cutting order bars: B2 57 on 5700 = 19 bars, A1/A2/A3 80 on 5000 at 2 per bar = 40, FH-1 276 on 5500 = 7', () => {
  const b2 = barPatterns(5700, [{ key: 'b2', mark: 'B2', lengthMm: 1870, pcs: 57 }], { kerfMm: 3, endAllowanceMm: 0 });
  assert.equal(b2.barsUsed, 19);
  assert.equal(b2.patterns[0].scrapMm, 5700 - 3 * 1870 - 9);
  const a = barPatterns(
    5000,
    [
      { key: 'a1', mark: 'A1', lengthMm: 2340, pcs: 13 },
      { key: 'a2', mark: 'A2', lengthMm: 2340, pcs: 13 },
      { key: 'a3', mark: 'A3', lengthMm: 2340, pcs: 54 },
    ],
    { kerfMm: 3, endAllowanceMm: 0, perBar: 2 },
  );
  assert.equal(a.barsUsed, 40);
  assert.deepEqual([a.placed.get('a1'), a.placed.get('a2'), a.placed.get('a3')], [13, 13, 54]);
  const fh = barPatterns(5500, [{ key: 'fh', mark: 'FH-1', lengthMm: 130, pcs: 276 }], { kerfMm: 3, endAllowanceMm: 0 });
  assert.equal(fh.barsUsed, 7);
  const short = barPatterns(5700, [{ key: 'b2', mark: 'B2', lengthMm: 1870, pcs: 57 }], { kerfMm: 3, endAllowanceMm: 0, maxBars: 10 });
  assert.deepEqual([short.barsUsed, short.placed.get('b2'), short.unplaced], [10, 30, 27]);
  const none = barPatterns(5700, [{ key: 'x', mark: 'X', lengthMm: 6000, pcs: 2 }], { kerfMm: 3, endAllowanceMm: 0 });
  assert.deepEqual([none.barsUsed, none.unplaced], [0, 2]);
});

// ------------------------------------------------------------------ dry run #106: bare sizes + KESCo type-prefixed marks

test('bare sizes: two figures read as FT A×B, the section master decides FLAT / ISMC', () => {
  const flatOnly = sectionMasterIndex([{ sectionKey: 'FLAT50X6', sectionType: 'FLAT' }]);
  const f = galvSection('50X6', flatOnly);
  assert.deepEqual([f.key, f.rawKey, f.known, f.bare], ['FLAT50X6', '50X6', true, true]);
  assert.equal(f.note, 'bare size 50X6 → FLAT50X6 by the section master');
  const chOnly = sectionMasterIndex([{ sectionKey: 'ISMC75X40', sectionType: 'CHANNEL' }]);
  assert.deepEqual([galvSection('75X40', chOnly).key, galvSection('75 x 40', chOnly).known], ['ISMC75X40', true]);
  // A typed section of the master stays as written (no note).
  assert.deepEqual(galvSection('FL 50x6', flatOnly), { key: 'FLAT50X6', rawKey: 'FLAT50X6', known: true, note: null, bare: false });
  // Neither / both types in the master = to verify (never invented).
  const neither = galvSection('50X6', sectionMasterIndex([{ sectionKey: 'FLAT65X6', sectionType: 'FLAT' }]));
  assert.deepEqual([neither.key, neither.known], ['50X6', false]);
  assert.match(neither.note ?? '', /neither FLAT50X6 nor ISMC50X6/);
  const both = galvSection('75X40', sectionMasterIndex([{ sectionKey: 'ISMC75X40', sectionType: 'CHANNEL' }, { sectionKey: 'FLAT75X40', sectionType: 'FLAT' }]));
  assert.equal(both.known, false);
  assert.match(both.note ?? '', /both FLAT75X40 and ISMC75X40/);
});

test('bare sizes: three figures = angle only when in the master; two sizes in one cell stay to verify', () => {
  const noIsa = galvSection('100X50X6', sectionMasterIndex([{ sectionKey: 'ISMC100X50', sectionType: 'CHANNEL' }]));
  assert.deepEqual([noIsa.key, noIsa.known], ['100X50X6', false]);
  assert.match(noIsa.note ?? '', /angle ISA100X50X6 not in the section master/);
  const isa = galvSection('100X50X6', sectionMasterIndex([{ sectionKey: 'ISA100X50X6', sectionType: 'ANGLE' }]));
  assert.deepEqual([isa.key, isa.known, isa.note], ['ISA100X50X6', true, 'bare size 100X50X6 → ISA100X50X6 by the section master']);
  const m = sectionMasterIndex([{ sectionKey: 'ISMC75X40', sectionType: 'CHANNEL' }, { sectionKey: 'FLAT75X8', sectionType: 'FLAT' }, { sectionKey: 'FLAT50X6', sectionType: 'FLAT' }]);
  for (const cell of ['75X40/75X8', '100X50X6/50X6']) {
    const two = galvSection(cell, m);
    assert.equal(two.known, false, cell);
    assert.match(two.note ?? '', /two sizes in one cell/);
  }
});

test('bare sizes: Puja long 50x6 angles and a size the reuse plan takes as an angle stay to verify', () => {
  const m = sectionMasterIndex([{ sectionKey: 'FLAT50X6', sectionType: 'FLAT' }, { sectionKey: 'FLAT75X6', sectionType: 'FLAT' }, { sectionKey: 'ISA75X75X6', sectionType: 'ANGLE' }]);
  const long = galvSection('50X6', m, { lengthMm: 2500 });
  assert.deepEqual([long.key, long.known], ['50X6', false]);
  assert.match(long.note ?? '', /angles/);
  assert.match(keptOut(long.key, 2500) ?? '', /long 50x6/);
  assert.equal(galvSection('50X6', m, { lengthMm: 1445 }).key, 'FLAT50X6');
  assert.equal(galvSection('75X6', m).key, 'FLAT75X6');
  const a3 = galvSection('75X6', m, { expect: { key: 'ISA75X75X6', why: "Puja's reuse plan takes Sr No 16 for A3" } });
  assert.deepEqual([a3.key, a3.known], ['75X6', false]);
  assert.match(a3.note ?? '', /would be FLAT75X6 .*A3.* flat or angle to verify/);
  assert.equal(sectionMatch(a3.key, 'ISA75X75X6'), 'SHORT');
  assert.equal(galvSection('75X6', m, { expect: { key: 'FLAT75X6', why: 'B2' } }).key, 'FLAT75X6');
  // The job's master map decides "in the master" when given.
  assert.equal(galvSection('50X6', m, { inMaster: () => false }).known, false);
});

const KESCO_BOM = [
  { id: 11, mark: '1-FH-1', sectionKey: 'FLAT50X6', lengthMm: 130 },
  { id: 12, mark: '1-FLP-1', sectionKey: 'FLAT50X6', lengthMm: 20 },
  { id: 13, mark: '1-FCH-2', sectionKey: 'FLAT50X6', lengthMm: 1940 },
  { id: 31, mark: '3-FH-1', sectionKey: 'FLAT50X6', lengthMm: 130 },
  { id: 33, mark: '3-FCH-2', sectionKey: 'FLAT50X6', lengthMm: 1900 },
];

test('plan marks: FH-1 = the type lines 1-FH-1 + 3-FH-1 (lowest prefix first); exact mark wins', () => {
  assert.deepEqual(typePrefixOf('3-FH-1'), { prefix: 3, rest: 'FH-1' });
  assert.equal(typePrefixOf('FH-1'), null);
  const fh = matchPlanMark('FH-1', KESCO_BOM);
  assert.deepEqual([fh.how, fh.lines.map((l) => l.mark), fh.differ], ['TYPE', ['1-FH-1', '3-FH-1'], null]);
  assert.deepEqual(matchPlanMark('fh 1', [KESCO_BOM[3], KESCO_BOM[0]]).lines.map((l) => l.id), [11, 31]);
  assert.equal(matchPlanMark('FH-1', [{ ...KESCO_BOM[0], mark: '1 - fh-1' }]).how, 'TYPE');
  const exact = matchPlanMark('FH-1', [...KESCO_BOM, { id: 99, mark: 'FH-1', sectionKey: 'FLAT50X6', lengthMm: 130 }]);
  assert.deepEqual([exact.how, exact.lines.map((l) => l.id)], ['EXACT', [99]]);
  assert.equal(matchPlanMark('FH-1', [{ id: 7, mark: '1-FH-10', sectionKey: 'FLAT50X6', lengthMm: 130 }]).how, 'NONE');
  assert.equal(matchPlanMark('FCV-1', KESCO_BOM).how, 'NONE');
});

test('plan marks: type lines of another length / section are blocked, never guessed', () => {
  const ch = matchPlanMark('FCH-2', KESCO_BOM);
  assert.equal(ch.how, 'TYPE');
  assert.equal(ch.differ, 'type lines differ – 1-FCH-2: FLAT50X6 1940, 3-FCH-2: FLAT50X6 1900');
  assert.match(matchPlanMark('FH-1', [KESCO_BOM[0], { ...KESCO_BOM[3], sectionKey: 'FLAT50X8' }]).differ ?? '', /FLAT50X8/);
  const r = base(brief('APP-FCH-2'), { bomMm: new Map([['FCH2', [1940, 1900]]]), open: new Map<string, number | null>([['FCH2', 10]]), markProblem: `FCH-2: ${ch.differ}` });
  assert.equal(r.status, 'BLOCKED');
  assert.match(r.why ?? '', /type lines differ/);
});

test('plan marks: a qty is split over the type lines in BOM order up to each line open qty', () => {
  assert.deepEqual(splitOverLines(300, [262, 40]), { parts: [262, 38], left: 0 });
  assert.deepEqual(splitOverLines(100, [null, 80]), { parts: [0, 80], left: 20 });
  assert.deepEqual(splitOverLines(50, [-5, 60]), { parts: [0, 50], left: 0 });
  assert.equal(openOverLines([262, 40]), 302);
  assert.equal(openOverLines([null, 5]), 5);
  assert.equal(openOverLines([null, undefined]), null);
  // The reuse line sees the summed open qty of the type lines: 920 FH-1 + 92 FLP-2 fit (open 786 + 240).
  const r = base(brief('GALV-SrNo-375'), { bomMm: new Map([['FH1', [130]], ['FLP2', [100]]]), open: new Map([['FH1', openOverLines([786, 240])], ['FLP2', openOverLines([630, 120])]]) });
  assert.equal(r.status, 'PROPOSED');
  const fh = r.marks.find((m) => m.mark === 'FH-1')!;
  const split = splitOverLines(fh.pcs, [786, 240]);
  assert.deepEqual([fh.pcs, split.parts, split.left], [920, [786, 134], 0]);
});
