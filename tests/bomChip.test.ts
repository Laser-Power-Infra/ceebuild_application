import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bomChipView, bomDate, bomHref, bomPrintText, bomRevLabel, noBom, toBomStatus, type BomStatusRow } from '../src/lib/bom/chip';

const row = (over: Partial<BomStatusRow> = {}): BomStatusRow => ({
  order_id: 29,
  upload_id: 140,
  status: 'DRAFT',
  file_name: 'OZ26826 BOM.xlsx',
  sheet_name: 'BOM',
  confirmed_by_name: null,
  confirmed_at: null,
  override_note: null,
  uploaded_by_name: 'Office',
  created_at: new Date('2026-12-08T05:00:00Z'),
  uploads: 3,
  issues: 0,
  ...over,
});

test('no upload = No BOM (red), link to the BOM tab', () => {
  const s = toBomStatus(29, undefined);
  assert.deepEqual(s, noBom(29));
  const v = bomChipView(s);
  assert.equal(v.tone, 'red');
  assert.equal(v.label, 'No BOM');
  assert.equal(v.href, '/orders/29?tab=bom');
  assert.equal(bomRevLabel(s), null);
  assert.equal(bomPrintText(s), 'BOM: No BOM');
});

test('draft with issues = amber "BOM draft – N issues"; revision = uploads − 1', () => {
  const s = toBomStatus(29, row({ issues: 4 }));
  assert.equal(s.kind, 'DRAFT');
  assert.equal(s.rev, 2);
  const v = bomChipView(s);
  assert.equal(v.tone, 'amber');
  assert.equal(v.label, 'BOM draft – 4 issues');
  assert.match(v.title, /Revision R2 · OZ26826 BOM\.xlsx/);
  assert.equal(bomChipView(toBomStatus(29, row({ issues: 1 }))).label, 'BOM draft – 1 issue');
  assert.equal(bomChipView(toBomStatus(29, row({ issues: 0 }))).label, 'BOM draft – to validate');
  // A draft keeps no "validated by" even if an old confirmation is left on the row.
  assert.equal(toBomStatus(29, row({ confirmed_by_name: 'Satya', confirmed_at: '2026-12-01T00:00:00Z' })).by, null);
});

test('validated = green "BOM ✓ validated by <name> <date>" (India date)', () => {
  const s = toBomStatus(29, row({ status: 'CORRECT', confirmed_by_name: 'Satya', confirmed_at: '2026-12-08T20:00:00Z', uploads: 1 }));
  assert.equal(s.kind, 'VALIDATED');
  const v = bomChipView(s);
  assert.equal(v.tone, 'green');
  assert.equal(v.mark, false);
  // 20:00 UTC = 01:30 IST next day.
  assert.equal(v.label, 'BOM ✓ validated by Satya 09-12-2026');
  assert.equal(bomPrintText(s), 'BOM: ✓ validated by Satya 09-12-2026 (R0 · OZ26826 BOM.xlsx)');
  assert.equal(bomPrintText(s, { ascii: true, po: 'OZ26826-003' }), 'BOM OZ26826-003: OK validated by Satya 09-12-2026 (R0 | OZ26826 BOM.xlsx)');
});

test('validated with an override note = green "BOM ✓ override (Admin)" with the mark', () => {
  const s = toBomStatus(29, row({ status: 'CORRECT', confirmed_by_name: 'Puja', confirmed_at: '2026-12-09T06:00:00Z', override_note: 'Client confirmed by mail', issues: 2 }));
  assert.equal(s.kind, 'OVERRIDE');
  const v = bomChipView(s);
  assert.equal(v.tone, 'green');
  assert.equal(v.mark, true);
  assert.equal(v.label, 'BOM ✓ override (Admin)');
  assert.match(v.title, /Override note: Client confirmed by mail/);
  assert.match(v.title, /2 row\(s\) still flagged/);
  // A blank note is not an override.
  assert.equal(toBomStatus(29, row({ status: 'CORRECT', override_note: '  ' })).kind, 'VALIDATED');
});

test('helpers: href, date', () => {
  assert.equal(bomHref(7), '/orders/7?tab=bom');
  assert.equal(bomDate(null), '');
  assert.equal(bomDate('bad'), '');
  assert.equal(bomDate('2026-12-10T00:00:00Z'), '10-12-2026');
});
