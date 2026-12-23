import { test } from 'node:test';
import assert from 'node:assert/strict';
import { executedOf } from '../src/lib/dispatch/executed';
import { candidatesFor, dedupeOuts, itemsFit, kgFits, matchOuts, sizeKeys, unbilledSummary, vehicleIn, type BillDoc, type OutLink, type OutMove, type UnbilledSettings } from '../src/lib/dispatch/unbilled';

const S: UnbilledSettings = { invoiceDays: 15, returnDays: 60, tolPct: 1, awaitDays: 7, galvGainPct: 10, dupDays: 3 };
const same = (a: { party: string | null }, b: { party: string | null }) => (a.party ?? '').toUpperCase() === (b.party ?? '').toUpperCase();
const out = (p: Partial<OutMove> & { id: string }): OutMove => ({ source: 'APP', kind: 'SALE', date: '2026-11-01', partyId: null, party: 'LASER', kg: 10000, vehicle: null, challanNo: null, invoiceNo: null, items: [], orderId: null, rsPerKg: 60, rateBasis: 'order', ...p });
const doc = (p: Partial<BillDoc> & { id: string }): BillDoc => ({ type: 'INVOICE', date: '2026-11-02', partyId: null, party: 'LASER', kg: 10000, items: [], docNo: p.id, value: 600000, source: 'Tally sales', ...p });

test('executed = Tally invoices mapped (+ before Tally data); app dispatch alone is not executed', () => {
  assert.deepEqual(executedOf({ tallyFrom: '2025-04-01', tallyKg: 8000, preTallyOutKg: 0, outKg: 12000 }).kg, 8000);
  assert.equal(executedOf({ tallyFrom: '2025-04-01', tallyKg: 0, preTallyOutKg: 0, outKg: 12000 }).kg, 0);
  assert.equal(executedOf({ tallyFrom: '2025-04-01', tallyKg: 0, preTallyOutKg: 0, outKg: 12000 }).source, 'NONE');
  const both = executedOf({ tallyFrom: '2025-04-01', tallyKg: 5000, preTallyOutKg: 3000, outKg: 9000 });
  assert.equal(both.kg, 8000);
  assert.equal(both.source, 'TALLY_AND_PRE');
  // Tally sales not loaded: the dispatch records, labelled as such (never a silent 0)
  const nt = executedOf({ tallyFrom: null, tallyKg: null, preTallyOutKg: null, outKg: 4000 });
  assert.equal(nt.kg, 4000);
  assert.match(nt.label, /not loaded/);
});

test('size keys, item fit, vehicle in a text', () => {
  assert.deepEqual(sizeKeys('MS Angle 50x50x6'), ['50X50X6']);
  assert.deepEqual(sizeKeys('Flat 25 X 3.0'), ['25X3']);
  assert.ok(sizeKeys('MC 100 channel').includes('ISMC100'));
  assert.ok(itemsFit(['Angle 50x50x6'], ['MS ANGLE 50X50X6 GI']));
  assert.ok(!itemsFit(['Angle 50x50x6'], ['Angle 65x65x6']));
  assert.ok(itemsFit([], ['Angle 65x65x6']), 'no sizes on one side = not blocking');
  assert.equal(vehicleIn('sent by WB 23 C 4567 to Sinha'), 'WB23C4567');
  assert.equal(vehicleIn('no vehicle'), null);
});

test('weight ±tolerance; galvanised return may be heavier by the zinc band', () => {
  assert.ok(kgFits(10000, 10090, S));
  assert.ok(!kgFits(10000, 10200, S));
  assert.ok(!kgFits(10000, 9850, S));
  assert.ok(kgFits(10000, 10600, S, true));
  assert.ok(!kgFits(10000, 11200, S, true));
});

test('invoice within 15 days, same party, weight ±1 % = auto; later / other party = not', () => {
  const o = out({ id: 'A' });
  const used = new Set<string>();
  assert.equal(candidatesFor(o, [doc({ id: 'I1', date: '2026-11-10' })], used, S, same).length, 1);
  assert.equal(candidatesFor(o, [doc({ id: 'I2', date: '2026-11-20' })], used, S, same).length, 0, 'over 15 days');
  assert.equal(candidatesFor(o, [doc({ id: 'I3', date: '2026-10-30' })], used, S, same).length, 0, 'before the OUT');
  assert.equal(candidatesFor(o, [doc({ id: 'I4', party: 'OTHER' })], used, S, same).length, 0);
  assert.equal(candidatesFor(o, [doc({ id: 'I5', kg: 10500 })], used, S, same).length, 0);
  // a sale is not closed by a return
  assert.equal(candidatesFor(o, [doc({ id: 'R1', type: 'RETURN' })], used, S, same).length, 0);
});

test('invoice no. written on the dispatch wins', () => {
  const o = out({ id: 'A', invoiceNo: 'CB/25-26/0012' });
  const c = candidatesFor(o, [doc({ id: 'X', docNo: 'CB-25-26-0012', kg: 9000 }), doc({ id: 'Y', kg: 10000 })], new Set(), S, same);
  assert.equal(c.length, 1);
  assert.equal(c[0].rule, 'Invoice no.');
  assert.equal(c[0].docs[0].id, 'X');
});

test('galvaniser OUT closed by its return within 60 days, also in parts', () => {
  const o = out({ id: 'G', kind: 'GALV', party: 'SINHA', kg: 5000 });
  const one = candidatesFor(o, [doc({ id: 'R1', type: 'RETURN', party: 'SINHA', date: '2026-12-10', kg: 5300 })], new Set(), S, same);
  assert.equal(one.length, 1);
  const parts = candidatesFor(o, [doc({ id: 'R2', type: 'RETURN', party: 'SINHA', date: '2026-11-15', kg: 2600 }), doc({ id: 'R3', type: 'RETURN', party: 'SINHA', date: '2026-11-25', kg: 2700 })], new Set(), S, same);
  assert.equal(parts.length, 1);
  assert.equal(parts[0].rule, 'Return in parts');
  assert.equal(candidatesFor(o, [doc({ id: 'R4', type: 'RETURN', party: 'SINHA', date: '2027-01-15', kg: 5300 })], new Set(), S, same).length, 0, 'over 60 days');
});

test('unmatched: 0–7 days amber "Awaiting bill", older red; recorded links and marks close it', () => {
  const outs = [out({ id: 'A', date: '2026-12-01', kg: 7000 }), out({ id: 'B', date: '2026-11-01', kg: 8000 }), out({ id: 'C', date: '2026-11-01', kg: 9000 }), out({ id: 'D', date: '2026-11-03', kg: 4000 })];
  const docs = [doc({ id: 'I9', date: '2026-11-05', kg: 4000 })];
  const links = new Map<string, OutLink>([['C', { outId: 'C', kind: 'MARK', docIds: [], label: 'Sample: trial lot', by: 'Accounts', pendingAdmin: true }]]);
  const r = matchOuts(outs, docs, links, S, '2026-12-06', same);
  const by = Object.fromEntries(r.map((x) => [x.out.id, x]));
  assert.equal(by.A.state, 'AWAITING');
  assert.equal(by.A.tone, 'amber');
  assert.equal(by.B.state, 'UNBILLED');
  assert.equal(by.B.tone, 'red');
  assert.equal(by.C.state, 'MARKED');
  assert.equal(by.D.state, 'BILLED');
  assert.ok(by.D.autoNew);
  const s = unbilledSummary(r);
  assert.equal(s.lots, 2);
  assert.equal(s.kg, 15000);
  assert.equal(s.value, 15000 * 60);
  assert.equal(s.red, 1);
  assert.equal(s.amber, 1);
});

test('one invoice closes one OUT only; two candidates = Fix, not auto', () => {
  const outs = [out({ id: 'A', date: '2026-11-01' }), out({ id: 'B', date: '2026-11-02' })];
  const r = matchOuts(outs, [doc({ id: 'I1', date: '2026-11-03' })], new Map(), S, '2026-12-06', same);
  assert.equal(r.filter((x) => x.state === 'BILLED').length, 1);
  const two = matchOuts([out({ id: 'A' })], [doc({ id: 'I1', date: '2026-11-03' }), doc({ id: 'I2', date: '2026-11-04' })], new Map(), S, '2026-12-06', same);
  assert.equal(two[0].state, 'UNBILLED');
  assert.equal(two[0].candidates.length, 2);
  // a doc already linked to another OUT is not offered again
  const taken = matchOuts([out({ id: 'A' })], [doc({ id: 'I1' })], new Map([['Z', { outId: 'Z', kind: 'INV', docIds: ['I1'], label: 'x', by: 'y', pendingAdmin: false }]]), S, '2026-12-06', same);
  assert.equal(taken.find((x) => x.out.id === 'A')!.state, 'UNBILLED');
});

test('the same lot in App, Gate sheet and Tally counts once; two trucks of a day stay two', () => {
  const outs = [
    out({ id: 'APP1', source: 'APP', kg: 20000, vehicle: 'WB23C4567' }),
    out({ id: 'APP2', source: 'APP', kg: 20000, vehicle: 'WB11A1111' }),
    out({ id: 'GATE1', source: 'GATE', kg: 20050, vehicle: 'WB23C4567' }),
    out({ id: 'GATE2', source: 'GATE', kg: 19990 }),
    out({ id: 'TL1', source: 'TALLY', kg: 20000, date: '2026-11-02' }),
    out({ id: 'TL2', source: 'TALLY', kg: 20000, date: '2026-11-02' }),
    out({ id: 'TL3', source: 'TALLY', kg: 20000, date: '2026-11-10' }),
  ];
  const { kept, dropped } = dedupeOuts(outs, same, S);
  assert.deepEqual(kept.map((k) => k.id).sort(), ['APP1', 'APP2', 'TL3']);
  assert.equal(dropped.length, 4);
});

// Puja 19-12-2026: unbilled dispatch is declared only on extra load from the factory – galvaniser / job-work sends are out.
test('only factory loads count as unbilled dispatch', async () => {
  const { isFactoryDispatch } = await import('../src/lib/dispatch/unbilled');
  assert.equal(isFactoryDispatch('SALE'), true);
  assert.equal(isFactoryDispatch('SCRAP'), true);
  assert.equal(isFactoryDispatch(null), true);
  assert.equal(isFactoryDispatch('GALV'), false);
  assert.equal(isFactoryDispatch('JOBWORK'), false);
});

// Puja 19-12-2026 "map both, reflect as an option": a galvaniser send maps to its return (auto when one fits) or to a
// customer invoice (direct to site) offered as an option only; the tile counts factory loads only.
test('galvaniser send: return auto-links, direct-to-site invoice is an option, tile counts factory loads only', () => {
  const g = out({ id: 'G1', kind: 'GALV', party: 'SINHA', kg: 10000 });
  const inv = doc({ id: 'S1', party: 'LASER', kg: 10500, date: '2026-11-10' });
  const ret = doc({ id: 'R1', type: 'RETURN', party: 'SINHA', kg: 10600, date: '2026-11-08', source: 'Tally' });
  const opt = candidatesFor(g, [inv], new Set(), S, same);
  assert.equal(opt.length, 1);
  assert.equal(opt[0].confirm, true);
  assert.match(opt[0].rule, /Direct to site/);
  const onlyOpt = matchOuts([g], [inv], new Map(), S, '2026-12-19', same)[0];
  assert.equal(onlyOpt.autoNew, false);
  assert.equal(onlyOpt.candidates.length, 1);
  const withRet = matchOuts([g], [inv, ret], new Map(), S, '2026-12-19', same)[0];
  assert.equal(withRet.autoNew, true);
  assert.equal(withRet.state, 'RETURNED');
  const sale = out({ id: 'D1', kg: 5000 });
  const rows = matchOuts([g, sale], [], new Map(), S, '2026-12-19', same);
  const sum = unbilledSummary(rows);
  assert.equal(sum.lots, 1);
  assert.equal(sum.kg, 5000);
});

test('bills in SET / NOS take the weight from the dispatch records (UA25Y-00013, 23-12-2026)', () => {
  const x = executedOf({ tallyFrom: '2025-04-01', tallyKg: null, preTallyOutKg: 0, outKg: 48000, unweighedLines: 9 });
  assert.equal(x.kg, 48000);
  assert.equal(x.source, 'TALLY_SETS');
  // all lines in kg: the dispatch record still never counts as executed by itself
  assert.equal(executedOf({ tallyFrom: '2025-04-01', tallyKg: 5000, preTallyOutKg: 0, outKg: 9000, unweighedLines: 0 }).kg, 5000);
});
