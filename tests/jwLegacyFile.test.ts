import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileDate, fileMoveKey, readJwFile, sheetDir } from '../src/lib/accounts/jwLegacyFile';

test('sheet direction from its name', () => {
  assert.equal(sheetDir('IN-OUT'), 'IN');
  assert.equal(sheetDir('OUT'), 'OUT');
  assert.equal(sheetDir('Consumption'), 'OUT');
  assert.equal(sheetDir('Sheet14'), 'OUT');
  assert.equal(sheetDir('Data'), null);
});

test('dates: excel serial, day first, month names', () => {
  assert.equal(fileDate(45658), '2025-01-01');
  assert.equal(fileDate('05/07/2025'), '2025-07-05');
  assert.equal(fileDate('5.7.25'), '2025-07-05');
  assert.equal(fileDate('12-Jun-2025'), '2025-06-12');
  assert.equal(fileDate('x'), null);
});

test('AD Report OUT / IN-OUT tabs and a server export with a TYPE column', () => {
  const r = readJwFile([
    { name: 'OUT', rows: [['AD REPORT'], ['DATE', 'OUR CHALLAN NO', 'PARTY NAME', 'MATERIALS DESCRIPTION', 'WT. (MT)'], ['01-06-2025', 'CB/25-26/101', 'Sinha Enterprise', 'MS FLAT 50X8', '3,000'], ['02-06-2025', '', '', '', '']] },
    { name: 'IN-OUT', rows: [['RECEIVED DATE', 'GRN /JOB IN NO', 'PARTY NAME', 'DESCRIPTION OF GOODS', 'UNIT', 'RECEIVE QTY'], ['10-06-2025', 'J-55', 'Sinha Enterprise', 'GI FLAT', 'MT', '3.1'], ['11-06-2025', 'J-56', 'Sinha Enterprise', 'GI CLAMP', 'NOS', '500']] },
    { name: 'Server', rows: [['Date', 'Challan No', 'Party', 'Type', 'Weight Kg'], ['2025-05-01', 'S-1', 'DC Power Products', 'Issue', 930], ['2025-05-09', 'S-2', 'DC Power Products', '', 950]] },
  ]);
  assert.deepEqual(r.sheetsRead, ['OUT', 'IN-OUT', 'Server']);
  assert.deepEqual(r.moves.map((m) => [m.dir, m.date, m.challanNo, m.kg]), [
    ['OUT', '2025-06-01', 'CB/25-26/101', 3000],
    ['IN', '2025-06-10', 'J-55', 3100],
    ['OUT', '2025-05-01', 'S-1', 930],
  ]);
  assert.deepEqual(r.skipped.map((s) => s.why.slice(0, 20)), ['Quantity not in kg /', 'Direction (IN / OUT)']);
  assert.equal(fileMoveKey(r.moves[0]), fileMoveKey({ ...r.moves[0], party: 'SINHA  ENTERPRISE' }));
});
