import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMarkPriorityMap, stagePriorityLabel } from '../src/lib/planning/markPriority';
import { comparePriorityKey, orderRankOf, rankStageRows, sortStageRows, stagePriority, type OrderPriorityLite, type StagePriorityCtx } from '../src/lib/planning/stagePriority';
import { planBars, sortOpen, type OpenLine } from '../src/lib/planning/dailyPlan';
import { machineDays, sortItems, type DayItem, type DayMachine } from '../src/lib/planning/machineDays';

// Stage-wise priority (backlog 3.9, Puja 08/09-12-2026: "against the offer already submitted to lanarsy the priority will
// be marked as 1" · "stage wise priority marking will also be reqd"). Resolution: stage mark priority > mark priority >
// order priority (Admin) > forecast.

const LANARSY = 112;
const UPCL = 200;
const KESCO = 300;

const marks = buildMarkPriorityMap([
  // First supply offered to Lanarsy: P1 at every stage.
  { orderId: LANARSY, markNo: 'SC-1', stage: null, priority: 1 },
  // A stage-only push: CL-12 is P2 at galvanising OUT only.
  { orderId: UPCL, markNo: 'CL-12', stage: 'GALVANISING', priority: 2 },
  // P1 everywhere, but held back to P3 at packing.
  { orderId: LANARSY, markNo: 'R09', stage: null, priority: 1 },
  { orderId: LANARSY, markNo: 'R09', stage: 'PACKING', priority: 3 },
]);
const orders = new Map<number, OrderPriorityLite>([
  [LANARSY, { priority: 'LOW', source: 'AUTO' }],
  [UPCL, { priority: 'HIGH', source: 'MANUAL' }],
  [KESCO, { priority: 'NORMAL', source: 'AUTO', due: '2026-12-20' }],
]);
const ctx = (stage: string | null): StagePriorityCtx => ({ stage, marks, orders });

test('resolution: stage mark priority > mark priority > order priority (Admin) > forecast > none', () => {
  // 1. stage-specific
  const a = stagePriority({ orderId: UPCL, markNo: 'cl-12 ' }, ctx('GALVANISING'));
  assert.equal(a.markPriority, 2);
  assert.equal(a.source, 'MARK_STAGE');
  assert.equal(a.badge, 'P2');
  assert.match(a.why, /Galvanising OUT only/);
  // 2. all stages (first supply offered to the client)
  const b = stagePriority({ orderId: LANARSY, markNo: 'SC-1' }, ctx('DISPATCH'));
  assert.equal(b.markPriority, 1);
  assert.equal(b.source, 'MARK');
  assert.match(b.why, /all stages/);
  // 3. order priority set by Admin (CL-12 has no priority at packing)
  const c = stagePriority({ orderId: UPCL, markNo: 'CL-12' }, ctx('PACKING'));
  assert.equal(c.markPriority, null);
  assert.equal(c.orderRank, 1);
  assert.equal(c.source, 'ORDER');
  assert.equal(c.badge, null);
  assert.match(c.why, /Order High – set by Admin/);
  // 4. forecast
  const d = stagePriority({ orderId: KESCO, markNo: 'K1' }, ctx('CUTTING'));
  assert.equal(d.source, 'FORECAST');
  assert.equal(d.orderRank, 2);
  assert.equal(d.due, '2026-12-20');
  assert.match(d.why, /from the delivery forecast/);
  // 5. nothing known
  const e = stagePriority({ orderId: 999, markNo: 'X' }, ctx('CUTTING'));
  assert.equal(e.source, 'NONE');
  assert.equal(e.orderRank, null);
});

test('a stage priority beats the all-stages one at that stage only, also when it is lower', () => {
  assert.equal(stagePriority({ orderId: LANARSY, markNo: 'R09' }, ctx('PACKING')).markPriority, 3);
  assert.equal(stagePriority({ orderId: LANARSY, markNo: 'R09' }, ctx('PACKING')).source, 'MARK_STAGE');
  assert.equal(stagePriority({ orderId: LANARSY, markNo: 'R09' }, ctx('BENDING')).markPriority, 1);
  // A stage-only priority does not move the mark at another stage.
  assert.equal(stagePriority({ orderId: UPCL, markNo: 'CL-12' }, ctx('CUTTING')).markPriority, null);
  // Operations and aliases are read as their stage (CROPPING = cutting, GALV = galvanising OUT).
  assert.equal(stagePriority({ orderId: UPCL, markNo: 'CL-12', operation: 'GALV' }, ctx(null)).markPriority, 2);
  // Whole-mark view (no stage): only the all-stages priority.
  assert.equal(stagePriority({ orderId: UPCL, markNo: 'CL-12' }, ctx(null)).markPriority, null);
  assert.equal(stagePriorityLabel('GALVANISING'), 'Galvanising OUT');
});

test('sortStageRows: P1 first even on a Low order, then P2, then the order priority, then due date; ties keep the list order', () => {
  const rows = [
    { id: 'kesco-k1', orderId: KESCO, markNo: 'K1' },
    { id: 'upcl-cl12', orderId: UPCL, markNo: 'CL-12' },
    { id: 'lanarsy-sc1', orderId: LANARSY, markNo: 'SC-1' },
    { id: 'upcl-cl13', orderId: UPCL, markNo: 'CL-13' },
    { id: 'none', orderId: 999, markNo: 'Z' },
    { id: 'lanarsy-r10', orderId: LANARSY, markNo: 'R10' },
  ];
  // Galvanising OUT: SC-1 (P1 all stages) > CL-12 (P2 galvanising) > CL-13 (UPCL High) > K1 (Normal, forecast) > R10 (Lanarsy Low) > unknown.
  assert.deepEqual(sortStageRows(rows, ctx('GALVANISING')).map((r) => r.id), ['lanarsy-sc1', 'upcl-cl12', 'upcl-cl13', 'kesco-k1', 'lanarsy-r10', 'none']);
  // Cutting: CL-12 has no cutting priority, so it stays with its order (High) in the list order.
  assert.deepEqual(sortStageRows(rows, ctx('CUTTING')).map((r) => r.id), ['lanarsy-sc1', 'upcl-cl12', 'upcl-cl13', 'kesco-k1', 'lanarsy-r10', 'none']);
  // Input untouched.
  assert.equal(rows[0].id, 'kesco-k1');
  // Due date breaks a tie of the same order rank.
  const due = sortStageRows(
    [
      { k: 'late', orderPriority: 'NORMAL', due: '2027-02-01' },
      { k: 'none', orderPriority: 'NORMAL', due: null },
      { k: 'soon', orderPriority: 'NORMAL', due: '2027-01-01' },
    ],
    {},
  );
  assert.deepEqual(due.map((r) => r.k), ['soon', 'late', 'none']);
});

test('rows that carry their own priority (Stage entry lines, cards) sort without a context; key reads other shapes', () => {
  const lines = [
    { k: 'a', markPriority: null, priority: 'HIGH' },
    { k: 'b', markPriority: 2, priority: 'LOW' },
    { k: 'c', markPriority: null, priority: null },
    { k: 'd', markPriority: 1, priority: 'NORMAL' },
    { k: 'e', markPriority: null, priority: 'LOW' },
  ];
  const out = sortStageRows(lines, { key: (l) => ({ markPriority: l.markPriority, orderPriority: l.priority }) });
  assert.deepEqual(out.map((l) => l.k), ['d', 'b', 'a', 'e', 'c']);
  const ranked = rankStageRows(lines, { key: (l) => ({ markPriority: l.markPriority, orderPriority: l.priority }) });
  assert.equal(ranked[0].priority.badge, 'P1');
  assert.equal(ranked[2].priority.badge, null);
  assert.equal(orderRankOf('high'), 1);
  assert.equal(orderRankOf(3), 3);
  assert.equal(orderRankOf('AUTO'), null);
  assert.ok(comparePriorityKey({ markPriority: 5, orderRank: 3, due: null }, { markPriority: null, orderRank: 1, due: '2026-01-01' }) < 0);
});

const line = (o: Partial<OpenLine> & { key: string; orderId: number; markNo: string; lengthMm: number }): OpenLine => ({ poNumber: `PO${o.orderId}`, open: 1, reservedRank: 2, priority: 2, deliveryDue: null, planDate: null, partCode: null, ...o });

test('daily plan (sortOpen) and machine plan (sortItems) follow the same rule', () => {
  const open = sortOpen([
    line({ key: 'high', orderId: UPCL, markNo: 'CL-13', lengthMm: 1000, priority: 1 }),
    line({ key: 'p1-low', orderId: LANARSY, markNo: 'SC-1', lengthMm: 1000, priority: 3, markPriority: 1 }),
    line({ key: 'normal', orderId: KESCO, markNo: 'K1', lengthMm: 1000, priority: 2 }),
  ]);
  assert.deepEqual(open.map((l) => l.key), ['p1-low', 'high', 'normal']);
  const items: DayItem[] = [
    { orderId: UPCL, po: 'UPCL', client: null, markNo: 'CL-13', priority: 1, due: null, unitKg: 1, stages: [] },
    { orderId: LANARSY, po: 'LANARSY', client: null, markNo: 'SC-1', priority: 3, markPriority: 1, due: null, unitKg: 1, stages: [] },
  ];
  assert.deepEqual(sortItems(items).map((i) => i.po), ['LANARSY', 'UPCL']);
});

test('least wastage still rules the bars: P1 pieces go first, the left-over is best-filled across orders', () => {
  // One 6000 bar: Lanarsy SC-1 4000 is P1 (Low order); UPCL (High) 3000 x2 does not fit the 2000 left-over, KESCo 2000 does.
  const r = planBars(
    6000,
    1,
    [
      line({ key: 'upcl', orderId: UPCL, markNo: 'CL-13', lengthMm: 3000, open: 2, priority: 1 }),
      line({ key: 'lanarsy', orderId: LANARSY, markNo: 'SC-1', lengthMm: 4000, open: 1, priority: 3, markPriority: 1 }),
      line({ key: 'kesco', orderId: KESCO, markNo: 'K1', lengthMm: 2000, open: 1, priority: 2 }),
    ],
    { kerfMm: 0, endAllowanceMm: 0 },
  );
  assert.equal(r.barsUsed, 1);
  assert.equal(r.alloc.get('lanarsy'), 1);
  assert.equal(r.alloc.get('kesco'), 1);
  assert.equal(r.alloc.get('upcl') ?? 0, 0);
  assert.equal(r.scrapPct, 0);
  assert.deepEqual(r.patterns[0].tags?.map((t) => t.markNo), ['SC-1', 'K1']);
});

test('machine plan cells carry the mark priority per mark (P1 badge) and list orders with P1 marks first', () => {
  const cutter: DayMachine = { id: 1, code: 'C1', name: 'Cutter', ops: ['SHEARING'], cap: { basis: 'PCS', perDay: 1000, unit: 'cuts', source: 'MACHINE_RATE', why: '' } };
  const items: DayItem[] = [
    { orderId: UPCL, po: 'UPCL', client: null, markNo: 'CL-13', priority: 1, due: null, unitKg: 10, stages: [{ op: 'SHEARING', pending: 50, ready: 50, perPiece: 1 }] },
    { orderId: LANARSY, po: 'LANARSY', client: null, markNo: 'SC-1', priority: 3, markPriority: 1, due: null, unitKg: 1, stages: [{ op: 'SHEARING', pending: 5, ready: 5, perPiece: 1, markPriority: 1 }] },
  ];
  const r = machineDays({ days: ['2026-12-11'], machines: [cutter], items, stageLagDays: 0 });
  const cell = r.machines[0].cells[0];
  // UPCL has more kg in the cell, but the order with a P1 mark is listed first.
  assert.deepEqual(cell.orders.map((o) => o.po), ['LANARSY', 'UPCL']);
  assert.deepEqual(cell.orders[0].prio, { 'SC-1': 1 });
  assert.equal(cell.orders[1].prio, undefined);
});
