import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildStockTree, canReassign, classifyRow, markBuckets, orderProgress, sectionCards, stageOf, stockValue, stripTreeMoney, type MarkFacts } from '../src/lib/satya/stock';
import { inspectionNotice, isLccOrder } from '../src/lib/satya/inspection';
import { capacityKgPerDay, capacityLevel, cardProblems, machinesForStage, machineToday, runningBill, stageOfOperation } from '../src/lib/satya/stages';
import { matchOpenStock, netFromStock, piecesPerBar, startNowSummary, type StockSource, type UncoveredNeed } from '../src/lib/satya/openStock';
import { parseSatyaSettings, validateSetting } from '../src/lib/satya/settings';

// Satya's production-role app (spec 7A) + open stock for immediate start (spec 7D).

const mark = (p: Partial<MarkFacts>): MarkFacts => ({ orderId: 1, markNo: 'SC-1', partCode: 'P-0231', sectionKey: 'ISA50X50X5', sectionLabel: 'ISA 50x50x5', lengthMm: 1200, bomQty: 100, unitWtKg: 4.5, route: ['SHEARING', 'PUNCHING', 'NUMBERING'], made: {}, rejectedOpen: 0, galvOut: 0, galvIn: 0, postChecked: 0, offered: 0, ...p });

test('mark buckets: ready = galvanised + post-galv checked (interim), for modification = open rejections', () => {
  const m = mark({ made: { SHEARING: 80, PUNCHING: 60, NUMBERING: 50 }, galvOut: 40, galvIn: 30, postChecked: 20, rejectedOpen: 5 });
  const b = markBuckets(m, 'GALV_POST_CHECKED');
  assert.deepEqual(b, { cut: 80, marked: 50, ready: 20, forModification: 5, cutAssigned: 55 });
  assert.equal(markBuckets(m, 'GALVANISED').ready, 30);
  assert.equal(stageOf(m, b), 'At galvaniser');
  assert.equal(stageOf(mark({ made: { SHEARING: 10, PUNCHING: 4 } }), markBuckets(mark({ made: { SHEARING: 10 } }), 'GALVANISED')), 'Holing');
  assert.equal(stageOf(mark({}), markBuckets(mark({}), 'GALVANISED')), 'Uncut');
});

test('reassignment: same common part code only; marked pieces only to the same mark no.', () => {
  assert.equal(canReassign({ partCode: 'P-1', targetPartCode: 'P-2', marked: false, fromMark: 'SC-1', toMark: 'SC-1' }).ok, false);
  assert.equal(canReassign({ partCode: 'P-1', targetPartCode: 'P-1', marked: false, fromMark: 'SC-1', toMark: 'CL-12' }).ok, true);
  assert.equal(canReassign({ partCode: 'P-1', targetPartCode: 'P-1', marked: true, fromMark: 'SC-1', toMark: 'CL-12' }).reason, 'Locked · marked');
  assert.equal(canReassign({ partCode: 'P-1', targetPartCode: 'P-1', marked: true, fromMark: 'sc-1', toMark: 'SC-1 ' }).ok, true);
  // 30 pcs, 10 marked; UPCL needs 50 of P-0231 as CL-12 -> 20 unmarked divertible, 10 locked (marked).
  const c = classifyRow({ pcs: 30, markedPcs: 10, markNo: 'SC-1', partCode: 'P-0231' }, [{ orderId: 2, poNumber: 'UPCL', markNo: 'CL-12', openPcs: 50 }]);
  assert.equal(c.divertible, 20);
  assert.equal(c.locked, 10);
  // all marked and the receiving order has the same mark -> divertible
  assert.equal(classifyRow({ pcs: 10, markedPcs: 10, markNo: 'SC-1', partCode: 'P-1' }, [{ orderId: 2, poNumber: 'X', markNo: 'SC-1', openPcs: 4 }]).divertible, 4);
  assert.equal(classifyRow({ pcs: 10, markedPcs: 0, markNo: 'SC-1', partCode: null }, []).status, 'Locked · no common part code');
});

test('stock tree: total -> six groups -> party -> order, weighted average Rs/kg; money stripped', () => {
  const t = buildStockTree([
    { group: 'UNCUT_FREE', orderId: null, poNumber: null, party: null, kg: 1000, valueRs: 50000 },
    { group: 'UNCUT_ASSIGNED', orderId: 1, poNumber: 'PO1', party: 'Laser', kg: 2000, valueRs: 98000 },
    { group: 'UNCUT_ASSIGNED', orderId: 2, poNumber: 'PO2', party: 'Laser', kg: 500, valueRs: null },
    { group: 'READY', orderId: 1, poNumber: 'PO1', party: 'Laser', kg: 0, valueRs: 0 },
  ]);
  assert.equal(t.total.kg, 3500);
  assert.equal(t.total.valueRs, 148000);
  assert.equal(t.total.avgRsPerKg, 49.33);
  assert.equal(t.groups.length, 6);
  const ua = t.groups.find((g) => g.key === 'UNCUT_ASSIGNED')!;
  assert.equal(ua.parties.length, 1);
  assert.equal(ua.parties[0].orders.length, 2);
  assert.equal(t.groups.find((g) => g.key === 'UNCUT_FREE')!.parties.length, 0);
  assert.equal(stripTreeMoney(t).total.valueRs, null);
  assert.equal(stockValue(100, 50, true, { valuation: 'RM_PLUS_PROCESSING', processingRsPerKg: 5 }), 5500);
  assert.equal(stockValue(100, 50, true, { valuation: 'RM_RATE', processingRsPerKg: 5 }), 5000);
  assert.equal(stockValue(100, null, false, { valuation: 'RM_RATE', processingRsPerKg: 0 }), null);
});

test('section cards and order progress', () => {
  const c = sectionCards([
    { group: 'READY', orderId: 1, kg: 100, divertibleKg: 0, lockedKg: 100 },
    { group: 'CUT_ASSIGNED', orderId: 1, kg: 50, divertibleKg: 20, lockedKg: 30 },
    { group: 'UNCUT_FREE', orderId: null, kg: 999, divertibleKg: 0, lockedKg: 0 },
  ]);
  assert.deepEqual(c, { assignedKg: 150, readyKg: 100, divertibleKg: 20, lockedKg: 130 });
  const p = orderProgress({ totalKg: 40000, fabricatedKg: 20000, galvanisedKg: 10000, dispatchedKg: 5000 });
  assert.equal(p.totalMt, 40);
  assert.equal(p.progressPct, 50);
  assert.equal(p.dispatchedPct, 12.5);
});

test('inspection trigger: one notice per 20 MT load, held on open flags, LCC to Puja only', () => {
  const settings = { holdOnTba: true, lccPujaOnly: true, noticeTo: 'Arpan', autoSend: false };
  assert.equal(inspectionNotice({ readyKgCumulative: 15000, readyNotOfferedKg: 15000, vehicleMt: 20, lastNoticedLoad: 0, openFlags: 0, isLcc: false, settings }).due, false);
  const d = inspectionNotice({ readyKgCumulative: 41000, readyNotOfferedKg: 21000, vehicleMt: 20, lastNoticedLoad: 1, openFlags: 0, isLcc: false, settings });
  assert.ok(d.due && d.loadNo === 2 && d.recipient === 'Arpan' && d.status === 'WOULD_SEND');
  assert.equal(inspectionNotice({ readyKgCumulative: 41000, readyNotOfferedKg: 21000, vehicleMt: 20, lastNoticedLoad: 2, openFlags: 0, isLcc: false, settings }).due, false);
  const h = inspectionNotice({ readyKgCumulative: 20000, readyNotOfferedKg: 20000, vehicleMt: 20, lastNoticedLoad: 0, openFlags: 2, isLcc: true, settings });
  assert.ok(h.due && h.status === 'HELD' && h.recipient === 'Puja');
  // per-order vehicle load 10 MT
  assert.ok(inspectionNotice({ readyKgCumulative: 10000, readyNotOfferedKg: 10000, vehicleMt: 10, lastNoticedLoad: 0, openFlags: 0, isLcc: false, settings: { ...settings, autoSend: true } }).due);
  assert.ok(isLccOrder({ client: 'Laser Power & Infra Limited', endClient: 'LCC Projects' }, 'LCC'));
  assert.ok(!isLccOrder({ client: 'UPCL' }, 'LCC'));
});

test('production tab: stage of operation, machines per stage, plan vs made red < 70 %, capacity bars, card rules', () => {
  assert.equal(stageOfOperation('DRILLING'), 'HOLING');
  assert.equal(stageOfOperation('THREADING'), null);
  const ms = machinesForStage('HOLING', [{ operation: 'PUNCHING' }, { operation: 'CROPPING' }, { operation: 'OTHER', processes: ['drilling'] }, { operation: 'PUNCHING', active: false }]);
  assert.equal(ms.length, 2);
  assert.equal(machineToday(1000, 650, 70).level, 'red');
  assert.equal(machineToday(1000, 700, 70).level, 'green');
  assert.equal(machineToday(0, 10, 70).level, 'grey');
  assert.equal(capacityLevel(900, 1000, { amberPct: 85, redPct: 100 }).level, 'amber');
  assert.equal(capacityLevel(1001, 1000, { amberPct: 85, redPct: 100 }).level, 'red');
  assert.equal(capacityLevel(800, 1000, { amberPct: 85, redPct: 100 }).level, 'green');
  assert.equal(capacityKgPerDay({ capacityQty: 2, capacityUnit: 'MT/shift', shiftsPerDay: 2 }), 4000);
  assert.equal(capacityKgPerDay({ capacityQty: 5, capacityUnit: 'holes/hour', shiftsPerDay: 1 }), null);
  const ok = { stage: 'HOLING' as const, machineId: 3, operatorKind: 'INHOUSE', operatorName: 'Ramesh', contractorPartyId: null, lines: [{ pcs: 5, ready: 10 }] };
  assert.deepEqual(cardProblems(ok), []);
  assert.ok(cardProblems({ ...ok, machineId: null }).some((p) => /machine/.test(p)));
  assert.ok(cardProblems({ ...ok, operatorName: ' ' }).some((p) => /operator/.test(p)));
  assert.ok(cardProblems({ ...ok, operatorKind: 'CONTRACTOR' }).some((p) => /contractor master/.test(p)));
  assert.ok(cardProblems({ ...ok, lines: [{ pcs: 11, ready: 10 }] }).some((p) => /only 10/.test(p)));
  // galvanising needs no machine, only the galvaniser (operator)
  assert.deepEqual(cardProblems({ ...ok, stage: 'GALVANISING', machineId: null }), []);
  assert.deepEqual(runningBill([{ kg: 100, rate: 2.5 }, { kg: 50, rate: null }]), { kg: 150, amountRs: 250, unpricedKg: 50 });
});

test('open stock matcher: part code first, same section / grade, length >= cut + allowance, best fit, priority', () => {
  const sources: StockSource[] = [
    { kind: 'FREE_BAR', id: 1, sectionKey: 'ISA50', grade: 'E250', lengthMm: 6000, nos: 3 },
    { kind: 'OFFCUT', id: 2, sectionKey: 'ISA50', grade: null, lengthMm: 2450, nos: 1 },
    { kind: 'CUT_PIECE', id: 3, sectionKey: 'ISA50', grade: 'E250', lengthMm: 1200, nos: 4, partCode: 'P-0231' },
    { kind: 'FREE_BAR', id: 4, sectionKey: 'ISA65', grade: 'E350', lengthMm: 6000, nos: 5 },
  ];
  const needs: UncoveredNeed[] = [
    { orderId: 9, poNumber: 'LOW', bomPieceId: 90, markNo: 'X-1', sectionKey: 'ISA50', grade: 'E250', cutLengthMm: 1200, openPcs: 4, unitWtKg: 4, partCode: null, priorityRank: 3, due: null },
    { orderId: 1, poNumber: 'UPCL', bomPieceId: 10, markNo: 'CL-12', sectionKey: 'ISA50', grade: 'E250', cutLengthMm: 1200, openPcs: 10, unitWtKg: 4, partCode: 'P-0231', priorityRank: 1, due: '2026-12-10' },
    { orderId: 2, poNumber: 'G', bomPieceId: 20, markNo: 'G-1', sectionKey: 'ISA65', grade: 'E250', cutLengthMm: 1000, openPcs: 5, unitWtKg: 6, partCode: null, priorityRank: 1, due: null },
  ];
  const a = matchOpenStock(sources, needs, { allowanceMm: 3, sameGrade: true });
  const upcl = a.filter((x) => x.orderId === 1);
  assert.equal(upcl[0].sourceKind, 'CUT_PIECE'); // common part code first
  assert.equal(upcl[0].pcs, 4);
  // 6 more: offcut 2450 gives 2 pcs (best fit, leftover 44), then a 6000 bar gives 4 (of 4 per bar)
  assert.equal(upcl.reduce((s, x) => s + x.pcs, 0), 10);
  assert.equal(upcl[1].sourceKind, 'OFFCUT');
  // grade mismatch E350 vs E250: nothing for order 2
  assert.equal(a.filter((x) => x.orderId === 2).length, 0);
  // low-priority order gets what is left
  assert.equal(a.filter((x) => x.orderId === 9).reduce((s, x) => s + x.pcs, 0), 4);
  assert.equal(piecesPerBar(6000, 1200, 3), 4);
  const sum = startNowSummary(a);
  assert.equal(sum.orders, 2);
  assert.equal(sum.kg, 56);
  assert.ok(a.every((x) => x.verificationPending));
  // without the grade rule order 2 gets the ISA65 bars
  assert.ok(matchOpenStock(sources, needs, { allowanceMm: 3, sameGrade: false }).some((x) => x.orderId === 2));
});

test('RM indent netting: allocated "from stock" pieces come off the indent', () => {
  const r = netFromStock([{ markNo: 'CL-12', lengthMm: 1200, qty: 10, sectionKey: 'A' }, { markNo: 'CL-13', lengthMm: 900, qty: 3, sectionKey: 'A' }], [{ markNo: 'cl-12', lengthMm: 1200, pcs: 4 }, { markNo: 'CL-13', lengthMm: 900, pcs: 5 }]);
  assert.deepEqual(r.pieces, [{ markNo: 'CL-12', lengthMm: 1200, qty: 6, sectionKey: 'A' }]);
  assert.equal(r.netted.length, 2);
});

test('interim settings: defaults, typed parse, validation', () => {
  const s = parseSatyaSettings({});
  assert.equal(s.vehicleMt, 20);
  assert.equal(s.readyDefinition, 'GALV_POST_CHECKED');
  assert.equal(s.autoSend, false);
  assert.equal(s.machineBehindPct, 70);
  assert.equal(parseSatyaSettings({ INSPECTION_VEHICLE_MT: '15', INSPECTION_NOTICE_AUTO_SEND: 'true' }).vehicleMt, 15);
  assert.equal(validateSetting('CAPACITY_AMBER_PCT', ' 90 '), '90');
  assert.throws(() => validateSetting('READY_DEFINITION', 'MARKED'));
  assert.throws(() => validateSetting('MACHINE_BEHIND_PCT', 'abc'));
});
