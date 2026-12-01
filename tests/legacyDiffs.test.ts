import { test } from 'node:test';
import assert from 'node:assert/strict';
import { d1Movement, d2, d3, d5, d6, d7, d8, d9, d14, d21, d22, d23, d24, finishOf, parseLegacyDate, stageSums, type MoveRow, type PlanLine, type StdItem } from '../src/lib/legacy/diffRules';

const mv = (o: Partial<MoveRow>): MoveRow => ({ lgRowId: 1, id: '1', itemKey: 'SC-1|FLAT50X6|446', avgWt: 1.05, avgWtRaw: '1.05', qty: 10, kg: 10.5, purpose: 'SALE', party: '', date: '2026-11-01', planKey: 'CPL1@1', partyPo: 'PO1', ...o });
const line = (o: Partial<PlanLine> & { cells?: Record<string, string> }): PlanLine => ({ lgRowId: 9, row: 4, key: 'CPL1@1', itemKey: 'SC-1|FLAT50X6|446', sectionKey: 'FLAT50X6', partyPo: 'PO1', reqNos: 100, ...o, cells: { ...(o.cells ?? {}) } });
const items = new Map<string, StdItem>([['SC-1|FLAT50X6|446', { code: 'CB-0001', stdUnitWt: 1.05 }]]);

test('legacy dates', () => {
  assert.equal(parseLegacyDate('12-Jun-2025'), '2025-06-12');
  assert.equal(parseLegacyDate('2026-11-17'), '2026-11-17');
  assert.equal(parseLegacyDate('11/25/26'), '2026-11-25');
  assert.equal(parseLegacyDate('28-11-2026'), '2026-11-28');
  assert.equal(parseLegacyDate('#N/A'), null);
});

test('D1: recorded unit weight outside ±8 %, placeholder 1.0 always listed, grouped per value', () => {
  const rows = d1Movement([mv({}), mv({ avgWt: 1.2, avgWtRaw: '1.2', lgRowId: 2 }), mv({ avgWt: 1.2, avgWtRaw: '1.2', lgRowId: 3 }), mv({ avgWt: 1, avgWtRaw: '1', lgRowId: 4 })], items, 8);
  assert.equal(rows.length, 2);
  const hi = rows.find((r) => r.oldValue === '1.2')!;
  assert.equal(hi.refRows, 2);
  assert.equal(hi.diffPct, 14.29);
  assert.equal(rows.find((r) => r.oldValue === '1')!.diff, 'placeholder 1.0');
});

test('D2 any kg/m difference, D3 requirement kg ±2 %, D5 received vs ordered', () => {
  const kgm = new Map([['FLAT50X6', 2.36]]);
  assert.equal(d2([line({ cells: { 'RM UNIT WEIGHT/MTR (KG)': '2.36', 'RM UNIT WEIGHT/MTR (KG)as IS': '2.355' } })], kgm).length, 1);
  assert.equal(d3([line({ cells: { 'PRODUCTION REQUIREMENT_QTY_KG': '106', 'RM INDENT WEIGHT': '120' } })], items, 2).length, 1);
  const r = d5([line({ cells: { 'RM ORDER QTY': '1000', 'RM RECEIVED QTY': '950' } }), line({ cells: { 'RM ORDER QTY': '1000', 'RM RECEIVED QTY': '1010' } })], 2);
  assert.equal(r.length, 1);
  assert.match(r[0].diff!, /^short 50/);
});

test('D6: balance per process and party, negative / nothing back / idle', () => {
  const moves = [
    mv({ purpose: 'GAL OUT', party: 'Sinha Enterprise', qty: 100, kg: 200, date: '2026-07-01' }),
    mv({ purpose: 'GAL IN', party: 'SINHA ENTERPRISE', qty: 60, kg: 120, date: '2026-07-10' }),
    mv({ purpose: 'GAL OUT', party: 'Unique', qty: 10, kg: 10, date: '2026-11-01' }),
    mv({ purpose: 'GAL IN', party: 'Unique', qty: 20, kg: 20, date: '2026-11-05' }),
    mv({ purpose: 'GAL OUT', party: 'Fresh', qty: 10, kg: 10, date: '2026-11-15' }),
    mv({ purpose: 'GAL IN', party: 'Fresh', qty: 5, kg: 5, date: '2026-11-16' }),
  ];
  const partyOf = (s: string) => (s.toUpperCase().startsWith('SINHA') ? 'Sinha Enterprise' : s);
  const rows = d6(moves, partyOf, '2026-11-20', 60, new Map([['GALVANISING|Sinha Enterprise', '35531']]));
  const sinha = rows.find((r) => r.entityKey === 'GALVANISING|Sinha Enterprise')!;
  assert.equal(sinha.newValue, '80');
  assert.equal(sinha.oldValue, '35531');
  assert.match(sinha.diff!, /no movement for 133 days/);
  assert.match(rows.find((r) => r.entityKey === 'GALVANISING|Unique')!.diff!, /negative/);
  assert.equal(rows.find((r) => r.entityKey === 'GALVANISING|Fresh'), undefined, 'open but recent: not listed');
});

test('D7 / D14 / D23 from the S1 join, D8 PO on dispatch', () => {
  const moves = [mv({ purpose: 'SALE', qty: 120 }), mv({ purpose: 'GAL OUT', qty: 100 }), mv({ purpose: 'SALE', partyPo: '', qty: 0, planKey: 'CPL1@1', id: '7' }), mv({ purpose: 'SALE', partyPo: 'PO2', id: '8', qty: 0 })];
  const sums = stageSums(moves);
  assert.deepEqual(sums.get('CPL1@1'), { SALE: 120, GAL_OUT: 100 });
  const l = line({ cells: { GAL_OUT: '#N/A', SALE: '120', 'DI RECEIVED': '' } });
  assert.match(d7([l], sums)[0].diff!, /GAL_OUT/);
  assert.equal(d14([l], sums).length, 1, '120 dispatched > 100 planned');
  assert.equal(d23([l], sums).length, 1);
  assert.equal(d23([line({ cells: { 'DI RECEIVED': 'Y' } })], sums).length, 0);
  const po = d8(moves, new Map([['CPL1@1', 'PO1']]));
  assert.deepEqual(po.map((r) => r.diff), ['PO missing on dispatch', 'different from planning PO']);
});

test('D9 aliases, D21 progress, D22 turnaround, D24 finish weight', () => {
  assert.equal(d9([{ name: 'Sinha Enterprise', aliases: [{ alias: 'Sinha Enterprise', rows: 3, sources: ['S1'] }, { alias: 'SINHA', rows: 1, sources: ['S4'] }] }]).length, 2);
  const p = d21([line({ cells: { CUTTING: '90', MARKING: '95', 'INVOLVE PROCESS': 'CUTTING, MARKING' } }), line({ cells: { CUTTING: '120' } })]);
  assert.equal(p.length, 2);
  const j = d22([line({ cells: { 'JOB RETURN TARGETE DATE': '13-Jun-2025', 'ACTUAL JOB RETURN DATE': '14-Jun-2025' } }), line({ cells: { 'JOB RETURN TARGETE DATE': '01-Nov-2026' } })], '2026-11-28');
  assert.deepEqual(j.map((r) => r.diff), ['late 1 days', 'open 27 days past target']);
  assert.equal(finishOf('CG'), 'GALVANISED');
  assert.equal(finishOf(''), null, 'finish never defaulted to galvanised');
  const f = d24([line({ cells: { 'GI TYPE': 'IS', 'Estimeted_FINISH WEIGHT': '#REF!' } }), line({ cells: { 'GI TYPE': '', 'Estimeted_FINISH WEIGHT': '#REF!' } })], items, 3.8, 2);
  assert.equal(f.length, 1);
  assert.equal(f[0].newValue, '108.99');
});
