import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CAPABILITIES,
  can,
  canEditRegister,
  canSeeNav,
  canViewOrderTab,
  canViewRegister,
  isMoneyKey,
  machineFieldsFor,
  pathCapability,
  redactMoney,
  rolesWith,
  type Capability,
  homeForRole,
  pageInRoleView,
} from '../src/lib/auth/permissions';
import { ROLES } from '../src/lib/auth/session';

test('Production role exists', () => {
  assert.ok((ROLES as readonly string[]).includes('Production'));
});

test('Production: full access to the shop-floor records', () => {
  const full: Capability[] = [
    'stock.edit',
    'receipt.edit',
    'production.edit',
    'stage.edit',
    'galv.edit',
    'inspectionCall.raise',
    'inspection.edit',
    'machines.status',
  ];
  for (const cap of full) assert.ok(can('Production', cap), cap);
  for (const cap of full) assert.ok(rolesWith(cap).includes('Production'), cap);
});

test('Production: view only (no edits) on orders, drawings, sections, indent, DI, settings, control tower', () => {
  const views: Capability[] = ['orders.view', 'bom.view', 'drawings.view', 'sections.view', 'indent.view', 'registers.view', 'settings.view', 'overview.view', 'machines.view'];
  for (const cap of views) assert.ok(can('Production', cap), cap);
  const edits: Capability[] = ['orders.edit', 'bom.edit', 'drawings.edit', 'sections.edit', 'indent.edit', 'di.edit', 'settings.edit', 'machines.edit', 'po.edit'];
  for (const cap of edits) assert.ok(!can('Production', cap), cap);
});

test('Production: no access to quotation, costing, billing, money, audit log, users', () => {
  const none: Capability[] = ['dockets.view', 'dockets.edit', 'costing.view', 'costing.edit', 'billing.view', 'billing.edit', 'money.view', 'po.view', 'logs.view', 'users.manage'];
  for (const cap of none) assert.ok(!can('Production', cap), cap);
});

test('Admin-only approvals Production can only request', () => {
  for (const cap of ['orders.cancel', 'sections.substitute', 'reservedBars.use', 'machines.edit', 'users.manage', 'settings.edit'] as Capability[]) {
    assert.deepEqual(rolesWith(cap), ['Admin'], cap);
    assert.ok(!can('Production', cap) && !can('User', cap), cap);
  }
  assert.ok(!can('Production', 'lot.decide'));
  assert.ok(can('User', 'lot.decide'));
});

const ADMIN_PANEL_CAPS: string[] = ['admin.view', 'people.view', 'people.edit', 'usage.view', 'assets.view', 'assets.edit', 'capex.view'];

test('existing roles keep their access', () => {
  for (const cap of Object.keys(CAPABILITIES) as Capability[]) assert.ok(can('Admin', cap), `Admin ${cap}`);
  for (const cap of Object.keys(CAPABILITIES) as Capability[]) {
    if (cap === 'people.view' || cap === 'people.maintain') {
      // Employee master (r3 WP3, design ref 7B): Satya (Production) maintains it, Puja approves; never guests / viewers.
      assert.ok(can('Production', cap) && can('User', cap) && !can('Viewer', cap) && !can('Guest', cap), cap);
    } else if (ADMIN_PANEL_CAPS.includes(cap)) {
      // Admin panel (02-12-2026): signed-in office roles only, never guests; rules in tests/adminPanel.test.ts.
      assert.ok(!can('Guest', cap) && !can('Production', cap), cap);
    } else if (cap === 'costing.view' || cap === 'costing.edit') {
      // Puja 07-12-2026: cost calculation only Admin / Management and logins with Costing access (Tanmay, Arpan).
      assert.ok(can('Costing', cap) && can('User+Costing', cap) && !can('User', cap) && !can('Viewer', cap) && !can('Guest', cap), cap);
    } else if (cap === 'payroll.view') {
      // Puja 24-12-2026 (rule 307): salary & wages only Admin / Management and Accounts; rules in tests/payroll.test.ts.
      assert.ok(can('Accounts', cap) && can('Management', cap) && !can('User', cap) && !can('Production', cap) && !can('Viewer', cap) && !can('Guest', cap), cap);
    } else if (cap === 'vendors.view') {
      // Vendor master (contacts, GSTIN) for signed-in users only (Puja 01-12-2026); Production read-only.
      assert.ok(can('User', cap) && can('Viewer', cap) && can('Production', cap) && !can('Guest', cap), cap);
    } else if (cap.endsWith('.view')) {
      assert.ok(can('User', cap), `User ${cap}`);
      assert.ok(can('Viewer', cap), `Viewer ${cap}`);
      assert.ok(can('Guest', cap) && can(null, cap), `Guest ${cap}`); // viewing is public
    } else if (cap === 'drawings.file') {
      // Drawing files open inside the app for signed-in users only (MD review 28-11), Viewer included.
      assert.ok(can('Viewer', cap) && can('Production', cap) && !can('Guest', cap), cap);
    } else {
      assert.ok(!can('Viewer', cap), `Viewer ${cap}`);
      assert.ok(!can('Guest', cap), `Guest ${cap}`);
    }
  }
  for (const cap of ['orders.edit', 'bom.edit', 'indent.edit', 'dockets.edit', 'billing.edit', 'production.edit', 'stock.edit'] as Capability[]) {
    assert.ok(can('User', cap), `User ${cap}`);
  }
  assert.ok(!rolesWith('production.edit').includes('Viewer'));
  assert.ok(!(rolesWith('orders.view') as string[]).includes('Guest'));
});

test('registers: Production edits stage / galvanising / inspection / dispatch (mark-wise loading, Puja 18-12-2026), views DI, no billing', () => {
  for (const k of ['stage', 'galv', 'inspection', 'dispatch']) assert.ok(canEditRegister('Production', k), k);
  assert.ok(canEditRegister('User', 'dispatch'));
  for (const k of ['di']) {
    assert.ok(canViewRegister('Production', k), k);
    assert.ok(!canEditRegister('Production', k), k);
    assert.ok(canEditRegister('User', k), k);
  }
  for (const k of ['invoice', 'collection', 'security', 'unknown']) {
    assert.ok(!canViewRegister('Production', k), k);
    assert.ok(!canEditRegister('Production', k), k);
  }
  assert.ok(canViewRegister('Viewer', 'invoice') && !canEditRegister('Viewer', 'stage'));
});

test('order tabs and sidebar for Production', () => {
  for (const t of ['summary', 'bom', 'indent', 'receipt', 'production', 'stage', 'galv', 'inspection', 'di', 'dispatch']) assert.ok(canViewOrderTab('Production', t), t);
  for (const t of ['po', 'billing', 'quotation']) {
    assert.ok(!canViewOrderTab('Production', t), t);
    assert.ok(canViewOrderTab('User', t), t);
  }
  for (const k of ['dockets', 'enquiries', 'terms', 'billing', 'costing-master', 'logs']) assert.ok(!canSeeNav('Production', k), k);
  for (const k of ['overview', 'orders', 'rm-indent', 'rm-receipt', 'store-stock', 'production-plan', 'production', 'execution', 'drawings', 'sections', 'machines', 'plan-settings']) {
    assert.ok(canSeeNav('Production', k), k);
  }
  assert.ok(canSeeNav('Viewer', 'billing'));
});

test('page routes Production cannot open', () => {
  const blocked = ['/', '/dockets', '/terms', '/logs', '/quotation/12', '/costing/enquiries', '/costing/5', '/costing/docket/3', '/admin/costing', '/billing', '/orders/new', '/api/dockets', '/api/logs', '/api/items'];
  for (const p of blocked) {
    const cap = pathCapability(p);
    assert.ok(cap && !can('Production', cap), p);
    assert.ok(cap && can(cap === 'costing.view' ? 'User+Costing' : 'User', cap), p);
  }
  for (const p of ['/production', '/orders', '/orders/7', '/overview', '/planning/store-stock', '/admin/machines', '/admin/drawings', '/execution', '/change-password', '/billingx']) {
    const cap = pathCapability(p);
    assert.ok(!cap || can('Production', cap), p);
  }
});

test('machines: Production changes status / availability only', () => {
  assert.equal(machineFieldsFor('Admin'), 'all');
  const f = machineFieldsFor('Production');
  assert.ok(Array.isArray(f));
  for (const k of ['active', 'shiftsPerDay', 'hoursPerShift', 'utilisationPct', 'remarks']) assert.ok((f as readonly string[]).includes(k), k);
  for (const k of ['ratePerHour', 'rateUnit', 'rateConfirmed', 'name', 'operation', 'units', 'sortOrder']) assert.ok(!(f as readonly string[]).includes(k), k);
  assert.deepEqual(machineFieldsFor('Viewer'), []);
});

test('money redaction', () => {
  for (const k of ['contractValue', 'price', 'billedRs', 'collectedRs', 'outstandingRs', 'overdueRs', 'retentionRs', 'totalAmount', 'amount', 'totalValue']) assert.ok(isMoneyKey(k), k);
  for (const k of ['quotedMt', 'bomMt', 'ratePerHour', 'poNumber', 'deliveryDue', 'status', 'orderedKg']) assert.ok(!isMoneyKey(k), k);
  const r = redactMoney({ id: 1, poNumber: 'PO1', quotedMt: 12.5, contractValue: 1000, billedRs: 5, outstandingRs: 3 });
  assert.deepEqual(r, { id: 1, poNumber: 'PO1', quotedMt: 12.5, contractValue: null, billedRs: null, outstandingRs: null });
});

test('Purchase role (Puja 05-12-2026): purchasing only, no client money / PO copy / dockets / costing / billing', () => {
  for (const cap of ['purchase.view', 'purchase.edit', 'purchase.propose', 'indent.order', 'indent.view', 'stock.view', 'vendors.view', 'orders.view'] as Capability[]) assert.ok(can('Purchase', cap), cap);
  for (const cap of ['money.view', 'po.view', 'dockets.view', 'costing.view', 'billing.view', 'purchase.approve', 'logs.view', 'approvals.view', 'productionEntry.edit', 'users.manage'] as Capability[]) assert.ok(!can('Purchase', cap), cap);
  assert.ok(!can('Production', 'purchase.edit') && !can('Viewer', 'purchase.edit') && !can('Accounts', 'purchase.edit'));
  assert.equal(homeForRole('Purchase'), '/purchase/home');
  assert.equal(homeForRole('Production'), '/receive');
  // Seven roles (Puja 06-12-2026): /receive is open to Purchase for Material inwards pending (menu rule + capability keep the rest out).
  assert.ok(!pageInRoleView('Purchase', '/home') && pageInRoleView('Purchase', '/receive') && pageInRoleView('Purchase', '/purchase'));
});
