import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ROLES, SCREENS, screenHrefFor, type HubRole } from '../src/lib/ui/hub';
import { activeSubHref, railLayout, searchMenu, SUB_NAV, type NavLeaf } from '../src/lib/ui/hubNav';
import { pageInRoleMenu } from '../src/lib/ui/menuAccess';
import { ENTRY_STAGES, LOT_STAGES, pickStage, stageHref, STAGE_ENTRY_HREF } from '../src/lib/factory/stageEntry';
import { legacyStockHref, rowsOfFilter, STOCK_FILTERS, stockFilterHref, stockFilterOf, stockTotals } from '../src/lib/factory/stockFilter';
import { releaseStepHref, releaseStepOf, RELEASE_STEPS } from '../src/lib/factory/sectionRelease';
import { mergePrefill, normaliseRead, prefillFields, readDate, readSummary } from '../src/lib/factory/photoRead';
import { stageLabel } from '../src/lib/planning/prodStages';
import { OPERATION_LABELS } from '../src/lib/planning/machines';

// Factory menu restructure (Puja 06-12-2026).
const rail = (r: HubRole, adminOnly = false) => railLayout(ROLES[r].screens, (s) => screenHrefFor([r], s), SUB_NAV, { roles: [r], admin: r === 'admin' || r === 'management', adminOnly });
const factory = (r: HubRole) => rail(r).find((s) => s.key === 'production')!;
const leaves = (r: HubRole) => factory(r).entries.flatMap((e) => e.nodes.flatMap((n) => n.kids ?? [n as NavLeaf])).filter((k) => !k.head && k.href);

test('Factory menu starts with My tasks / Today; stage, stock and drawing items merged', () => {
  const f = factory('production');
  const nodes = f.entries[0].nodes;
  assert.equal(nodes[0].en, 'Today');
  assert.deepEqual(nodes[0].kids!.map((k) => k.href), ['/my-tasks', '/plan']);
  const hrefs = leaves('production').map((l) => l.href!);
  // One Stage entry instead of seven stage items.
  assert.ok(hrefs.includes(STAGE_ENTRY_HREF));
  for (const s of ['cut', 'hole', 'notch', 'bend', 'weld', 'anneal', 'mark']) assert.ok(!hrefs.includes(`/receive?home=production&stage=${s}`), s);
  assert.ok(!hrefs.includes('/factory/rework'));
  // Puja 08-12-2026: Production entries list + Stage-wise production folded into Stage entry; Scrap right after it.
  assert.ok(!hrefs.includes('/production/daily/list') && !hrefs.includes('/factory/production'), 'folded into Stage entry');
  assert.ok(hrefs.includes('/factory/scrap'));
  // One Stock page instead of six views.
  assert.ok(hrefs.includes('/factory/stock'));
  for (const h of ['/purchase?t=as', '/purchase?t=un', '/purchase?t=of', '/purchase?t=rd', '/purchase?t=sf', '/planning/store-stock']) assert.ok(!hrefs.includes(h), h);
  // One Production plan & machines page (tabs) instead of seven plan items (Section release is its BOM & drawings tab).
  assert.ok(hrefs.includes('/factory/production-plan'));
  for (const h of ['/production/plan', '/planning/master-plan', '/factory/machine-plan', '/planning/production', '/factory/section-release', '/factory/bom-drawings', '/planning/receipt']) assert.ok(!hrefs.includes(h), h);
  for (const h of ['/planning/validation', '/factory/drawing-validation', '/production/drawings']) assert.ok(!hrefs.includes(h), h);
  // Stores = Issue · Inward · Physical count.
  const stores = nodes.find((n) => n.en === 'Stores (consumables)')!;
  assert.deepEqual(stores.kids!.map((k) => k.en), ['Issue', 'Inward', 'Physical count']);
  // Fix 25: an empty stores master hides them; the set-up link (Add items from all indents) shows instead.
  const emptyRail = railLayout(ROLES.production.screens, (s) => screenHrefFor(['production'], s), SUB_NAV, { roles: ['production'], empty: ['stores'] });
  const emptyStores = emptyRail.find((s) => s.key === 'production')!.entries.flatMap((e) => e.nodes).find((n) => n.en === 'Stores (consumables)')!;
  assert.deepEqual(emptyStores.kids!.map((k) => k.href), ['/factory/stores?tab=items']);
  assert.ok(pageInRoleMenu('Production', '/factory/stores'), 'the stores page stays reachable');
  // Puja 07-12-2026: the Factory login gets the same Factory records as Admin (store settings stay Admin only).
  for (const h of ['/planning/indent/approve', '/receive?home=audit', '/attendance', '/factory/stores?tab=tally', '/factory/stores']) assert.ok(hrefs.includes(h), h);
  assert.ok(!hrefs.includes('/factory/stores?tab=settings'));
  assert.ok(nodes.some((n) => n.en === 'Factory records'));
  // QC lab is the QC role's: no "Tests & lab" screen for the Factory login.
  assert.ok(!ROLES.production.screens.includes('quality'));
  assert.ok(leaves('production').length < 45, `Factory login links ${leaves('production').length}`);
});

test('moved items: Admin / Management see them, everyone finds them by search, pages stay open', () => {
  const adm = leaves('admin').map((l) => l.href!);
  for (const h of ['/receive?home=audit', '/attendance', '/factory/stores?tab=tally']) assert.ok(adm.includes(h), h);
  const mg = leaves('management').map((l) => l.href!);
  assert.ok(mg.includes('/attendance') && mg.includes('/receive?home=audit'));
  assert.ok(searchMenu('cutting', SCREENS).some((p) => p.href === STAGE_ENTRY_HREF));
  assert.ok(searchMenu('offcut stock', SCREENS).some((p) => p.href === '/factory/stock'));
  assert.ok(searchMenu('part validation', SCREENS).some((p) => p.href === '/factory/production-plan'));
  assert.ok(searchMenu('attendance', SCREENS).some((p) => p.href === '/attendance'));
  assert.ok(searchMenu('indent lines to approve', SCREENS).some((p) => p.href === '/planning/indent/approve'));
  assert.ok(searchMenu('tally book stock', SCREENS).some((p) => p.href === '/factory/stores?tab=tally'));
  // Page access follows the menu: the Factory login still opens the old and the new pages.
  for (const p of ['/factory/stock', '/factory/section-release', '/planning/validation', '/factory/drawing-validation', '/production/drawings', '/factory/rework', '/receive', '/attendance', '/quality/tc', '/factory/stores']) assert.ok(pageInRoleMenu('Production', p), p);
  // Indent lines to approve: Purchase opens it (released from HO).
  assert.ok(pageInRoleMenu('Purchase', '/planning/indent/approve'));
  assert.ok(pageInRoleMenu('Office', '/planning/indent/approve'));
  // Stage URLs keep the Stage entry item active.
  const nodes = factory('production').entries.flatMap((e) => e.nodes);
  assert.equal(activeSubHref('/receive', '?home=production&stage=bend', nodes), STAGE_ENTRY_HREF);
});

test('stage entry: picker over every stage, old stage keys open the same screen', () => {
  assert.deepEqual(LOT_STAGES.map((s) => s.key), ['cut', 'hole', 'notch', 'mark', 'bend', 'weld', 'anneal']);
  // Fix 23: Notching in the picker, one name "Marking / numbering" everywhere.
  assert.deepEqual(pickStage('notch').ops, ['NOTCHING']);
  assert.equal(pickStage('mark').en, 'Marking / numbering');
  assert.equal(stageLabel('NUMBERING'), 'Marking / numbering');
  assert.equal(OPERATION_LABELS.NUMBERING, 'Marking / numbering');
  assert.ok(searchMenu('numbering', SCREENS).some((p) => p.href === STAGE_ENTRY_HREF));
  assert.equal(pickStage('bend').key, 'bend');
  assert.equal(pickStage('nope').key, 'cut');
  assert.equal(pickStage('rework').key, 'cut', 'rework has its own screen');
  assert.equal(stageHref(ENTRY_STAGES.find((s) => s.key === 'weld')!), '/receive?home=production&stage=weld');
  assert.equal(stageHref(ENTRY_STAGES.find((s) => s.key === 'rework')!), '/factory/rework');
});

test('stock filters: URL keys = old ?t= values, totals per filter', () => {
  assert.equal(legacyStockHref('/purchase', 'as'), '/factory/stock?f=as');
  assert.equal(legacyStockHref('/purchase', 'zz'), null);
  assert.equal(legacyStockHref('/purchase', null), null);
  assert.equal(legacyStockHref('/planning/store-stock'), '/factory/stock?f=store');
  assert.equal(stockFilterHref('sf'), '/factory/stock?f=sf#stock-list');
  assert.equal(stockFilterOf('rd')?.key, 'sf', 'old Ready link = cut, for an order');
  assert.equal(stockFilterHref(null), '/factory/stock#stock-list');
  const rows = [
    { group: 'UNCUT_FREE', kg: 100.5, pcs: 2, section: 'ISA 50' },
    { group: 'CUT_ASSIGNED', kg: 10, pcs: 5, section: 'ISA 50' },
    { group: 'FOR_MODIFICATION', kg: 4, pcs: 1, section: 'Flat 25x3' },
  ];
  const sf = stockFilterOf('sf')!;
  assert.equal(rowsOfFilter(rows, sf).length, 2);
  assert.deepEqual(stockTotals(rowsOfFilter(rows, sf)), { kg: 14, pcs: 6, rows: 2, sections: 2 });
  assert.equal(rowsOfFilter(rows, null).length, 3);
  assert.equal(rowsOfFilter(rows, stockFilterOf('store')).length, 3, 'store register has its own list');
  assert.equal(STOCK_FILTERS.length, 4, 'cut / uncut x for an order / free (rule 44)');
});

test('section release: three steps, old pages map to their step', () => {
  assert.deepEqual(RELEASE_STEPS.map((s) => s.oldHref), ['/planning/validation', '/factory/drawing-validation', '/production/drawings']);
  assert.equal(releaseStepOf('drawings').key, 'drawings');
  assert.equal(releaseStepOf(undefined).key, 'parts');
  assert.equal(releaseStepHref('order', 538), '/factory/section-release?step=order&order=538');
});

test('photo read: cleaned values pre-fill the entry form', () => {
  assert.equal(readDate('05/12/26'), '2026-12-05');
  assert.equal(readDate('2026-12-05'), '2026-12-05');
  assert.equal(readDate('31-02-2026'), null);
  assert.equal(readDate('soon'), null);
  const r = normaliseRead({ docType: 'weighbridge slip', vehicleNo: 'wb 23 c-1234', date: '06.12.2026', grossKg: '18,450', tareKg: 6200, slipNo: '771', weighbridgeName: 'Maa Tara' });
  assert.equal(r.vehicleNo, 'WB23C1234');
  assert.equal(r.netKg, 12250);
  assert.equal(r.netWorkedOut, true);
  assert.deepEqual(prefillFields('GALV_OUT', r), { weighbridgeName: 'Maa Tara', weighbridgeKg: '12250', weighbridgeSlip: '771', vehicleNo: 'WB23C1234' });
  const rm = prefillFields('RM_INWARD', normaliseRead({ challanNo: 'CH-9', invoiceNo: 'INV/45', date: '2026-12-06', netKg: 5000, vehicleNo: 'OD02AB1' }));
  assert.equal(rm.invoiceNo, 'INV/45');
  assert.equal(rm.date, '2026-12-06');
  assert.match(rm.remarks, /Weighbridge net 5000 kg/);
  assert.match(rm.remarks, /challan CH-9/);
  assert.deepEqual(prefillFields('GALV_IN', normaliseRead({})), {}, 'nothing read = nothing filled');
  assert.deepEqual(mergePrefill([{ a: '1' }, { a: '2', b: '3' }]), { a: '1', b: '3' });
  assert.equal(readSummary(normaliseRead({})), 'nothing readable on the photo');
});
