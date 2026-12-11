import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  bomStateOf,
  buyTotals,
  decideIndentAllOpen,
  draftEditReasons,
  indentNowText,
  isGenerationLog,
  parseIndentAllOpenInput,
  pickOrders,
  type DraftFacts,
  type IndentAllOpenOrderIn,
  type PrimaryIndentIn,
} from '../src/lib/rm/indentAllOpen';
import { CLOSED_STATUSES } from '../src/modules/orders/columns';
import { parseJobInput } from '../src/lib/maintenance/jobInput';

const order = (o: Partial<IndentAllOpenOrderIn> = {}): IndentAllOpenOrderIn => ({ id: 5, poNumber: 'PF25Y-00267', cancelStatus: null, status: 'BOM correct', replacedByPo: null, bomState: 'CORRECT', primaries: [], ...o });
const ind = (id: number, status: string, lines = 4, no = `IND-5-${id}`): PrimaryIndentIn => ({ id, indentNo: no, status, lines });
const decide = (o: IndentAllOpenOrderIn, refresh = false, draftEdits: string[] = []) => decideIndentAllOpen(o, { refresh, draftEdits }, CLOSED_STATUSES);

// ------------------------------------------------------------------ open orders

test('live order with a ✓ Correct BOM and no primary indent → generate', () => {
  const d = decide(order());
  assert.equal(d.action, 'GENERATE');
  assert.equal(d.indent, null);
});

test('cancelled / superseded / short-closed / closed / supply history orders are not open', () => {
  for (const cs of ['CANCELLED', 'SUPERSEDED', 'SHORT_CLOSED', 'CLOSED', 'SUPPLY_HISTORY']) {
    const d = decide(order({ cancelStatus: cs }));
    assert.equal(d.action, 'NOT_OPEN', cs);
  }
  assert.match(decide(order({ cancelStatus: 'SUPPLY_HISTORY' })).why, /supply history/i);
});

test('closed by derived status, fully supplied or balance moved are not open', () => {
  assert.equal(decide(order({ status: 'Closed' })).action, 'NOT_OPEN');
  assert.equal(decide(order({ status: 'Dispatched' })).action, 'NOT_OPEN');
  assert.match(decide(order({ status: 'Billed' })).why, /fully supplied/);
  const moved = decide(order({ replacedByPo: 'PF25Y-00300' }));
  assert.equal(moved.action, 'NOT_OPEN');
  assert.match(moved.why, /PF25Y-00300/);
  // Part dispatched / in production stay open.
  assert.equal(decide(order({ status: 'Part dispatched' })).action, 'GENERATE');
});

test('LEGACY-only order (old cycle record) is not open; LEGACY + live draft is', () => {
  const d = decide(order({ primaries: [ind(1, 'LEGACY', 3, 'LG-5-BOM')] }));
  assert.equal(d.action, 'NOT_OPEN');
  assert.match(d.why, /LEGACY indent only \(LG-5-BOM/);
  assert.equal(decide(order({ primaries: [ind(1, 'LEGACY', 3, 'LG-5-BOM'), ind(2, 'DRAFT')] })).action, 'KEEP_DRAFT');
});

test('no BOM → "No BOM – BOM needed", no indent', () => {
  const d = decide(order({ bomState: 'NONE' }));
  assert.equal(d.action, 'NO_BOM');
  assert.equal(d.why, 'No BOM – BOM needed');
});

test('draft BOM without a primary indent → "Generate (draft BOM)" – not issuable (Puja 11-12-2026 "Draft indent from draft BOM")', () => {
  const d = decide(order({ bomState: 'DRAFT' }));
  assert.equal(d.action, 'GENERATE_DRAFT_BOM');
  assert.match(d.why, /BOM not validated – draft indent from the draft BOM, not issuable/);
});

test('a cancelled primary indent does not count – the order gets a new draft', () => {
  assert.equal(decide(order({ primaries: [ind(1, 'CANCELLED')] })).action, 'GENERATE');
});

// ------------------------------------------------------------------ issued / draft

test('issued primary indent → unchanged, also with a draft beside it and refresh=yes', () => {
  const d = decide(order({ primaries: [ind(1, 'ISSUED', 8), ind(2, 'DRAFT')] }), true);
  assert.equal(d.action, 'KEEP_ISSUED');
  assert.equal(d.indent?.indentNo, 'IND-5-1');
  assert.match(d.why, /issued IND-5-1 \(8 lines\)/);
});

test('draft primary indent → unchanged and listed "draft exists IND-…, n lines" without refresh', () => {
  const d = decide(order({ primaries: [ind(2, 'DRAFT', 12)] }));
  assert.equal(d.action, 'KEEP_DRAFT');
  assert.equal(d.why, 'draft exists IND-5-2, 12 lines');
  // Edits do not matter without refresh.
  assert.equal(decide(order({ primaries: [ind(2, 'DRAFT', 12)] }), false, ['1 line(s) accepted by hand']).action, 'KEEP_DRAFT');
});

test('refresh=yes: an untouched draft is generated again; an edited one is listed "draft edited – not refreshed"', () => {
  const o = order({ primaries: [ind(2, 'DRAFT', 12)] });
  const r = decide(o, true);
  assert.equal(r.action, 'REFRESH_DRAFT');
  assert.equal(r.indent?.id, 2);
  const e = decide(o, true, ['1 line(s) accepted by hand (Satya)']);
  assert.equal(e.action, 'DRAFT_EDITED');
  assert.match(e.why, /^draft edited – not refreshed: 1 line\(s\) accepted by hand \(Satya\)/);
});

test('refresh acts on the latest draft only; older drafts are named and kept', () => {
  const d = decide(order({ primaries: [ind(2, 'DRAFT'), ind(4, 'DRAFT'), ind(3, 'CANCELLED')] }), true);
  assert.equal(d.action, 'REFRESH_DRAFT');
  assert.equal(d.indent?.indentNo, 'IND-5-4');
  assert.deepEqual(d.olderDrafts, ['IND-5-2']);
  assert.match(d.why, /older draft IND-5-2 kept/);
});

test('indent now text lists every primary, newest first', () => {
  assert.equal(indentNowText([]), 'None');
  assert.equal(indentNowText([ind(1, 'ISSUED', 1), ind(3, 'DRAFT', 2), ind(2, 'CANCELLED', 0)]), 'Draft IND-5-3 (2 lines) · Cancelled IND-5-2 (0 lines) · Issued IND-5-1 (1 line)');
});

// ------------------------------------------------------------------ worked on by hand

const facts = (f: Partial<DraftFacts> = {}): DraftFacts => ({ logs: [], lines: [], handValidations: [], fixes: [], receipts: 0, lots: 0, proposals: 0, ...f });

test('a draft as the generation left it is untouched (creation + routing / purchase split logs, rule-ordered lines)', () => {
  const r = draftEditReasons(
    facts({
      logs: [
        { table: 'rm_indents', field: 'ALL_FIELDS', user: 'Puja (puja)' },
        { table: 'rm_indents', field: 'lines ordered_to (supplier routing rule)', user: 'Puja (puja)' },
        { table: 'rm_indents', field: 'lines ordered_to (purchase split released FL50X6)', user: 'Puja (puja)' },
      ],
      lines: [
        { orderedToKind: 'NOT_ORDERED', orderedByName: null },
        { orderedToKind: 'SUPPLIER', orderedByName: 'Supplier routing rule' },
        { orderedToKind: 'HELD', orderedByName: 'Purchase split rule' },
      ],
    }),
  );
  assert.deepEqual(r, []);
  assert.equal(isGenerationLog('ALL_FIELDS'), true);
  assert.equal(isGenerationLog('plan marks (Fix line)'), false);
});

test('Fix line on the draft, line changes and Ordered to by a person count as hand work', () => {
  const r = draftEditReasons(
    facts({
      logs: [
        { table: 'rm_indents', field: 'plan marks (Fix line)', user: 'Satya (satya)' },
        { table: 'rm_indent_lines', field: 'ordered_ref', user: 'Avirup (avirup)' },
        { table: 'rm_indent_lines', field: 'delivery_date', user: 'Avirup (avirup)' },
      ],
      lines: [{ orderedToKind: 'SUPPLIER', orderedByName: 'Avirup' }],
    }),
  );
  assert.equal(r.length, 3);
  assert.match(r[0], /changed after it was made – plan marks \(Fix line\) \(Satya \(satya\)\)/);
  assert.match(r[1], /^2 line change\(s\) – ordered_ref, delivery_date/);
  assert.match(r[2], /^1 line\(s\) ordered by a person \(Avirup\)/);
});

test('lines accepted / corrected by hand, BOM line fixes and RM received block a refresh', () => {
  const r = draftEditReasons(
    facts({
      handValidations: [
        { status: 'ACCEPTED', byName: 'Satya' },
        { status: 'ACCEPTED', byName: 'Satya' },
        { status: 'CORRECTION', byName: 'Puja' },
      ],
      fixes: [{ kind: 'FIX', byName: 'Satya' }],
      receipts: 1,
      lots: 2,
      proposals: 1,
    }),
  );
  assert.deepEqual(r, [
    '2 line(s) accepted by hand (Satya)',
    '1 line(s) corrected by hand (Puja)',
    '1 BOM line fix(es) since the draft was made (Satya)',
    'RM received against this draft (1 receipt(s), 2 lot(s))',
    '1 purchase proposal(s) name this draft',
  ]);
});

// ------------------------------------------------------------------ box input / report helpers

test('box: orders=<PO>|<PO>; refresh=yes (key=value box and JSON)', () => {
  const box = parseJobInput('orders=PO NO-PF25Y-00267|OZ26826-003; refresh=yes');
  assert.equal(box.error, null);
  assert.deepEqual(parseIndentAllOpenInput(box.value), { pos: ['PO NO-PF25Y-00267', 'OZ26826-003'], refresh: true });
  assert.deepEqual(parseIndentAllOpenInput(null), { pos: [], refresh: false });
  assert.deepEqual(parseIndentAllOpenInput({ orders: ['A-1', ' B-2 '], refresh: 'no' }), { pos: ['A-1', 'B-2'], refresh: false });
  assert.deepEqual(parseIndentAllOpenInput({ po: 'X-9' }), { pos: ['X-9'], refresh: false });
});

test('orders picked by PO key ("PO NO-" label, case, symbols ignored); unknown PO nos. listed', () => {
  const orders = [{ poNumber: 'PF25Y-00267' }, { poNumber: 'OZ26826-003' }, { poNumber: 'N926Y-00023' }];
  const r = pickOrders(orders, ['PO NO-PF25Y-00267', 'oz26826 003', 'NOPE-1']);
  assert.deepEqual(r.picked.map((o) => o.poNumber), ['PF25Y-00267', 'OZ26826-003']);
  assert.deepEqual(r.notFound, ['NOPE-1']);
  assert.equal(pickOrders(orders, []).picked.length, 3);
});

test('BOM state and bars to buy (store-stock lines apart)', () => {
  assert.equal(bomStateOf(null), 'NONE');
  assert.equal(bomStateOf('CORRECT'), 'CORRECT');
  assert.equal(bomStateOf('DRAFT'), 'DRAFT');
  const t = buyTotals([
    { sectionKey: 'L50X50X5', sectionLabel: 'ISA 50x50x5', barLengthMm: 6000, lineType: 'STANDARD', forMark: null, bars: 10, bufferBars: 1, wtKg: 247.5 },
    { sectionKey: 'FL50X6', sectionLabel: 'Flat 50x6', barLengthMm: 4520, lineType: 'CUSTOM', forMark: 'FH-1', bars: 3, bufferBars: 0, wtKg: 31.95 },
    { sectionKey: 'FL50X6', sectionLabel: 'Flat 50x6', barLengthMm: 6000, lineType: 'STOCK', forMark: null, bars: 2, bufferBars: 0, wtKg: 28.26 },
  ]);
  assert.deepEqual(t, { bars: 14, kg: 279.45, storeBars: 2, storeKg: 28.26 });
});
