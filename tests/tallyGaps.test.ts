import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareStock, kgStatus, twoWay, type GapSide } from '../src/lib/factory/tallyGaps';

const S = (key: string, date: string, party: string | null, docs: string[], kg: number | null): GapSide => ({ key, date, party, docs, kg, label: key });
const opt = { tolPct: 1, dayWindow: 5, since: '2026-11-01', today: '2026-12-05', waitDays: 15 };

test('both ways: doc match (kg summed), party + date match, Tally-only and app-only left as pending', () => {
  const tally = [
    S('T1', '2026-11-10', 'Aanchal Ispat Pvt Ltd', ['INV/101'], 2000),
    S('T2', '2026-11-12', 'Avirup Steel', ['X-9'], 1000),
    S('T3', '2026-11-20', 'Aanchal Ispat', ['INV/150'], 500),
    S('T0', '2026-10-01', 'Old party', ['OLD'], 100), // before the app was used
  ];
  const app = [
    S('A1', '2026-11-10', 'AANCHAL ISPAT PRIVATE LIMITED', ['inv-101'], 1200),
    S('A2', '2026-11-11', 'Aanchal Ispat', ['INV101'], 760),
    S('A3', '2026-11-14', 'Avirup Steels', [], 1000),
    S('A4', '2026-11-01', 'Pandeyji', ['P-1'], 300),
    S('A5', '2026-12-01', 'Pandeyji', ['P-2'], 300),
  ];
  const r = twoWay(tally, app, opt);
  const p1 = r.pairs.find((p) => p.tally.key === 'T1')!;
  assert.deepEqual(p1.app.map((a) => a.key), ['A1', 'A2']);
  assert.equal(p1.appKg, 1960);
  assert.equal(p1.status, 'SHORT', '2 % short beyond 1 %');
  assert.equal(r.pairs.find((p) => p.tally.key === 'T2')!.how, 'PARTY_DATE');
  assert.deepEqual(r.tallyOnly.map((x) => x.key), ['T3']);
  assert.deepEqual(r.appOnly.map((x) => [x.key, x.waiting]), [['A4', false], ['A5', true]]);
});

test('kg status and stock both ways', () => {
  assert.deepEqual(kgStatus(1000, 1005, 1), { diffPct: 0.5, status: 'OK' });
  assert.equal(kgStatus(1000, 1020, 1).status, 'OVER');
  assert.equal(kgStatus(null, 10, 1).status, 'NO_KG');
  const st = compareStock(new Map([['ISA50X50X6', 1000], ['FLAT50X6', 200]]), new Map([['ISA50X50X6', 900], ['ISMC100X50', 50]]), 1);
  assert.deepEqual(st.map((s) => [s.sectionKey, s.status]), [['FLAT50X6', 'TALLY_ONLY'], ['ISA50X50X6', 'DIFF'], ['ISMC100X50', 'APP_ONLY']]);
});
