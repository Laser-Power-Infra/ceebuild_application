import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkBill, massBalance, matchReadyStock, monthsBetween, readyInPeriod } from '../src/lib/finance/readyStock';

test('mass balance: output above cumulative RM consumed = ready stock; WIP carries; no opening = not computed', () => {
  // Sep: consumed 100 (opening 50 + 100 − closing 50), out 80 → none. Oct: consumed 40, out 100 → cum out 180 vs cum consumed 140 → 40 ready.
  const r = massBalance(50, [
    { month: '2026-09', purchasesKg: 100, scrapKg: 0, outputKg: 80, closingKg: 50 },
    { month: '2026-10', purchasesKg: 0, scrapKg: 10, outputKg: 100, closingKg: 0 },
  ]);
  assert.equal(r[0].readyKg, 0);
  assert.equal(r[0].consumedKg, 100);
  assert.equal(r[1].consumedKg, 40);
  assert.equal(r[1].readyKg, 40);
  assert.equal(r[1].labourKg, 60);
  assert.equal(massBalance(null, [{ month: '2026-09', purchasesKg: 1, scrapKg: 0, outputKg: 1, closingKg: 0 }])[0].status, 'NO_OPENING');
});

test('mass balance: a month without closing stock waits and the window is spread by output', () => {
  const r = massBalance(0, [
    { month: '2026-09', purchasesKg: 100, scrapKg: 0, outputKg: 90, closingKg: null },
    { month: '2026-10', purchasesKg: 0, scrapKg: 0, outputKg: 30, closingKg: 0 },
  ]);
  assert.equal(r[0].status, 'OK');
  assert.equal(r[1].windowMonths, 2);
  assert.equal(r[0].readyKg! + r[1].readyKg!, 20);
  assert.equal(r[0].readyKg, 15);
});

test('ready-stock list: FIFO by mark (section must agree), pieces when both sides have them', () => {
  const m = matchReadyStock(
    [{ id: 1, markNo: 'SC-1', sectionKey: 'ISA50X50X6', kg: 50, pcs: 10 }, { id: 2, markNo: 'SC-1', sectionKey: null, kg: 100, pcs: null }],
    [{ date: '2026-09-05', markNo: 'sc-1', sectionKey: 'ISA50X50X6', kg: 60, pcs: 12, ref: 'GI-1' }, { date: '2026-09-01', markNo: 'X', sectionKey: null, kg: 5, pcs: 1, ref: 'GI-0' }],
  );
  assert.deepEqual(m.map((x) => [x.lotId, x.kg, x.pcs]), [[1, 50, 10], [2, 10, null]]);
});

test('bill check: kg lines lose the period ready kg at the bill average; per-piece lines untouched', () => {
  const months = [{ month: '2026-09', readyKg: 300, outputKg: 1000 }];
  assert.equal(readyInPeriod(months, '2026-09-01', '2026-09-15'), 150);
  const c = checkBill({ billNo: 'TM/087', partyName: 'X', periodFrom: '2026-09-01', periodTo: '2026-09-30', lines: [{ description: 'Normal fab', uom: 'KG', qty: 1000, rate: 1.6, amount: 1600 }, { description: 'Rod', uom: 'PCS', qty: 100, rate: 0.5, amount: 50 }] }, months, true);
  assert.equal(c.claimedRs, 1650);
  assert.equal(c.excludedKg, 300);
  assert.equal(c.excludedRs, 480);
  assert.equal(c.payableRs, 1170);
  assert.match(c.note, /Provisional/);
  const u = checkBill({ billNo: 'B', partyName: 'X', periodFrom: '2026-11-01', periodTo: '2026-11-30', lines: [] }, [{ month: '2026-11', readyKg: null, outputKg: 0 }], false);
  assert.equal(u.payableRs, null);
  assert.deepEqual(monthsBetween('2025-11-15', '2026-02-01'), ['2025-11', '2025-12', '2026-01', '2026-02']);
});
