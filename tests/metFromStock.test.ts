import { isRecheckHeld, recheckNote } from '../src/lib/rm/metFromStock';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ON_ISSUE,
  UPCL_PO_KEYS,
  autoRuleText,
  cardGates,
  decideMetFromStock,
  goneText,
  isGalvanisedText,
  linesSummary,
  mfsBarGroups,
  mfsMarker,
  notYetAllocated,
  parseMfsMarker,
  proposedPieces,
  pujaReasons,
  releaseState,
  sourceKey,
  upclEarmark,
  waitText,
  type MfsFacts,
  type ProposedLine,
} from '../src/lib/rm/metFromStock';

// Rule 237 (Puja 11-12-2026): "Those indents met from stock will be auto allocated and issued production planning for
// the same" – on ISSUE only ("indents not issued, still in Draft … not to be offered / proposed against stock").

const line = (o: Partial<ProposedLine> = {}): ProposedLine => ({
  orderId: 29,
  poNumber: 'OZ26D08-001',
  bomPieceId: 501,
  markNo: 'A1',
  partCode: null,
  cutLengthMm: 1450,
  sourceKind: 'FREE_BAR',
  sourceId: 12,
  sourceLengthMm: 6000,
  sectionKey: 'ISA75X75X6',
  bars: 1,
  pcs: 4,
  kg: 4 * 6.8 * 1.45,
  leftoverMm: 6000 - 4 * 1453, // 188 mm = 3.1 %
  grade: null,
  heatNo: null,
  nablOpen: false,
  verificationPending: true,
  sourceLabel: 'Store #12 Angle 75x75x6 6000 mm',
  ...o,
});
const facts = (o: Partial<MfsFacts> = {}): MfsFacts => ({
  freeNow: new Map([[sourceKey('FREE_BAR', 12), 3]]),
  openNow: new Map([[501, 10]]),
  order: { live: true, bomStatus: 'CORRECT', supplyHoldMarks: [] },
  maxScrapPct: 5,
  earmark: new Map(),
  galvanised: new Set(),
  ...o,
});

// ------------------------------------------------------------------ decision on issue

test('clear line (stock still free, open, wastage within 5 %, live order with validated BOM) → AUTO', () => {
  const [d] = decideMetFromStock([line()], facts());
  assert.equal(d.verdict, 'AUTO');
  assert.deepEqual(d.reasons, []);
  assert.match(autoRuleText(5), /^Auto-approved \(Met from stock on issue \(rule 237/);
});

test('stock no longer free as the draft counted → GONE (nothing moves, generate again) – all lines of the source', () => {
  const ls = [line(), line({ markNo: 'A2', bomPieceId: 502, pcs: 2, bars: 1 })];
  const ds = decideMetFromStock(ls, facts({ freeNow: new Map([[sourceKey('FREE_BAR', 12), 1]]), openNow: new Map([[501, 10], [502, 5]]) }));
  assert.deepEqual(ds.map((d) => d.verdict), ['GONE', 'GONE']);
  assert.match(ds[0].reasons[0], /1 bars free now, the draft counted 2/);
  assert.match(goneText('IND-29-2', ds[0].reasons), /^IND-29-2: stock the draft counted is no longer free \(.*\)\. Nothing was moved – generate the indent again\.$/);
  // A cut piece counts pieces, not bars.
  const cp = line({ sourceKind: 'CUT_PIECE', sourceId: 45, bars: 4, pcs: 4, sourceLengthMm: 1210, leftoverMm: 10 });
  assert.equal(decideMetFromStock([cp], facts({ freeNow: new Map([[sourceKey('CUT_PIECE', 45), 4]]) }))[0].verdict, 'AUTO');
  assert.equal(decideMetFromStock([cp], facts({ freeNow: new Map([[sourceKey('CUT_PIECE', 45), 3]]) }))[0].verdict, 'GONE');
});

test('UPCL-earmarked / kept stock, short galvanised part → Puja decides; a full-length galvanised part is assigned (rule 255)', () => {
  const k = sourceKey('FREE_BAR', 12);
  const up = decideMetFromStock([line()], facts({ earmark: new Map([[k, 'UPCL-earmarked stock (NC26Y00008)']]) }))[0];
  assert.equal(up.verdict, 'PUJA');
  assert.deepEqual(up.reasons, ['UPCL-earmarked stock (NC26Y00008) – Puja decides']);
  const g = decideMetFromStock([line({ sourceKind: 'CUT_PIECE', sourceId: 45, sourceLengthMm: 1460, leftoverMm: 10 })], facts({ freeNow: new Map([[sourceKey('CUT_PIECE', 45), 9]]), galvanised: new Set([sourceKey('CUT_PIECE', 45)]) }))[0];
  assert.equal(g.verdict, 'AUTO');
  const s = decideMetFromStock([line({ sourceKind: 'CUT_PIECE', sourceId: 45, sourceLengthMm: line().cutLengthMm - 2, leftoverMm: 0 })], facts({ freeNow: new Map([[sourceKey('CUT_PIECE', 45), 9]]), galvanised: new Set([sourceKey('CUT_PIECE', 45)]) }))[0];
  assert.equal(s.verdict, 'PUJA');
  assert.match(s.reasons[0], /^Galvanised made part 2 mm shorter/);
});

test('not open by the open-qty netting (lines of one BOM piece together) → Puja', () => {
  const ls = [line({ pcs: 4 }), line({ sourceId: 13, pcs: 3 })];
  const ds = decideMetFromStock(ls, facts({ freeNow: new Map([[sourceKey('FREE_BAR', 12), 1], [sourceKey('FREE_BAR', 13), 1]]), openNow: new Map([[501, 6]]) }));
  assert.deepEqual(ds.map((d) => d.verdict), ['PUJA', 'PUJA']);
  assert.equal(ds[0].reasons[0], 'Not open: A1 1450 mm – 7 pcs from stock, open 6');
  // Missing from the open needs = 0 open.
  assert.match(decideMetFromStock([line()], facts({ openNow: new Map() }))[0].reasons[0], /open 0$/);
});

test('wastage above the limit, order not live / draft BOM / supply hold → Puja with every reason', () => {
  const w = decideMetFromStock([line({ pcs: 3, leftoverMm: 6000 - 3 * 1203 })], facts())[0];
  assert.equal(w.verdict, 'PUJA');
  assert.deepEqual(w.reasons, ['Wastage 39.9 % > 5 %']);
  const o = decideMetFromStock([line({ markNo: 'a-1' })], facts({ order: { live: false, bomStatus: 'DRAFT', supplyHoldMarks: ['A1'] } }))[0];
  assert.deepEqual(o.reasons, ['Order not live', 'BOM not validated (draft)', 'Supply hold on a-1 – client confirmation awaited']);
  assert.equal(decideMetFromStock([line()], facts({ order: { live: true, bomStatus: null, supplyHoldMarks: [] } }))[0].reasons[0], 'No BOM');
});

test('upclEarmark: UPCL or the UPCL PO keys in the note / location; galvanised tag', () => {
  assert.ok(UPCL_PO_KEYS.includes('NC26Y00008') && UPCL_PO_KEYS.includes('NC26Y00016'));
  assert.equal(upclEarmark('[GALVANISED] OFFCUT – ready | TOP-CHNL-11KV (ex DTR-3) NC26Y00008 / NC26Y00016) | ABS_PARTS_REUSE_0912'), 'UPCL-earmarked stock (NC26Y00008)');
  assert.equal(upclEarmark('kept for UPCL Rishikesh'), 'UPCL-earmarked stock');
  assert.equal(upclEarmark('PO NC26Y-00016 bay 3'), 'UPCL-earmarked stock (NC26Y00016)');
  assert.equal(upclEarmark('Bay 2 – free'), null);
  assert.equal(upclEarmark(null), null);
  assert.equal(isGalvanisedText('[GALVANISED] OFFCUT'), true);
  assert.equal(isGalvanisedText('[FINISHED] B2'), false);
});

test('re-issue is idempotent: lines already allocated for this indent are not asked again', () => {
  const proposed = [line({ pcs: 4 }), line({ markNo: 'A2', bomPieceId: 502, pcs: 2 }), line({ sourceKind: 'CUT_PIECE', sourceId: 45, markNo: 'B1', pcs: 3 })];
  const left = notYetAllocated(proposed, [
    { sourceKind: 'FREE_BAR', sourceId: 12, markNo: 'a1', cutLengthMm: 1450, pcs: 4 },
    { sourceKind: 'CUT_PIECE', sourceId: 45, markNo: 'B1', cutLengthMm: 1450, pcs: 1 },
    { sourceKind: 'FREE_BAR', sourceId: 99, markNo: 'A2', cutLengthMm: 1450, pcs: 2 }, // another row: not this line
  ]);
  assert.deepEqual(left.map((l) => `${l.sourceId}/${l.markNo}/${l.pcs}`), ['12/A2/2', '45/B1/2']);
  assert.deepEqual(notYetAllocated(proposed, []).length, 3);
});

test('texts: wait for Puja, reasons, summary, proposed pieces on the draft', () => {
  assert.equal(linesSummary([line({ pcs: 4 }), line({ markNo: 'a 1', pcs: 1 }), line({ markNo: 'B2', pcs: 2 })]).text, '7 pcs of 2 marks');
  assert.equal(linesSummary([line({ pcs: 1 })]).text, '1 pc of 1 mark');
  assert.equal(waitText('IND-29-2', [41], '7 pcs of 2 marks', 'Wastage 8 % > 5 %'), 'IND-29-2: 7 pcs of 2 marks from stock wait for Puja (request #41: Wastage 8 % > 5 %). The indent is issued after she decides.');
  assert.equal(pujaReasons([{ reasons: ['a', 'b'] }, { reasons: ['a', 'c'] }], 2), 'a; b (+1 more)');
  const [p] = proposedPieces([line()]);
  assert.deepEqual({ ...p, source: undefined }, { markNo: 'A1', lengthMm: 1450, pcs: 4, sectionKey: 'ISA75X75X6', source: undefined });
  assert.ok(p.source.endsWith(`– ${ON_ISSUE}`));
  assert.match(p.source, /^Store row #12 Angle 75x75x6 6000 mm/);
});

// ------------------------------------------------------------------ production cards

test('bar groups: allocated bars per section + length, less bars on the order\'s open met-from-stock plans, capped at the plant', () => {
  const g = mfsBarGroups(
    [
      { sectionKey: 'ISA75X75X6', lengthMm: 6000, bars: 3, source: 'Store row #12 (IND-29-STOCK)' },
      { sectionKey: 'ISA75X75X6', lengthMm: 6000, bars: 2, source: 'Store row #13 (IND-29-2)' },
      { sectionKey: 'ISA75X75X6', lengthMm: 5000, bars: 84, source: 'Received lot – R-PO-138' },
      { sectionKey: 'FL50X6', lengthMm: 6000, bars: 0, source: 'empty' },
    ],
    new Map([['ISA75X75X6|6000', 1]]),
    new Map([['ISA75X75X6|6000', 10], ['ISA75X75X6|5000', 40]]),
  );
  assert.deepEqual(
    g.map((x) => [x.lengthMm, x.given, x.bars, x.note]),
    [
      [6000, 5, 4, "1 bar(s) already on this order's met-from-stock plans"],
      [5000, 84, 40, 'only 40 bar(s) of this size free in the plant (others on open plans / cut)'],
    ],
  );
  assert.deepEqual(g[0].sources, ['Store row #12 (IND-29-STOCK)', 'Store row #13 (IND-29-2)']);
  // Everything already planned = nothing more (a re-run adds only what is missing).
  assert.equal(mfsBarGroups([{ sectionKey: 'X', lengthMm: 6000, bars: 2, source: 's' }], new Map([['X|6000', 2]]), new Map([['X|6000', 5]]))[0].bars, 0);
});

test('cards are released only when every gate passes – never overridden', () => {
  const ok = { cardNo: 'PC-261212-001', validated: true, noMachine: [], drawingGaps: [], drawingOverride: false, markHolds: [] };
  assert.deepEqual(cardGates(ok), []);
  assert.deepEqual(releaseState([ok]), { release: true, held: [] });
  const c2 = { ...ok, cardNo: 'PC-261212-002', validated: false, noMachine: ['Cutting'], drawingGaps: ['A1 (RDSS/ASSAM/22)'], markHolds: ['A1: drawing revised – validate again'] };
  assert.deepEqual(cardGates(c2), [
    'waiting for Satya’s card validation',
    'machine to choose: Cutting',
    'approved drawing not available: A1 (RDSS/ASSAM/22) (upload the sheet, or an Admin overrides the card)',
    'drawing not validated: A1: drawing revised – validate again',
  ]);
  // The Admin's card override clears only the approved-drawing gate.
  assert.deepEqual(cardGates({ ...ok, drawingGaps: ['A1 (x)'], drawingOverride: true }), []);
  const st = releaseState([ok, c2]);
  assert.equal(st.release, false);
  assert.deepEqual(st.held.map((h) => h.cardNo), ['PC-261212-002']);
  assert.equal(releaseState([]).release, false);
});

test('plan marker: one draft plan per order', () => {
  assert.equal(mfsMarker(29), '[MFS o=29]');
  assert.equal(parseMfsMarker('Met from stock – PO OZ26D08-001 (rule 237) [MFS o=29]'), 29);
  assert.equal(parseMfsMarker('From received material [RCPT v=0 f=2026-12-10 t=2026-12-11]'), null);
  assert.equal(parseMfsMarker(null), null);
});

test('recheck hold: kept for its order until the yard count, free for it afterwards', () => {
  const n = recheckNote('NC26Y-00016', 'added 16-12');
  assert.match(n, /\[KEEP FOR NC26Y-00016\]/);
  assert.equal(isRecheckHeld(n, true), true);
  assert.equal(isRecheckHeld(n, false), false);
  assert.equal(isRecheckHeld('added 16-12', true), false);
});
