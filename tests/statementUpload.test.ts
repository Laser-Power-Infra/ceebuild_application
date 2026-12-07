import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fyChoices, isFyKind, parseImportRows, periodError } from '../src/lib/accounts/gstChecks';

test('period per statement: month for GST returns, FY for 26AS / TDS return', () => {
  assert.equal(periodError('GSTR2B', '2026-11'), null);
  assert.match(periodError('GSTR2B', '2026-13') ?? '', /month/);
  assert.equal(periodError('AS26', '2026-27'), null);
  assert.match(periodError('AS26', '2026-11') ?? '', /financial year/);
  assert.equal(periodError('TDS_RETURN', '2099-00'), null);
  assert.ok(isFyKind('AS26') && !isFyKind('GST_TDS'));
  assert.deepEqual(fyChoices('2026-27', 2), ['2026-27', '2025-26', '2024-25']);
});

test('GSTR-1 rows with spaced headers (Invoice number / Invoice date / Invoice value) are read', () => {
  const r = parseImportRows('GSTR1', [
    ['GSTIN/UIN of Recipient', 'Receiver Name', 'Invoice Number', 'Invoice date', 'Invoice Value', 'Taxable Value', 'Integrated Tax', 'Central Tax', 'State/UT Tax'],
    ['19AAACL1234A1Z5', 'Laser Power & Infra Limited', 'CB/26-27/101', '05-11-2026', '118000', '100000', '18000', '', ''],
  ]);
  assert.equal(r.lines.length, 1);
  assert.equal(r.lines[0].docNo, 'CB/26-27/101');
  assert.equal(r.lines[0].amount, 118000);
  assert.equal(r.lines[0].tax, 18000);
});

test('a "Rate (%)" column is not summed as tax', () => {
  const r = parseImportRows('GSTR2B', [
    ['GSTIN of supplier', 'Trade/Legal name', 'Invoice number', 'Invoice Date', 'Invoice Value', 'Rate (%)', 'Taxable Value', 'Integrated Tax', 'Central Tax', 'State/UT Tax', 'Cess'],
    ['19AAACL1234A1Z5', 'X', 'INV-1', '05-11-2026', '1180', '18', '1000', '', '90', '90', ''],
  ]);
  assert.equal(r.lines[0].tax, 180);
});
