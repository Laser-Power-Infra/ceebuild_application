// Puja's UI templates rev 1 (02-12-2026): common_ui helpers + factory / quality template routes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  autoFilter,
  distinctValues,
  drawingHref,
  dueTone,
  exportFileName,
  exportMatrix,
  filterRows,
  fmtKgMt,
  fmtLakh,
  fmtMt,
  fmtRs,
  searchRows,
  sortRows,
  tileTotals,
  toneOf,
  withTotals,
  type TRow,
} from '../src/lib/ui/templateF';
import { FACTORY_SCREENS, queryOf, templateRedirect, type ScreenDef } from '../src/lib/ui/factoryScreens';

const rows: TRow[] = [
  { id: 1, values: { order: 'PO-1', mark: 'SC-1', kg: 1200, rs: 60000, stage: 'Cutting' }, tags: ['cut'] },
  { id: 2, values: { order: 'PO-2', mark: 'CL-12', kg: 300.5, rs: null, stage: 'Ready' }, tags: ['ready'] },
  { id: 3, values: { order: 'PO-1', mark: 'SC-2', kg: 50, rs: 2500, stage: 'Cutting' }, tags: ['cut', 'ready'] },
  { id: 4, values: { order: null, mark: 'X-9', kg: null, rs: 0, stage: '' } },
];

test('colours: red words before amber before green, else blue', () => {
  assert.equal(toneOf('CALIBRATION OVERDUE – TO BE ARRANGED'), 'blocked');
  assert.equal(toneOf('Not OK'), 'blocked');
  assert.equal(toneOf('Expired'), 'blocked');
  assert.equal(toneOf('Due – arrange calibration'), 'due');
  assert.equal(toneOf('PENDING_REVIEW'), 'due');
  assert.equal(toneOf('Approved'), 'ok');
  assert.equal(toneOf('Calibrated'), 'ok');
  assert.equal(toneOf('Divertible'), 'info');
  assert.equal(toneOf(''), 'neutral');
  assert.equal(dueTone('2026-12-01', '2026-12-02'), 'blocked');
  assert.equal(dueTone('2026-12-05', '2026-12-02', 7), 'due');
  assert.equal(dueTone('2027-01-30', '2026-12-02', 7), 'ok');
  assert.equal(dueTone(null, '2026-12-02'), 'neutral');
});

test('units: kg and MT with 1 decimal, Rs lakh on tiles, full Rs on tables', () => {
  assert.equal(fmtMt(12345), '12.3 MT');
  assert.equal(fmtMt(50), '0.1 MT');
  assert.equal(fmtKgMt(1500), '1,500 kg · 1.5 MT');
  assert.equal(fmtLakh(123456), 'Rs 1.23 L');
  assert.equal(fmtRs(1234567.4), 'Rs 12,34,567');
  assert.equal(fmtMt(null), '–');
});

test('search: every word, any column, case-insensitive', () => {
  assert.deepEqual(searchRows(rows, 'po-1 sc').map((r) => r.id), [1, 3]);
  assert.deepEqual(searchRows(rows, '  ').map((r) => r.id), [1, 2, 3, 4]);
  assert.deepEqual(searchRows(rows, 'cl-12', ['order']).map((r) => r.id), []);
});

test('column filters: allowed values per column, blanks as (blank)', () => {
  assert.deepEqual(filterRows(rows, { order: ['PO-1'] }).map((r) => r.id), [1, 3]);
  assert.deepEqual(filterRows(rows, { order: ['(blank)'] }).map((r) => r.id), [4]);
  assert.deepEqual(filterRows(rows, { order: ['PO-1'], stage: ['Ready'] }).map((r) => r.id), []);
  assert.deepEqual(filterRows(rows, { order: [] }).length, 4);
  assert.deepEqual(distinctValues(rows, 'order'), ['PO-1', 'PO-2', '(blank)']);
  assert.equal(autoFilter(rows, 'order'), true);
  assert.equal(autoFilter(rows, 'kg'), false); // numbers only
});

test('sort: numbers numerically, text naturally, blanks always last, stable', () => {
  assert.deepEqual(sortRows(rows, 'kg', 'asc').map((r) => r.id), [3, 2, 1, 4]);
  assert.deepEqual(sortRows(rows, 'kg', 'desc').map((r) => r.id), [1, 2, 3, 4]);
  assert.deepEqual(sortRows(rows, 'mark', 'asc').map((r) => r.id), [2, 1, 3, 4]);
  assert.deepEqual(sortRows(rows, 'order', 'asc').map((r) => r.id), [1, 3, 2, 4]);
  assert.deepEqual(sortRows(rows, null, 'asc').map((r) => r.id), [1, 2, 3, 4]);
});

test('tiles: count / kg / Rs of the tagged rows; given values win', () => {
  assert.deepEqual(tileTotals(rows, 'cut', 'kg', 'rs'), { count: 2, kg: 1250, rs: 62500 });
  assert.deepEqual(tileTotals(rows, null, 'kg'), { count: 4, kg: 1550.5, rs: null });
  const t = withTotals([{ key: 'ready', label: 'Ready' }, { key: 'cut', label: 'Cutting', count: 9 }], rows, 'kg');
  assert.equal(t[0].count, 2);
  assert.equal(t[0].kg, 350.5);
  assert.equal(t[0].rs, undefined);
  assert.equal(t[1].count, 9);
});

test('Excel export: visible columns, money columns only for money roles, no action column', () => {
  const cols = [
    { key: 'order', label: 'Order' },
    { key: 'rs', label: 'Rs', money: true },
    { key: 'act', label: 'Action', noExport: true },
  ];
  assert.deepEqual(exportMatrix(cols, rows.slice(0, 2), false), [['Order'], ['PO-1'], ['PO-2']]);
  assert.deepEqual(exportMatrix(cols, rows.slice(0, 2), true), [['Order', 'Rs'], ['PO-1', 60000], ['PO-2', '']]);
  assert.equal(exportFileName('QC summary / PO 1', new Date('2026-12-02T10:00:00Z')), 'QC-summary-PO-1-2026-12-02.xlsx');
});

test('drawing link: in-app part drawing of a mark, nothing without order or mark', () => {
  assert.equal(drawingHref(531, 'SC 1'), '/api/generated-drawings/part?orderId=531&mark=SC%201');
  assert.equal(drawingHref(null, 'SC-1'), null);
  assert.equal(drawingHref(5, '  '), null);
});

// ---- template routes (SAT-01..06, FAC-01..05, QA-01)
const ROOT = join(__dirname, '..');
const json = JSON.parse(readFileSync(join(ROOT, 'docs/ui-templates/Ceebuild_App_UI_Templates_and_Pending_02-12-2026_rev1.json'), 'utf8')) as { screens: { id: string; route: string }[] };
const pageFile = (route: string) => join(ROOT, 'src/app/(ops)', route, 'page.tsx');
const screens = Object.values(FACTORY_SCREENS) as ScreenDef[];

test('every factory / quality template screen is defined with the route of the template', () => {
  const ids = ['SAT-01', 'SAT-02', 'SAT-03', 'SAT-04', 'SAT-05', 'SAT-06', 'FAC-01', 'FAC-02', 'FAC-03', 'FAC-04', 'FAC-05', 'QA-01'];
  assert.deepEqual(screens.map((s) => s.id).sort(), [...ids].sort());
  for (const s of screens) {
    const t = json.screens.find((x) => x.id === s.id);
    assert.ok(t, s.id);
    assert.equal(s.route, t!.route, s.id);
    assert.ok(s.help.length >= 3, `${s.id} help`);
  }
});

test('template routes have a page; old routes redirect to them (filters kept)', () => {
  for (const s of screens) {
    assert.ok(existsSync(pageFile(s.route)), `${s.id} page ${s.route}`);
    for (const old of s.oldRoutes) {
      const src = readFileSync(pageFile(old), 'utf8');
      assert.match(src, new RegExp(`redirect\\('${s.route.replace(/\//g, '\\/')}' \\+ queryOf`), `${old} → ${s.route}`);
    }
  }
  assert.equal(templateRedirect('/production/summary', '?order=5'), '/factory/summary?order=5');
  assert.equal(templateRedirect('/stores', 'tab=issue'), '/factory/stores?tab=issue');
  assert.equal(templateRedirect('/stores/traceability'), null);
  assert.equal(queryOf({ order: '5', tab: undefined, m: ['a', 'b'] }), '?order=5&m=a&m=b');
  assert.equal(queryOf({}), '');
});
