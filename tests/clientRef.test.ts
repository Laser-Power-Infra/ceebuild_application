import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LASER_CLIENT, canonicalState, clientLabel, deriveState, isLaserClient, normaliseClientName, orderRefFlags, projectRef, shortScheme } from '../src/lib/orders/clientRef';
import { normaliseExtraction } from '../src/lib/po/normalise';
import { runPoChecks } from '../src/lib/po/checks';

test('every Laser spelling maps to one master name', () => {
  for (const n of ['LASER POWER & INFRA LTD.', 'LASER POWER & INFRA PVT. LTD.', 'Laser Power & Infra Limited', 'LASER POWER AND INFRA LIMITED', '  laser power &infra ltd ']) {
    assert.equal(normaliseClientName(n), LASER_CLIENT, n);
  }
  assert.equal(normaliseClientName('Lanarsy Infra Limited'), 'Lanarsy Infra Limited');
  assert.equal(normaliseClientName('  '), null);
  assert.equal(isLaserClient('AKS Ventures Pvt. Limited'), false);
});

test('state from delivery address / project text', () => {
  assert.equal(deriveState('Nalbari District, Assam; Badarpur store, Assam'), 'Assam');
  assert.equal(deriveState('KAITHAKHANDI, DIGAPAHANDI, GANJAM 761007, ODISHA'), 'Odisha');
  assert.equal(deriveState('Rishikesh, Dehradun'), 'Uttarakhand');
  assert.equal(deriveState('RDSS Sasaram (SBPDCL)'), 'Bihar');
  assert.equal(deriveState(null, 'Rangia RDSS PKG-2'), 'Assam');
  assert.equal(deriveState('Kanpur, Uttar Pradesh'), 'Uttar Pradesh');
  // "West Bengal" in the consignee name does not beat the site state written last.
  assert.equal(deriveState('Laser Power & Infra, Kolkata, West Bengal; site Barpeta, Assam'), 'Assam');
  assert.equal(deriveState('Site no. 4'), null);
  assert.equal(canonicalState('west bengal'), 'West Bengal');
  assert.equal(canonicalState('Orissa'), 'Odisha');
  assert.equal(canonicalState('Hyderabad'), null);
});

test('project ref: project / end client / scheme, each once, long RDSS shortened', () => {
  assert.equal(shortScheme('Revamped Reforms-based and Results-linked, Distribution Sector Scheme'), 'RDSS');
  assert.equal(projectRef({ project: 'AIIB - BONGAIGAON', endClient: 'APDCL', scheme: 'RDSS' }), 'AIIB - BONGAIGAON / APDCL / RDSS');
  assert.equal(projectRef({ project: 'RDSS-RISHIKESH UTTARAKHAND', endClient: 'UPCL', scheme: 'RDSS' }), 'RDSS-RISHIKESH UTTARAKHAND / UPCL');
  assert.equal(projectRef({}), null);
});

test('Laser label carries State and project ref; blanks are flagged', () => {
  const o = { client: 'LASER POWER & INFRA LTD.', state: 'Assam', project: 'AIIB - BONGAIGAON', endClient: 'APDCL', scheme: 'RDSS' };
  assert.equal(clientLabel(o), 'LASER POWER & INFRA LIMITED (Assam – AIIB - BONGAIGAON / APDCL / RDSS)');
  assert.equal(clientLabel({ client: 'LASER POWER & INFRA LTD.', endClient: 'APDCL' }), 'LASER POWER & INFRA LIMITED (State missing – Project ref. missing / APDCL)');
  assert.equal(clientLabel({ client: 'Lanarsy Infra Limited', state: 'Bihar' }), 'Lanarsy Infra Limited');
  // PO date in the bracket (string or Prisma Date).
  assert.equal(clientLabel({ ...o, poDate: '2026-11-12' }), 'LASER POWER & INFRA LIMITED (Assam – AIIB - BONGAIGAON / APDCL / RDSS · PO dt 12-11-2026)');
  assert.equal(clientLabel({ ...o, poDate: new Date('2026-11-12T00:00:00Z') }), 'LASER POWER & INFRA LIMITED (Assam – AIIB - BONGAIGAON / APDCL / RDSS · PO dt 12-11-2026)');
  assert.equal(clientLabel({ client: 'Lanarsy Infra Limited', poDate: '2026-11-12' }), 'Lanarsy Infra Limited (PO dt 12-11-2026)');
  assert.deepEqual(orderRefFlags({ client: 'Laser Power & Infra Limited' }), { stateMissing: true, projectMissing: true });
  assert.deepEqual(orderRefFlags({ client: 'Lanarsy', state: 'Bihar' }), { stateMissing: false, projectMissing: false });
});

test('PO intake: master name, site state before the GSTIN state, flags at PO entry', () => {
  const x = normaliseExtraction(
    {
      fields: {
        customerName: { value: 'LASER POWER & INFRA PVT. LTD.', confidence: 'high' },
        customerGstin: { value: '19AABCL1234M1Z5', confidence: 'high' },
        deliveryAddress: { value: 'Badarpur store, Karimganj, Assam', confidence: 'high' },
      },
    },
    'test',
  );
  assert.equal(x.fields.customerName.value, LASER_CLIENT);
  assert.equal(x.fields.state.value, 'Assam');
  const checks = runPoChecks({ fields: { customerName: LASER_CLIENT, poNumber: 'X1', poDate: '2026-11-30', state: null, project: null }, lines: [], today: '2026-11-30', leadTimeDays: 45 });
  assert.ok(checks.some((c) => c.code === 'STATE_MISSING'));
  assert.ok(checks.some((c) => c.code === 'PROJECT_REF_MISSING'));
  const other = runPoChecks({ fields: { customerName: 'Lanarsy', poNumber: 'X1', poDate: '2026-11-30', state: 'Bihar' }, lines: [], today: '2026-11-30', leadTimeDays: 45 });
  assert.ok(!other.some((c) => c.code === 'STATE_MISSING' || c.code === 'PROJECT_REF_MISSING'));
});
