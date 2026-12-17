import assert from 'node:assert/strict';
import test from 'node:test';
import { legacyFactoryStock, legacyZincAccounts, netZincDue, readZincRows, type StoredZincLine } from '../src/lib/registers/zincLegacy';

const H = ['Key', 'Flow', 'Party', 'Doc no', 'Date', 'Description', 'Black kg', 'Register %', 'Contract %', 'Zinc kg', 'Nos', 'Rate', 'Remarks'];
const row = (key: string, flow: string, doc: string, date: string, black: number | null, pct: number | null, zinc: number | null, nos: number | null = null) => [key, flow, 'GALV A', doc, date, '', black, pct, null, zinc, nos, null, ''];
const stored = (rows: unknown[][]): StoredZincLine[] => readZincRows([H, ...rows]).lines.map((l, i) => ({ ...l, id: i + 1, partyId: 5 }));

test('balance = opening due + required - sent; zinc goes on the oldest challan first', () => {
  const [a] = legacyZincAccounts(stored([row('o', 'OPENING_DUE', '', '2026-04-01', null, null, 10), row('1', 'BLACK', 'C1', '2026-04-02', 1000, 4, null), row('2', 'BLACK', 'C2', '2026-04-05', 1000, 3, null), row('z', 'ISSUE', 'Z1', '2026-04-06', null, null, 60)]));
  assert.deepEqual([a.openingDueKg, a.requiredKg, a.issuedKg, a.dueKg], [10, 70, 60, 20]);
  assert.deepEqual(a.lots.map((l) => [l.docNo, l.mappedKg, l.shortKg]), [['Opening balance', 10, 0], ['C1', 40, 0], ['C2', 10, 20]]);
});

test('steel returned without galvanising takes its zinc off the challan it went out on', () => {
  const [a] = legacyZincAccounts(stored([row('1', 'BLACK', 'C1', '2026-04-02', 500, 4, null), row('2', 'BLACK', 'C2', '2026-04-03', 900, 4, null), row('r', 'BLACK', 'R', '2026-04-09', -500, 4, null), row('z', 'ISSUE', 'Z1', '2026-04-04', null, null, 40)]));
  assert.equal(a.dueKg, -4);
  assert.deepEqual(a.lots.map((l) => [l.docNo, l.requiredKg, l.shortKg]), [['C1', 0, 0], ['C2', 36, 0]]);
});

test('a line without zinc % is shown, never guessed; a line that is an app lot with its own % is not counted twice', () => {
  const lines = stored([row('1', 'BLACK', 'C1', '2026-04-02', 1000, null, null), row('2', 'BLACK', 'C2', '2026-12-15', 100, 3, null)]);
  const [a] = legacyZincAccounts(lines);
  assert.deepEqual([a.requiredKg, a.linesWithoutPct, a.kgWithoutPct], [3, 1, 1000]);
  assert.equal(legacyZincAccounts(lines, (l) => l.date === '2026-12-15')[0].requiredKg, 0);
  assert.equal(netZincDue(20, 5, 30), -5);
});

test('factory stock: opening + bought - sent, zinc back adds up; bad rows are skipped with the reason', () => {
  const rows = [row('s', 'STOCK_OPENING', '', '2026-04-01', null, null, 250, 10), row('b', 'STOCK_IN', 'INV', '2026-04-02', null, null, 100, 4), row('z', 'ISSUE', 'Z1', '2026-04-03', null, null, 80, 3), row('r', 'ISSUE', 'R1', '2026-04-04', null, null, -25, -1)];
  const f = legacyFactoryStock(readZincRows([H, ...rows]).lines);
  assert.deepEqual([f.kg, f.nos, f.to], [295, 12, '2026-04-04']);
  assert.deepEqual(readZincRows([H, row('x', 'BLACK', 'C', '2026-04-01', null, 4, null), rows[0], rows[0]]).skipped.map((s) => s.why), ['No black kg', 'Same key twice']);
});

test('contract % or the % used, whichever is lower; above the contract is shown, not counted', () => {
  const line = (key: string, reg: number, con: number) => [key, 'BLACK', 'GALV A', key, '2026-04-02', '', 1000, reg, con, null, null, null, ''];
  const [a] = legacyZincAccounts(stored([line('OVER', 6, 4), line('UNDER', 3, 4)]));
  assert.deepEqual([a.requiredKg, a.aboveContractKg], [70, 20]);
  assert.deepEqual(a.lots.map((l) => [l.docNo, l.zincPct, l.aboveKg]), [['OVER', 4, 20], ['UNDER', 3, 0]]);
});
