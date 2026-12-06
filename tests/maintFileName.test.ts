import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchMaintFile } from '../src/lib/maintenance/fileName';

const E = ['powerbi_po_details.xlsx', 'powerbi_indent_details.xlsx', 'powerbi_progress_report.xlsx', 'GI master.xlsx', 'TRANSPORTER RATE CHART EFFCT FROM 01-04-26.xlsx'];

test('exact name', () => assert.equal(matchMaintFile('GI master.xlsx', E), 'GI master.xlsx'));
test('repeated download (1)', () => assert.equal(matchMaintFile('GI master (1).xlsx', E), 'GI master.xlsx'));
test('case, spaces and underscores', () => {
  assert.equal(matchMaintFile('gi_master.XLSX', E), 'GI master.xlsx');
  assert.equal(matchMaintFile('Powerbi PO Details.xlsx', E), 'powerbi_po_details.xlsx');
  assert.equal(matchMaintFile('transporter rate chart effct from 01-04-26 (2).xlsx', E), 'TRANSPORTER RATE CHART EFFCT FROM 01-04-26.xlsx');
});
test('expected name inside a longer name', () => assert.equal(matchMaintFile('powerbi_progress_report_06-12-2026.xlsx', E), 'powerbi_progress_report.xlsx'));
test('unknown file or not xlsx', () => {
  assert.equal(matchMaintFile('Solitare Bill.pdf', E), null);
  assert.equal(matchMaintFile('random.xlsx', E), null);
});
