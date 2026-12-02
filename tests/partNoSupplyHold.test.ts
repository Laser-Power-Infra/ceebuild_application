import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { HOLD_NOTE, buildPartIndex, checkDispatchPieces, holdSummary, markLabel, partFor, type PartPieceRow } from '../src/lib/assembly/partNo';
import { APPROVED_NOT_AVAILABLE, approvedDrawingLine } from '../src/lib/fabdrawing/partAssembly';
import { checkOrderMarkStage } from '../src/lib/outsideJob/rules';
import { annexureRows } from '../src/lib/inspection/callLetter';

const row = (id: number, markNo: string | null, partNo: string | null, hold = false, qty = 10, kg = 50): PartPieceRow => ({
  id, orderId: 5, markNo, partNo, supplyHold: hold, supplyHoldReason: hold ? 'not in the AD views' : null, totalQty: qty, totalWtKg: kg,
});

describe('part no. index', () => {
  const idx = buildPartIndex([row(1, 'MCB-1', '4P-5'), row(2, ' mcb-1 ', '4P-5'), row(3, 'LA-9', 'LA-9', true), row(4, 'X-2', null), row(5, 'Y-1', '8P-1'), row(6, 'Y-1', '8P-2', true, 4, 8)]);
  it('finds by BOM line id first, then by order + mark (case / space insensitive)', () => {
    assert.equal(partFor(idx, 5, 'MCB-1')?.partNo, '4P-5');
    assert.equal(partFor(idx, 5, 'Y-1', 6)?.partNo, '8P-2');
    assert.equal(partFor(idx, 5, 'Y-1')?.partNo, '8P-1 / 8P-2');
    assert.equal(partFor(idx, 6, 'MCB-1'), null);
    assert.equal(partFor(idx, 5, 'X-2')?.partNo, null);
  });
  it('merges holds per mark: hold only when every line is held', () => {
    assert.equal(partFor(idx, 5, 'LA-9')?.hold, true);
    assert.equal(partFor(idx, 5, 'Y-1')?.hold, false);
    assert.equal(partFor(idx, 5, 'Y-1')?.anyHold, true);
    assert.equal(partFor(idx, 5, 'Y-1')?.heldQty, 4);
  });
  it('labels the mark with the part no. only when set and different', () => {
    assert.equal(markLabel('MCB-1', '4P-5'), '4P-5 · MCB-1');
    assert.equal(markLabel('LA-9', 'la-9'), 'LA-9');
    assert.equal(markLabel('X-2', null), 'X-2');
  });
});

describe('supply hold', () => {
  const h = holdSummary([row(1, 'A-1', '4P-1', false, 100, 500), row(2, 'A-2', '4P-2', true, 20, 40), row(3, null, 'BO-3', true, 5, 1)]);
  it('sums the held lines and the quantity left to supply', () => {
    assert.equal(h.lines, 2);
    assert.equal(h.qty, 25);
    assert.equal(h.kg, 41);
    assert.equal(h.supplyQty, 100);
    assert.equal(h.supplyKg, 500);
    assert.equal(h.items[0], '4P-2 (A-2): not in the AD views');
    assert.equal(h.items[1], 'BO-3: not in the AD views');
  });
  it('refuses dispatch pieces above the supply, not below', () => {
    assert.equal(checkDispatchPieces({ held: h, dispatchedBefore: 60, pieces: 40 }), null);
    assert.match(checkDispatchPieces({ held: h, dispatchedBefore: 60, pieces: 41 }) ?? '', new RegExp(HOLD_NOTE));
    assert.equal(checkDispatchPieces({ held: h, dispatchedBefore: 500, pieces: null }), null);
    assert.equal(checkDispatchPieces({ held: holdSummary([row(1, 'A', null)]), dispatchedBefore: 500, pieces: 9 }), null);
  });
});

describe('approved drawing in the part-drawing title block', () => {
  it('stamps drawing no., rev and letter when the approved sheet is on file', () => {
    const a = approvedDrawingLine({ drawingNo: 'EPC-PD-011', revision: 'R1', approvalRef: 'SBPDCL letter 2333 dt 28-07-2025', available: true });
    assert.deepEqual(a, { text: 'Approved drg EPC-PD-011 Rev R1 · SBPDCL letter 2333 dt 28-07-2025', red: false });
  });
  it('says "Approved drawing not available" in red otherwise', () => {
    const a = approvedDrawingLine({ drawingNo: 'EPC-PD-011', revision: 'R1', approvalRef: null, available: false });
    assert.equal(a.red, true);
    assert.ok(a.text.startsWith(APPROVED_NOT_AVAILABLE));
    assert.equal(approvedDrawingLine({ drawingNo: null, revision: null, approvalRef: null, available: false }).text, `${APPROVED_NOT_AVAILABLE} (no drawing no. on the BOM line)`);
  });
  it('keeps the old "Parent" line when not checked', () => {
    assert.equal(approvedDrawingLine({ drawingNo: 'D1', revision: null, approvalRef: null }).text, 'Parent: D1');
  });
});

describe('old daily entry: threading next-stage block', () => {
  const base = { markNo: 'FB-1', process: 'THREADING', processLabel: 'Threading', checkLabel: 'Thread fit checked' };
  it('blocks a mark with no outside card', () => {
    assert.match(checkOrderMarkStage({ ...base, hasCard: false, cleared: 0, madeBefore: 0, qty: 5 }) ?? '', /no outside job-work card/);
  });
  it('allows up to the cleared pieces only', () => {
    assert.equal(checkOrderMarkStage({ ...base, hasCard: true, cleared: 10, madeBefore: 4, qty: 6 }), null);
    assert.match(checkOrderMarkStage({ ...base, hasCard: true, cleared: 10, madeBefore: 4, qty: 7 }) ?? '', /Blocked/);
  });
  it('never blocks a correction', () => {
    assert.equal(checkOrderMarkStage({ ...base, hasCard: false, cleared: 0, madeBefore: 9, qty: -2 }), null);
  });
});

describe('inspection call Annexure-A', () => {
  it('prints the part no. with the mark when set', () => {
    const line = { drawingNo: 'D', drawingRev: null, markNo: 'MCB-1', rmType: null, section: null, lengthMm: null, unitWtKg: null, bomQty: null, bomKg: null, inspQty: 1, inspKg: null };
    const d = { callNo: 'X', callDate: '2026-12-02', addresseeName: '', addresseeAddress: '', poNo: 'P', poDate: null, project: 'Pr', agency: null, inspectionDate: null, place: '', contactPerson: null, contactMobile: null, planningNo: null, lines: [{ ...line, partNo: '4P-5' }, line] };
    const { rows } = annexureRows(d);
    assert.equal(rows[0][4], '4P-5 / MCB-1');
    assert.equal(rows[1][4], 'MCB-1');
  });
});
