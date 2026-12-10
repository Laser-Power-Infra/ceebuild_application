import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DUPLICATE_DOCKET,
  NEW_PO_NO,
  balanceCheck,
  capToFreeStock,
  classifyOrder,
  decideTarget,
  deliveryStateOf,
  isGiPipe,
  isPipe300,
  isRefPo,
  newPoNo,
  parseBalanceInput,
  parseRate,
  parseStateInput,
  pickDocket,
  pickPipeStock,
  pipeKg,
  pipeNos,
  refsIn,
  type BalanceResult,
  type DocketCand,
  type OrderFacts,
  type PipeStockRow,
} from '../src/lib/orders/assamPipe';

test('refsIn: refs in any spelling, not a longer number', () => {
  assert.deepEqual(refsIn('PO NO-BA26Y-00001'), ['BA26Y-00001']);
  assert.deepEqual(refsIn('ba26y 00001 & BD26Y/00001'), ['BA26Y-00001', 'BD26Y-00001']);
  assert.deepEqual(refsIn('BA26Y-000012'), []);
  assert.deepEqual(refsIn('BB26Y-00001'), []);
  assert.deepEqual(refsIn(null), []);
  assert.equal(isRefPo('PO NO-BD26Y-00001'), true);
  assert.equal(isRefPo('PO AWAITED – BD26Y-00001'), false);
});

test('isPipe300: 300 NB pipe spellings; earthing / other sizes are not', () => {
  for (const t of ['Pipe 300 NB (medium)', 'GI PIPE 300MM DIA 5.5M', '300 NB GI pipe', 'G.I. pipe dia 300 mm', 'PIPE300NB', 'GI Pipe 300 mm x 5.5 m'])
    assert.equal(isPipe300(t), true, t);
  for (const t of ['40 mm dia., 3000 mm long GI pipe earth electrode', 'GI Pipe', 'Pipe 30 NB', 'anchor plate (300x300x8mm)', 'GI pipe 150 mm dia', 'Channel 300 mm']) assert.equal(isPipe300(t), false, t);
  assert.equal(isGiPipe('GI Pipe'), true);
  assert.equal(isGiPipe('G.I. pipe 300 NB'), true);
  assert.equal(isGiPipe('Earthing complete with 40mm GI Pipe, 2.5 mts long'), false);
  assert.equal(isGiPipe('IPS Aluminium Pipes 65 mm Dia'), false);
});

test('pipeNos: Nos as is, metres ÷ 5.5 m, kg / blank not counted', () => {
  assert.deepEqual(pipeNos(12, 'Nos'), { nos: 12, how: '12 Nos' });
  assert.equal(pipeNos(10, 'PCS').nos, 10);
  assert.equal(pipeNos(55, 'Mtr').nos, 10);
  assert.equal(pipeNos(1949.4, 'Kg').nos, null);
  assert.match(pipeNos(1949.4, 'Kg').how, /not counted/);
  assert.equal(pipeNos(5, '').nos, null);
  assert.equal(pipeNos(null, 'Nos').nos, null);
});

test('balanceCheck: PO qty − Tally invoices = 38 is a MATCH, with the working', () => {
  const b = balanceCheck({
    ordered: [
      { ref: 'BA26Y-00001', source: 'PO copy lines', nos: 60 },
      { ref: 'BD26Y-00001', source: 'PO copy lines', nos: 40 },
      { ref: 'BD26Y-00001', source: 'Tally sales order', nos: 99 },
    ],
    supplied: [
      { ref: 'BA26Y-00001', source: 'Tally sales invoices', nos: 30 },
      { ref: 'BA26Y-00001', source: 'Tally sales invoices', nos: 12 },
      { ref: 'BD26Y-00001', source: 'Tally sales invoices', nos: 20 },
    ],
    pending: [],
  });
  assert.equal(b.verdict, 'MATCH');
  assert.equal(b.nos, 38);
  assert.equal(b.methods[0].balance, 38); // (60 − 42) + (40 − 20); the second PO source is not added
  assert.match(b.methods[0].working, /BA26Y-00001: 60 \(PO copy lines\) − 42 \(Tally sales invoices\) = 18/);
});

test('balanceCheck: a different figure = DIFFERS; nothing workable = Puja\'s 38', () => {
  const d = balanceCheck({ ordered: [{ ref: 'BA26Y-00001', source: 'PO copy lines', nos: 50 }], supplied: [{ ref: 'BA26Y-00001', source: 'Tally sales invoices', nos: 10 }], pending: [] });
  assert.equal(d.verdict, 'DIFFERS');
  assert.equal(d.nos, null);
  assert.deepEqual(d.noPipeRefs, ['BD26Y-00001']);
  const p = balanceCheck({ ordered: [], supplied: [], pending: [{ ref: 'BA26Y-00001', source: 'Tally SO outstanding – pending', nos: 38 }] });
  assert.equal(p.verdict, 'MATCH');
  assert.equal(p.methods.find((m) => m.method === 'Tally sales order pending')?.balance, 38);
  const n = balanceCheck({ ordered: [], supplied: [{ ref: 'BD26Y-00001', source: 'Tally sales invoices', nos: 62 }], pending: [] });
  assert.equal(n.verdict, 'NOT_COMPUTABLE');
  assert.equal(n.nos, 38);
  assert.match(n.basis, /as given by Puja/);
});

const facts = (o: Partial<OrderFacts>): OrderFacts => ({ orderId: 1, po: 'X', client: null, state: null, project: null, remarks: null, cancelStatus: null, lines: [], aliasRefs: [], linkedRefs: [], ...o });

test('classifyOrder: own PO = candidate; ref only saved / linked on another PO = info; Laser · Assam pipe = near', () => {
  assert.equal(classifyOrder(facts({ po: 'BA26Y-00001', cancelStatus: 'SUPPLY_HISTORY' })).role, 'CANDIDATE');
  assert.equal(classifyOrder(facts({ po: 'BA26Y-00001', cancelStatus: 'SUPPLY_HISTORY' })).live, false);
  assert.equal(classifyOrder(facts({ po: 'AJ26Y-00002', aliasRefs: ['BA26Y-00001'], linkedRefs: ['BD26Y-00001'] })).role, 'INFO');
  assert.equal(classifyOrder(facts({ po: NEW_PO_NO, remarks: 'Balance 38 nos of BA26Y-00001 / BD26Y-00001', lines: ['GI Pipe'] })).role, 'CANDIDATE');
  assert.equal(classifyOrder(facts({ po: 'PO AWAITED – ADV-33SETS', lines: ['Goat proof fencing'] })).role, 'INFO');
  const near = classifyOrder(facts({ po: 'BG26Y-00099', client: 'Laser Power & Infra Limited', state: 'Assam', lines: ['GI Pipe 300 NB × 5.5 m'] }));
  assert.equal(near.role, 'NEAR');
  assert.ok(near.how.includes('Laser · Assam'));
});

const dk = (d: Partial<DocketCand>): DocketCand => ({ id: 1, docketNo: 'CEE-000550', party: 'Laser Power & Infra Limited', strength: 'PLAIN', laserAssam: true, ...d });
const match: BalanceResult = { methods: [], verdict: 'NOT_COMPUTABLE', nos: 38, basis: '38 as given by Puja', noPipeRefs: [] };

test('pickDocket: one Laser · Assam GI pipe docket; the duplicate draft never; several = name one', () => {
  assert.equal(pickDocket([dk({ id: 9, docketNo: DUPLICATE_DOCKET, strength: 'SIZE' }), dk({})]).docket?.docketNo, 'CEE-000550');
  assert.equal(pickDocket([dk({ id: 9, docketNo: DUPLICATE_DOCKET, strength: 'SIZE' })]).docket, null);
  assert.equal(pickDocket([dk({}), dk({ id: 2, docketNo: 'CEE-000551', strength: 'SIZE' })]).docket?.docketNo, 'CEE-000551');
  const two = pickDocket([dk({}), dk({ id: 2, docketNo: 'CEE-000551' })]);
  assert.equal(two.docket, null);
  assert.match(two.why, /2 Laser · Assam dockets/);
  assert.equal(pickDocket([dk({ laserAssam: false })]).docket, null);
  assert.equal(pickDocket([dk({ id: 9, docketNo: DUPLICATE_DOCKET })], 'cee-000547').docket?.id, 9);
  assert.match(pickDocket([dk({})], 'CEE-000999').why, /not found/);
});

test('decideTarget: existing live order, several = confirm, new order needs docket / party / state / balance', () => {
  const party = 'Laser Power & Infra Limited';
  const one = decideTarget({ orders: [{ orderId: 5, po: NEW_PO_NO, role: 'CANDIDATE', live: true, awaited: true, openNos: null }], dockets: [], balance: match, party: null, state: null });
  assert.equal(one.kind, 'EXISTING');
  const closed = decideTarget({ orders: [{ orderId: 5, po: 'BA26Y-00001', role: 'CANDIDATE', live: false, openNos: null }], dockets: [dk({})], balance: match, party, state: 'Assam' });
  assert.equal(closed.kind, 'NEW');
  assert.equal(closed.kind === 'NEW' && closed.docketNo, 'CEE-000550');
  const two = decideTarget({ orders: [{ orderId: 5, po: 'BA26Y-00001', role: 'CANDIDATE', live: true, openNos: 20 }, { orderId: 6, po: 'BD26Y-00001', role: 'CANDIDATE', live: true, openNos: 18 }], dockets: [dk({})], balance: match, party, state: 'Assam' });
  assert.equal(two.kind, 'CONFIRM');
  const short = decideTarget({ orders: [{ orderId: 5, po: 'BA26Y-00001', role: 'CANDIDATE', live: true, openNos: 20 }], dockets: [], balance: match, party, state: 'Assam' });
  assert.equal(short.kind, 'CONFIRM');
  const blind = decideTarget({ orders: [{ orderId: 5, po: 'BA26Y-00001', role: 'CANDIDATE', live: true, openNos: null }], dockets: [], balance: match, party, state: 'Assam' });
  assert.equal(blind.kind, 'CONFIRM');
  const done = decideTarget({ orders: [{ orderId: 5, po: 'BA26Y-00001', role: 'CANDIDATE', live: true, openNos: 0 }], dockets: [dk({})], balance: match, party, state: 'Assam' });
  assert.equal(done.kind, 'NEW');
  const near = decideTarget({ orders: [{ orderId: 7, po: 'BG26Y-00099', role: 'NEAR', live: true, openNos: 38 }], dockets: [dk({})], balance: match, party, state: 'Assam' });
  assert.equal(near.kind, 'CONFIRM');
  const differs = decideTarget({ orders: [], dockets: [dk({})], balance: { ...match, verdict: 'DIFFERS', nos: null, basis: 'Worked-out balance 40 ≠ 38' }, party, state: 'Assam' });
  assert.equal(differs.kind, 'CONFIRM');
  assert.ok(differs.kind === 'CONFIRM' && differs.reasons.some((r) => r.includes('40')));
  const noState = decideTarget({ orders: [], dockets: [dk({})], balance: match, party, state: null });
  assert.equal(noState.kind, 'CONFIRM');
  const noDocket = decideTarget({ orders: [], dockets: [], balance: match, party: null, state: 'Assam' });
  assert.equal(noDocket.kind, 'CONFIRM');
});

const row = (r: Partial<PipeStockRow>): PipeStockRow => ({ id: 1, section: 'Pipe 300 NB (medium)', sectionKey: 'PIPE300NB', lengthMm: 5500, qty: 38, location: 'ceebuild (Kharagpur)', kind: 'FULL', active: true, reservedIndentNo: null, notToCut: null, heldBy: null, ...r });

test('pickPipeStock: free 5,500 mm rows give the 38; reserved / held / other length never', () => {
  const one = pickPipeStock([row({})]);
  assert.equal(one.verdict, 'CLEAR');
  assert.deepEqual(one.take, [{ id: 1, nos: 38, kind: 'FULL' }]);
  const split = pickPipeStock([row({ id: 1, qty: 20 }), row({ id: 2, qty: 30 })]);
  assert.deepEqual(split.take, [{ id: 1, nos: 20, kind: 'FULL' }, { id: 2, nos: 18, kind: 'FULL' }]);
  const best = pickPipeStock([row({ id: 1, qty: 50 }), row({ id: 2, qty: 38 })]);
  assert.deepEqual(best.take, [{ id: 2, nos: 38, kind: 'FULL' }]);
  const blocked = pickPipeStock([row({ id: 1, reservedIndentNo: 'IND-12-STOCK' }), row({ id: 2, heldBy: 'STOCK_ASSIGN request #4 PENDING' }), row({ id: 3, lengthMm: 6000 }), row({ id: 4, notToCut: 'not as per drawing' })]);
  assert.equal(blocked.verdict, 'NONE');
  assert.equal(blocked.reserved, 38);
  assert.deepEqual(blocked.rows.map((r) => r.status), ['RESERVED', 'HELD', 'OTHER_LENGTH', 'NOT_TO_CUT']);
  assert.equal(pickPipeStock([row({ qty: 30 })]).verdict, 'SHORT');
  const already = pickPipeStock([row({ reservedIndentNo: 'IND-77-STOCK' })], { targetIndent: 'IND-77-STOCK' });
  assert.equal(already.verdict, 'ALREADY');
  assert.equal(already.alreadyTarget, 38);
});

test('parseRate / pipeKg', () => {
  assert.equal(parseRate('1,23,456.50'), 123456.5);
  assert.equal(parseRate('Rs. 9,800'), 9800);
  assert.equal(parseRate(''), null);
  assert.equal(parseRate('0'), null);
  assert.equal(parseRate('as per offer'), null);
  assert.equal(pipeKg(35.44, 38), 7406.96);
  assert.equal(pipeKg(null, 38), null);
});

// ------------------------------------------------------------------ Puja 10-12-2026 "assam 38": balance= / state=

/** Live dry run #75: BA26Y-00001 160 ordered − 120 billed; BD26Y-00001 25 − 25 = Tally 40 against Puja's 38. */
const run75 = {
  ordered: [
    { ref: 'BA26Y-00001', source: 'Tally SO outstanding – ordered', nos: 160 },
    { ref: 'BD26Y-00001', source: 'Tally SO outstanding – ordered', nos: 25 },
  ],
  supplied: [
    { ref: 'BA26Y-00001', source: 'Tally sales invoices', nos: 120 },
    { ref: 'BD26Y-00001', source: 'Tally sales invoices', nos: 25 },
  ],
  pending: [],
};
const laser = 'Laser Power & Infra Limited';
const cee368 = dk({ id: 368, docketNo: 'CEE-000368', strength: 'SIZE' });

test('balance=38 with Tally 40: Puja confirmed 38 is booked, Tally figure and difference kept', () => {
  const b = balanceCheck({ ...run75, confirmed: 38 });
  assert.equal(b.verdict, 'CONFIRMED');
  assert.equal(b.nos, 38);
  assert.equal(b.methods[0].balance, 40);
  assert.match(b.basis, /^Puja confirmed 38 nos \(Tally worked-out 40\)/);
  assert.match(b.basis, /40 − 38 = 2 nos/);
  const t = decideTarget({ orders: [], dockets: [cee368], namedDocket: 'CEE-000368', balance: b, party: laser, state: 'Assam' });
  assert.equal(t.kind, 'NEW');
  assert.ok(t.kind === 'NEW' && t.why.includes(NEW_PO_NO));
  const pick = pickPipeStock([row({ id: 73, qty: 38 })], { need: b.nos! });
  assert.equal(pick.verdict, 'CLEAR');
  assert.deepEqual(pick.take, [{ id: 73, nos: 38, kind: 'FULL' }]);
  assert.equal(capToFreeStock(t, b, pick).kind, 'NEW');
  // An existing PO AWAITED order with 38 open takes the confirmed 38 as well.
  assert.equal(decideTarget({ orders: [{ orderId: 5, po: NEW_PO_NO, role: 'CANDIDATE', live: true, awaited: true, openNos: 38 }], dockets: [], balance: b, party: null, state: null }).kind, 'EXISTING');
  assert.equal(newPoNo(38), NEW_PO_NO);
  assert.equal(newPoNo(36), 'PO AWAITED – ADV-300NB-36');
});

test('no balance= keeps DIFFERS (Tally 40 ≠ 38): to confirm, nothing booked', () => {
  const b = balanceCheck(run75);
  assert.equal(b.verdict, 'DIFFERS');
  assert.equal(b.nos, null);
  const t = decideTarget({ orders: [], dockets: [cee368], namedDocket: 'CEE-000368', balance: b, party: laser, state: 'Assam' });
  assert.equal(t.kind, 'CONFIRM');
  assert.ok(t.kind === 'CONFIRM' && t.reasons.some((r) => /40/.test(r) && /≠ 38/.test(r)));
  // capToFreeStock never turns a differing balance into a booking.
  assert.equal(capToFreeStock(t, b, pickPipeStock([row({})])).kind, 'CONFIRM');
});

test('balance= above the free pipes: To confirm, never booked above the free pipes', () => {
  const b = balanceCheck({ ...run75, confirmed: 38 });
  const t = decideTarget({ orders: [], dockets: [cee368], namedDocket: 'CEE-000368', balance: b, party: laser, state: 'Assam' });
  const short = pickPipeStock([row({ id: 73, qty: 30 }), row({ id: 74, qty: 8, reservedIndentNo: 'IND-12-STOCK' })], { need: 38 });
  assert.equal(short.verdict, 'SHORT');
  const capped = capToFreeStock(t, b, short);
  assert.equal(capped.kind, 'CONFIRM');
  assert.ok(capped.kind === 'CONFIRM' && /Puja confirmed 38 nos but only 30 free/.test(capped.reasons[0]) && /8 reserved elsewhere/.test(capped.reasons[0]));
  const forty = balanceCheck({ ...run75, confirmed: 40 });
  const t40 = decideTarget({ orders: [], dockets: [cee368], namedDocket: 'CEE-000368', balance: forty, party: laser, state: 'Assam' });
  assert.equal(capToFreeStock(t40, forty, pickPipeStock([row({ id: 73, qty: 38 })], { need: 40 })).kind, 'CONFIRM');
  // Existing order: pipes already reserved to it count with the free ones.
  const ex = decideTarget({ orders: [{ orderId: 77, po: NEW_PO_NO, role: 'CANDIDATE', live: true, awaited: true, openNos: 38 }], dockets: [], balance: b, party: null, state: null });
  const part = pickPipeStock([row({ id: 1, qty: 20, reservedIndentNo: 'IND-77-STOCK' }), row({ id: 2, qty: 18 })], { need: 38, targetIndent: 'IND-77-STOCK' });
  assert.equal(capToFreeStock(ex, b, part).kind, 'EXISTING');
});

test('balance= / state= inputs: whole pipes and real state names only', () => {
  assert.deepEqual(parseBalanceInput(38), { nos: 38, error: null });
  assert.equal(parseBalanceInput('38 nos').nos, 38);
  assert.deepEqual(parseBalanceInput(undefined), { nos: null, error: null });
  for (const bad of [0, -2, 38.5, 'forty']) assert.ok(parseBalanceInput(bad).error, String(bad));
  assert.deepEqual(parseStateInput('assam'), { state: 'Assam', error: null });
  assert.deepEqual(parseStateInput(''), { state: null, error: null });
  assert.ok(parseStateInput('Barpeta').error);
});

test('state: from the docket delivery state / site / lines, else state= typed; never the billing state, never guessed', () => {
  const fromDs = deliveryStateOf({ docketNo: 'CEE-000368', deliveryState: 'assam', billingState: 'West Bengal' });
  assert.equal(fromDs.state, 'Assam');
  assert.equal(fromDs.source, 'docket CEE-000368 delivery state');
  assert.ok(fromDs.notes.some((n) => /billing \(party\) state West Bengal/.test(n)));
  assert.equal(deliveryStateOf({ docketNo: 'CEE-000368', deliveryLocation: 'Barpeta & Rangia-2, Assam' }).state, 'Assam');
  assert.equal(deliveryStateOf({ docketNo: 'CEE-000368', deliveryLocation: 'Site store, PIN 783380' }).state, 'Assam'); // PIN
  assert.equal(deliveryStateOf({ docketNo: 'CEE-000368', deliveryLocation: 'Bongaigaon' }).state, 'Assam'); // town
  const line = deliveryStateOf({ docketNo: 'CEE-000368', lines: ['GI SPAN pipe Class I A type, 300 mm dia, 5.5 m length – supply to Assam'] });
  assert.equal(line.state, 'Assam');
  assert.match(line.source, /item line/);
  // Billing state alone and a utility spec in a line never give the delivery state.
  const none = deliveryStateOf({ docketNo: 'CEE-000368', billingState: 'Assam', lines: ['GI pipe as per APDCL spec'] });
  assert.equal(none.state, null);
  assert.match(none.why ?? '', /give state=<State>/);
  // Missing on the docket -> state= typed in the box.
  const typed = deliveryStateOf({ docketNo: 'CEE-000368', billingState: 'West Bengal', lines: ['GI SPAN pipe 300 mm dia'], typed: 'Assam' });
  assert.equal(typed.state, 'Assam');
  assert.equal(typed.source, 'state= typed in the box');
  // A typed state different from the docket's = to confirm (null), never one of the two picked.
  const clash = deliveryStateOf({ docketNo: 'CEE-000368', deliveryState: 'Bihar', typed: 'Assam' });
  assert.equal(clash.state, null);
  assert.match(clash.why ?? '', /differs from docket CEE-000368 delivery state \(Bihar\)/);
  // Two states in the lines = not used.
  assert.equal(deliveryStateOf({ docketNo: 'X', lines: ['to Assam', 'to Bihar'] }).state, null);
  // No docket: the ref orders' one state; two different = none.
  assert.equal(deliveryStateOf({ refStates: [{ po: 'BA26Y-00001', state: 'Assam' }] }).state, 'Assam');
  assert.equal(deliveryStateOf({ refStates: [{ po: 'BA26Y-00001', state: 'Assam' }, { po: 'BD26Y-00001', state: 'West Bengal' }] }).state, null);
  // decideTarget carries the reason when the state is missing; the typed state books.
  const b = balanceCheck({ ...run75, confirmed: 38 });
  const t = decideTarget({ orders: [], dockets: [cee368], namedDocket: 'CEE-000368', balance: b, party: laser, state: none.state, stateWhy: none.why });
  assert.equal(t.kind, 'CONFIRM');
  assert.ok(t.kind === 'CONFIRM' && t.reasons.some((r) => /give state=<State>/.test(r)));
  assert.equal(decideTarget({ orders: [], dockets: [cee368], namedDocket: 'CEE-000368', balance: b, party: laser, state: typed.state }).kind, 'NEW');
});
