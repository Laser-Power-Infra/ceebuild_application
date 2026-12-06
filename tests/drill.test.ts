import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cellText, ddmmyyyy, drillFigure, drillHeading, drillHref, listTotal, safeFrom, totalMatches, whyZeroLine } from '../src/lib/ui/drill';
import { outstandingGap } from '../src/lib/overview/outstandingGap';
import { TILE_INVENTORY, tileCounts, tilesWithoutList } from '../src/lib/ui/tileInventory';

const rows = (vals: number[]) => vals.map((value) => ({ value }));

test('heading repeats tile name + figure + count + filter (Puja example)', () => {
  const h = drillHeading({ tile: 'Outstanding (₹)', filter: 'per order', unit: 'inr', noun: ['order', 'orders'], rows: rows([50000000, 1588724]) });
  assert.equal(h, 'Outstanding (₹) · ₹5,15,88,724 · 2 orders · per order');
  assert.equal(drillHeading({ tile: 'Approvals waiting', filter: '', unit: 'count', noun: ['approval', 'approvals'], rows: rows([1]) }), 'Approvals waiting · 1 approval');
  assert.equal(drillHeading({ tile: 'Gaps to fix', filter: 'pending', unit: 'qty', noun: ['list', 'lists'], rows: rows([3, 4]) }), 'Gaps to fix · 7 · 2 lists · pending');
});

test('figures: ₹ en-IN, MT one decimal', () => {
  assert.equal(drillFigure(25766199, 'inr'), '₹2,57,66,199');
  assert.equal(drillFigure(41.66, 'mt'), '41.7 MT');
  assert.equal(drillFigure(-1234, 'inr'), '₹-1,234');
  assert.equal(listTotal(rows([1, 2, Number.NaN])), 3);
});

test('list total = tile check (tolerance of the last digit; count = rows)', () => {
  assert.equal(totalMatches({ unit: 'inr', rows: rows([100.4, 200.4]), tileFigure: 301 }).ok, true);
  assert.equal(totalMatches({ unit: 'inr', rows: rows([100, 200]), tileFigure: 515 }).ok, false);
  assert.equal(totalMatches({ unit: 'mt', rows: rows([1.02, 2.0]), tileFigure: 3.0 }).ok, true);
  assert.equal(totalMatches({ unit: 'count', rows: rows([1, 1, 1]), tileFigure: 3 }).ok, true);
  assert.equal(totalMatches({ unit: 'count', rows: rows([1, 1]), tileFigure: 3 }).ok, false);
  assert.deepEqual(totalMatches({ unit: 'inr', rows: rows([5]), tileFigure: null }), { ok: true, list: 5, tile: null });
});

test('0 tile: why 0 + data date (dd-mm-yyyy)', () => {
  assert.equal(whyZeroLine({ whyZero: 'no dispatch this month.', asOf: '2026-12-06' }), 'Why 0: no dispatch this month. Data as of 06-12-2026.');
  assert.equal(whyZeroLine({ whyZero: 'x.', asOf: null }), 'Why 0: x. No data date.');
  assert.equal(ddmmyyyy('2026-12-06T10:00:00Z'), '06-12-2026');
});

test('drill link carries the page to go back to; only app pages are followed', () => {
  assert.equal(drillHref('receivable', '/overview', { by: 'order', tile: 'outstanding', x: null }), '/drill/receivable?by=order&tile=outstanding&from=%2Foverview');
  assert.equal(safeFrom('/overview'), '/overview');
  assert.equal(safeFrom('https://evil.example'), '/home');
  assert.equal(safeFrom('//evil.example'), '/home');
  assert.equal(safeFrom(undefined, '/accounts'), '/accounts');
});

test('cells: dates dd-mm-yyyy, ₹ grouped, blanks as –', () => {
  assert.equal(cellText('2026-12-01', 'date'), '01-12-2026');
  assert.equal(cellText(1234567, 'inr'), '12,34,567');
  assert.equal(cellText(null), '–');
  assert.equal(cellText(1.5, 'mt'), '1.500');
});

test('Control Tower outstanding: tile vs table line explained (one source)', () => {
  const s = outstandingGap({ tile: 51588724, line: 25766199, lineOrders: 15, unmatched: 10000000, source: 'Tally', closedIncluded: false });
  assert.match(s, /tile ₹5,15,88,724 = all pending bills \(Tally T10\)/);
  assert.match(s, /this line ₹2,57,66,199 = the 15 listed order\(s\) only/);
  assert.match(s, /Difference ₹2,58,22,525: ₹1,00,00,000 not matched to any app order .*; ₹1,58,22,525 on orders not in this list/);
  assert.equal(outstandingGap({ tile: 100, line: 100.4, lineOrders: 1, unmatched: 0, source: 'App', closedIncluded: false }), 'Outstanding tile = this line (₹100, app invoices).');
});

test('tile inventory: one line per page + tile, lists have a link, Home / Control Tower / Accounts covered', () => {
  const keys = TILE_INVENTORY.map((t) => `${t.pageName}|${t.tile}`);
  assert.equal(new Set(keys).size, keys.length);
  for (const t of TILE_INVENTORY) if (t.drill === 'list') assert.ok(t.href, `${t.pageName} / ${t.tile} has no link`);
  for (const t of tilesWithoutList()) assert.ok(t.drill === 'page' || t.drill === 'none');
  const home = TILE_INVENTORY.filter((t) => t.page === '/home' && t.drill === 'list').map((t) => t.tile);
  for (const x of ['Order book', 'Receivable', 'Approvals waiting', 'Steel stock']) assert.ok(home.includes(x));
  assert.ok(TILE_INVENTORY.some((t) => t.page === '/overview' && t.tile === 'Outstanding (Rs)' && t.drill === 'list'));
  const c = tileCounts();
  assert.equal(c.list + c.filter + c.page + c.none, TILE_INVENTORY.length);
});
