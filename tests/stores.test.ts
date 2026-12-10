import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { assertNoClientNames, checklistFor, checklistState, factoryLotState, groupInwardRows, lengthVsTolerance, openPoGroups, outboxStatusFor, receiptNoteText, vendorMessagesFor, vendorNameMatches, type OpenPoLine } from '../src/lib/stores/inward';
import { heatClear, heatFlags, itcAllowed, parseHeatNos, tcDiff, type TcLimit } from '../src/lib/stores/tc';
import { checkReceipt, ownVehicleTrips, sampleResult, sampleSize, searchByMark, sentTree, thicknessOf, weighbridgeDiff, zincNormFor, zincNormKg, type ZincNorm } from '../src/lib/stores/galv';
import { cardScrap, scrapNoticeDue, scrapVoiceText, yardBalance } from '../src/lib/stores/scrap';
import { balanceOf, categoryOf, checkIssue, complaintAge, itemKey, itemsFromPurchaseRows, minStockState, parseCsv, reorderList } from '../src/lib/stores/storesMaster';
import { gradeLot, matchPurchaseRefs, reworkCostByOrder, stockTakeSummary } from '../src/lib/stores/trace';
import { assertNotKeyway } from '../src/lib/outsideJob/rules';

const line = (p: Partial<OpenPoLine>): OpenPoLine => ({ lineId: 1, indentId: 1, indentNo: 'IND-1', orderId: 10, orderRef: 'PO/1', sectionKey: 'ISA50X50X6', sectionLabel: 'ISA 50x50x6', barLengthMm: 6000, orderedBars: 10, receivedBars: 0, kgPerM: 4.5, ...p });

describe('RM inward', () => {
  it('open PO groups keep only lines with a balance', () => {
    const g = openPoGroups([line({}), line({ lineId: 2, receivedBars: 10 }), line({ lineId: 3, orderRef: null, indentNo: 'IND-9' })]);
    assert.equal(g.length, 2);
    assert.equal(g.find((x) => x.poRef === 'PO/1')!.lines.length, 1);
    assert.equal(g[0].lines[0].balanceBars, 10);
  });
  it('groups rows by order and refuses lines not open', () => {
    const r = groupInwardRows([{ lineId: 1, measuredLengthMm: 6020, nos: 5 }, { lineId: 99, measuredLengthMm: 6000, nos: 1 }, { lineId: 1, measuredLengthMm: 0, nos: 0 }], [line({})]);
    assert.equal(r.byOrder.get(10)!.length, 1);
    assert.equal(r.errors.length, 1);
  });
  it('tolerance: below ordered is short, above plus tol is out', () => {
    assert.equal(lengthVsTolerance(6000, 5990, 30), 'SHORT');
    assert.equal(lengthVsTolerance(6000, 6030, 30), 'OK');
    assert.equal(lengthVsTolerance(6000, 6031, 30), 'OVER_TOL');
  });
  it('receipt note on every receipt, complaint only when out of tolerance', () => {
    assert.deepEqual(vendorMessagesFor([{ orderedLengthMm: 6000, measuredLengthMm: 6020 }], 30), { receiptNote: true, complaint: false, outOfTol: 0 });
    assert.equal(vendorMessagesFor([{ orderedLengthMm: 6000, measuredLengthMm: 5980 }], 30).complaint, true);
  });
  it('receipt note shows indented vs received and never client names', () => {
    const t = receiptNoteText({ company: 'Ceebuild Company Private Limited', vendorName: 'Aanchal', receiptNo: 'GRN-1', date: '2026-12-02', poRef: 'PO/1 Lanarsy', vehicleNo: 'WB01', lines: [{ sectionLabel: 'ISA 50x50x6', orderedLengthMm: 6000, measuredLengthMm: 6020, indentedNos: 10, receivedNos: 8 }] }, ['Lanarsy', 'Laser Power & Infra Limited']);
    assert.match(t, /indented 10 nos, received 8 nos/);
    assert.ok(!/lanarsy/i.test(t));
    assert.throws(() => assertNoClientNames('for Lanarsy', ['Lanarsy']));
  });
  it('outbox status follows the auto-send flag', () => {
    assert.equal(outboxStatusFor(false, '9830000000'), 'HELD_AUTO_SEND_OFF');
    assert.equal(outboxStatusFor(true, '9830000000'), 'QUEUED');
    assert.equal(outboxStatusFor(true, ''), 'NO_NUMBER');
  });
  it('factory never rejects: auto reject is a proposal for Puja', () => {
    assert.deepEqual(factoryLotState('REJECTED', null), { label: 'Proposed reject – Puja decides', pendingPuja: true });
    assert.equal(factoryLotState('REJECTED', { pujaDecision: 'ACCEPT' }).pendingPuja, false);
  });
  it('incoming checklist per IS', () => {
    const items = [
      { code: 'SURF', label: 'Surface', isRef: 'IS 2062', appliesTo: [], mandatory: true },
      { code: 'PIPE', label: 'Pipe ends', isRef: 'IS 1239', appliesTo: ['PIPE'], mandatory: true },
    ];
    assert.equal(checklistFor(items, ['ANGLE']).length, 1);
    assert.equal(checklistState(items, { SURF: 'OK' }).state, 'INCOMPLETE');
    assert.equal(checklistState(items, { SURF: 'OK', PIPE: 'NA' }).state, 'COMPLETE');
    assert.equal(checklistState(items, { SURF: 'NOT_OK', PIPE: 'OK' }).state, 'FINDINGS');
  });
});

describe('mill TC', () => {
  const limits: TcLimit[] = [
    { grade: 'E250', param: 'C', min: null, max: 0.23 },
    { grade: 'E250', param: 'YS', min: 250, max: null },
  ];
  it('flags out-of-limit and missing values (internal only)', () => {
    const f = heatFlags({ heatNo: 'H1', grade: 'E250 BR', chem: { C: 0.25 }, mech: {} }, limits, 'E250');
    assert.equal(f.length, 2);
    assert.equal(heatClear(f), false);
    assert.equal(heatClear(heatFlags({ heatNo: 'H2', chem: { C: 0.2 }, mech: { YS: 300 } }, limits, 'E250')), true);
  });
  it('ITC only when every heat is clear', () => {
    assert.equal(itcAllowed([{ heatNo: 'H1', clear: true }]).allowed, true);
    assert.equal(itcAllowed([{ heatNo: 'H1', clear: true }, { heatNo: 'H2', clear: false }]).allowed, false);
    assert.equal(itcAllowed([{ heatNo: 'H1', clear: true }], 1).allowed, false);
    assert.equal(itcAllowed([]).allowed, false);
  });
  it('corrected TC: clerical-only changes auto-approve', () => {
    const a = { header: { tcNo: 'TC1', tcDate: '2026-11-01', grade: 'E250' }, heats: [{ heatNo: 'H1', chem: { C: 0.2 } }] };
    assert.equal(tcDiff(a, { ...a, header: { ...a.header, tcNo: 'TC1-R', consignee: 'Ceebuild' } }).clericalOnly, true);
    assert.equal(tcDiff(a, { ...a, heats: [{ heatNo: 'H1', chem: { C: 0.21 } }] }).clericalOnly, false);
    assert.equal(tcDiff(a, { ...a, header: { ...a.header, grade: 'E350' } }).clericalOnly, false);
  });
  it('parses typed heat nos', () => assert.deepEqual(parseHeatNos('h 123, H124 / H123'), ['H123', 'H124']));
});

describe('galvanising', () => {
  const norms: ZincNorm[] = [
    { thkFromMm: 0, thkToMm: 3, zincPct: 8, minDftUm: 55, effectiveFrom: '2026-01-01' },
    { thkFromMm: 3, thkToMm: 6, zincPct: 6, minDftUm: 70, effectiveFrom: '2026-01-01' },
    { thkFromMm: 6, thkToMm: null, zincPct: 4.5, minDftUm: 85, effectiveFrom: '2026-01-01' },
    { thkFromMm: 6, thkToMm: null, zincPct: 5, minDftUm: 85, effectiveFrom: '2026-12-01' },
  ];
  it('norm by thickness and date', () => {
    assert.equal(zincNormFor(6, norms, '2026-11-30')!.zincPct, 4.5);
    assert.equal(zincNormFor(6, norms, '2026-12-02')!.zincPct, 5);
    assert.equal(zincNormFor(2.5, norms, '2026-12-02')!.zincPct, 8);
  });
  it('thickness from labels', () => {
    assert.equal(thicknessOf('ISA 50x50x6'), 6);
    assert.equal(thicknessOf('Flat 25x3'), 3);
    assert.equal(thicknessOf('PL 10'), 10);
    assert.equal(thicknessOf('ISMC 100'), null);
  });
  it('zinc norm kg for a challan', () => {
    const z = zincNormKg([{ sectionType: 'ANGLE', size: 'ISA 50x50x6', lengthMm: 1000, markNo: 'A1', pieces: 10, weightKg: 1000 }, { sectionType: 'CHANNEL', size: 'ISMC 100', lengthMm: 1000, markNo: 'C1', pieces: 1, weightKg: 100 }], norms, '2026-12-02', null);
    assert.equal(z.kg, 50);
    assert.equal(z.unknownKg, 100);
  });
  it('weighbridge diff and own vehicle trips', () => {
    assert.deepEqual(weighbridgeDiff(1000, 1010), { diffKg: 10, diffPct: 1 });
    assert.equal(ownVehicleTrips(3100, 1500), 3);
  });
  it('receipt only of what was sent, tree by type/size/length, search by mark', () => {
    const out = [
      { id: 1, sectionType: 'ANGLE', size: 'ISA 50x50x6', lengthMm: 1200, markNo: 'BO-1', pieces: 10, weightKg: 54 },
      { id: 2, sectionType: 'ANGLE', size: 'ISA 50x50x6', lengthMm: 1200, markNo: 'BO-2', pieces: 5, weightKg: 27 },
    ];
    const back = [{ sectionType: 'ANGLE', size: 'ISA 50x50x6', lengthMm: 1200, markNo: 'BO-1', pieces: 4, weightKg: null, outItemId: 1 }];
    const t = sentTree(out, back);
    assert.equal(t.length, 1);
    assert.equal(t[0].balancePcs, 11);
    assert.equal(searchByMark(out, 'bo-2').length, 1);
    assert.equal(checkReceipt(out, back, [{ ...back[0], pieces: 7 }]).length, 1);
    assert.equal(checkReceipt(out, back, [{ ...back[0], pieces: 6 }]).length, 0);
    assert.equal(checkReceipt(out, back, [{ ...back[0], outItemId: null }]).length, 1);
  });
  it('auto sample per IS 2500 level II and result', () => {
    assert.equal(sampleSize(5), 2);
    assert.equal(sampleSize(100), 20);
    assert.equal(sampleSize(1), 1);
    const ok = sampleResult([{ pieceNo: 1, dftUm: [90, 95], adhesionOk: true, visualOk: true }, { pieceNo: 2, dftUm: [88], adhesionOk: true, visualOk: true }], 2, 85);
    assert.equal(ok.result, 'PASS');
    assert.equal(sampleResult([{ pieceNo: 1, dftUm: [60], adhesionOk: true, visualOk: true }], 2, 85).result, 'FAIL');
    assert.equal(sampleResult([{ pieceNo: 1, dftUm: [90], adhesionOk: true, visualOk: true }], 2, 85).result, 'INCOMPLETE');
  });
});

describe('scrap', () => {
  it('auto scrap from the cutting pattern; square bar goes to keyway', () => {
    const s = cardScrap({ pattern: [{ cuts: [1900, 1900, 1900], bars: 10, scrapMm: 291 }, { cuts: [2900], bars: 2, scrapMm: 3100 }], kgPerM: 4, minOffcutMm: 300, piecesPlanned: 32, piecesCut: 16, sectionKey: 'ISA50X50X6' });
    assert.equal(s.endMm, 1455);
    assert.equal(s.offcutMm, 3100);
    assert.equal(s.kg, 5.82);
    assert.equal(s.toKeyway, false);
    assert.equal(cardScrap({ pattern: [], kgPerM: 1, minOffcutMm: 300, piecesPlanned: 1, piecesCut: 1, sectionKey: 'SQ16' }).toKeyway, true);
    assert.throws(() => assertNotKeyway('SQ16'));
  });
  it('voice note due at threshold or weekly', () => {
    assert.equal(yardBalance(2000, 600), 1400);
    // 2026-12-05 is a Saturday (6)
    assert.equal(scrapNoticeDue({ yardKg: 1600, thresholdKg: 1500, today: '2026-12-02', weekday: 6, lastNoticeDate: null, lastNoticeKg: null }), 'THRESHOLD');
    assert.equal(scrapNoticeDue({ yardKg: 1600, thresholdKg: 1500, today: '2026-12-02', weekday: 6, lastNoticeDate: '2026-12-01', lastNoticeKg: 1550 }), null);
    assert.equal(scrapNoticeDue({ yardKg: 300, thresholdKg: 1500, today: '2026-12-05', weekday: 6, lastNoticeDate: '2026-11-28', lastNoticeKg: 200 }), 'WEEKLY');
    assert.equal(scrapNoticeDue({ yardKg: 0, thresholdKg: 1500, today: '2026-12-05', weekday: 6, lastNoticeDate: null, lastNoticeKg: null }), null);
    assert.match(scrapVoiceText({ yardKg: 1600, bySection: [{ label: 'ISA 50', kg: 900 }], reason: 'THRESHOLD', thresholdKg: 1500 }), /1\.60 मीट्रिक टन/);
  });
});

describe('stores master', () => {
  it('categories and keys', () => {
    assert.equal(categoryOf('GI Pipe 40 NB'), 'GI_PIPE');
    assert.equal(categoryOf('Chemical earthing electrode'), 'EARTHING');
    assert.equal(categoryOf('Cutting wheel 14"'), 'CONSUMABLE');
    assert.equal(itemKey('Cutting Wheel 14"'), itemKey('CUTTING  WHEEL 14 inch'));
  });
  it('reorder list and min-stock proposal', () => {
    const r = reorderList([{ id: 1, name: 'A', uom: 'NOS', minStock: 10, balance: 4 }, { id: 2, name: 'B', uom: 'NOS', minStock: null, balance: 0 }, { id: 3, name: 'C', uom: 'NOS', minStock: 5, balance: 6 }]);
    assert.equal(r.length, 1);
    assert.equal(r[0].suggestQty, 6);
    assert.equal(minStockState({ minStock: 5, proposedMin: 8, proposalStatus: 'PROPOSED' }).state, 'PROPOSED');
  });
  it('balance and issue checks', () => {
    assert.equal(balanceOf([{ direction: 'IN', qty: 10 }, { direction: 'OUT', qty: 3 }, { direction: 'ADJ', qty: -1 }]), 6);
    assert.equal(checkIssue(6, 2, { machineId: null, cardNo: null }), 'Issue against a machine, a production card or an employee code.');
    assert.equal(checkIssue(6, 2, { machineId: null, cardNo: null, empCode: 'CB-014' }), null);
    assert.equal(checkIssue(6, 7, { machineId: 1, cardNo: null }), 'Only 6 in stock.');
    assert.equal(checkIssue(6, 2, { machineId: 1, cardNo: null }), null);
  });
  it('CSV importer collapses purchases into items', () => {
    const rows = parseCsv('Item,UOM,Rate,Supplier\r\n"Cutting wheel 14""",Nos,120,ABC\nCUTTING WHEEL 14 inch,Nos,125,XYZ\nGI Pipe 40NB,MTR,300,PQR\n,Nos,10,ABC\n,,,\n');
    const r = itemsFromPurchaseRows(rows);
    assert.equal(r.items.length, 2);
    assert.equal(r.items.find((i) => i.category === 'CONSUMABLE')!.purchases, 2);
    assert.equal(r.skipped, 1);
  });
  it('complaint age', () => assert.deepEqual(complaintAge({ raisedDate: '2026-11-25', targetDate: '2026-11-30', status: 'OPEN', today: '2026-12-02' }), { days: 7, overdue: true }));
});

describe('traceability and rework', () => {
  it('grades lots A / B / C', () => {
    assert.equal(gradeLot({ hasPurchaseRef: true, hasTc: true, heatsClear: true, physicallyVerified: true }).grade, 'A');
    assert.equal(gradeLot({ hasPurchaseRef: true, hasTc: true, heatsClear: true, physicallyVerified: false }).grade, 'B');
    assert.equal(gradeLot({ hasPurchaseRef: false, hasTc: true, heatsClear: true, physicallyVerified: true }).grade, 'C');
  });
  it('maps old indent lines to PO lines', () => {
    const m = matchPurchaseRefs([{ ref: '1', sectionKey: 'ISA 50x50x6', lengthMm: 6000, qty: 5 }, { ref: '2', sectionKey: 'ISA50X50X6', lengthMm: 5500, qty: 1 }, { ref: '3', sectionKey: 'ISMC100', lengthMm: 6000, qty: 1 }], [{ poNo: 'P1', sectionKey: 'ISA50X50X6', lengthMm: 6000, qty: 10, vendor: 'A', poDate: null }]);
    assert.deepEqual(m.map((x) => x.how), ['SECTION_LENGTH', 'SECTION', 'NONE']);
  });
  it('stock take summary', () => assert.deepEqual(stockTakeSummary([{ bookQty: 10, countedQty: 9, kgPerPiece: 2 }, { bookQty: 5, countedQty: 5, kgPerPiece: 1 }, { bookQty: 1, countedQty: null, kgPerPiece: 1 }]), { counted: 2, pending: 1, diffQty: -1, diffKg: -2, matched: 1 }));
  it('rework cost per order', () => assert.equal(reworkCostByOrder([{ orderId: 1, amount: 100 }, { orderId: 1, amount: 50.5 }, { orderId: 2, amount: -5 }]).get(1), 150.5));
});

describe('RM inward – supplier name on the indent line (Puja 08-12-2026, Aanchal "No open PO lines")', () => {
  it('the routed short name finds the vendor master name', () => {
    assert.equal(vendorNameMatches('Aanchal Ispat Limited', 'Aanchal'), true);
    assert.equal(vendorNameMatches('Aanchal Ispat Limited', 'AANCHAL ISPAT LTD'), true);
    assert.equal(vendorNameMatches('Aanchal Ispat Limited', 'M/s Aanchal Ispat Ltd.'), true);
  });
  it('never matches another vendor or a too-short name', () => {
    assert.equal(vendorNameMatches('Aanchal Ispat Limited', 'Sanjay Steel'), false);
    assert.equal(vendorNameMatches('Aanchal Ispat Limited', 'Aan'), false);
    assert.equal(vendorNameMatches('Aanchal Ispat Limited', null), false);
  });
});
