import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { positionByIndent, purchasePosition, type PosBomLine, type PosIndentLine, type PosReceived } from '../src/lib/purchase/position';
import { indentMapping } from '../src/lib/purchase/section';
import { indentRegisterHref, parseRegisterFilter } from '../src/lib/rm/indentRegisterFilter';

// Rule 240 (Puja 11-12-2026): "is anything related to client on the purchase dashboard?" → "yes, indent no only" –
// every Purchase screen names the client side only by the indent no.

const CLIENT_KEYS = ['orderId', 'poNumber', 'client', 'party', 'partyName', 'docket', 'project', 'state'];
const noClientKeys = (row: object, what: string) => {
  for (const k of CLIENT_KEYS) assert.ok(!(k in row), `${what} carries client field "${k}"`);
};

const line = (o: Partial<PosIndentLine>): PosIndentLine => ({ orderId: 1, poNumber: 'PF25Y-00267', indentNo: 'IND-1-1', indentStatus: 'ISSUED', sectionKey: 'ISA50X50X6', sectionLabel: 'ISA 50x50x6', wtKg: 0, orderedKg: 0, poRef: null, ...o });
const rec = (o: Partial<PosReceived>): PosReceived => ({ orderId: 1, poNumber: 'PF25Y-00267', sectionKey: 'ISA50X50X6', sectionLabel: 'ISA 50x50x6', kg: 0, indentNo: null, ...o });
const bom = (o: Partial<PosBomLine>): PosBomLine => ({ orderId: 9, poNumber: 'OZ26D08-001', sectionKey: 'FL50X6', sectionLabel: 'Flat 50x6', kg: 0, note: null, ...o });

const sumRows = (rows: { requiredKg: number; orderedKg: number; receivedKg: number; toOrderKg: number; notIndentedKg: number; legacyKg: number }[]) => ({
  requiredKg: rows.reduce((t, r) => t + r.requiredKg, 0),
  orderedKg: rows.reduce((t, r) => t + r.orderedKg, 0),
  receivedKg: rows.reduce((t, r) => t + r.receivedKg, 0),
  toOrderKg: rows.reduce((t, r) => t + r.toOrderKg, 0),
  notIndentedKg: rows.reduce((t, r) => t + r.notIndentedKg, 0),
  legacyKg: rows.reduce((t, r) => t + r.legacyKg, 0),
});

const FIXTURE = {
  lines: [
    // Order 1, one section on two issued indents (primary + supplementary).
    line({ indentNo: 'IND-1-1', wtKg: 1000, orderedKg: 1000, poRef: 'R-PO-138' }),
    line({ indentNo: 'IND-1-2', wtKg: 600, orderedKg: 0 }),
    line({ indentNo: 'IND-1-1', sectionKey: 'FL50X6', sectionLabel: 'Flat 50x6', wtKg: 400, orderedKg: 0 }),
    // Order 2, one indent; received beyond its orders.
    line({ orderId: 2, poNumber: 'OZ26826-003', indentNo: 'IND-2-1', wtKg: 900, orderedKg: 300, poRef: 'local – Pandeyji' }),
    // Order 3: legacy record only.
    line({ orderId: 3, poNumber: 'LPIL/OLD/1', indentNo: 'LG-3-7', indentStatus: 'LEGACY', wtKg: 250 }),
  ],
  received: [
    rec({ indentNo: 'IND-1-1', kg: 700 }),
    rec({ kg: 200 }), // no indent known → order 1's indents of the section
    rec({ orderId: 2, poNumber: 'OZ26826-003', indentNo: 'IND-2-1', kg: 500 }),
    rec({ orderId: 7, poNumber: 'ADV-33SETS', sectionKey: 'FL50X6', sectionLabel: 'Flat 50x6', kg: 120, indentNo: 'IND-7-1' }), // receipt on a draft indent
  ],
  bom: [
    bom({ kg: 800, note: 'BOM on hold' }),
    bom({ orderId: 10, poNumber: 'UPCL/22', kg: 300, note: 'BOM on hold' }),
    bom({ orderId: 11, poNumber: 'KESCO/9', sectionKey: 'ISA50X50X6', sectionLabel: 'ISA 50x50x6', kg: 500, note: null }),
    bom({ orderId: 7, poNumber: 'ADV-33SETS', kg: 1000, note: 'Draft indent – not issued' }),
  ],
};

test('by indent: totals = the order × section purchase position (list total = tile)', () => {
  const base = purchasePosition(FIXTURE.lines, FIXTURE.bom, FIXTURE.received);
  const p = positionByIndent(FIXTURE.lines, FIXTURE.bom, FIXTURE.received);
  assert.deepEqual(p.totals, base.totals);
  const s = sumRows(p.rows);
  for (const k of Object.keys(s) as (keyof typeof s)[]) assert.equal(s[k], (base.totals as unknown as Record<string, number>)[k], k);
  // Section roll-up unchanged, counts indents (not orders).
  assert.deepEqual(p.sections.map((x) => [x.sectionKey, x.toOrderKg, x.requiredKg]), base.sections.map((x) => [x.sectionKey, x.toOrderKg, x.requiredKg]));
  assert.equal(p.sections.find((x) => x.sectionKey === 'ISA50X50X6')!.indents, 3); // IND-1-1, IND-1-2, IND-2-1
});

test('by indent: an order with two indents of a section = one row per indent, to order split over them', () => {
  const p = positionByIndent(FIXTURE.lines, FIXTURE.bom, FIXTURE.received);
  const row = (ind: string | null, sec = 'ISA50X50X6') => p.rows.filter((r) => r.indentNo === ind && r.sectionKey === sec);
  const a = row('IND-1-1')[0];
  const b = row('IND-1-2')[0];
  assert.equal(a.requiredKg, 1000);
  assert.equal(b.requiredKg, 600);
  assert.deepEqual(a.poRefs, ['R-PO-138']);
  // Received: 700 against IND-1-1 + 200 unknown → IND-1-1 up to its required (300 room), nothing left for IND-1-2.
  assert.equal(a.receivedKg + b.receivedKg, 900);
  // Order 1 ISA: required 1600 − max(ordered 1000, received 900) = 600, all on IND-1-2 (IND-1-1 fully ordered).
  assert.equal(a.toOrderKg, 0);
  assert.equal(b.toOrderKg, 600);
  // Order 2: 900 − max(300, 500) = 400 – its own row.
  assert.equal(row('IND-2-1')[0].toOrderKg, 400);
  // Legacy indent: record only, never to order.
  const lg = row('LG-3-7')[0];
  assert.equal(lg.legacyKg, 250);
  assert.equal(lg.toOrderKg, 0);
  assert.equal(lg.indentStatus, 'LEGACY');
});

test('by indent: BOM with no issued indent = one row per section + note, no client named', () => {
  const p = positionByIndent(FIXTURE.lines, FIXTURE.bom, FIXTURE.received);
  const ni = p.rows.filter((r) => r.indentNo === null);
  // FL50X6: two orders "BOM on hold" (one row), order 7 "Draft indent – not issued" (+ its draft-indent receipt); ISA: confirmed BOM.
  assert.deepEqual(
    ni.map((r) => [r.sectionKey, r.notIndentedNote, r.notIndentedKg, r.receivedKg]).sort(),
    [['FL50X6', 'BOM on hold', 1100, 0], ['FL50X6', 'Draft indent – not issued', 1000, 120], ['ISA50X50X6', null, 500, 0]].sort(),
  );
  const text = JSON.stringify(p.rows);
  for (const po of ['PF25Y-00267', 'OZ26826-003', 'LPIL/OLD/1', 'ADV-33SETS', 'UPCL/22', 'KESCO/9', 'OZ26D08-001']) assert.ok(!text.includes(po), `client PO ${po} in the rows`);
  for (const r of p.rows) noClientKeys(r, 'position row');
});

test('by indent: received beyond the orders and several indents still add up (fractions)', () => {
  const lines = [
    line({ indentNo: 'IND-5-1', orderId: 5, wtKg: 333.3, orderedKg: 0 }),
    line({ indentNo: 'IND-5-2', orderId: 5, wtKg: 666.7, orderedKg: 100.25 }),
    line({ indentNo: 'IND-5-10', orderId: 5, wtKg: 10.5, orderedKg: 10.5 }),
  ];
  const received = [rec({ orderId: 5, indentNo: 'IND-5-1', kg: 500.4 }), rec({ orderId: 5, kg: 40.1 })];
  const base = purchasePosition(lines, [], received);
  const p = positionByIndent(lines, [], received);
  assert.deepEqual(p.totals, base.totals);
  assert.ok(Math.abs(p.rows.reduce((t, r) => t + r.toOrderKg, 0) - base.totals.toOrderKg) <= 1);
  assert.ok(Math.abs(p.rows.reduce((t, r) => t + r.receivedKg, 0) - base.totals.receivedKg) <= 1);
  assert.ok(p.rows.every((r) => r.toOrderKg >= 0 && r.toOrderKg <= r.requiredKg));
});

test('Purchase by indent (was indent ↔ client order): per indent, bought-out without indent one row', () => {
  const m = indentMapping([
    { src: 'RM', indentNo: 'IND-4-1', kg: 1000, orderedQty: 800, receivedQty: 200, value: 39840, status: 'ORDERED' },
    { src: 'RM', indentNo: 'IND-4-1', kg: 500, orderedQty: 0, receivedQty: 0, value: null, status: 'TO_ORDER' },
    { src: 'RM', indentNo: 'IND-4-2', kg: 300, orderedQty: 0, receivedQty: 0, value: null, status: 'QUOTE_AWAITED' },
    { src: 'BO', indentNo: null, kg: 12, orderedQty: 500, receivedQty: 500, value: 10000, status: 'RECEIVED' },
  ]);
  assert.deepEqual(m.map((r) => [r.indentNo, r.lines, r.kg, r.orderedKg, r.receivedKg, r.value, r.toOrder]), [
    ['IND-4-1', 2, 1500, 800, 200, 39840, 1],
    ['IND-4-2', 1, 300, 0, 0, 0, 1],
    [null, 1, 12, 0, 0, 10000, 0],
  ]);
  for (const r of m) noClientKeys(r, 'indent mapping row');
});

test('an indent no. opens the RM indent register filtered to it', () => {
  assert.equal(indentRegisterHref('IND-4-1'), '/planning/indent?rind=IND-4-1');
  assert.deepEqual(parseRegisterFilter(indentRegisterHref(['IND-4-1', 'IND-4-2']).split('?')[1]).ind, ['IND-4-1', 'IND-4-2']);
});

// ---------------------------------------------------------------- static: the Purchase screens render no client field

const src = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
const PURCHASE_UI = [
  'src/app/(ops)/purchase/home/page.tsx',
  'src/app/(ops)/purchase/page.tsx',
  'src/modules/orderExec/ui/PurchasePosition.tsx',
  'src/modules/purchase/ui/PurchaseSection.tsx',
  'src/modules/rm/ui/IndentLineTable.tsx',
  'src/modules/purchaseExtras/ui/PurchaseExtras.tsx',
  'src/modules/purchaseExtras/ui/PurchaseMis.tsx',
  'src/app/(ops)/purchase/mail-po/page.tsx',
  'src/app/(ops)/purchase/rolling/page.tsx',
];
const FORBIDDEN: [RegExp, string][] = [
  [/\bpoNumber\b/, 'client PO no. (poNumber)'],
  [/\/orders\//, 'link to the order page'],
  [/\.client\b|\bclientLabel\b|\bendClient\b/, 'client name'],
  [/\bpartyName\b|\bdocket\b/, 'party / docket'],
  [/'Client order|Order \(client PO\)|'Order PO'|'Mapped to order'/, 'client-order column'],
];

test('Purchase screens render no client PO no. / client / party / docket / order link', () => {
  for (const f of PURCHASE_UI) {
    const s = src(f);
    for (const [re, what] of FORBIDDEN) assert.ok(!re.test(s), `${f}: ${what} (${s.match(re)?.[0]})`);
  }
});

test('Purchase row builders carry no client field', () => {
  const body = (file: string, iface: string) => {
    const s = src(file);
    const m = s.match(new RegExp(`export interface ${iface}\\b[^{]*\\{([\\s\\S]*?)\\n\\}`));
    assert.ok(m, `${iface} in ${file}`);
    return m![1];
  };
  const cases: [string, string][] = [
    ['src/lib/purchase/position.ts', 'PosIndentRow'],
    ['src/lib/purchase/section.ts', 'IndentMapRow'],
    ['src/modules/stores/server/inward.ts', 'InwardPendingRow'],
    ['src/modules/rm/server/indentLineStatus.ts', 'IndentLineRow'],
    ['src/modules/purchaseExtras/server/extras.ts', 'DeliveryRow'],
    ['src/lib/purchase/monthlyMis.ts', 'MisGrnLot'],
    ['src/lib/purchase/monthlyMis.ts', 'MisPoLine'],
    ['src/modules/purchase/server/rolling.ts', 'RollingIndentView'],
  ];
  for (const [file, iface] of cases) {
    const b = body(file, iface);
    for (const k of ['orderId', 'poNumber', 'client', 'partyName', 'docket']) assert.ok(!new RegExp(`^\\s*${k}\\??:`, 'm').test(b), `${iface}.${k}`);
  }
  // Mail PO list and the Purchase home inward rows: no order id / client PO no. in what they return.
  const mail = src('src/modules/purchase/server/mailPo.ts');
  const list = mail.slice(mail.indexOf('export async function listMailPoLines'));
  assert.ok(!/poNumber|orderId/.test(list.slice(0, list.indexOf('\n}\n'))), 'listMailPoLines');
  // Rolling screen shows indents; the per-order view (production forecast) no longer carries the client PO no.
  assert.ok(!/poNumber/.test(src('src/modules/purchase/server/rolling.ts')), 'rolling.ts poNumber');
});
