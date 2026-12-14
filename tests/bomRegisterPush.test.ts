import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  NEW_HEADERS,
  REMOVED_IN_APP,
  VALIDATION_HEADERS,
  cellOut,
  colLetter,
  planPush,
  touchesValidation,
  type AppRegisterLine,
  type PushPlan,
  type SheetGrid,
} from '../src/lib/bomRegister/push';

// Rule 251: BOM Register push (app -> sheet) – app-owned columns only, validation columns never written.

/** The live sheet's 27 columns, in order. */
const HEAD = [
  'Order',
  'Mark',
  'Section',
  'Length mm',
  'Qty/set',
  'Sets',
  'Total qty',
  'kg/m',
  'Unit wt kg',
  'Total wt kg',
  'Description',
  'Approved drg id',
  'Prod drg id',
  'PD page',
  'Legacy uid',
  'Legacy drawing (Grid)',
  'App BOM issue',
  'Approved drawing (open)',
  'Production drawing (open)',
  'Legacy drawing (Grid)',
  'Dispatched',
  'Balance qty',
  'Balance wt kg',
  'Balance basis',
  'Check vs approved drawing',
  'Approved length',
  'Approved qty/set',
];
const NOW = '14-12-2026 10:00';
const LEG1 = HEAD.indexOf('Legacy drawing (Grid)');
const LEG2 = HEAD.lastIndexOf('Legacy drawing (Grid)');

type V = string | number | null;

/** One sheet row from header -> value (Legacy drawing (Grid) copies as 'Legacy drawing (Grid)#1' / '#2'). */
function row(vals: Record<string, V>, head: string[] = HEAD): V[] {
  return head.map((h, i) => {
    if (h === 'Legacy drawing (Grid)') return vals[`${h}#${i === LEG1 ? 1 : 2}`] ?? null;
    return vals[h] ?? null;
  });
}

const blankRow = (head: string[] = HEAD): V[] => head.map(() => null);

/** Column index from letters ("A" = 0, "AB" = 27). */
const colIdx = (s: string) => [...s].reduce((n, ch) => n * 26 + (ch.charCodeAt(0) - 64), 0) - 1;

/** Full grid (row 1 = header) with the plan's writes applied; grows rows / cols as needed. */
function applyPlan(grid: SheetGrid, plan: PushPlan): V[][] {
  const g: V[][] = [[...grid.header], ...grid.rows.map((r) => [...(r as V[])])];
  for (const w of plan.writes) {
    const m = w.range.match(/^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/);
    assert.ok(m, `bad range ${w.range}`);
    const c0 = colIdx(m[1]);
    const r0 = Number(m[2]) - 1;
    const c1 = colIdx(m[3] ?? m[1]);
    const r1 = Number(m[4] ?? m[2]) - 1;
    assert.equal(w.values.length, r1 - r0 + 1, `rows of ${w.range}`);
    for (let r = r0; r <= r1; r++) {
      assert.equal(w.values[r - r0].length, c1 - c0 + 1, `cols of ${w.range}`);
      while (g.length <= r) g.push([]);
      for (let c = c0; c <= c1; c++) {
        while (g[r].length <= c) g[r].push(null);
        g[r][c] = w.values[r - r0][c - c0];
      }
    }
  }
  return g;
}

const cell = (g: V[][], r: number, c: number): V => g[r]?.[c] ?? null;
/** Cells a plan writes on a sheet row (1-based), as column indexes. */
function colsWritten(plan: PushPlan, rowNo: number): Set<number> {
  const out = new Set<number>();
  for (const w of plan.writes) {
    const m = w.range.match(/^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/)!;
    if (Number(m[2]) !== rowNo) continue;
    for (let c = colIdx(m[1]); c <= colIdx(m[3] ?? m[1]); c++) out.add(c);
  }
  return out;
}

function liveGrid(): SheetGrid {
  return {
    header: [...HEAD],
    rows: [
      row({
        Order: 26,
        Mark: '1-FCA-1',
        Section: 'ISA 50X50X5',
        'Length mm': 2800,
        'Qty/set': 5,
        Sets: 10,
        'Total qty': 50,
        'Legacy drawing (Grid)#1': 'GRID-26-1',
        'Legacy drawing (Grid)#2': 'GRID-26-1',
        'App BOM issue': 'qty/set differs',
        'Check vs approved drawing': 'app has 5 → UPDATE to 8',
        'Approved length': 2800,
        'Approved qty/set': 8,
      }),
      row({
        Order: 26,
        Mark: '1-FCA-2',
        Section: 'ISA 65X65X6',
        'Length mm': 1500,
        'Qty/set': 2,
        Sets: 10,
        'Check vs approved drawing': 'OK',
        'Approved length': 1500,
        'Approved qty/set': 2,
      }),
      row({
        Order: 26,
        Mark: '1-FCA-3',
        Section: 'FB:50X6',
        'Length mm': 600,
        'Qty/set': 4,
        'App BOM issue': 'not in app?',
        'Check vs approved drawing': 'confirm with Satya',
        'Approved length': 610,
        'Approved qty/set': 4,
      }),
      row({ Order: 27, Mark: 'SC-1', Section: 'ISMC 75X40', 'Length mm': 3000, 'Qty/set': 1, 'Check vs approved drawing': 'OK', 'Approved length': 3000, 'Approved qty/set': 1 }),
    ],
  };
}

function appLines(): AppRegisterLine[] {
  return [
    {
      orderId: 26,
      mark: '1-FCA-1',
      section: 'ISA 50X50X5',
      values: { Section: 'ISA 50X50X5', 'Length mm': 2800, 'Qty/set': 8, Sets: 10, 'Total qty': 80, 'Balance basis': 'app BOM', 'Approved drawing (open)': { label: 'DRG-62', url: 'https://x/62' } },
    },
    { orderId: 26, mark: '1-FCA-2', section: 'ISA 65X65X6', values: { Section: 'ISA 65X65X6', 'Length mm': 1520, 'Qty/set': 2, Sets: 10, 'Total qty': 20 } },
    // new mark
    { orderId: 26, mark: '1-FCA-4', section: 'FB:25X6', values: { Section: 'FB:25X6', 'Length mm': 400, 'Qty/set': 6, Sets: 10, 'Total qty': 60, Description: 'Clamp' } },
    // 1-FCA-3 dropped
    { orderId: 27, mark: 'SC-1', section: 'ISMC 75X40', values: { Section: 'ISMC 75X40', 'Length mm': 3000, 'Qty/set': 1, Sets: 5 } },
  ];
}

test('a push leaves VALIDATION columns byte-for-byte unchanged', () => {
  const grid = liveGrid();
  const before = applyPlan(grid, { writes: [], addedHeaders: [], updated: 0, appended: 0, markedRemoved: 0, rowsNeeded: 0, colsNeeded: 0 });
  const plan = planPush(grid, appLines(), NOW, new Set([26, 27]));
  assert.equal(touchesValidation(plan, grid.header), null);
  assert.equal(plan.updated, 3);
  assert.equal(plan.appended, 1);
  assert.equal(plan.markedRemoved, 1);
  const after = applyPlan(grid, plan);
  const fullHead = [...HEAD, ...plan.addedHeaders];
  const valCols = fullHead.map((h, i) => ((VALIDATION_HEADERS as readonly string[]).includes(h) ? i : -1)).filter((i) => i >= 0);
  assert.equal(valCols.length, 5, 'App BOM issue, Check vs approved drawing, Approved length, Approved qty/set, Validated on');
  const rows = Math.max(before.length, after.length);
  for (const c of valCols) {
    const added = c >= HEAD.length;
    for (let r = 0; r < rows; r++) {
      if (r === 0 && added) {
        assert.equal(cell(after, 0, c), fullHead[c]);
        continue;
      }
      assert.equal(cell(after, r, c), cell(before, r, c), `validation cell ${colLetter(c)}${r + 1} changed`);
    }
  }
  // Sanity: the app values did land.
  assert.equal(cell(after, 1, HEAD.indexOf('Qty/set')), 8);
  assert.equal(cell(after, 1, HEAD.indexOf('Check vs approved drawing')), 'app has 5 → UPDATE to 8');
  assert.equal(cell(after, 1, HEAD.indexOf('Approved drawing (open)')), '=HYPERLINK("https://x/62","DRG-62")');
  assert.equal(cell(after, 2, HEAD.indexOf('Length mm')), 1520);
  assert.equal(cell(after, 3, HEAD.indexOf('Balance basis')), REMOVED_IN_APP);
  assert.equal(cell(after, 5, HEAD.indexOf('Mark')), '1-FCA-4');
});

test('new headers appended once at the end, header written at row 1 only', () => {
  const grid = liveGrid();
  const plan = planPush(grid, appLines(), NOW);
  assert.deepEqual(plan.addedHeaders, [...NEW_HEADERS]);
  assert.equal(plan.colsNeeded, HEAD.length + 2);
  const headerWrites = plan.writes.filter((w) => /^[A-Z]+1(:|$)/.test(w.range));
  assert.deepEqual(
    headerWrites.map((w) => [w.range, w.values]),
    [
      [`${colLetter(27)}1`, [['App last synced']]],
      [`${colLetter(28)}1`, [['Validated on']]],
    ],
  );
  const after = applyPlan(grid, plan);
  assert.equal(after[0][27], 'App last synced');
  assert.equal(after[0][28], 'Validated on');
  assert.equal(after[1][27], NOW);

  // Second push on the result: nothing added again, no header write.
  const grid2: SheetGrid = { header: after[0].map((x) => String(x ?? '')), rows: after.slice(1) };
  const plan2 = planPush(grid2, appLines(), NOW);
  assert.deepEqual(plan2.addedHeaders, []);
  assert.equal(plan2.colsNeeded, HEAD.length + 2);
  assert.equal(plan2.writes.filter((w) => /^[A-Z]+1(:|$)/.test(w.range)).length, 0);
  assert.equal(touchesValidation(plan2, grid2.header), null);
  assert.equal(plan2.appended, 0, 'the mark appended in the first push is now updated in place');

  // Headers present in another position (and spacing / case): not added.
  const head3 = ['Validated on', ...HEAD, ' app  LAST synced '];
  const plan3 = planPush({ header: head3, rows: [] }, [], NOW);
  assert.deepEqual(plan3.addedHeaders, []);
  assert.equal(plan3.writes.length, 0);
});

test('update in place, append after last data row, REMOVED IN APP marking, other orders left alone', () => {
  const grid: SheetGrid = {
    header: [...HEAD, 'App last synced', 'Validated on'],
    rows: [
      row({ Order: 26, Mark: 'A-1', Section: 'FB:50X6', 'Length mm': 500 }, [...HEAD, 'App last synced', 'Validated on']), // row 2
      row({ Order: 99, Mark: 'Z-9', Section: 'FB:50X6' }, [...HEAD, 'App last synced', 'Validated on']), // row 3, other order
      row({ Order: 26, Mark: 'A-2', Section: 'FB:50X6' }, [...HEAD, 'App last synced', 'Validated on']), // row 4, gone from app
      row({ Order: 26, Mark: 'A-3', Section: 'FB:50X6', 'Balance basis': REMOVED_IN_APP }, [...HEAD, 'App last synced', 'Validated on']), // row 5, already marked
      row({ Order: 26, Mark: 'a-4 ', Section: 'FB:50X6' }, [...HEAD, 'App last synced', 'Validated on']), // row 6, mark key match
      blankRow([...HEAD, 'App last synced', 'Validated on']), // row 7
      [null, '', '  '], // row 8 (blank text)
    ],
  };
  const app: AppRegisterLine[] = [
    { orderId: 26, mark: 'A-1', section: 'FB:50X6', values: { 'Length mm': 520 } },
    { orderId: 26, mark: 'A-4', section: 'FB:50X6', values: { 'Length mm': 444 } },
    { orderId: 26, mark: 'A-5', section: 'FB:25X6', values: { 'Length mm': 300 } },
    { orderId: 26, mark: 'A-6', section: 'FB:25X6', values: { 'Length mm': 310 } },
  ];
  const plan = planPush(grid, app, NOW, new Set([26]));
  assert.equal(touchesValidation(plan, grid.header), null);
  assert.equal(plan.updated, 2);
  assert.equal(plan.appended, 2);
  assert.equal(plan.markedRemoved, 1);
  assert.equal(plan.rowsNeeded, 8);
  const after = applyPlan(grid, plan);
  const L = HEAD.indexOf('Length mm');
  const BB = HEAD.indexOf('Balance basis');
  const SYNC = HEAD.length;
  assert.equal(after[1][L], 520, 'A-1 updated on row 2');
  assert.equal(after[5][L], 444, 'a-4 updated on row 6');
  assert.equal(after[6][1], 'A-5', 'A-5 appended on row 7 (first trailing blank row)');
  assert.equal(after[6][0], 26);
  assert.equal(after[6][L], 300);
  assert.equal(after[7][1], 'A-6', 'A-6 on row 8');
  assert.equal(after.length, 8, 'no row beyond 8');
  // A-2 marked, A-3 not re-marked, order 99 left alone.
  assert.equal(after[3][BB], REMOVED_IN_APP);
  assert.equal(after[3][SYNC], NOW);
  assert.equal(colsWritten(plan, 5).size, 0, 'A-3 already REMOVED IN APP: no write');
  assert.equal(colsWritten(plan, 3).size, 0, 'order 99 not in orders: no write');
  // Without the orders set every orphan of every order is marked.
  const planAll = planPush(grid, app, NOW);
  assert.equal(planAll.markedRemoved, 2);
  assert.ok(colsWritten(planAll, 3).has(BB));
});

test('legacy columns: undefined leaves both "Legacy drawing (Grid)" cells unwritten', () => {
  const grid: SheetGrid = {
    header: [...HEAD],
    rows: [row({ Order: 26, Mark: 'M-1', Section: 'FB:50X6', 'Legacy uid': 'U-1', 'Legacy drawing (Grid)#1': 'old-1', 'Legacy drawing (Grid)#2': 'old-2' })],
  };
  const plan = planPush(grid, [{ orderId: 26, mark: 'M-1', section: 'FB:50X6', values: { 'Length mm': 700, 'Legacy drawing (Grid)': undefined, 'Legacy uid': undefined } }], NOW);
  const w = colsWritten(plan, 2);
  assert.ok(!w.has(LEG1) && !w.has(LEG2), 'legacy drawing columns not written');
  assert.ok(!w.has(HEAD.indexOf('Legacy uid')));
  const after = applyPlan(grid, plan);
  assert.equal(after[1][LEG1], 'old-1');
  assert.equal(after[1][LEG2], 'old-2');
  assert.equal(after[1][HEAD.indexOf('Legacy uid')], 'U-1');

  // A value is written to both copies.
  const plan2 = planPush(grid, [{ orderId: 26, mark: 'M-1', section: 'FB:50X6', values: { 'Legacy drawing (Grid)': { label: 'G-1', url: 'https://g/1' } } }], NOW);
  const after2 = applyPlan(grid, plan2);
  assert.equal(after2[1][LEG1], '=HYPERLINK("https://g/1","G-1")');
  assert.equal(after2[1][LEG2], '=HYPERLINK("https://g/1","G-1")');
  assert.equal(touchesValidation(plan2, grid.header), null);
});

test('same mark twice in one order pairs by section', () => {
  const grid: SheetGrid = {
    header: [...HEAD],
    rows: [
      row({ Order: 26, Mark: 'GI-FLAT', Section: 'FB:35X6', 'Length mm': 350 }),
      row({ Order: 26, Mark: 'GI-FLAT', Section: 'FB:25X6', 'Length mm': 250 }),
    ],
  };
  const app: AppRegisterLine[] = [
    { orderId: 26, mark: 'GI-FLAT', section: 'FB 25 X 6', values: { 'Length mm': 251 } },
    { orderId: 26, mark: 'GI-FLAT', section: 'FB:35X6', values: { 'Length mm': 351 } },
  ];
  const plan = planPush(grid, app, NOW);
  assert.equal(plan.updated, 2);
  assert.equal(plan.appended, 0);
  const after = applyPlan(grid, plan);
  const L = HEAD.indexOf('Length mm');
  assert.equal(after[1][L], 351);
  assert.equal(after[2][L], 251);
});

test('cellOut: links, formula-looking text, blanks', () => {
  assert.equal(cellOut({ label: 'Drg "A"', url: 'https://x/?q="1"' }), '=HYPERLINK("https://x/?q=""1""","Drg ""A""")');
  assert.equal(cellOut({ label: 'no link', url: null }), 'no link');
  assert.equal(cellOut('=SUM(A1)'), "'=SUM(A1)");
  assert.equal(cellOut('+91'), "'+91");
  assert.equal(cellOut('-5'), "'-5");
  assert.equal(cellOut('@me'), "'@me");
  assert.equal(cellOut('plain'), 'plain');
  assert.equal(cellOut(12.5), 12.5);
  assert.equal(cellOut(Number.NaN), null);
  assert.equal(cellOut(null), null);
  assert.equal(cellOut(undefined), null);
});

test('touchesValidation flags a write forged onto a validation column', () => {
  const grid = liveGrid();
  const plan = planPush(grid, appLines(), NOW);
  assert.equal(touchesValidation(plan, grid.header), null);
  const forge = (range: string) => touchesValidation({ ...plan, writes: [...plan.writes, { range, values: [[1]] }] }, grid.header);
  assert.match(forge('Y5') ?? '', /Check vs approved drawing/);
  assert.match(forge('P3:Q3') ?? '', /App BOM issue/);
  assert.match(forge('Z2:AA2') ?? '', /Approved length/);
  assert.match(forge(`${colLetter(28)}4`) ?? '', /Validated on/);
  assert.match(forge('bad') ?? '', /bad range/);
  assert.equal(forge('A2:P2'), null);
});
