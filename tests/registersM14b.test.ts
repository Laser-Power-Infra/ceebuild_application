import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contractZincPct, galvaniserBalances, linkProblems, lotFigures, proposeSplit } from '../src/lib/registers/galvLots';
import { dormancy, latestDate } from '../src/lib/orders/dormant';
import { breakdownHours, downtimeByMonth } from '../src/lib/planning/breakdowns';
import { contractorQuality } from '../src/lib/vendor/contractorQuality';
import { resolveConfirm } from '../src/lib/legacy/poConfirm';

test('lot sent 10 MT, back in trips: balance, actual vs contract zinc %', () => {
  const links = [
    { outId: 1, inId: 11, blackKg: 2000, galvKg: 2140 },
    { outId: 1, inId: 12, blackKg: 2000, galvKg: 2120 },
  ];
  const f = lotFigures(10000, 6.5, links);
  assert.equal(f.blackReturnedKg, 4000);
  assert.equal(f.galvReceivedKg, 4260);
  assert.equal(f.balanceBlackKg, 6000);
  assert.equal(f.actualZincPct, 6.5);
  assert.equal(f.zincDiffPct, 0);
  assert.equal(f.zincRequiredKg, 650);
  assert.equal(f.trips, 2);
  assert.equal(f.status, 'PART_RETURNED');
  assert.equal(lotFigures(10000, null, []).status, 'AT_GALVANISER');
  assert.equal(lotFigures(4000, null, links).status, 'RETURNED');
  assert.equal(lotFigures(3000, null, links).status, 'OVER_RETURNED');
  // a link without galv kg counts for the balance, not for the zinc %
  const g = lotFigures(5000, 6, [{ outId: 1, inId: 1, blackKg: 1000, galvKg: null }]);
  assert.equal(g.actualZincPct, null);
  assert.equal(g.balanceBlackKg, 4000);
});

test('link checks: over-return, other galvaniser, galv less than black', () => {
  const out = { blackSentKg: 10000, linkedBlackKg: 9000, direction: 'OUT', partyKey: 'SOLITARE' };
  const inn = { galvWtKg: 2100, linkedGalvKg: 0, direction: 'IN', partyKey: 'SOLITARE' };
  assert.deepEqual(linkProblems({ blackKg: 1000, galvKg: 1065 }, out, inn), []);
  assert.match(linkProblems({ blackKg: 1500, galvKg: 1600 }, out, inn).join(), /above the 10000 kg sent/);
  assert.match(linkProblems({ blackKg: 500, galvKg: 400 }, out, inn).join(), /cannot be less/);
  assert.match(linkProblems({ blackKg: 500, galvKg: 2200 }, out, inn).join(), /above the 2100 kg on the IN challan/);
  assert.match(linkProblems({ blackKg: 500, galvKg: 520 }, out, { ...inn, partyKey: 'UNIQUE' }).join(), /different galvaniser/);
  assert.match(linkProblems({ blackKg: 500, galvKg: 520 }, { ...out, direction: 'IN' }, inn).join(), /must be an OUT/);
});

test('proposed split of a trip over open lots, oldest first', () => {
  const p = proposeSplit(2120, [
    { outId: 1, balanceBlackKg: 1000, zincPct: 6 },
    { outId: 2, balanceBlackKg: 5000, zincPct: 6 },
  ]);
  assert.deepEqual(p, [
    { outId: 1, blackKg: 1000, galvKg: 1060 },
    { outId: 2, blackKg: 1000, galvKg: 1060 },
  ]);
  assert.deepEqual(proposeSplit(100, [{ outId: 1, balanceBlackKg: 0, zincPct: 6 }]), []);
});

test('contract zinc % from Costing Master GALV_ZINC_PCT', () => {
  const rows = [
    { subject: 'SOLITARE', value: 6, effectiveFrom: '2026-04-01' },
    { subject: 'SOLITARE', value: 6.5, effectiveFrom: '2026-10-01' },
    { subject: 'UNIQUE|FLAT 3MM|IS', value: 9, effectiveFrom: '2026-04-01' },
    { subject: 'UNIQUE|ANGLE|IS', value: 5, effectiveFrom: '2026-04-01' },
    { subject: 'DC POWER|ANGLE', value: 5.5, effectiveFrom: '2026-04-01' },
  ];
  assert.deepEqual(contractZincPct('Solitare', rows, '2026-11-01'), { pct: 6.5, note: null });
  assert.deepEqual(contractZincPct('Solitare', rows, '2026-05-01'), { pct: 6, note: null });
  assert.equal(contractZincPct('Unique', rows, '2026-11-01').pct, null);
  assert.match(String(contractZincPct('Unique', rows, '2026-11-01').note), /differs by item/);
  assert.equal(contractZincPct('DC Power Pvt Ltd', rows, '2026-11-01').pct, 5.5);
  assert.match(String(contractZincPct('Sinha', rows, '2026-11-01').note), /not in Costing Master/);
});

test('zinc due and black due per galvaniser', () => {
  const lot = (black: number, pct: number | null, links: { blackKg: number; galvKg: number | null }[]) =>
    lotFigures(black, pct, links.map((l, i) => ({ outId: 1, inId: i + 1, ...l })));
  const b = galvaniserBalances(
    [
      { partyId: 1, party: 'Solitare', figures: lot(10000, 6, [{ blackKg: 4000, galvKg: 4280 }]) },
      { partyId: 1, party: 'Solitare', figures: lot(5000, null, []) },
      { partyId: 2, party: 'Unique', figures: lot(2000, 8, [{ blackKg: 2000, galvKg: 2160 }]) },
    ],
    [
      { partyId: 1, kg: 500, rate: 300 },
      { partyId: 2, kg: 200, rate: null },
    ],
  );
  const s = b.find((x) => x.party === 'Solitare')!;
  assert.equal(s.blackDueKg, 11000);
  assert.equal(s.zincRequiredKg, 600);
  assert.equal(s.lotsWithoutPct, 1);
  assert.equal(s.zincIssuedKg, 500);
  assert.equal(s.zincDueKg, 100);
  assert.equal(s.zincIssuedRs, 150000);
  assert.equal(s.actualZincPct, 7);
  assert.equal(s.openLots, 2);
  const u = b.find((x) => x.party === 'Unique')!;
  assert.equal(u.zincDueKg, -40); // excess zinc with the galvaniser
  assert.equal(u.blackDueKg, 0);
});

test('dormant open orders', () => {
  assert.deepEqual(dormancy({ poDate: '2026-05-01', lastActivity: '2026-07-01', lastReview: null }, '2026-12-02', 60), {
    since: '2026-07-01',
    idleDays: 154,
    dormant: true,
    closedByReview: false,
  });
  assert.equal(dormancy({ poDate: '2026-05-01', lastActivity: '2026-07-01', lastReview: { decision: 'LIVE', on: '2026-11-30' } }, '2026-12-02', 60).dormant, false);
  assert.equal(dormancy({ poDate: '2026-05-01', lastActivity: null, lastReview: { decision: 'SHORT_CLOSED', on: '2026-11-30' } }, '2026-12-02', 60).closedByReview, true);
  assert.equal(dormancy({ poDate: null, lastActivity: null, lastReview: null }, '2026-12-02', 60).dormant, false);
  assert.equal(latestDate('2026-01-02', null, '2026-03-01T10:00:00Z', ''), '2026-03-01');
});

test('breakdown downtime split by IST month', () => {
  // 31-10 20:00 IST to 01-11 08:00 IST = 4 h in Oct + 8 h in Nov
  const m = downtimeByMonth([{ fromAt: '2026-10-31T14:30:00Z', toAt: '2026-11-01T02:30:00Z' }], '2026-12-02T00:00:00Z');
  assert.equal(m.get('2026-10'), 4);
  assert.equal(m.get('2026-11'), 8);
  // open breakdown runs until now
  const open = downtimeByMonth([{ fromAt: '2026-12-01T18:30:00Z', toAt: null }], '2026-12-02T00:30:00Z');
  assert.equal(open.get('2026-12'), 6);
  assert.equal(breakdownHours({ fromAt: '2026-12-01T00:00:00Z', toAt: '2026-12-01T01:30:00Z' }, '2026-12-02T00:00:00Z'), 1.5);
});

test('contractor scrap / rejection vs allowed (D29) and rework', () => {
  const q = contractorQuality(
    [
      { inputKg: 10000, scrapKg: 250, rejectionKg: 50 },
      { inputKg: 10000, scrapKg: 150, rejectionKg: 50 },
    ],
    [{ kg: 120 }, { kg: null }],
    { scrapPct: null, rejectionPct: 0.4 },
    2,
  );
  assert.equal(q.scrapPct, 2);
  assert.equal(q.scrapOver, false);
  assert.equal(q.rejectionPct, 0.5);
  assert.equal(q.rejectionOver, true);
  assert.equal(q.reworkCount, 2);
  assert.equal(q.reworkKg, 120);
  assert.ok(q.flags.some((f) => /D29 2 % used/.test(f)));
  assert.equal(contractorQuality([], [], { scrapPct: 1, rejectionPct: 1 }, 2).scrapPct, null);
});

test('legacy dispatch PO confirmation', () => {
  const line = { status: 'PO_TO_BE_UPDATED', suggestedPo: ' BA26Y-00001 ' };
  assert.deepEqual(resolveConfirm({ lgRowId: '1', mode: 'SUGGESTED' }, line), { po: 'BA26Y-00001' });
  assert.deepEqual(resolveConfirm({ lgRowId: '1', mode: 'ENTERED', po: '  LPIL/PO/ 123 ' }, line), { po: 'LPIL/PO/ 123' });
  assert.ok('error' in resolveConfirm({ lgRowId: '1', mode: 'ENTERED', po: '' }, line));
  assert.ok('error' in resolveConfirm({ lgRowId: '1', mode: 'ENTERED', po: 'see mail' }, line));
  assert.ok('error' in resolveConfirm({ lgRowId: '1', mode: 'SUGGESTED' }, { status: 'MATCHED_APP_ORDER', suggestedPo: 'X1' }));
  assert.ok('error' in resolveConfirm({ lgRowId: '1', mode: 'SUGGESTED' }, { status: 'PO_TO_BE_UPDATED', suggestedPo: null }));
});

test('customer master: match docket party by name / alias, GST / PAN / phone checks', async () => {
  const { partyIndex, matchParty, cleanGstin, cleanPan, cleanPhone } = await import('../src/lib/vendor/customers');
  const idx = partyIndex([
    { id: 11, name: 'LANARSY INFRA LIMITED', aliases: ['M/S Lanarsy Infra Ltd'] },
    { id: 12, name: 'Laser Power & Infra Limited', aliases: [] },
  ]);
  assert.equal(matchParty('Lanarsy Infra Pvt. Ltd.', idx), 11);
  assert.equal(matchParty('LASER POWER & INFRA PVT. LTD.- (WB)', idx), 12);
  assert.equal(matchParty('Jyoti Structures Limited', idx), null);
  assert.equal(matchParty('', idx), null);
  assert.equal(cleanGstin('19arjps0782r1zq').gst, '19ARJPS0782R1ZQ');
  assert.ok(cleanGstin('19ARJPS0782').error);
  assert.equal(cleanPan('arjps0782r').pan, 'ARJPS0782R');
  assert.equal(cleanPhone('919674735252').phone, '+91 9674735252');
  assert.ok(cleanPhone('12345').error);
});
