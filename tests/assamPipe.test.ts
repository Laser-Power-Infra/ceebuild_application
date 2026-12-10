import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DUPLICATE_DOCKET,
  NEW_PO_NO,
  balanceCheck,
  classifyOrder,
  decideTarget,
  isGiPipe,
  isPipe300,
  isRefPo,
  parseRate,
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
