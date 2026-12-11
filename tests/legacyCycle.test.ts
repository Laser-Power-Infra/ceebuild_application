import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mapOrderCycle, type CycleLineIn, type CycleLineOut, type CyclePurchase, type PoStatus } from '../src/lib/legacy/bomBackfill';
import { cycleEntryComplete, cyclePoNote, planLegacyCycle, type CycleEntry, type CycleOrderLine, type CycleSale } from '../src/lib/legacy/legacyCycle';
import { poNoKey } from '../src/lib/orders/poNumber';

// Rule 243 (Puja 11-12-2026): the legacy cycle of BOM_BACKFILL_0612 step 3 extracted into one function that also runs
// after every Tally load. Reference = the job's step 3 and mapOrderCycle exactly as they were before the extraction.

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const within = (a: number, b: number, tolPct: number) => Math.abs(a - b) <= (Math.max(Math.abs(a), Math.abs(b)) * tolPct) / 100 + 1e-6;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/** mapOrderCycle as it was before rule 243 (verbatim). */
function oldMapOrderCycle(
  lines: CycleLineIn[],
  purchases: CyclePurchase[],
  sales: { id: string; date: string; kg: number }[],
  o: { firstSaleDate: string | null; poWaitDays: number; qtyTolPct: number; poKey: (s: string | null | undefined) => string },
): CycleLineOut[] {
  const out: CycleLineOut[] = lines.map((l) => ({ ...l, poStatus: 'OLD_STOCK' as PoStatus, newPo: null, purchaseIds: [], candidates: [], receivedKg: 0, soldKg: 0, salesIds: [], status: 'OPEN' as const, note: '' }));
  const sec = (p: CyclePurchase, k: string) => p.sectionKeys.some((x) => x.toUpperCase() === k.toUpperCase());
  const byPo = new Map<string, CycleLineOut[]>();
  for (const l of out)
    if (l.poRef && o.poKey(l.poRef)) {
      const k = `${o.poKey(l.poRef)}|${l.sectionKey.toUpperCase()}`;
      byPo.set(k, [...(byPo.get(k) ?? []), l]);
    }
  for (const [k, ls] of byPo) {
    const [pk, sk] = k.split('|');
    const ps = purchases.filter((p) => o.poKey(p.orderRef) === pk && sec(p, sk));
    const total = ls.reduce((a, l) => a + l.kg, 0);
    const bought = ps.reduce((a, p) => a + p.kg, 0);
    for (const l of ls) {
      if (ps.length) {
        l.poStatus = 'PO_MAPPED';
        l.purchaseIds = ps.map((p) => p.id);
        l.receivedKg = r3(Math.min(l.kg, total > 0 ? (bought * l.kg) / total : 0));
        l.note = `PO ${l.poRef}: Tally purchase ${ps.map((p) => p.voucherNo ?? p.id).join(', ')}`;
      } else {
        l.poStatus = 'PO_FROM_REGISTER';
        l.note = `PO ${l.poRef} from the register – no Tally purchase with this PO no. and section`;
      }
    }
  }
  const bySec = new Map<string, CycleLineOut[]>();
  for (const l of out) if (!(l.poRef && o.poKey(l.poRef))) bySec.set(l.sectionKey.toUpperCase(), [...(bySec.get(l.sectionKey.toUpperCase()) ?? []), l]);
  for (const [sk, ls] of bySec) {
    const total = ls.reduce((a, l) => a + l.kg, 0);
    const first = o.firstSaleDate;
    const cands = first
      ? purchases.filter((p) => {
          const d = daysBetween(p.date, first);
          return sec(p, sk) && d >= 0 && d <= o.poWaitDays && total > 0 && within(p.kg, total, o.qtyTolPct);
        })
      : [];
    for (const l of ls) {
      if (cands.length === 1) {
        const p = cands[0];
        l.poStatus = 'PO_MAPPED';
        l.purchaseIds = [p.id];
        l.newPo = { supplier: p.party, ref: p.orderRef ?? p.voucherNo ?? p.id, rate: p.rate, date: p.date };
        l.receivedKg = r3(Math.min(l.kg, (p.kg * l.kg) / total));
        l.note = `Tally purchase ${p.voucherNo ?? p.id} ${p.date} – same section, ${daysBetween(p.date, first!)} days before the first sale, kg within ${o.qtyTolPct} %`;
      } else if (cands.length > 1) {
        l.poStatus = 'PO_TO_CONFIRM';
        l.candidates = cands.map((p) => ({ id: p.id, voucherNo: p.voucherNo, date: p.date, party: p.party, kg: p.kg, orderRef: p.orderRef }));
        l.note = `${cands.length} Tally purchases fit – confirm which one`;
      } else {
        l.poStatus = 'OLD_STOCK';
        l.note = first ? 'From old stock / PO not found' : 'From old stock / PO not found (no sale date)';
      }
    }
  }
  const q = [...sales].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)).map((s) => ({ ...s, left: s.kg }));
  let i = 0;
  for (const l of out) {
    let need = l.kg;
    while (need > 1e-6 && i < q.length) {
      const take = Math.min(need, q[i].left);
      if (take > 0) {
        l.soldKg += take;
        if (!l.salesIds.includes(q[i].id)) l.salesIds.push(q[i].id);
      }
      need -= take;
      q[i].left -= take;
      if (q[i].left <= 1e-6) i++;
    }
    l.soldKg = r3(l.soldKg);
    l.status = l.poStatus === 'PO_TO_CONFIRM' ? 'PO_TO_CONFIRM' : within(l.soldKg, l.kg, o.qtyTolPct) ? 'CLOSED' : 'OPEN';
    if (l.status === 'OPEN') l.note = `${l.note}${l.note ? '; ' : ''}${r3(l.kg - l.soldKg)} kg not sold`;
  }
  return out;
}

/** The job's step 3 as it was: lines with any entry skipped, all entries' sold kg taken off the order's sales first. */
function oldStep3(lines: CycleOrderLine[], entries: CycleEntry[], extra: CycleOrderLine[], purchases: CyclePurchase[], salesBy: Map<number, CycleSale[]>, o: { poWaitDays: number; qtyTolPct: number }) {
  const doneLines = new Set(entries.map((e) => e.indentLineId));
  const cycleIn = new Map<number, CycleLineIn[]>();
  for (const { orderId, ...l } of lines) {
    if (doneLines.has(l.indentLineId)) continue;
    cycleIn.set(orderId, [...(cycleIn.get(orderId) ?? []), l]);
  }
  for (const { orderId, ...l } of extra) cycleIn.set(orderId, [...(cycleIn.get(orderId) ?? []), l]);
  const soldBefore = new Map<number, number>();
  for (const e of entries) soldBefore.set(e.orderId, (soldBefore.get(e.orderId) ?? 0) + e.soldKg);
  const cycleOut = new Map<number, CycleLineOut[]>();
  for (const [orderId, ls] of cycleIn) {
    const all = (salesBy.get(orderId) ?? []).filter((s) => s.kg > 0);
    const first = all.length ? all.map((s) => s.date).sort()[0] : null;
    let used = soldBefore.get(orderId) ?? 0;
    const sales = [...all]
      .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
      .map((s) => {
        const take = Math.min(used, s.kg);
        used -= take;
        return { ...s, kg: s.kg - take };
      })
      .filter((s) => s.kg > 1e-6);
    cycleOut.set(orderId, oldMapOrderCycle(ls, purchases, sales, { firstSaleDate: first, poWaitDays: o.poWaitDays, qtyTolPct: o.qtyTolPct, poKey: poNoKey }));
  }
  return cycleOut;
}

const OPTS = { poWaitDays: 120, qtyTolPct: 1, poKey: poNoKey };
const line = (orderId: number, indentLineId: number, sectionKey: string, kg: number, poRef: string | null = null, mark: string | null = null): CycleOrderLine => ({
  orderId, indentLineId, indentId: orderId * 10, registerLineId: indentLineId + 1000, mark, sectionKey, kg, poRef, supplier: poRef ? 'Aanchal Ispat' : null,
});
const pur = (id: string, date: string, sectionKey: string, kg: number, orderRef: string | null = null, party = 'Aanchal Ispat'): CyclePurchase => ({ id, voucherNo: `P/${id}`, date, party, orderRef, rate: 49.8, kg, sectionKeys: [sectionKey] });

const LINES: CycleOrderLine[] = [
  // order 1: PO on the line (rule 1, PO NO- label ignored), and one line without PO (rule 2, one purchase)
  line(1, 11, 'ISA50X50X5', 600, 'PF25Y-00267', 'SC-1'),
  line(1, 12, 'ISA50X50X5', 400, 'PF25Y-00267', 'SC-2'),
  line(1, 13, 'FLAT50X6', 1000, null, 'CL-1'),
  // order 2: two purchases fit = PO to confirm
  line(2, 21, 'ISMC100X50', 2000),
  // order 3: no sale at all
  line(3, 31, 'FLAT25X3', 150),
  // order 4: PO on the line, no Tally purchase with it
  line(4, 41, 'ISA65X65X6', 800, 'PO-777'),
];
const PURCHASES: CyclePurchase[] = [
  pur('1', '2025-05-02', 'ISA50X50X5', 950, 'PO NO-PF25Y-00267'),
  pur('2', '2025-05-20', 'FLAT50X6', 1005),
  pur('3', '2025-06-01', 'ISMC100X50', 2010),
  pur('4', '2025-06-03', 'ISMC100X50', 1995, null, 'Avirup'),
  pur('5', '2024-01-01', 'FLAT50X6', 1000), // too early for order 1 (wait days)
];
const SALES = new Map<number, CycleSale[]>([
  [1, [{ id: '101', date: '2025-07-01', kg: 1200 }, { id: '102', date: '2025-06-15', kg: 500 }]],
  [2, [{ id: '201', date: '2025-07-10', kg: 2000 }]],
  [4, [{ id: '401', date: '2025-08-01', kg: 300 }]],
]);
const EXTRA: CycleOrderLine[] = [{ ...line(5, 0, 'FLAT50X6', 500), indentId: 0, registerLineId: null }];
SALES.set(5, [{ id: '501', date: '2025-06-30', kg: 500 }]);

/** The fields the job wrote / reported (the plan line adds orderId, action, entryId, before). */
const strip = (m: Map<number, CycleLineOut[]>) =>
  [...m.entries()].map(([o, ls]) => [o, ls.map((l) => ({ indentLineId: l.indentLineId, indentId: l.indentId, registerLineId: l.registerLineId, mark: l.mark, sectionKey: l.sectionKey, kg: l.kg, poRef: l.poRef, supplier: l.supplier, poStatus: l.poStatus, newPo: l.newPo, purchaseIds: l.purchaseIds, candidates: l.candidates, receivedKg: l.receivedKg, soldKg: l.soldKg, salesIds: l.salesIds, status: l.status, note: l.note }))]);

test('mapOrderCycle (now mapCyclePo + fifoSales + finishCycleLine) gives the same as before on every fixture order', () => {
  for (const orderId of [1, 2, 3, 4]) {
    const ls = LINES.filter((l) => l.orderId === orderId).map(({ orderId: _o, ...l }) => l);
    const sales = SALES.get(orderId) ?? [];
    const first = sales.length ? sales.map((s) => s.date).sort()[0] : null;
    const o = { firstSaleDate: first, ...OPTS };
    assert.deepEqual(mapOrderCycle(ls, PURCHASES, sales, o), oldMapOrderCycle(ls, PURCHASES, sales, o));
  }
});

test('first run (no entries): the extracted function = the job step 3, incl. the dry-run lines', () => {
  const plan = planLegacyCycle({ lines: LINES, entries: [], extra: EXTRA, purchases: PURCHASES, salesByOrder: SALES }, OPTS);
  const ref = oldStep3(LINES, [], EXTRA, PURCHASES, SALES, OPTS);
  assert.deepEqual(strip(plan.byOrder), strip(ref));
  assert.equal(plan.kept, 0);
  assert.ok([...plan.byOrder.values()].flat().every((l) => l.action === 'NEW'));
  // sanity of the fixture: every PO rule is exercised
  const st = new Map([...plan.byOrder.values()].flat().map((l) => [l.indentLineId || `x${l.orderId}`, l.poStatus]));
  assert.equal(st.get(11), 'PO_MAPPED');
  assert.equal(st.get(13), 'PO_MAPPED');
  assert.equal(st.get(21), 'PO_TO_CONFIRM');
  assert.equal(st.get(31), 'OLD_STOCK');
  assert.equal(st.get(41), 'PO_FROM_REGISTER');
  const l13 = plan.byOrder.get(1)!.find((l) => l.indentLineId === 13)!;
  assert.deepEqual(l13.newPo, { supplier: 'Aanchal Ispat', ref: 'P/2', rate: 49.8, date: '2025-05-20' });
});

test('re-run with complete entries: the new lines get the same as the job step 3 (sold kg of the entries taken off first)', () => {
  // order 1: lines 11 + 12 already complete (PO mapped, sold = assigned), line 13 new
  const entries: CycleEntry[] = [
    { id: 1, orderId: 1, indentLineId: 11, poRef: 'PF25Y-00267', supplier: 'Aanchal Ispat', purchaseIds: ['1'], receivedKg: 570, assignedKg: 600, soldKg: 600, salesIds: ['102', '101'], poStatus: 'PO_MAPPED', status: 'CLOSED', candidates: null, note: 'PO PF25Y-00267: Tally purchase P/1' },
    { id: 2, orderId: 1, indentLineId: 12, poRef: 'PF25Y-00267', supplier: 'Aanchal Ispat', purchaseIds: ['1'], receivedKg: 380, assignedKg: 400, soldKg: 400, salesIds: ['101'], poStatus: 'PO_MAPPED', status: 'CLOSED', candidates: null, note: 'PO PF25Y-00267: Tally purchase P/1' },
  ];
  const plan = planLegacyCycle({ lines: LINES, entries, purchases: PURCHASES, salesByOrder: SALES }, OPTS);
  const ref = oldStep3(LINES, entries, [], PURCHASES, SALES, OPTS);
  assert.deepEqual(strip(plan.byOrder), strip(ref));
  assert.equal(plan.kept, 2);
  const l13 = plan.byOrder.get(1)!.find((l) => l.indentLineId === 13)!;
  assert.equal(l13.soldKg, 700); // 1700 sold − 1000 kept by lines 11 + 12
  assert.equal(l13.status, 'OPEN');
});

test('new Tally sales extend an OPEN entry; a later Tally purchase maps an old-stock entry; nothing new = SAME', () => {
  const entries: CycleEntry[] = [
    // order 1 line 13: PO mapped, only 700 of 1000 kg sold so far
    { id: 7, orderId: 1, indentLineId: 13, poRef: 'P/2', supplier: 'Aanchal Ispat', purchaseIds: ['2'], receivedKg: 1000, assignedKg: 1000, soldKg: 700, salesIds: ['101'], poStatus: 'PO_MAPPED', status: 'OPEN', candidates: null, note: 'Tally purchase P/2 2025-05-20 – same section, 26 days before the first sale, kg within 1 %; 300 kg not sold' },
    { id: 5, orderId: 1, indentLineId: 11, poRef: 'PF25Y-00267', supplier: 'Aanchal Ispat', purchaseIds: ['1'], receivedKg: 570, assignedKg: 600, soldKg: 600, salesIds: ['102', '101'], poStatus: 'PO_MAPPED', status: 'CLOSED', candidates: null, note: 'x' },
    { id: 6, orderId: 1, indentLineId: 12, poRef: 'PF25Y-00267', supplier: 'Aanchal Ispat', purchaseIds: ['1'], receivedKg: 380, assignedKg: 400, soldKg: 400, salesIds: ['101'], poStatus: 'PO_MAPPED', status: 'CLOSED', candidates: null, note: 'x' },
    // order 3 line 31: no sale, no purchase when first run
    { id: 8, orderId: 3, indentLineId: 31, poRef: null, supplier: null, purchaseIds: [], receivedKg: 0, assignedKg: 150, soldKg: 0, salesIds: [], poStatus: 'OLD_STOCK', status: 'OPEN', candidates: null, note: 'From old stock / PO not found (no sale date); 150 kg not sold' },
    // order 4 line 41: PO from the register, sold 300 of 800 – nothing new arrives for it
    { id: 9, orderId: 4, indentLineId: 41, poRef: 'PO-777', supplier: 'Aanchal Ispat', purchaseIds: [], receivedKg: 0, assignedKg: 800, soldKg: 300, salesIds: ['401'], poStatus: 'PO_FROM_REGISTER', status: 'OPEN', candidates: null, note: 'PO PO-777 from the register – no Tally purchase with this PO no. and section; 500 kg not sold' },
  ];
  // New Tally data: a sale of 400 kg on order 1, and for order 3 a sale + a purchase of its section before it.
  const sales = new Map(SALES);
  sales.set(1, [...SALES.get(1)!, { id: '103', date: '2025-09-01', kg: 400 }]);
  sales.set(3, [{ id: '301', date: '2025-10-01', kg: 150 }]);
  const purchases = [...PURCHASES, pur('6', '2025-09-20', 'FLAT25X3', 150)];
  const plan = planLegacyCycle({ lines: LINES.filter((l) => l.orderId !== 2), entries, purchases, salesByOrder: sales }, OPTS);
  assert.equal(plan.kept, 2);
  const l13 = plan.byOrder.get(1)!.find((l) => l.indentLineId === 13)!;
  assert.equal(l13.action, 'EXTEND');
  assert.equal(l13.entryId, 7);
  assert.equal(l13.soldKg, 1000);
  assert.equal(l13.status, 'CLOSED');
  assert.deepEqual(l13.purchaseIds, ['2']); // the mapped PO is kept, never re-matched
  assert.equal(l13.poStatus, 'PO_MAPPED');
  assert.equal(l13.newPo, null);
  assert.equal(l13.note, 'Tally purchase P/2 2025-05-20 – same section, 26 days before the first sale, kg within 1 %');
  const l31 = plan.byOrder.get(3)![0];
  assert.equal(l31.action, 'EXTEND');
  assert.equal(l31.poStatus, 'PO_MAPPED');
  assert.deepEqual(l31.newPo, { supplier: 'Aanchal Ispat', ref: 'P/6', rate: 49.8, date: '2025-09-20' });
  assert.equal(l31.receivedKg, 150);
  assert.equal(l31.soldKg, 150);
  assert.equal(l31.status, 'CLOSED');
  const l41 = plan.byOrder.get(4)![0];
  assert.equal(l41.action, 'SAME');
  assert.equal(l41.soldKg, 300);
});

test('sold kg is never given twice: an open entry and a new line share the order sales FIFO by line', () => {
  const entries: CycleEntry[] = [
    { id: 3, orderId: 2, indentLineId: 21, poRef: null, supplier: null, purchaseIds: [], receivedKg: 0, assignedKg: 2000, soldKg: 1500, salesIds: ['201'], poStatus: 'OLD_STOCK', status: 'OPEN', candidates: null, note: 'From old stock / PO not found; 500 kg not sold' },
  ];
  const lines = [line(2, 21, 'ISMC100X50', 2000), line(2, 22, 'ISMC100X50', 1000)];
  const sales = new Map([[2, [{ id: '201', date: '2025-07-10', kg: 1500 }, { id: '202', date: '2025-08-10', kg: 1200 }]]]);
  const plan = planLegacyCycle({ lines, entries, purchases: [], salesByOrder: sales }, OPTS);
  const [a, b] = plan.byOrder.get(2)!;
  assert.equal(a.action, 'EXTEND');
  assert.equal(a.soldKg, 2000);
  assert.deepEqual(a.salesIds, ['201', '202']);
  assert.equal(b.action, 'NEW');
  assert.equal(b.soldKg, 700);
  assert.equal(a.soldKg + b.soldKg, 2700);
});

test('complete entry and PO note helpers', () => {
  assert.equal(cycleEntryComplete({ poStatus: 'PO_MAPPED', soldKg: 999.5, assignedKg: 1000 }, 1), true);
  assert.equal(cycleEntryComplete({ poStatus: 'PO_MAPPED', soldKg: 900, assignedKg: 1000 }, 1), false);
  assert.equal(cycleEntryComplete({ poStatus: 'OLD_STOCK', soldKg: 1000, assignedKg: 1000 }, 1), false);
  assert.equal(cyclePoNote('From old stock / PO not found; 150 kg not sold'), 'From old stock / PO not found');
  assert.equal(cyclePoNote('12.5 kg not sold'), '');
  assert.equal(cyclePoNote('PO X: Tally purchase P/1'), 'PO X: Tally purchase P/1');
  assert.equal(cyclePoNote(null), '');
});
