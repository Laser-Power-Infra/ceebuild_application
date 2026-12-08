import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fyChoices, isFyKind, parse3bJson, parseImportRows, periodError, pdfRowsToLines, threeBCheck } from '../src/lib/accounts/gstChecks';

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

test('PDF rows: lines kept, password-protected and empty reads give a clear message', async () => {
  const { pdfRowsToLines, pdfLooksEncrypted } = await import('../src/lib/accounts/gstChecks');
  const ok = pdfRowsToLines('AS26', [{ partyId: 'clbe 01234 a', partyName: ' ABC ', docDate: '15-04-2026', section: '194C', amount: 1000, tax: 20 }, { partyId: 'Total' }]);
  assert.equal(ok.lines.length, 1);
  assert.equal(ok.lines[0].partyId, 'CLBE01234A');
  assert.equal(ok.lines[0].docDate, '2026-04-15');
  assert.match(pdfRowsToLines('AS26', [], true).errors[0], /password/);
  assert.match(pdfRowsToLines('GSTR2B', []).errors[0], /No GSTR-2B|No .* rows/);
  assert.match(pdfRowsToLines('GSTR2B', [{ partyId: '19AAACA1234A1Z5' }]).errors[0], /invoice no/);
  assert.ok(pdfLooksEncrypted(Buffer.from('%PDF-1.7 trailer << /Encrypt 5 0 R >>')));
  assert.ok(!pdfLooksEncrypted(Buffer.from('%PDF-1.7 trailer << /Root 1 0 R >>')));
});

test('AI cache: an answer rejected by keep is neither stored nor served', async () => {
  const { withAiCache } = await import('../src/lib/accounts/aiCache');
  const m = new Map<string, { result: { rows: number[] }; model: string | null }>();
  const store = { get: async (p: string, h: string) => m.get(p + h) ?? null, put: async (p: string, h: string, result: { rows: number[] }, model: string | null) => void m.set(p + h, { result, model }) };
  const keep = (d: { rows: number[] }) => d.rows.length > 0;
  await withAiCache(store, 'X', 'h', async () => ({ data: { rows: [] }, model: null }), keep);
  assert.equal(m.size, 0);
  const r = await withAiCache(store, 'X', 'h', async () => ({ data: { rows: [1] }, model: null }), keep);
  assert.equal(r.cached, false);
  assert.equal((await withAiCache(store, 'X', 'h', async () => ({ data: { rows: [] }, model: null }), keep)).cached, true);
});

test('GSTR-2B portal Excel: two header rows (Invoice details / Invoice number …) are joined', async () => {
  const { parseImportRows } = await import('../src/lib/accounts/gstChecks');
  const rows = [
    ['Goods and Services Tax - GSTR 2B'],
    ['GSTIN of supplier', 'Trade/Legal name', 'Invoice details', '', '', '', 'Place of supply', 'Taxable Value (₹)', 'Tax Amount', '', '', ''],
    ['', '', 'Invoice number', 'Invoice type', 'Invoice Date', 'Invoice Value(₹)', '', '', 'Integrated Tax(₹)', 'Central Tax(₹)', 'State/UT Tax(₹)', 'Cess(₹)'],
    ['19AAACA1234A1Z5', 'ABC STEEL', 'INV/101', 'Regular', '05/11/2026', '11800', 'West Bengal', '10000', '0', '900', '900', '0'],
  ];
  const r = parseImportRows('GSTR2B', rows);
  assert.equal(r.lines.length, 1);
  assert.equal(r.lines[0].docNo, 'INV/101');
  assert.equal(r.lines[0].amount, 11800);
  assert.equal(r.lines[0].taxable, 10000);
  assert.equal(r.lines[0].tax, 1800);
});

test('GSTR-3B JSON: 3.1 rows and table 4 ITC totals', () => {
  const l = parse3bJson({ sup_details: { osup_det: { txval: 1000, iamt: 180, camt: 0, samt: 0, csamt: 0 }, osup_nil_exmp: { txval: 50 } }, itc_elg: { itc_avl: [{ ty: 'OTH', iamt: 100, camt: 10, samt: 10, csamt: 0 }, { ty: 'IMPG', iamt: 5 }], itc_rev: [{ ty: 'OTH', iamt: 2 }], itc_net: { iamt: 103, camt: 10, samt: 10 } } });
  const by = Object.fromEntries(l.map((x) => [x.partyId, x]));
  assert.equal(by.T31A.taxable, 1000);
  assert.equal(by.T31A.tax, 180);
  assert.equal(by.T31C.taxable, 50);
  assert.equal(by.T4A.tax, 125);
  assert.equal(by.T4B.tax, 2);
  assert.equal(by.T4C.tax, 123);
});

test('GSTR-3B PDF rows: only known table codes kept; check within tolerance', () => {
  const r = pdfRowsToLines('GSTR3B', [{ partyId: 'T3.1A', taxable: 10, tax: 1.8 }, { partyId: '5.1', taxable: 3 }]);
  assert.equal(r.lines.length, 1);
  assert.equal(r.lines[0].partyId, 'T31A');
  assert.equal(threeBCheck('k', 'x', 100, 'y', 95, 10).status, 'MATCHED');
  assert.equal(threeBCheck('k', 'x', 100, 'y', 80, 10).status, 'DIFF');
  assert.equal(threeBCheck('k', 'x', 100, 'y', null, 10).status, 'NOT_LOADED');
});
