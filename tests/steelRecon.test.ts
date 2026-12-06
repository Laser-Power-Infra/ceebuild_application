import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchReceipts, steelRecon, type SteelReconInput } from '../src/lib/finance/steelRecon';

const base = (o: Partial<SteelReconInput> = {}): SteelReconInput => ({
  tally: { asOn: '2026-11-30', kg: 100000, lastDataDate: '2026-11-30' },
  factory: { kg: 100000, parts: [] },
  receipts: [],
  purchases: [],
  payments: [],
  cutByMonth: [],
  tallyConsumedByMonth: [],
  dispatch: [],
  scrap: [],
  partyOf: (n) => n,
  avgRate: 60,
  matchDays: 15,
  qtyTolPct: 1,
  escalatePct: 2,
  billingFlagPct: 5,
  today: '2026-12-06',
  ...o,
});
const rc = (id: number, inv: string | null, kg: number, date = '2026-11-10', supplier = 'Aanchal Steel') => ({ id, receiptNo: `R${id}`, date, supplier, invoiceNo: inv, kg, rate: null, href: `/r/${id}` });
const tp = (key: string, inv: string | null, kg: number, date = '2026-11-12', party = 'AANCHAL STEEL PVT LTD') => ({ key, voucherNo: `V${key}`, date, party, invoiceNo: inv, kg, amount: kg * 60, href: `/t/${key}` });

test('receipt ↔ Tally purchase by invoice no., else party + kg + date', () => {
  const m = matchReceipts([rc(1, 'AS/0012', 5000), rc(2, null, 3000), rc(3, 'X9', 2000)], [tp('a', 'AS-12', 5000), tp('b', null, 3010)], (n) => n, 15, 1);
  assert.equal(m.pairs.length, 2);
  assert.deepEqual(m.receiptsOnly.map((r) => r.receiptNo), ['R3']);
  assert.equal(m.tallyOnly.length, 0);
});

test('a: receipt not in Tally, vendor already paid against the invoice is called out', () => {
  const r = steelRecon(base({ factory: { kg: 105000, parts: [] }, receipts: [rc(1, 'AS/77', 5000)], payments: [{ party: 'Aanchal Steel', billRef: 'AS-77', date: '2026-11-20', amount: 300000, voucherNo: 'PMT-5' }] }));
  const a = r.lines.find((l) => l.kind === 'PURCHASE_NOT_IN_TALLY')!;
  assert.equal(a.effectKg, -5000);
  assert.match(a.note, /PAID in Tally/);
  assert.equal(a.owner, 'Accounts');
  assert.equal(r.diffKg, -5000);
  assert.equal(r.unexplainedKg, 0, 'whole difference explained by the missing purchase');
  assert.equal(r.escalate, false);
});

test('b, c, d, e lines and the unexplained rest with escalation above the setting', () => {
  const r = steelRecon(base({
    tally: { asOn: '2026-11-30', kg: 120000, lastDataDate: '2026-11-30' },
    purchases: [tp('z', 'INV-1', 4000)],
    dispatch: [{ doc: 'Invoice CB/1', date: '2026-11-15', party: 'Laser', appKg: 2000, tallyKg: 0, href: '/o' }],
    scrap: [{ doc: 'Scrap sale S1', date: '2026-11-18', party: 'Buyer', appKg: 500, tallyKg: 0, href: '/s' }],
  }));
  const kinds = r.lines.map((l) => l.kind);
  for (const k of ['TALLY_NOT_IN_FACTORY', 'DISPATCH_DIFF', 'SCRAP_DIFF', 'UNEXPLAINED']) assert.ok(kinds.includes(k as never), k);
  // diff 20000 = 4000 + 2000 + 500 + 13500 unexplained (Tally books no consumption – no c line)
  assert.equal(r.unexplainedKg, 13500);
  assert.equal(r.escalate, true);
  assert.equal(r.lines.find((l) => l.kind === 'UNEXPLAINED')!.owner, 'Puja (escalated)');
});

test('Tally stock not loaded: says so with the last data date, never "–"', () => {
  const r = steelRecon(base({ tally: { asOn: null, kg: null, lastDataDate: '2026-11-30' } }));
  assert.equal(r.loaded, false);
  assert.equal(r.notLoadedText, 'Tally stock not loaded – last data up to 30-11-2026');
  assert.equal(r.diffKg, null);
});

test('d: sale 5 MT in Tally, 4.98 MT out of the factory – the 20 kg is explained automatically, not unexplained', () => {
  const r = steelRecon(base({ tally: { asOn: '2026-11-30', kg: 99980, lastDataDate: '2026-11-30' }, dispatch: [{ doc: 'Invoice CB/5', date: '2026-11-20', party: 'Laser', appKg: 4980, tallyKg: 5000, href: '/o' }] }));
  // factory 100000 (reduced by 4980), Tally 99980 – i.e. Tally reduced by 20 kg more
  const auto = r.lines.find((l) => l.autoOk)!;
  assert.equal(auto.kind, 'DISPATCH_DIFF');
  assert.equal(auto.effectKg, -20);
  assert.equal(r.unexplainedKg, 0);
  assert.equal(r.byKind.DISPATCH_DIFF.count, 0, 'nothing to fix');
  assert.equal(r.byKind.DISPATCH_DIFF.effectKg, 0, 'not a stock gap');
  assert.equal(r.profitAdjLines, 1);
  if (auto.profitRs != null) assert.ok(auto.profitRs > 0, 'billed 20 kg more than sent = profit gain');
});

test('d: billing differs by more than 5 % – flagged with a Fix, not a profit adjustment', () => {
  const r = steelRecon(base({ tally: { asOn: '2026-11-30', kg: 99400, lastDataDate: '2026-11-30' }, dispatch: [{ doc: 'Invoice CB/6', date: '2026-11-20', party: 'Laser', appKg: 9400, tallyKg: 10000, href: '/o' }] }));
  assert.equal(r.byKind.DISPATCH_DIFF.count, 1);
  assert.equal(r.profitAdjLines, 0);
  assert.match(r.lines.find((l) => l.kind === 'DISPATCH_DIFF')!.note, /more than 5 %/);
});

test('d: 3 % billing difference (above qty tolerance, below 5 %) = profit adjustment only', () => {
  const r = steelRecon(base({ tally: { asOn: '2026-11-30', kg: 99700, lastDataDate: '2026-11-30' }, dispatch: [{ doc: 'Invoice CB/7', date: '2026-11-20', party: 'Laser', appKg: 9700, tallyKg: 10000, href: '/o' }] }));
  assert.equal(r.byKind.DISPATCH_DIFF.count, 0);
  assert.equal(r.profitAdjLines, 1);
  assert.equal(r.unexplainedKg, 0);
});

test('d: billed in PCS / SET in Tally – listed for the mapping review, no kg effect', () => {
  const r = steelRecon(base({ dispatch: [{ doc: 'Invoice CB/9', date: '2026-11-20', party: 'KESCo', appKg: 3500, tallyKg: 0, href: '/o', tallyUnit: 'SET' }] }));
  const d = r.lines.find((l) => l.kind === 'DISPATCH_DIFF')!;
  assert.equal(d.effectKg, 0);
  assert.match(d.note, /kg-per-set mapping/);
  assert.equal(r.unexplainedKg, 0);
});

test('opening-stock date 24-11-2026: older documents are "before app – for information", not gaps', () => {
  const r = steelRecon(base({
    fromDate: '2026-11-24',
    tally: { asOn: '2026-11-30', kg: 102000, lastDataDate: '2026-11-30' },
    purchases: [tp('old', 'INV-OLD', 4000, '2026-10-05'), tp('new', 'INV-NEW', 2000, '2026-11-26')],
  }));
  const old = r.lines.find((l) => l.doc.includes('INV-OLD'))!;
  const nw = r.lines.find((l) => l.doc.includes('INV-NEW'))!;
  assert.equal(old.beforeApp, true);
  assert.equal(old.owner, 'Before app – for information');
  assert.equal(nw.beforeApp, undefined);
  assert.equal(r.byKind.TALLY_NOT_IN_FACTORY.count, 1, 'only the one after the opening stock');
  assert.equal(r.unexplainedKg, 0, 'diff 2000 = the new purchase only');
});
