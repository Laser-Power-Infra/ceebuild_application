import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assetTiles, machineState } from '../src/lib/factory/assetTiles';
import { ENQUIRY_TILES, enquiryDone, enquiryTileRows, type EnquiryTileRow } from '../src/lib/enquiry/tiles';
import { filterHeading, filterHref } from '../src/lib/ui/drill';
import { TILE_INVENTORY } from '../src/lib/ui/tileInventory';

test('machine state: inactive, open breakdown wins over the master status, else master', () => {
  const down = new Set(['SH-1']);
  assert.deepEqual(machineState('SH-1', 'Working', false, down), ['grey', 'Inactive']);
  assert.deepEqual(machineState('SH-1', 'Working', true, down), ['red', 'Breakdown']);
  assert.deepEqual(machineState('DR-1', 'Not working', true, down), ['red', 'Not working']);
  assert.deepEqual(machineState('DR-1', null, true, down), ['amber', 'To confirm']);
  assert.deepEqual(machineState('DR-1', 'Working', true, down), ['green', 'Working']);
});

test('asset tiles: the lists are exactly the tile counts', () => {
  const machines = [
    { code: 'SH-1', active: true, machineStatus: 'Working' },
    { code: 'DR-1', active: true, machineStatus: 'Not working' },
    { code: 'CR-1', active: true, machineStatus: 'Working' },
    { code: 'OLD', active: false, machineStatus: 'Working' },
  ];
  const tickets = [
    { machine: 'SH-1', status: 'OPEN' },
    { machine: 'CR-1', status: 'CLOSED' },
    { machine: 'OLD', status: 'IN_PROGRESS' },
  ];
  const instruments = [
    { active: true, trigger: { state: 'OVERDUE' } },
    { active: false, trigger: { state: 'OVERDUE' } },
    { active: true, trigger: { state: 'OK' } },
  ];
  const a = assetTiles(machines, tickets, instruments);
  assert.deepEqual(a.active.map((m) => m.code), ['SH-1', 'DR-1', 'CR-1']);
  assert.deepEqual(a.working.map((m) => m.code), ['CR-1']);
  assert.deepEqual(a.down.map((m) => m.code), ['SH-1', 'DR-1']);
  assert.equal(a.openTickets.length, 2);
  assert.equal(a.instOverdue.length, 1);
});

test('enquiry tiles: same filters as the page, open ones by due date', () => {
  const r = (x: Partial<EnquiryTileRow> & { id: number }) => ({ ordered: false, outcome: null, items: 2, bomReady: 2, quoted: null, sentOn: null, daysToDue: null, ...x });
  const rows = [
    r({ id: 1, daysToDue: 5, bomReady: 1 }),
    r({ id: 2, daysToDue: -1, quoted: '2026-12-01' }),
    r({ id: 3, quoted: '2026-12-01', sentOn: '2026-12-02' }),
    r({ id: 4, ordered: true, sentOn: '2026-11-01' }),
    r({ id: 5, outcome: 'LOST' }),
    r({ id: 6, outcome: 'PO' }),
    r({ id: 7, items: 0, bomReady: 0 }),
  ];
  assert.equal(enquiryDone(rows[3]), true);
  assert.equal(enquiryDone(rows[4]), true);
  assert.deepEqual(enquiryTileRows(rows, 'open').map((x) => x.id), [2, 1, 3, 7]);
  assert.deepEqual(enquiryTileRows(rows, 'bom').map((x) => x.id), [1]);
  assert.deepEqual(enquiryTileRows(rows, 'tosend').map((x) => x.id), [2]);
  assert.deepEqual(enquiryTileRows(rows, 'sent').map((x) => x.id), [3]);
  assert.deepEqual(enquiryTileRows(rows, 'won').map((x) => x.id), [4, 6]);
  for (const k of Object.keys(ENQUIRY_TILES)) assert.ok(ENQUIRY_TILES[k as keyof typeof ENQUIRY_TILES].whyZero);
});

test('filter heading: tile + figure + rows + filter; singular / plural', () => {
  assert.equal(filterHeading('Grade A', 3, { figure: '1,234 kg', noun: ['stock line', 'stock lines'], filter: 'store stock' }), 'Grade A · 1,234 kg · 3 stock lines · store stock');
  assert.equal(filterHeading('On hold', 1, { noun: ['vendor', 'vendors'] }), 'On hold · 1 vendor');
  assert.equal(filterHeading('Flagged', 0), 'Flagged · 0 rows');
  assert.equal(filterHeading('Rows', 12345), 'Rows · 12,345 rows');
});

test('filter href: keeps the other query values, sets / clears one, adds the anchor', () => {
  assert.equal(filterHref('/stores/traceability', { tab: 'grades', grade: 'A' }, 'grades-list'), '/stores/traceability?tab=grades&grade=A#grades-list');
  assert.equal(filterHref('/stores/traceability?tab=grades&grade=A', { grade: null }), '/stores/traceability?tab=grades');
  assert.equal(filterHref('/admin/usage', { show: '' }), '/admin/usage');
});

test('inventory: Factory / Quality / Sales / Admin pages have no tile left without a reason', () => {
  const pages = ['/factory/scrap', '/quality', '/assets', '/stores/traceability', '/enquiry', '/growth', '/admin/vendors', '/admin/machines', '/admin/assets', '/admin/usage', '/admin/legacy', '/admin/legacy/dispatch-po', '/admin/vendors/:id', '/factory/galvanising/challans', '/orders/:id'];
  for (const t of TILE_INVENTORY.filter((x) => pages.includes(x.page))) {
    if (t.drill === 'list') assert.ok(t.href?.startsWith('/drill/'), `${t.pageName} / ${t.tile}: a list tile opens /drill/<key>`);
    if (t.drill === 'page' || t.drill === 'none') assert.ok(t.note, `${t.pageName} / ${t.tile}: give the reason it has no list`);
  }
  for (const p of ['/quality', '/assets', '/enquiry']) assert.ok(TILE_INVENTORY.filter((x) => x.page === p).every((x) => x.drill === 'list'), p);
});
