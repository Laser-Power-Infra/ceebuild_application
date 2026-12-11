import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyItemRow, headerField, mergePastedRows, parseFinishText, parsePastedRows, setRowField, toItemPayloads } from '../src/modules/dockets/addItems';

const NAMES = ['Fabricated Structures', 'MS Sections', 'Danger Plate'];

test('finish is pre-filled from the party wording until set by hand', () => {
  let row = setRowField(emptyItemRow(), 'itemNameParty', 'MS Angle 50x50x6 hot dip galvanised');
  assert.equal(row.finish, 'HDG');
  row = setRowField(row, 'itemNameParty', 'MS Angle 50x50x6');
  assert.equal(row.finish, 'MS_BLACK');
  row = setRowField(row, 'itemNameParty', 'Channel 100x50');
  assert.equal(row.finish, '', 'not stated -> blank, never galvanised');
  row = setRowField(row, 'finish', 'PRIMER_PAINTED');
  row = setRowField(row, 'itemNameParty', 'GI channel');
  assert.equal(row.finish, 'PRIMER_PAINTED', 'a hand-picked finish is kept');
  assert.equal(setRowField(emptyItemRow(), 'finish', 'BOGUS').finish, '');
});

test('finish typed in a sheet', () => {
  assert.equal(parseFinishText('HDG'), 'HDG');
  assert.equal(parseFinishText('Galvanised'), 'HDG');
  assert.equal(parseFinishText('ms black'), 'MS_BLACK');
  assert.equal(parseFinishText('Primer painted'), 'PRIMER_PAINTED');
  assert.equal(parseFinishText('Other'), 'OTHER');
  assert.equal(parseFinishText(''), null);
  assert.equal(parseFinishText('xyz'), null);
});

test('headers are recognised', () => {
  assert.equal(headerField('Item Name (Party)'), 'itemNameParty');
  assert.equal(headerField('Description'), 'itemNameParty');
  assert.equal(headerField('Our item Name'), 'ourItemName');
  assert.equal(headerField('UOM'), 'uom');
  assert.equal(headerField('Quantity'), 'qty');
  assert.equal(headerField('Finish'), 'finish');
  assert.equal(headerField('HSN Code'), 'hsn');
  assert.equal(headerField('Remarks'), null);
});

test('Excel rows without a header follow the modal column order', () => {
  const text = 'GI Flat 25x3\t120\tKg\tMS Sections\t25x3\r\nDanger plate 11KV\t40\tNos\tdanger plate\r\n\r\n';
  const rows = parsePastedRows(text, NAMES);
  assert.equal(rows.length, 2);
  assert.deepEqual(
    { ...rows[0] },
    { itemNameParty: 'GI Flat 25x3', qty: '120', uom: 'Kg', ourItemName: 'MS Sections', size: '25x3', finish: 'HDG', finishTouched: false, hsn: '' }
  );
  assert.equal(rows[1].ourItemName, 'Danger Plate', 'matched case-insensitively to the list');
  assert.equal(rows[1].finish, '');
});

test('pasting into the Qty box starts at Qty', () => {
  const rows = parsePastedRows('10\tNos\n20\tSet', NAMES, 'qty');
  assert.deepEqual(rows.map((r) => [r.itemNameParty, r.qty, r.uom]), [['', '10', 'Nos'], ['', '20', 'Set']]);
});

test('a header row maps columns in any order; unknown categories stay blank', () => {
  const text = 'Qty\tDescription\tUnit\tFinish\tOur Item Name\tHSN\n5\tMS channel 100x50\tMT\tPainted\tWidgets\t7308\n';
  const [row] = parsePastedRows(text, NAMES);
  assert.equal(row.itemNameParty, 'MS channel 100x50');
  assert.equal(row.qty, '5');
  assert.equal(row.uom, 'MT');
  assert.equal(row.finish, 'PRIMER_PAINTED');
  assert.equal(row.finishTouched, true);
  assert.equal(row.ourItemName, '');
  assert.equal(row.hsn, '7308');
});

test('pasted rows fill down from the row pasted into, adding rows', () => {
  const start = [setRowField(emptyItemRow(), 'itemNameParty', 'Keep me'), emptyItemRow()];
  const pasted = parsePastedRows('10\tNos\n20\tSet\n30\tKg', NAMES, 'qty');
  const out = mergePastedRows(start, 0, pasted);
  assert.equal(out.length, 3);
  assert.equal(out[0].itemNameParty, 'Keep me');
  assert.equal(out[0].qty, '10');
  assert.equal(out[2].uom, 'Kg');
});

test('payloads: blank rows dropped, name required, no price field', () => {
  const rows = [
    { ...emptyItemRow(), itemNameParty: '  GI pipe 25NB  ', qty: '5', finish: 'HDG' as const },
    emptyItemRow(),
  ];
  const { items, error } = toItemPayloads(rows);
  assert.equal(error, null);
  assert.deepEqual(items, [{ itemNameParty: 'GI pipe 25NB', qty: '5', uom: null, ourItemName: null, size: null, finish: 'HDG', hsn: null }]);
  assert.ok(!('price' in items[0]));

  assert.match(toItemPayloads([{ ...emptyItemRow(), qty: '4' }]).error ?? '', /Row 1/);
  assert.equal(toItemPayloads([emptyItemRow()]).error, 'Add at least one item.');
  assert.equal(toItemPayloads([{ itemNameParty: 'x', finish: 'BOGUS' as never }]).items[0].finish, null);
});

test('enquiry sheet without a header: Sl No, Description, Unit, Qty, Rate map by their values', () => {
  const text = '1\tGI Flat 25x3\tKg\t120\t85.5\n2\tDanger plate 11KV\tNos\t40\t120\n';
  const rows = parsePastedRows(text, NAMES);
  assert.deepEqual(rows.map((r) => [r.itemNameParty, r.qty, r.uom, r.size]), [['GI Flat 25x3', '120', 'Kg', ''], ['Danger plate 11KV', '40', 'Nos', '']]);
});

test('qty and unit in one cell are split', () => {
  const rows = parsePastedRows('MS Channel 100x50\t10 Nos\nGI Pipe 50NB\t2.5 MT\n', NAMES);
  assert.deepEqual(rows.map((r) => [r.qty, r.uom]), [['10', 'Nos'], ['2.5', 'MT']]);
});

test('a description with a line break in its cell stays one row', () => {
  const text = '"Lattice tower\nType A, 33 kV"\t4\tSet\nStub\t8\tNos\n';
  const rows = parsePastedRows(text, NAMES);
  assert.equal(rows.length, 2);
  assert.deepEqual([rows[0].itemNameParty, rows[0].qty, rows[0].uom], ['Lattice tower Type A, 33 kV', '4', 'Set']);
});

test('header names like Sl No / Qty (Nos) / Unit are read', () => {
  const [row] = parsePastedRows('Sl No\tDescription of Material\tUnit\tQty (Nos)\n1\tGI Bolt M16\tNos\t500\n', NAMES);
  assert.deepEqual([row.itemNameParty, row.qty, row.uom], ['GI Bolt M16', '500', 'Nos']);
});
