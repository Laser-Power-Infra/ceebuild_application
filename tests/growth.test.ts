import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LASER_GROUP,
  conversionByParty,
  dormantClients,
  freeCapacity,
  lostByReason,
  parseDays,
  pipelineFunnel,
  quoteFollowupDue,
  targetProgress,
  type PipelineEnquiry,
} from '../src/lib/growth/pipeline';
import { brandOverlaySvg, buildPosterRequest, canMove, companyKey, complianceCheck, normaliseAward, posterCostRs, spendCheck, statusAfterCheck, trackedLink, validityState } from '../src/lib/growth/social';
import { latestL1, priceBand, ratePerKgOf, similarQuotes, spreadByMonth, winLossBy, type QuoteLine } from '../src/lib/growth/pricing';
import { contribution, fig, fmtFig, groupProfit, lastMonths, misDue, previousMonth, wcDays, wcTrend } from '../src/lib/management/kpis';
import { MIS_SECTIONS, misHeadline, misPdf, misSkeleton, pdfSafe } from '../src/lib/management/mis';

const LASER = ['laser power'];
const e = (p: Partial<PipelineEnquiry>): PipelineEnquiry => ({ id: 1, party: 'X', state: null, quotedOn: null, ordered: false, outcome: null, qtyMt: null, value: null, mailDate: null, ...p });

test('Laser orders are clubbed as "Laser (group)" and conversion is by number / qty / value', () => {
  const rows = [
    e({ party: 'Laser Power & Infra Limited', state: 'Bihar', quotedOn: '2026-11-01', ordered: true, qtyMt: 10, value: 100 }),
    e({ party: 'LASER POWER & INFRA LTD', state: 'Assam', quotedOn: '2026-11-02', qtyMt: 10, value: 100 }),
    e({ party: 'ABC Infra', state: 'Odisha', quotedOn: '2026-11-03', outcome: 'LOST', qtyMt: 5, value: 50 }),
    e({ party: 'ABC Infra', state: 'Odisha' }),
  ];
  const c = conversionByParty(rows, LASER);
  assert.equal(c[0].party, LASER_GROUP);
  assert.deepEqual(c[0].states, ['Assam', 'Bihar']);
  assert.equal(c[0].convPctNo, 50);
  assert.equal(c[0].convPctQty, 50);
  assert.equal(c[0].convPctValue, 50);
  const abc = c.find((x) => x.party === 'ABC Infra')!;
  assert.equal(abc.enquiries, 2);
  assert.equal(abc.quoted, 1);
  assert.equal(abc.convPctNo, 0);
  const f = pipelineFunnel(rows, LASER, 7);
  assert.deepEqual(f.laser, { prospects: 0, enquiries: 2, quoted: 2, converted: 1 });
  assert.deepEqual(f.outside, { prospects: 7, enquiries: 2, quoted: 1, converted: 0 });
});

test('quote follow-ups on day 3 / 7 / 15, dormant clients after 90 days', () => {
  const days = parseDays('3, 7,15,x');
  assert.deepEqual(days, [3, 7, 15]);
  assert.equal(quoteFollowupDue('2026-11-30', days, [], '2026-12-02'), null);
  assert.deepEqual(quoteFollowupDue('2026-11-20', days, [], '2026-12-02'), { step: 3, dueOn: '2026-11-23', overdueDays: 9 });
  assert.equal(quoteFollowupDue('2026-11-20', days, [3], '2026-12-02')?.step, 7);
  assert.equal(quoteFollowupDue('2026-11-20', days, [3, 7, 15], '2026-12-02'), null);
  const d = dormantClients(
    [
      { client: 'ABC Infra', poDate: '2026-05-01', value: 10 },
      { client: 'ABC Infra', poDate: '2026-06-01', value: 5 },
      { client: 'Laser Power & Infra Limited', poDate: '2026-11-01', value: 1 },
    ],
    90,
    '2026-12-02',
    LASER,
  );
  assert.equal(d.length, 1);
  assert.equal(d[0].lastOrder, '2026-06-01');
  assert.equal(d[0].value, 15);
});

test('free capacity 30 / 60 / 90 days and target pending', () => {
  const w = freeCapacity([{ balanceMt: 50, due: '2026-12-20' }, { balanceMt: 40, due: '2027-02-01' }, { balanceMt: 10, due: null }], 5, 26, '2026-12-02');
  assert.equal(w[0].capacityMt, 130);
  assert.equal(w[0].bookedMt, 60);
  assert.equal(w[0].freeMt, 70);
  assert.equal(w[2].bookedMt, 100);
  assert.deepEqual(targetProgress(null, 10, 0.5), { pct: null, onTrack: null });
  assert.deepEqual(targetProgress(100, 60, 0.5), { pct: 60, onTrack: true });
  const l = lostByReason([{ month: '2026-11', reasonCode: 'PRICE' }, { month: '2026-11', reasonCode: null }, { month: '2026-12', reasonCode: 'PRICE' }]);
  assert.equal(l[0].month, '2026-12');
  assert.deepEqual(l[1].counts, { PRICE: 1, UNCODED: 1 });
});

test('social compliance: Ceebuild only, no Laser, no client name unless reference allowed', () => {
  const base = { platform: 'LINKEDIN' as const, clientNames: ['ABC Infra Projects', 'Laser Power & Infra Limited'], referenceAllowed: [], banned: ['laser'], brandName: 'Ceebuild' };
  assert.deepEqual(complianceCheck({ ...base, body: 'Ceebuild dispatched 40 MT of galvanised structures this week.' }), []);
  const bad = complianceCheck({ ...base, body: 'Laser group supplied ABC Infra Projects, vehicle WB 23 AB 1234, Dwg No. CB/531/AD-01' });
  const codes = bad.map((x) => x.code).sort();
  assert.deepEqual(codes, ['BANNED_WORD', 'CLIENT_NAME', 'DRAWING_NO', 'NO_BRAND', 'VEHICLE_NO']);
  assert.deepEqual(complianceCheck({ ...base, referenceAllowed: ['ABC Infra Projects'], body: 'Ceebuild for ABC Infra Projects' }), []);
  assert.equal(statusAfterCheck(bad), 'CHECK_FAILED');
  assert.equal(statusAfterCheck([]), 'PENDING_APPROVAL');
  assert.equal(canMove('PENDING_APPROVAL', 'APPROVED'), true);
  assert.equal(canMove('DRAFT', 'PUBLISHED'), false);
  assert.equal(trackedLink('https://ceebuild.in/x', 'LINKEDIN', 4), 'https://ceebuild.in/x?utm_source=linkedin&utm_medium=social&utm_campaign=post-4');
});

test('poster request builder, spend cap and brand overlay (no API call)', () => {
  const s = { model: 'gpt-image-1', size: '1024x1024', quality: 'medium', usdPerImage: 0.05, usdInr: 85, monthlyCapRs: 100 };
  const r = buildPosterRequest({ purpose: 'GENERIC', brief: 'Tower parts', options: 5 }, s);
  assert.equal(r.endpoint, 'generations');
  assert.equal(r.body.n, 3);
  assert.match(String(r.body.prompt), /No text, no letters, no logos/);
  assert.equal(buildPosterRequest({ purpose: 'OUR_WORK', brief: 'x', options: 2, photoKey: 'k' }, s).endpoint, 'edits');
  assert.equal(posterCostRs(3, s), 12.75);
  assert.equal(spendCheck(0, 10, null).ok, false);
  assert.equal(spendCheck(95, 10, 100).ok, false);
  assert.equal(spendCheck(80, 10, 100).ok, true);
  const o = brandOverlaySvg({ companyName: 'Ceebuild & Co', tagline: null, phone: null, email: null, website: null, primaryColor: '#0f3d7a', textColor: '#fff' }, 1000, 1000);
  assert.match(o.svg, /Ceebuild &amp; Co/);
  assert.match(o.svg, /tagline pending/);
  assert.equal(o.logoBox.y > 800, true);
});

test('vendor registration validity, tender award normalising, company key', () => {
  assert.equal(validityState(null, '2026-12-02', 30).state, 'NO_DATE');
  assert.equal(validityState('2026-12-01', '2026-12-02', 30).state, 'EXPIRED');
  assert.equal(validityState('2026-12-20', '2026-12-02', 30).state, 'DUE');
  assert.equal(validityState('2027-06-20', '2026-12-02', 30).state, 'VALID');
  assert.equal(companyKey('M/s. ABC Infra Pvt. Ltd.'), companyKey('ABC INFRA PRIVATE LIMITED'));
  const a = normaliseAward({ tenderNo: 'T-1', awardedTo: 'ABC', title: 'RDSS 33kV line with tower structures', value: '1,20,000', awardDate: '2026-11-01' }, ['structure', 'tower']);
  assert.equal(a?.structureHeavy, true);
  assert.equal(a?.valueRs, 120000);
  assert.equal(normaliseAward({ tenderNo: 'T-1', title: 'x' }, []), null);
});

test('pricing intelligence: similar quotes, L1, bands, win / loss, spread', () => {
  const q = (p: Partial<QuoteLine>): QuoteLine => ({ docketId: 1, docketNo: 'D1', party: 'A', state: 'Bihar', item: 'ISMC 100 channel', quotedOn: '2026-11-01', ratePerKg: 80, rate: 80, uom: 'kg', outcome: 'WON', ...p });
  const lines = [q({ docketId: 2, quotedOn: '2026-10-01' }), q({ docketId: 3, quotedOn: '2026-11-15', outcome: 'LOST', ratePerKg: 86 }), q({ docketId: 4, item: 'Danger plate', quotedOn: '2026-11-20' }), q({ docketId: 9, quotedOn: '2026-11-30' })];
  const s = similarQuotes('ISMC 100 channel galvanised', lines, 9);
  assert.deepEqual(s.map((x) => x.docketId), [3, 2]);
  assert.equal(latestL1('ISMC 100 channel', [{ item: 'ISMC 100 channel', party: 'A', competitor: 'Z', l1RatePerKg: 78, ourRatePerKg: 86, date: '2026-11-16' }])?.l1RatePerKg, 78);
  assert.equal(priceBand(82.4, 5), '80–85');
  assert.equal(priceBand(null, 5), 'Unknown');
  const wl = winLossBy(lines, (l) => l.state ?? '');
  assert.equal(wl[0].winPct, 75);
  const sp = spreadByMonth([{ month: '2026-11', amount: 8000, kg: 100 }], [{ month: '2026-11', amount: 5500, kg: 100 }, { month: '2026-10', amount: 1, kg: 0 }]);
  assert.deepEqual(sp, [{ month: '2026-11', realisedPerKg: 80, rmPerKg: 55, spreadPerKg: 25 }]);
  assert.equal(ratePerKgOf(80000, 'MT', null), 80);
  assert.equal(ratePerKgOf(1000, 'set', 12.5), 80);
  assert.equal(ratePerKgOf(1000, 'set', null), null);
});

test('management figures: "–" with reason, working capital days, months', () => {
  const f = fig('EBITDA', null, 'Rs', 'P&L not imported from Tally (rule)');
  assert.equal(fmtFig(f), '–');
  assert.equal(f.reason, 'P&L not imported from Tally (rule)');
  assert.equal(fmtFig(fig('Sales', 250000, 'Rs')), 'Rs 2.50 lakh');
  assert.equal(wcDays(300, 900, 90), 30);
  assert.equal(wcDays(300, 0, 90), null);
  assert.deepEqual(lastMonths('2026-02', 3), ['2025-12', '2026-01', '2026-02']);
  assert.equal(previousMonth('2026-01-05'), '2025-12');
  assert.equal(misDue('2026-11', '2026-12-04', 5), false);
  assert.equal(misDue('2026-11', '2026-12-05', 5), true);
  const t = wcTrend([{ month: '2026-10', sales: 450, purchase: 300 }, { month: '2026-11', sales: 450, purchase: 300 }], [{ month: '2026-11', receivable: 300, payable: 100 }], ['2026-10', '2026-11']);
  assert.equal(t[0].debtorDays, null);
  assert.equal(t[1].debtorDays, 30);
  assert.equal(t[1].creditorDays, 15);
  assert.equal(contribution(100, [20, null]), null);
  assert.equal(contribution(100, [20, 30]), 50);
  const g = groupProfit([{ key: 'A', revenue: 100, cost: 80 }, { key: 'A', revenue: 100, cost: 90 }, { key: 'B', revenue: 50, cost: 10 }]);
  assert.deepEqual(g[0], { key: 'A', revenue: 200, cost: 170, profit: 30, marginPct: 15, count: 2 });
});

test('capability profile: Ceebuild only, client name only when reference allowed', async () => {
  const { referenceLine, capabilityPdf } = await import('../src/lib/growth/capabilityPdf');
  const banned = ['laser'];
  assert.equal(referenceLine({ client: 'ABC Infra', referenceAllowed: false, state: 'Bihar', project: 'RDSS', mt: 12, completedOn: '2026-10-01' }, banned), 'EPC / utility, Bihar – RDSS – 12.0 MT – completed 2026-10');
  assert.equal(referenceLine({ client: 'ABC Infra', referenceAllowed: true, state: null, project: null, mt: null, completedOn: null }, banned), 'ABC Infra');
  assert.equal(referenceLine({ client: 'Laser Power & Infra Limited', referenceAllowed: true, state: 'Assam', project: 'Laser APDCL', mt: null, completedOn: null }, banned), 'EPC / utility, Assam – APDCL');
  const bytes = await capabilityPdf({ brand: { companyName: 'Ceebuild', tagline: null, phone: null, email: null, website: null, primaryColor: '#0f3d7a', textColor: '#fff' }, machines: [{ name: 'Shearing', operation: 'SHEARING', units: 2, capacity: null }], references: [], capacityMtPerMonth: null, banned });
  assert.equal(Buffer.from(bytes.slice(0, 5)).toString(), '%PDF-');
});

test('MIS has 9 sections and renders a PDF', async () => {
  assert.equal(MIS_SECTIONS.length, 9);
  const d = misSkeleton('2026-11', '2026-12-05T06:00:00.000Z');
  d.sections[1].figures.push(fig('Sales (T01)', null, 'Rs', 'Tally T01 not loaded'));
  d.sections[2].tables.push({ title: 'Top orders', head: ['PO', 'Balance MT'], rows: [['PO→1', '12.5']] });
  assert.match(misHeadline(d), /Nov 2026/);
  assert.equal(pdfSafe('₹ 5 → x'), 'Rs  5 -> x');
  const bytes = await misPdf(d, { commentary: null, commentaryApproved: false, locked: true, company: 'Ceebuild Company' });
  assert.equal(Buffer.from(bytes.slice(0, 5)).toString(), '%PDF-');
});
