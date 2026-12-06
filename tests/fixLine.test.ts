import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clearSuggestion, indentCover, mismatchOf, planFix, similarLines, suggestMarks, weightCheck, type FixPiece, type SimRow } from '../src/lib/drawingmap/fixLine';

// M14 Fix line (Puja 06-12-2026) – test case IND-2-3 (LANARSY).
const piece = (o: Partial<FixPiece> = {}): FixPiece => ({ pieceId: 1, rowNo: 7, markNo: null, drawingNo: 'EPC-PD-2023-HT', section: 'RD 16', sectionKey: 'RD16', lengthMm: 355, qtyPerSet: 2, sets: 10, totalQty: 20, kgPerM: 1.58, totalWtKg: 11.218, ...o });

const drawing = [
  { drawingNo: 'EPC-PD-2023-HT', markNo: 'HT-008', section: 'RD 16', sectionKey: 'RD16', lengthMm: 355, qtyPerSet: 2 },
  { drawingNo: 'EPC-PD-2023-HT', markNo: 'HT-023', section: 'RD 16', sectionKey: 'RD16', lengthMm: 236, qtyPerSet: 4 },
  { drawingNo: 'EPC-PD-2023-HT', markNo: 'HT-022C', section: 'FL 50X8', sectionKey: 'FL50X8', lengthMm: 500, qtyPerSet: 1 },
  { drawingNo: 'OTHER-DWG', markNo: 'X-1', section: 'RD 16', sectionKey: 'RD16', lengthMm: 355, qtyPerSet: 1 },
];

test('blank mark: suggested by drawing + section + length + qty per set', () => {
  const s = suggestMarks(piece(), drawing, new Set(), 2);
  assert.equal(s[0].markNo, 'HT-008');
  assert.match(s[0].why, /drawing · section · length · qty\/set/);
  assert.equal(clearSuggestion(s)?.markNo, 'HT-008', 'same drawing ranks above another drawing');
  assert.equal(suggestMarks(piece({ lengthMm: 236, qtyPerSet: 4 }), drawing, new Set(), 2)[0].markNo, 'HT-023');
  assert.equal(suggestMarks(piece({ section: 'FL 50X8', sectionKey: 'FL50X8', lengthMm: 500, qtyPerSet: 1 }), drawing, new Set(), 2)[0].markNo, 'HT-022C');
  // A mark already on another BOM line is not offered; length outside the tolerance is not a match.
  assert.deepEqual(suggestMarks(piece(), drawing, new Set(['HT-008']), 2).map((x) => x.markNo), ['X-1']);
  assert.equal(suggestMarks(piece({ lengthMm: 360 }), drawing, new Set(), 2).length, 0);
});

test('planFix: total qty and weights follow qty per set × sets and kg/m', () => {
  const { next, changes, errors } = planFix(piece(), { markNo: 'ht-008', qtyPerSet: 3 });
  assert.deepEqual(errors, []);
  assert.equal(next.markNo, 'HT-008');
  assert.equal(next.totalQty, 30);
  assert.equal(next.totalWtKg, 16.83, '1.58 × 0.355 = 0.561 kg × 30');
  assert.deepEqual(changes.map((c) => c.field), ['markNo', 'qtyPerSet', 'totalQty', 'totalWtKg']);
  assert.match(planFix(piece(), { qtyPerSet: 1.5, sets: 3 }).errors[0], /whole number/);
  assert.equal(planFix(piece(), {}).changes.length, 0, 'nothing changed');
  // kg/m override recomputes the weight.
  assert.equal(planFix(piece(), { kgPerM: 1.6 }).next.totalWtKg, 11.36);
});

test('weight flag: explanation and the section the kg/m belongs to', () => {
  const sections = [
    { sectionKey: 'FL45X5', label: 'FL 45X5', kgPerM: 1.766 },
    { sectionKey: 'FL50X5', label: 'FL 50X5', kgPerM: 1.963 },
  ];
  // Line says FL 50X5 but its weight is FL 45X5's.
  const w = weightCheck({ sectionKey: 'FL50X5', section: 'FL 50X5', lengthMm: 1000, totalQty: 10, totalWtKg: 17.66, kgPerM: null }, { kgPerM: 1.963, locked: true }, sections, 2);
  assert.equal(w.lineKgm, 1.766);
  assert.equal(w.diffPct, -10.04);
  assert.equal(w.likeSection?.label, 'FL 45X5');
  assert.match(w.text, /standard for FL 50X5 is 1.963 kg\/m; difference -10.04% \(limit ±2%\)\. 1.766 kg\/m is the standard of FL 45X5/);
  assert.match(weightCheck({ sectionKey: 'X', section: 'X', lengthMm: 1, totalQty: 1, totalWtKg: 1, kgPerM: null }, null, sections, 2).text, /not in the section master/);
});

test('indent re-check: covered / short by pcs and metres', () => {
  const cuts = [
    { sectionKey: 'RD16', lengthMm: 355, pcs: 18 },
    { sectionKey: 'RD16', lengthMm: 360, pcs: 2 },
    { sectionKey: 'RD20', lengthMm: 355, pcs: 50 },
  ];
  assert.equal(indentCover(20, cuts, { sectionKey: 'RD16', lengthMm: 355 }, 20).state, 'COVERED');
  const s = indentCover(30, cuts, { sectionKey: 'RD16', lengthMm: 355 }, 20);
  assert.equal(s.state, 'SHORT');
  assert.equal(s.shortPcs, 10);
  assert.equal(s.text, 'Short by 10 pcs / 3.55 m (indent gives 20, line needs 30).');
  assert.equal(indentCover(5, null, { sectionKey: 'RD16', lengthMm: 355 }, 20).state, 'NO_INDENT');
});

test('apply to similar lines: same drawing, same difference / same old value', () => {
  const row = (o: Partial<SimRow>): SimRow => ({ pieceId: 0, markNo: 'M', drawingNo: 'EPC-PD-2023-HT', sectionKey: 'FL45X5', lengthMm: 500, qtyPerSet: 1, kgPerM: null, drawing: { sectionKey: 'FL50X5', lengthMm: 500, qtyPerSet: 1 }, open: true, ...o });
  const t = row({ pieceId: 1, markNo: 'HT-014' });
  const rows = [t, row({ pieceId: 2 }), row({ pieceId: 3, drawingNo: 'OTHER' }), row({ pieceId: 4, open: false }), row({ pieceId: 5, drawing: { sectionKey: 'FL50X6', lengthMm: 500, qtyPerSet: 1 } })];
  assert.deepEqual(mismatchOf(t), ['sectionKey']);
  assert.deepEqual(similarLines(rows, t, 'BOM_RIGHT').map((r) => r.pieceId), [2]);
  assert.deepEqual(similarLines(rows, t, 'FIX', ['sectionKey']).map((r) => r.pieceId), [2, 5]);
  assert.deepEqual(similarLines(rows, t, 'FIX', ['markNo']), [], 'marks are never copied');
});

// Offer party mail (Puja 06-12-2026): no docket mail -> enquiry sender, else PO sender, else order threads; never ours.
import { pickPartyEmails } from '../src/lib/offer/autoSend';
test('offer party mail fallback: enquiry, then PO sender, never our own domain', () => {
  assert.deepEqual(pickPartyEmails([{ source: 'docket offer mail', text: '' }, { source: 'enquiry mail sender', text: 'Satya <x@ceebuildcompany.com>' }, { source: 'PO mail sender', text: 'Buyer <po@upcl.org>' }]), { to: ['po@upcl.org'], source: 'PO mail sender' });
  assert.equal(pickPartyEmails([{ source: 'enquiry mail sender', text: 'a@lanarsy.com' }, { source: 'PO mail sender', text: 'po@upcl.org' }]).source, 'enquiry mail sender');
  assert.equal(pickPartyEmails([{ source: 'x', text: 'office@ceebuildcompany.com' }]).source, 'none');
});
