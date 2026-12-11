import { test } from 'node:test';
import assert from 'node:assert/strict';
import { factoryLogRow, factoryOrderHref, factoryOrderLabel, factoryOrderView, maskOrderRefs, ORDER_PARTY_FIELDS, parseWorksOrderNo, worksOrderNo, type FactoryOrderInput } from '../src/lib/orders/worksOrder';
import { canOpenOrderTab, FACTORY_HIDDEN_ORDER_TABS, FACTORY_PARTY_ORDER_TABS, isFactoryLogin } from '../src/lib/auth/permissions';

// Rule 241 (Puja 11-12-2026): "The factory view will not show anything related to the party except at the inspection
// stage." The factory names an order by its works order no. WO-<orders.id>; the party stays on inspection / dispatch.

const PARTY = ['OZ26D08-001', 'Laser Power & Infra Limited', 'Badarpur', 'CEE-000540', 'Assam', 'APDCL'];
// OZ26D08-001 (Assam Badarpur DTR fencing) = order 29.
const order29 = { id: 29, poNumber: 'OZ26D08-001', client: 'Laser Power & Infra Limited', project: 'Badarpur', docketNo: 'CEE-000540', state: 'Assam', utility: 'APDCL' };

test('works order no. = WO-<orders.id>', () => {
  assert.equal(worksOrderNo(29), 'WO-29');
  assert.equal(worksOrderNo('29'), 'WO-29');
  assert.equal(worksOrderNo(1), 'WO-1');
  for (const bad of [null, undefined, 0, -3, 1.5, 'abc', '']) assert.equal(worksOrderNo(bad as number | string | null | undefined), '–');
});

test('typing a works order no. finds the order id (search)', () => {
  for (const q of ['WO-29', 'wo-29', 'WO29', 'wo 29', ' WO - 29 ', 'W.O. 29', 'WO/0029', 'WO #29', 'WO NO. 29', 'wo:29']) assert.equal(parseWorksOrderNo(q), 29, q);
  for (const q of ['OZ26D08-001', '29', 'WO-', 'WO', 'WOOD-29', 'WO-29-1', 'J-29-1', 'NC26Y-00008', '', null, undefined]) assert.equal(parseWorksOrderNo(q), null, String(q));
  // Round trip.
  for (const id of [1, 29, 540, 123456]) assert.equal(parseWorksOrderNo(worksOrderNo(id)), id);
});

test('factory label never carries the party / PO / project / docket, whatever the row holds', () => {
  const row: FactoryOrderInput & Record<string, unknown> = { ...order29 };
  const label = factoryOrderLabel(row);
  assert.equal(label, 'WO-29');
  for (const p of PARTY) assert.ok(!label.includes(p), p);
  assert.equal(factoryOrderLabel({ orderId: 29 }), 'WO-29');
  assert.equal(factoryOrderLabel(null), '–');
  // A rework order names its parent by works order no.
  const rework: FactoryOrderInput & Record<string, unknown> = { id: 31, orderType: 'REWORK', parentOrderId: 29, poNumber: 'OZ26D08-001-RW1', client: 'Laser Power & Infra Limited' };
  assert.equal(factoryOrderLabel(rework), 'WO-31 · rework of WO-29');
});

test('factory-side page of an order = Production plan › BOM & drawings filtered to it', () => {
  assert.equal(factoryOrderHref(29), '/factory/production-plan?tab=bom&order=29');
  assert.equal(factoryOrderHref(null), '/factory/production-plan?tab=bom');
});

test('order record for a Factory / QC login: PO = WO no., every party field blank', () => {
  const full = {
    ...order29,
    endClient: 'APDCL',
    scheme: 'RDSS',
    deliveryAddress: 'Badarpur, Karimganj, Assam',
    remarks: 'Laser – Badarpur 33 sets',
    parentPo: null as string | null,
    parentOrderId: null as number | null,
    replacedByPo: 'OZ26D08-002' as string | null,
    poCopy: { fileName: 'OZ26D08-001.pdf', attachedOn: '2026-12-08' } as { fileName: string; attachedOn: string } | null,
    supplyHistory: null,
    status: 'In production',
    deliveryDue: '2026-12-31',
    reworks: [{ orderId: 31, poNumber: 'OZ26D08-001-RW1' }],
  };
  const v = factoryOrderView(full);
  assert.equal(v.poNumber, 'WO-29');
  for (const k of ORDER_PARTY_FIELDS) if (k !== 'replacedByPo' && k !== 'parentPo') assert.equal((v as Record<string, unknown>)[k], null, k);
  assert.equal(v.replacedByPo, 'another order');
  assert.deepEqual(v.reworks, [{ orderId: 31, poNumber: 'WO-31' }]);
  // Status / dates stay.
  assert.equal(v.status, 'In production');
  assert.equal(v.deliveryDue, '2026-12-31');
  const json = JSON.stringify(v);
  for (const p of [...PARTY, 'RDSS', 'Karimganj', 'OZ26D08-002']) assert.ok(!json.includes(p), p);
  // The input is not changed.
  assert.equal(full.poNumber, 'OZ26D08-001');
  // A rework order's parent PO becomes the parent's works order no.
  assert.equal(factoryOrderView({ id: 31, poNumber: 'X-RW', parentPo: 'OZ26D08-001', parentOrderId: 29 }).parentPo, 'WO-29');
});

test('stored text: the PO no. / client / project of the order replaced by its works order no.', () => {
  assert.equal(maskOrderRefs('1870 × 2 [OZ26D08-001 SC-1] → Punch', { poNumber: 'OZ26D08-001' }, 29), '1870 × 2 [WO-29 SC-1] → Punch');
  assert.equal(maskOrderRefs('proposed for oz26d08-001', { poNumber: 'OZ26D08-001' }, 29), 'proposed for WO-29');
  // PO + client together collapse to one works order no.
  assert.equal(maskOrderRefs('OZ26D08-001 · Laser Power & Infra Limited', order29, 29), 'WO-29');
  // Marks / short refs are never rewritten.
  assert.equal(maskOrderRefs('A1 · SC-1', { poNumber: 'A1' }, 29), 'A1 · SC-1');
  assert.equal(maskOrderRefs(null, order29, 29), '');
  // Text of another order stays for that order's own masking.
  assert.equal(maskOrderRefs('N926Y-00023 A2', { poNumber: 'OZ26D08-001' }, 29), 'N926Y-00023 A2');
});

test('entry-log row on a factory screen: order = WO no., PO masked in "mapped to"', () => {
  const r = factoryLogRow({ id: 'RC-1', orderId: 29, order: 'OZ26D08-001', mappedTo: 'OZ26D08-001 · indent IND-29-1 (6000 mm)' });
  assert.equal(r.order, 'WO-29');
  assert.equal(r.mappedTo, 'WO-29 · indent IND-29-1 (6000 mm)');
  const free = { id: 'RC-2', orderId: null, order: null, mappedTo: null };
  assert.deepEqual(factoryLogRow(free), free);
});

test('Factory / QC login: works order view; office / Admin / Management (also combined) as before', () => {
  for (const r of ['Production', 'QC', 'Production+QC', ' Production ']) assert.equal(isFactoryLogin(r), true, r);
  for (const r of ['Admin', 'Management', 'User', 'Viewer', 'Execution', 'Purchase', 'Accounts', 'Production+Admin', 'QC+Execution', 'Production+Costing', '', null, undefined]) assert.equal(isFactoryLogin(r), false, String(r));
});

test('order page tabs for a Factory / QC login: no mails / folders / PO; Client inspection and Dispatch stay', () => {
  for (const role of ['Production', 'QC']) {
    for (const t of ['mails', 'repository', 'drive', 'po', 'quotation', 'billing']) assert.equal(canOpenOrderTab(role, t), false, `${role} ${t}`);
    for (const t of ['bom', 'mapping', 'production', 'indent', 'qa', ...FACTORY_PARTY_ORDER_TABS]) assert.equal(canOpenOrderTab(role, t), true, `${role} ${t}`);
  }
  // Inspection stage / dispatch tabs are never hidden.
  for (const t of FACTORY_PARTY_ORDER_TABS) assert.ok(!FACTORY_HIDDEN_ORDER_TABS.includes(t), t);
  // Office / Admin see their tabs as before.
  for (const t of ['mails', 'repository', 'drive', 'po']) assert.equal(canOpenOrderTab('Admin', t), true, t);
  assert.equal(canOpenOrderTab('Execution', 'mails'), true);
});
