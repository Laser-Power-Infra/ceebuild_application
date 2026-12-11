import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LASER_PURCHASE_FILE,
  LASER_PURCHASE_HREF,
  MAP_NONE,
  PO_DETAIL_LIMIT,
  buildPoIndex,
  cellOf,
  colLabel,
  colLetter,
  cutWarning,
  duplicateSnapshot,
  fieldCols,
  fmtCell,
  fmtCr,
  fmtLakhOfCr,
  fmtValue,
  isValueHeader,
  keyPos,
  letterIndex,
  mapPo,
  mapStats,
  normDate,
  parseHeader,
  planTab,
  rowData,
  rowLines,
  snapshotDateFromAbout,
  splitBlocks,
  tabSpecFor,
  tabsInOrder,
  tileValueCols,
  withUnits,
  xlsxCell,
  type Cell,
} from '../src/lib/legacy/laserPurchase';
import { matchMaintFile } from '../src/lib/maintenance/fileName';
import { hubRolesOf, mainScreensFor, screenHrefFor, screensOfRoles } from '../src/lib/ui/hub';
import { railLayout, searchMenu, SUB_NAV, type NavLeaf } from '../src/lib/ui/hubNav';
import { hrefOpensFor, pageInRoleMenu } from '../src/lib/ui/menuAccess';
import { can, pathCapability } from '../src/lib/auth/permissions';
import { SCREENS } from '../src/lib/ui/hub';
import { RULES } from '../src/lib/ui/rules';
import { TILE_INVENTORY } from '../src/lib/ui/tileInventory';

// Rule 245 (Puja 11-12-2026): Laser's Power BI "Project Purchase Execution Tracking" sheet as project purchase history.

const PO_DETAIL_HEAD = ['VRNO', 'ITEM_CODE', 'ITEM_NAME', 'TRANUM', 'AUM', 'NET ORD QTY', '_ORDER VALUE', 'NET ORD QTY', 'UN APP MC VAL', 'NET ORD QTY', 'APP_MC_VAL', 'BAL_MC_AG_ORD', 'BAL GRN VALUE', 'BAL', 'BAL_STK_VAL', 'Investment in Pipeline', '_BAL BILL VAL AG MC'];

test('column letters and positions', () => {
  assert.deepEqual([0, 1, 25, 26, 27, 51, 52, 701, 702].map(colLetter), ['A', 'B', 'Z', 'AA', 'AB', 'AZ', 'BA', 'ZZ', 'AAA']);
  for (const i of [0, 25, 26, 99, 702]) assert.equal(letterIndex(colLetter(i)), i);
  assert.equal(keyPos('AB:BAL CIP'), 27);
  assert.equal(keyPos('C'), 2);
});

test('header with duplicate names: every column kept by its position, dup names listed', () => {
  const { cols, dupNames } = parseHeader([...PO_DETAIL_HEAD, null, '']);
  assert.equal(cols.length, PO_DETAIL_HEAD.length, 'trailing blank headers dropped');
  assert.deepEqual(dupNames, ['NET ORD QTY']);
  const qty = cols.filter((c) => c.name === 'NET ORD QTY').map((c) => c.key);
  assert.deepEqual(qty, ['F:NET ORD QTY', 'H:NET ORD QTY', 'J:NET ORD QTY']);
  assert.equal(new Set(cols.map((c) => c.key)).size, cols.length, 'keys unique');
  // A data row: each NET ORD QTY value under its own key; empty cells left out; a cell past the header = its letter.
  const cells: Cell[] = ['OZ26826-003', 'IC-1', 'Fencing set', 'T1', 'SET', 133, 0.0015, 100, null, 33, 0.0011, '', 0.0004, 5, 0, 0.0004, 0.0002, null, 'extra'];
  const d = rowData(cols, cells)!;
  assert.equal(d['F:NET ORD QTY'], 133);
  assert.equal(d['H:NET ORD QTY'], 100);
  assert.equal(d['J:NET ORD QTY'], 33);
  assert.ok(!('I:UN APP MC VAL' in d) && !('L:BAL_MC_AG_ORD' in d));
  assert.equal(d.S, 'extra');
  assert.equal(rowData(cols, [null, '  ', null]), null);
});

test('planTab: header row 1, rows numbered as in the sheet, blank rows skipped, fields found', () => {
  const plan = planTab('ONE PAGER - PO Detail', [PO_DETAIL_HEAD, ['OZ26826-003', 'IC-1', 'Fencing', 'T1', 'SET', 133, 0.0015], [], ['PF25Y-00267', 'IC-2', 'Angle', 'T2', 'KG', 500, 0.0003]], 1);
  assert.equal(plan.spec.key, 'po-detail');
  assert.equal(plan.spec.label, 'PO detail');
  assert.deepEqual(plan.records.map((r) => r.rowNo), [2, 4]);
  assert.deepEqual(plan.records.map((r) => [r.vrno, r.itemCode, r.itemName, r.uom]), [
    ['OZ26826-003', 'IC-1', 'Fencing', 'SET'],
    ['PF25Y-00267', 'IC-2', 'Angle', 'KG'],
  ]);
  assert.ok(plan.headerNotes.some((n) => n.includes('NET ORD QTY')));
  // Party tab: ACC_NAME is the party.
  const party = planTab('ONE PAGER - Party', [['ACC_CODE', 'ACC_NAME', 'NET ORD QTY', 'Investment in Pipeline'], ['V001', 'Ceebuild Company', 10, 0.12]]);
  assert.equal(party.records[0].party, 'Ceebuild Company');
  assert.deepEqual(fieldCols(party.cols), { party: 1 });
  // A later n8n batch: the header is given, every row is data.
  const later = planTab('ONE PAGER - PO Detail', [['OZ26D08-001', 'IC-9']], 1001, { header: PO_DETAIL_HEAD });
  assert.deepEqual(later.records.map((r) => [r.rowNo, r.vrno]), [[1001, 'OZ26D08-001']]);
});

test('value columns: Rs Cr as exported, Rs when the column reads as rate × qty in rupees', () => {
  for (const h of ['_ORDER VALUE', 'UN APP MC VAL', 'APP_MC_VAL', 'INSP_VAL_2', 'BAL_INSP_VAL_AG_OFF', 'DI_VAL', 'BAL_STK_VAL', '_BAL BILL VAL AG MC', 'Investment in Pipeline', 'BAL DI VALUE', 'OFFER VALUE']) assert.ok(isValueHeader(h), h);
  for (const h of ['NET ORD QTY', 'COST RATE', 'SALE RATE', 'DI GIVEN % .', 'BAL', 'VRNO', 'BAL_MC_AG_ORD', 'INTERVAL']) assert.ok(!isValueHeader(h), h);
  const po = planTab('ONE PAGER - PO Detail', [PO_DETAIL_HEAD, ['OZ26826-003', 'IC-1', 'Fencing', 'T1', 'SET', 133, 0.0015]]);
  const units = po.cols.filter((c) => c.value).map((c) => `${c.name}=${c.unit}`);
  assert.deepEqual(units, ['_ORDER VALUE=Rs Cr', 'UN APP MC VAL=Rs Cr', 'APP_MC_VAL=Rs Cr', 'BAL GRN VALUE=Rs Cr', 'BAL_STK_VAL=Rs Cr', 'Investment in Pipeline=Rs Cr', '_BAL BILL VAL AG MC=Rs Cr']);
  assert.equal(colLabel(po.cols[6]), '_ORDER VALUE (Rs Cr)');
  assert.equal(colLabel(po.cols[5]), 'NET ORD QTY');
  assert.equal(colLabel({ name: '', letter: 'Q', unit: null }), 'Col Q');
  // BOQ cost vs sale: COST VALUE = COST RATE × COSTING QTY in rupees -> Rs; SALE VALUE exported in crore -> Rs Cr.
  const head = ['COST CODE', 'Item Description', 'ERP ITEM CODE', 'ERP ITEM NAME', 'COST RATE', 'UNITS', 'SALE RATE', 'COSTING QTY', 'COST VALUE', 'SALE VALUE'];
  const boq = planTab('BOQ - Cost vs Sale', [head, ['C1', 'Fencing set', 'E1', 'Fence', 20000, 'SET', 25500, 100, 2_000_000, 0.255], ['C2', 'Clamp', 'E2', 'Clamp', 50, 'NOS', 60, 1000, 50_000, 0.006]]);
  assert.deepEqual(
    boq.cols.filter((c) => c.value).map((c) => [c.name, c.unit]),
    [
      ['COST VALUE', 'Rs'],
      ['SALE VALUE', 'Rs Cr'],
    ],
  );
  assert.equal(boq.records[0].itemCode, 'E1', 'ERP ITEM CODE before COST CODE');
  assert.equal(boq.records[0].itemName, 'Fence');
  assert.equal(boq.records[0].uom, 'SET');
  // No rate / qty pair: Rs Cr (as exported).
  assert.deepEqual(withUnits(parseHeader(['VRNO', 'BAL DI VALUE']).cols, []).map((c) => c.unit ?? null), [null, 'Rs Cr']);
});

test('crore figures: as exported, lakh only in the hover line', () => {
  assert.equal(fmtCr(0.0015), 'Rs 0.0015 Cr');
  assert.equal(fmtCr(0.000123), 'Rs 0.000123 Cr');
  assert.equal(fmtCr(12.5), 'Rs 12.5 Cr');
  assert.equal(fmtCr(null), '–');
  assert.equal(fmtLakhOfCr(0.0015), '≈ Rs 0.15 L');
  assert.equal(fmtLakhOfCr(1), '≈ Rs 100 L');
  assert.equal(fmtValue(0.255, 'Rs Cr'), 'Rs 0.255 Cr');
  assert.equal(fmtValue(2_000_000, 'Rs'), 'Rs 20,00,000', 'a rupee column is not labelled crore');
  assert.equal(fmtValue(null, 'Rs'), '–');
  assert.equal(fmtCell(0.0015, 'Rs Cr'), '0.0015');
  assert.equal(fmtCell(1234567.891, null), '12,34,567.891');
  assert.equal(fmtCell('OZ26826-003', null), 'OZ26826-003');
  assert.equal(fmtCell(null, null), '');
});

test('cells: xlsx and n8n values kept as-is (numbers, dates as shown, codes with a leading zero stay text)', () => {
  assert.equal(xlsxCell({ t: 'n', v: 0.0015, w: '0.0015' }), 0.0015);
  assert.equal(xlsxCell({ t: 'd', v: new Date('2026-12-09T00:00:00Z'), w: '09-Dec-2026' }), '09-Dec-2026');
  assert.equal(xlsxCell({ t: 's', v: '  OZ26826-003 ' }), 'OZ26826-003');
  assert.equal(xlsxCell({ t: 'e', v: 7, w: '#DIV/0!' }), '#DIV/0!');
  assert.equal(xlsxCell({ t: 'z' }), null);
  assert.equal(xlsxCell(undefined), null);
  assert.equal(cellOf('1,234.5'), 1234.5);
  assert.equal(cellOf('12,34,567'), 1234567);
  assert.equal(cellOf('00123'), '00123');
  assert.equal(cellOf('0.0015'), 0.0015);
  assert.equal(cellOf('  '), null);
  assert.equal(cellOf(42), 42);
  assert.equal(cellOf('OZ26826-003'), 'OZ26826-003');
  // Text kept as written (inner spaces / zeros untouched); only NUL characters (the DB cannot store them) dropped.
  assert.equal(cellOf('PO-0000123'), 'PO-0000123');
  assert.equal(xlsxCell({ t: 's', v: 'MS  ANGLE\n75x75x6' }), 'MS  ANGLE\n75x75x6');
  assert.equal(xlsxCell({ t: 's', v: `A${String.fromCharCode(0)}B` }), 'AB');
});

test('PO mapping: one app order = mapped (PO no. or alias); none = not ours; several = never guessed', () => {
  const orders = [
    { id: 9, poNumber: 'OZ26826-003' },
    { id: 26, poNumber: 'N926Y-00023' },
    { id: 29, poNumber: 'OZ26D08-001' },
    { id: 40, poNumber: 'PF25Y-00267' },
  ];
  const aliases = [
    { aliasKey: 'LCC42008150', alias: 'LCC 42008150', orderId: 26 }, // a saved order ref
    { aliasKey: 'PF25Y00267', alias: 'PF25Y-00267', orderId: 41 }, // alias of another order for the same PO no.
  ];
  const idx = buildPoIndex(orders, aliases);
  assert.deepEqual(mapPo('OZ26826-003', idx), { key: 'OZ26826003', orderId: 9, state: 'MAPPED', basis: 'Ceebuild order – same PO no.' });
  assert.equal(mapPo('PO NO-N926Y-00023', idx).orderId, 26, 'label dropped (poNoKey)');
  assert.equal(mapPo('oz26d08 001', idx).orderId, 29, 'case / symbols ignored');
  const al = mapPo('LCC 42008150', idx);
  assert.equal(al.orderId, 26);
  assert.equal(al.basis, 'Ceebuild order – order ref alias');
  const amb = mapPo('PF25Y-00267', idx);
  assert.equal(amb.state, 'AMBIGUOUS');
  assert.equal(amb.orderId, null);
  assert.match(amb.basis!, /2 app orders fit \(#40, #41\), not guessed/);
  const none = mapPo('LPIL/PO/2026/0042', idx);
  assert.equal(none.state, 'NONE');
  assert.equal(none.orderId, null);
  assert.equal(none.basis, MAP_NONE);
  assert.deepEqual(mapPo('  ', idx), { key: null, orderId: null, state: 'BLANK', basis: null });
  // Distinct POs over many rows (same PO in several tabs counted once).
  const s = mapStats([{ vrno: 'OZ26826-003' }, { vrno: 'OZ26826-003' }, { vrno: 'N926Y-00023' }, { vrno: 'PF25Y-00267' }, { vrno: 'X-1' }, { vrno: null }], idx);
  assert.deepEqual([s.pos, s.mapped, s.ambiguous, s.none], [4, 2, 1, 1]);
  assert.equal(s.mappedPos.get('OZ26826-003'), 9);
});

test('snapshots: the same file is never loaded twice; dates from the box or the About tab', () => {
  const existing = [
    { id: 1, fileHash: 'aaa', snapshotDate: '2026-12-09', loadedAt: '2026-12-11T10:00:00Z', loadedBy: 'system:maint#106' },
    { id: 2, fileHash: null, snapshotDate: '2026-12-16', loadedAt: '2026-12-16T10:00:00Z', loadedBy: 'n8n (automatic)' },
  ];
  assert.equal(duplicateSnapshot('aaa', existing)?.id, 1);
  assert.equal(duplicateSnapshot('bbb', existing), null);
  assert.equal(duplicateSnapshot(null, existing), null, 'n8n snapshots have no file hash');
  assert.equal(normDate('2026-12-09'), '2026-12-09');
  assert.equal(normDate('09-12-2026'), '2026-12-09');
  assert.equal(normDate('09-Dec-2026'), '2026-12-09');
  assert.equal(normDate('31-02-2026'), null);
  assert.equal(normDate('soon'), null);
  assert.equal(normDate(20261209), null);
  assert.equal(snapshotDateFromAbout(['PROJECT PURCHASE EXECUTION TRACKING', 'Report date 01-04-2025 onwards', 'Snapshot: 09-Dec-2026']), '2026-12-09');
  assert.equal(snapshotDateFromAbout(['Exported 9 December 2026 from Power BI']), '2026-12-09');
  assert.equal(snapshotDateFromAbout(['From 01-04-2025', 'To 31-03-2026']), null, 'two dates, none named – ask');
  assert.equal(snapshotDateFromAbout(['Data of 09-12-2026']), '2026-12-09', 'the only date');
});

test('"may be cut at 998 rows" warning', () => {
  assert.match(cutWarning(PO_DETAIL_LIMIT)!, /998 rows: may be cut at Power BI's load limit/);
  assert.equal(cutWarning(500), null);
  assert.match(cutWarning(500, ['ONE PAGER - PO Detail has 998 rows: may be cut at Power BI\'s load limit'])!, /may be cut/);
  assert.equal(cutWarning(null), null);
});

test('raw tabs: Summaries & Lists keep their block titles; About lines', () => {
  const rows: Cell[][] = [['PO count by status'], ['STATUS', 'COUNT'], ['Open', 12], [], ['Top parties'], ['ACC_NAME', 'VALUE'], ['Ceebuild Company', 0.5], ['Solo note', null]];
  const plan = planTab('Summaries & Lists', rows, 1);
  assert.equal(plan.spec.key, 'summaries');
  assert.deepEqual(
    plan.records.map((r) => [r.rowNo, r.block, !!r.title]),
    [
      [1, 'PO count by status', true],
      [2, 'PO count by status', false],
      [3, 'PO count by status', false],
      [5, 'Top parties', true],
      [6, 'Top parties', false],
      [7, 'Top parties', false],
      [8, 'Top parties', false], // one text cell but not after an empty row = a row of the block
    ],
  );
  assert.deepEqual(plan.records[1].data, { A: 'STATUS', B: 'COUNT' });
  // A later n8n batch continues the open block.
  const more = splitBlocks([{ rowNo: 9, cells: ['Other vendor'] }], { block: 'Top parties', continued: true });
  assert.deepEqual(more.map((r) => [r.block, r.title]), [['Top parties', false]]);
  const about = planTab('About', [['ONE PAGER - PO Detail has 998 rows: may be cut at Power BI\'s load limit'], ['Regular update not set up']]);
  assert.deepEqual(rowLines(about.records), ["ONE PAGER - PO Detail has 998 rows: may be cut at Power BI's load limit", 'Regular update not set up']);
});

test('tabs: sheet names to inner tabs; unknown sheets kept; page order', () => {
  assert.equal(tabSpecFor('HOME - PO Pending DI').key, 'pending-di');
  assert.equal(tabSpecFor('UN APP MC (Planning)').label, 'Unapproved MC');
  assert.equal(tabSpecFor('bal di ag ic').key, 'bal-di');
  assert.equal(tabSpecFor('po-detail').key, 'po-detail', 'n8n may post the key');
  assert.deepEqual(tabSpecFor('New Sheet 2026'), { key: 'x-new-sheet-2026', label: 'New Sheet 2026', sheet: 'New Sheet 2026' });
  assert.deepEqual(tabsInOrder({ about: 1, 'x-new': 2, 'po-detail': 3, summaries: 4 }).map(([k]) => k), ['po-detail', 'summaries', 'about', 'x-new']);
  const cols = planTab('ONE PAGER - PO Detail', [PO_DETAIL_HEAD]).cols;
  assert.deepEqual(tileValueCols(cols, 4).map((c) => c.name), ['_ORDER VALUE', 'BAL GRN VALUE', 'BAL_STK_VAL', 'Investment in Pipeline']);
});

test('maintenance file slot takes the downloaded sheet name', () => {
  assert.equal(LASER_PURCHASE_FILE, 'Project Purchase Execution Tracking – Power BI Data.xlsx');
  assert.equal(matchMaintFile('Project Purchase Execution Tracking - Power BI Data (1).xlsx', [LASER_PURCHASE_FILE]), LASER_PURCHASE_FILE);
});

/** Links a stored login role sees in its left panel (as HubShell builds it). */
function railHrefs(role: string): string[] {
  const roles = hubRolesOf(role);
  const real = roles[0];
  const out: string[] = [];
  const visit = (l: NavLeaf) => {
    if (l.href && !l.head) out.push(l.href);
    for (const t of l.tabs ?? []) visit(t);
  };
  for (const sec of railLayout(screensOfRoles(roles), (x) => screenHrefFor(roles, x), SUB_NAV, { admin: real === 'admin' || real === 'management', adminOnly: real === 'admin', roles, main: mainScreensFor(roles) }))
    for (const e of sec.entries) for (const n of e.nodes) for (const k of n.kids ?? [n as NavLeaf]) visit(k);
  return out;
}

test('menu: Sales › Project purchase history (Laser) – Admin / Management only', () => {
  const item = SUB_NAV.enquiry!.find((n) => n.href === LASER_PURCHASE_HREF) as NavLeaf | undefined;
  assert.ok(item, 'listed under the Sales head');
  assert.deepEqual(item!.roleOnly, ['admin', 'management']);
  for (const a of ['project purchase review', 'historical purchase', 'power bi purchase']) assert.ok(item!.aka!.some((x) => x.toLowerCase() === a), a);
  for (const role of ['Admin', 'Management']) {
    assert.ok(railHrefs(role).includes(LASER_PURCHASE_HREF), `${role} sees it`);
    assert.ok(hrefOpensFor(role, LASER_PURCHASE_HREF, []), `${role} opens it`);
  }
  for (const role of ['User', 'Viewer', 'Execution', 'Production', 'QC', 'Purchase', 'Accounts']) {
    assert.ok(!railHrefs(role).includes(LASER_PURCHASE_HREF), `${role} does not see it`);
    assert.ok(!hrefOpensFor(role, LASER_PURCHASE_HREF, []), `${role} cannot open it`);
  }
  // The page itself needs management.open (proxy + pageRequires): Office is sent home even though it has the Sales menu.
  assert.equal(pathCapability(LASER_PURCHASE_HREF), 'management.open');
  assert.ok(!can('User', 'management.open') && can('Admin', 'management.open') && can('Management', 'management.open'));
  assert.ok(!pageInRoleMenu('Accounts', LASER_PURCHASE_HREF));
  // Page search: found by the old / other names, only for logins that can open it.
  const hits = (role: string, q: string) => searchMenu(q, SCREENS).filter((p) => hrefOpensFor(role, p.href, [])).map((p) => p.href);
  assert.ok(hits('Admin', 'historical purchase').includes(LASER_PURCHASE_HREF));
  assert.ok(hits('Management', 'power bi purchase').includes(LASER_PURCHASE_HREF));
  assert.ok(!hits('User', 'historical purchase').includes(LASER_PURCHASE_HREF));
});

test('rule book 245 and the tile inventory', () => {
  const r = RULES.find(([n]) => n === 245);
  assert.ok(r, 'rule 245 in the rule book');
  assert.match(r![1], /Project purchase history \(Laser Power BI\)/);
  assert.match(r![1], /Rule 63/);
  const tiles = TILE_INVENTORY.filter((t) => t.page === LASER_PURCHASE_HREF);
  assert.ok(tiles.length >= 3);
  assert.ok(tiles.every((t) => t.drill === 'filter'));
});
