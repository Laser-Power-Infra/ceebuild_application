import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cellDate, checkReceiptRows, checkSummary, dupKey, kindOf, parseReceiptSheet } from '../src/lib/stores/receiptImport';
import { FOUND_STAGES, foundRowProblems, foundStageOf, isRmStage, parseFoundSheet } from '../src/lib/stores/foundStock';
import { injectValidations, listRange, validationsXml } from '../src/lib/excel/dropdowns';

test('cellDate: Excel serial, Indian day-first text, ISO', () => {
  assert.equal(cellDate(46361), '2026-12-05');
  assert.equal(cellDate('05-12-2026'), '2026-12-05');
  assert.equal(cellDate('5/12/26'), '2026-12-05');
  assert.equal(cellDate('2026-12-05'), '2026-12-05');
  assert.equal(cellDate('31-13-2026'), null);
  assert.equal(cellDate(''), null);
});

test('kindOf maps the Type column', () => {
  assert.equal(kindOf('Fasteners'), 'FASTENER_INWARD');
  assert.equal(kindOf('Opening'), 'OPENING');
  assert.equal(kindOf('purchase'), 'PURCHASE');
  assert.equal(kindOf(''), null);
  assert.equal(kindOf('xyz'), null);
});

test('receipt sheet: header found below a title, totals skipped, valid rows kept, errors listed per row', () => {
  const p = parseReceiptSheet([
    ['Stores receipts'],
    ['Item', 'Qty', 'UOM', 'Date', 'Type', 'Invoice no', 'Size', 'PO'],
    ['Welding rod 3.15', 50, 'KG', '04-12-2026', 'Purchase', 'INV-1', '', ''],
    ['HEX BOLT M16 X 60', 100, 'NOS', '', 'Fasteners', 'INV-2', '', ''],
    ['Unknown thing', 5, 'NOS', '', '', '', '', 'PO-9'],
    ['Welding rod 3.15', 50, 'KG', '04-12-2026', 'Purchase', 'INV-1', '', ''],
    ['Total', 205],
  ]);
  assert.equal(p.rows.length, 4);
  const rows = checkReceiptRows(p.rows, p.badKind, {
    items: [{ id: 1, name: 'WELDING ROD 3.15', uom: 'KG' }, { id: 2, name: 'Hex bolt M16 x 60', uom: 'NOS' }],
    orders: new Map([['PO-1', 7]]),
    defaultKind: 'PURCHASE',
    defaultDate: '2026-12-05',
    today: '2026-12-05',
    addMissing: false,
    existing: new Set(),
  });
  assert.deepEqual(rows.map((r) => r.status), ['OK', 'ERROR', 'ERROR', 'DUPLICATE']);
  assert.match(rows[1].problems.join(), /Fastener size/);
  assert.match(rows[2].problems.join(), /not in the stores master/);
  assert.match(rows[2].problems.join(), /PO PO-9 not found/);
  assert.equal(rows[0].itemId, 1);
  assert.deepEqual(checkSummary(rows), { total: 4, ok: 1, newItem: 0, duplicate: 1, error: 2 });
});

test('receipt rows: already in stores = duplicate; add missing = NEW_ITEM', () => {
  const p = parseReceiptSheet([['Item', 'Qty', 'Date'], ['Welding rod 3.15', 50, '04-12-2026'], ['Cutting wheel 14"', 10, '']]);
  const rows = checkReceiptRows(p.rows, p.badKind, {
    items: [{ id: 1, name: 'Welding rod 3.15', uom: 'KG' }],
    orders: new Map(),
    defaultKind: 'PURCHASE',
    defaultDate: '2026-12-05',
    today: '2026-12-05',
    addMissing: true,
    existing: new Set([dupKey(1, '2026-12-04', 50, null)]),
  });
  assert.deepEqual(rows.map((r) => r.status), ['DUPLICATE', 'NEW_ITEM']);
});

test('found stage: words and labels map to a stage; Full bar / Cut are RM stock', () => {
  assert.equal(foundStageOf('Full bar (uncut)'), 'UNCUT');
  assert.equal(foundStageOf('off stock'), 'CUT');
  assert.equal(foundStageOf('Punched'), 'HOLING');
  assert.equal(foundStageOf('bent'), 'BENDING');
  assert.equal(foundStageOf('Welding done'), 'WELDING');
  assert.equal(foundStageOf('GI done'), 'GALVANISING');
  assert.equal(foundStageOf('ready'), 'FINISHED');
  assert.equal(foundStageOf('UNCUT'), 'UNCUT');
  assert.equal(foundStageOf('blah'), null);
  assert.ok(isRmStage('UNCUT') && isRmStage('CUT') && !isRmStage('WELDING'));
  assert.ok(FOUND_STAGES.every((s) => foundStageOf(s.label) === s.key));
});

test('found sheet: rows parsed, problems per row', () => {
  const rows = parseFoundSheet([
    ['Section', 'Length mm', 'Pcs', 'Stage', 'Where found', 'Mark', 'Remark'],
    ['isa 50x50x6', 6000, 4, 'Full bar (uncut)', 'Rack 2', '', ''],
    ['FLAT 50X8', 50, 2, 'Cut', '', '', ''],
    ['ISA 65X65X6', 2400, 1.5, 'zzz', '', 'cb-12', ''],
  ]);
  assert.equal(rows[0].section, 'ISA 50X50X6');
  assert.equal(rows[0].stage, 'UNCUT');
  assert.deepEqual(foundRowProblems(rows[0]), []);
  assert.match(foundRowProblems(rows[1]).join(), /Length/);
  assert.equal(rows[2].markNo, 'CB-12');
  const p = foundRowProblems(rows[2]).join();
  assert.match(p, /whole number/);
  assert.match(p, /"zzz" not understood/);
});

test('dropdown validations go right after sheetData', () => {
  const xml = '<worksheet><sheetData><row r="1"/></sheetData><ignoredErrors/></worksheet>';
  const out = injectValidations(xml, [{ sqref: 'D2:D2000', source: listRange('Lists', 'A', 13), strictError: 'Pick' }]);
  assert.match(out, /<\/sheetData><dataValidations count="1"><dataValidation type="list"[^>]*sqref="D2:D2000"><formula1>Lists!\$A\$2:\$A\$14<\/formula1>/);
  assert.ok(out.indexOf('dataValidations') < out.indexOf('ignoredErrors'));
  assert.equal(listRange('My list', 'B', 0), "'My list'!$B$2:$B$2");
  assert.match(validationsXml([{ sqref: 'A2:A9', source: 'L!$A$2:$A$3', strictError: null }]), /showErrorMessage="0"/);
});
