import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyChanges, compareOrder, ids, mapHeader, num, parseRegister, planSync, rowSig, storeKey, type Cell } from '../src/lib/bomRegister/parse';

// Rule 251: BOM Register (Google Sheet) – header-based mapping, blanks, numbers as text, several ids, compare, sync plan.

const c = (v: unknown, link?: string): Cell => ({ v, link: link ?? null });
const HEAD = ['Order', 'Mark', 'Section', 'Length mm', 'Qty/set', 'Sets', 'Approved drg id', 'Prod drg id', 'PD page', 'Legacy drawing (Grid)', 'Legacy drawing (Grid)', 'Check vs approved drawing', 'Approved length', 'Approved qty/set', 'Balance qty', 'Balance wt kg'];

function grid(head: string[], rows: Record<string, Cell>[]): Cell[][] {
  return [head.map((h) => c(h)), ...rows.map((r) => head.map((h, i) => (h === 'Legacy drawing (Grid)' ? (r[`${h}#${head.indexOf(h) === i ? 1 : 2}`] ?? c(null)) : (r[h] ?? c(null)))))];
}

test('columns are found by header text, whatever the order; a header can appear twice', () => {
  const { cols, missing } = mapHeader(['Mark', ' order ', 'Prod drg id', 'Legacy drawing (Grid)', 'x', 'Legacy drawing (Grid)']);
  assert.deepEqual(missing, []);
  assert.deepEqual(cols.order, [1]);
  assert.deepEqual(cols.mark, [0]);
  assert.deepEqual(cols.legacyDrawing, [3, 5]);
  assert.deepEqual(mapHeader(['Section']).missing, ['order', 'mark']);
});

test('numbers as text, blanks and several ids', () => {
  assert.equal(num('2,800'), 2800);
  assert.equal(num(' 8 '), 8);
  assert.equal(num(''), null);
  assert.equal(num('to check'), null);
  assert.equal(num(3.5), 3.5);
  assert.deepEqual(ids('274, 275'), [274, 275]);
  assert.deepEqual(ids('274;275 274'), [274, 275]);
  assert.deepEqual(ids(62), [62]);
  assert.deepEqual(ids(''), []);
  assert.deepEqual(ids(null), []);
});

test('shuffled columns parse to the same rows', () => {
  const row = {
    Order: c('26'),
    Mark: c('1-FCA-1'),
    Section: c('ISA 40X40X5'),
    'Length mm': c('2800'),
    'Qty/set': c(5),
    Sets: c('262'),
    'Approved drg id': c('166'),
    'Prod drg id': c('274, 275'),
    'PD page': c('1'),
    'Legacy drawing (Grid)#1': c('Badarpur F3'),
    'Legacy drawing (Grid)#2': c('Legacy Badarpur F3', 'https://grid.example/obj/1'),
    'Check vs approved drawing': c('app has 5 → UPDATE to 8'),
    'Approved length': c('2800'),
    'Approved qty/set': c('8'),
    'Balance qty': c(''),
  };
  const a = parseRegister(grid(HEAD, [row, {}]));
  const shuffled = [...HEAD].reverse();
  const b = parseRegister(grid(shuffled, [row]));
  assert.equal(a.rows.length, 1, 'blank row skipped silently');
  assert.equal(a.skipped.length, 0);
  const r = a.rows[0];
  assert.equal(r.orderId, 26);
  assert.equal(r.qtyPerSet, 5);
  assert.equal(r.approvedQtyPerSet, 8);
  assert.deepEqual(r.prodDrgIds, [274, 275]);
  assert.equal(r.pdPage, 1);
  assert.equal(r.balanceQty, null);
  assert.equal(r.legacyDrawingUrl, 'https://grid.example/obj/1');
  assert.equal(r.legacyDrawingLabel, 'Badarpur F3');
  assert.equal(r.sheetRowNo, 2);
  const { sheetRowNo: _a, ...ra } = r;
  const { sheetRowNo: _b, ...rb } = b.rows[0];
  // Legacy label: the first text of the two columns, which flips with the order – the link stays the same.
  assert.deepEqual({ ...ra, legacyDrawingLabel: null }, { ...rb, legacyDrawingLabel: null });
});

test('a row without order or mark is skipped with the reason; same mark + section twice gets its own key', () => {
  const p = parseRegister(
    grid(HEAD, [
      { Order: c('x'), Mark: c('A1') },
      { Order: c('12'), Mark: c('') , Section: c('FLAT')},
      { Order: c('12'), Mark: c('GI-FLAT'), Section: c('FB:35X6') },
      { Order: c('12'), Mark: c('GI-FLAT'), Section: c('FB:25X6') },
      { Order: c('12'), Mark: c('GI-FLAT'), Section: c('FB:25X6') },
    ]),
  );
  assert.equal(p.skipped.length, 2);
  assert.deepEqual(
    p.rows.map((r) => r.rowKey),
    ['GI-FLAT|FB35X6', 'GI-FLAT|FB25X6', 'GI-FLAT|FB25X6#2'],
  );
});

test('order 26: 1-FCA-1 (5 vs 8 per set) and 1-FCH-2 (2000 vs 1940) are amber; apply changes only what differs', () => {
  const p = parseRegister(
    grid(HEAD, [
      { Order: c(26), Mark: c('1-FCA-1'), Section: c('ISA 40X40X5'), 'Check vs approved drawing': c('app has 5 → UPDATE to 8'), 'Approved length': c(2800), 'Approved qty/set': c(8) },
      { Order: c(26), Mark: c('1-FCH-1'), Section: c('FLAT 50X6'), 'Check vs approved drawing': c('OK – matches approved (3000 × 9)'), 'Approved length': c(3000), 'Approved qty/set': c(9) },
      { Order: c(26), Mark: c('1-FCH-2'), Section: c('FLAT 50X6'), 'Check vs approved drawing': c('Approved length 1940 (app 2000) → UPDATE length'), 'Approved length': c(1940), 'Approved qty/set': c(3) },
      { Order: c(26), Mark: c('3-FCA-1'), Section: c('ISA 40X40X5'), 'Check vs approved drawing': c('Not checked yet') },
      { Order: c(26), Mark: c('9-NEW'), Section: c('FLAT 50X6') },
    ]),
  );
  const app = [
    { pieceId: 1, markNo: '1-FCA-1', section: 'ISA40X40X5', lengthMm: 2800, qtyPerSet: 5 },
    { pieceId: 2, markNo: '1-fch-1', section: 'FLAT 50X6', lengthMm: 3000, qtyPerSet: 9 },
    { pieceId: 3, markNo: '1-FCH-2', section: 'FLAT 50X6', lengthMm: 2000, qtyPerSet: 3 },
    { pieceId: 4, markNo: '3-FCA-1', section: 'ISA40X40X5', lengthMm: 2800, qtyPerSet: 5 },
    { pieceId: 5, markNo: 'APP-ONLY', section: null, lengthMm: 100, qtyPerSet: 1 },
  ];
  const cmp = compareOrder(p.rows, app);
  const by = new Map(cmp.rows.map((r) => [r.reg.mark, r]));
  assert.equal(by.get('1-FCA-1')!.amber, true);
  assert.equal(by.get('1-FCA-1')!.qtyDiffers, true);
  assert.deepEqual(applyChanges(by.get('1-FCA-1')!), { qtyPerSet: 8 });
  assert.equal(by.get('1-FCH-2')!.lengthDiffers, true);
  assert.deepEqual(applyChanges(by.get('1-FCH-2')!), { lengthMm: 1940 });
  assert.equal(by.get('1-FCH-1')!.amber, false, 'mark matched case-insensitively, OK row not amber');
  assert.equal(by.get('3-FCA-1')!.amber, true, 'not checked = amber');
  assert.equal(applyChanges(by.get('3-FCA-1')!), null);
  assert.deepEqual(cmp.onlyInRegister, ['9-NEW']);
  assert.deepEqual(cmp.onlyInApp, ['APP-ONLY']);
});

test('same mark twice is matched by section', () => {
  const p = parseRegister(
    grid(HEAD, [
      { Order: c(12), Mark: c('GI-FLAT'), Section: c('FB:25X6'), 'Approved length': c(6000) },
      { Order: c(12), Mark: c('GI-FLAT'), Section: c('FB:35X6'), 'Approved length': c(6000) },
    ]),
  );
  const cmp = compareOrder(p.rows, [
    { pieceId: 7, markNo: 'GI-FLAT', section: 'FB:35X6', lengthMm: 6000, qtyPerSet: 1 },
    { pieceId: 8, markNo: 'GI-FLAT', section: 'FB:25X6', lengthMm: 5000, qtyPerSet: 1 },
  ]);
  assert.equal(cmp.rows[0].app!.pieceId, 8);
  assert.equal(cmp.rows[0].lengthDiffers, true);
  assert.equal(cmp.rows[1].app!.pieceId, 7);
});

test('sync plan: insert new, update changed, keep unchanged, remove rows gone from the sheet', () => {
  const p = parseRegister(
    grid(HEAD, [
      { Order: c(29), Mark: c('A1'), Section: c('Angle 75x75x6') },
      { Order: c(29), Mark: c('A2'), Section: c('Angle 75x75x6') },
      { Order: c(29), Mark: c('A3'), Section: c('Angle 75x75x6') },
    ]),
  );
  const [a1, a2] = p.rows;
  const stored = new Map<string, string>([
    [storeKey(a1), rowSig(a1)],
    [storeKey(a2), 'old'],
    ['29|GONE|X', 'x'],
  ]);
  const plan = planSync(p.rows, stored, rowSig);
  assert.equal(plan.unchanged, 1);
  assert.deepEqual(plan.update.map((r) => r.mark), ['A2']);
  assert.deepEqual(plan.insert.map((r) => r.mark), ['A3']);
  assert.deepEqual(plan.remove, ['29|GONE|X']);
});
