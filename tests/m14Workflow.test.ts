import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
const expect = (a: unknown) => ({
  toBe: (b: unknown) => assert.equal(a, b),
  toEqual: (b: unknown) => assert.deepEqual(a, b),
  toBeNull: () => assert.equal(a, null),
  toMatch: (r: RegExp) => assert.match(String(a), r),
  toMatchObject: (b: Record<string, unknown>) => { for (const [k, v] of Object.entries(b)) assert.deepEqual((a as Record<string, unknown>)[k], v); },
});
import { isoDate, planReply } from '../src/lib/inspection/reply';
import { payloadProblem, requestSummary } from '../src/lib/approvalRequests';
import { actualZincPct, buildPackingLines, lineWeights, packingTotals } from '../src/lib/packing';
import { evaluateChecklist } from '../src/lib/inspection/core';

const call = (status: string, extra: Partial<{ scheduledDate: string; inspector: string; miccNo: string }> = {}) => ({ status, scheduledDate: null, inspector: null, miccNo: null, miccDate: null, ...extra });

describe('n8n inspection reply plan', () => {
  it('schedules a SENT call, and a repeat is unchanged', () => {
    expect(planReply(call('SENT'), { scheduledDate: '2026-12-05' }).schedule).toEqual({ kind: 'SCHEDULE' });
    expect(planReply(call('SCHEDULED', { scheduledDate: '2026-12-05', inspector: 'A' }), { scheduledDate: '2026-12-05', inspector: 'a' }).schedule).toEqual({ kind: 'UNCHANGED' });
    expect(planReply(call('SCHEDULED', { scheduledDate: '2026-12-05' }), { scheduledDate: '2026-12-07' }).schedule).toEqual({ kind: 'SCHEDULE' });
    expect(planReply(call('APPROVED'), { scheduledDate: '2026-12-05' }).schedule?.kind).toBe('SKIP');
  });
  it('records MICC only after the result; same MICC again is unchanged', () => {
    expect(planReply(call('ACCEPTED'), { miccNo: 'M1', miccDate: '2026-12-09' }).micc).toEqual({ kind: 'RECORD' });
    expect(planReply(call('SCHEDULED'), { miccNo: 'M1', miccDate: '2026-12-09' }).micc?.kind).toBe('HOLD');
    expect(planReply(call('MICC_RECEIVED', { miccNo: 'm1' }), { miccNo: 'M1', miccDate: '2026-12-09' }).micc).toEqual({ kind: 'UNCHANGED' });
    expect(planReply(call('MICC_RECEIVED', { miccNo: 'M0' }), { miccNo: 'M1' }).micc?.kind).toBe('CONFLICT');
  });
  it('reads dd-mm-yyyy and iso dates', () => {
    expect(isoDate('5-12-2026')).toBe('2026-12-05');
    expect(isoDate('2026-12-05T10:00:00Z')).toBe('2026-12-05');
    expect(isoDate('next week')).toBeNull();
  });
});

describe('approval requests', () => {
  it('validates payloads', () => {
    expect(payloadProblem('LOT_DECISION', { lotId: 5, decision: 'REJECTED' }, 1)).toBeNull();
    expect(payloadProblem('LOT_DECISION', { lotId: 5, decision: 'AUTO' }, 1)).toMatch(/decision/);
    expect(payloadProblem('REPLAN', {}, null)).toMatch(/order/);
    expect(payloadProblem('PLAN_SETTINGS', { changes: {} }, null)).toMatch(/No setting/);
    expect(payloadProblem('QTY_CUT', { mt: 2.5 }, 3)).toBeNull();
    expect(requestSummary('SECTION_SUBSTITUTION', { markNo: 'SC-1', fromSection: 'ISA 50x50x6', toSection: 'ISA 50x50x5' })).toBe('SC-1: ISA 50x50x6 → ISA 50x50x5');
  });
});

describe('packing list', () => {
  it('weights, bundles and totals', () => {
    expect(lineWeights(2.5, 10, 4)).toEqual({ black: 25, galv: 26 });
    expect(lineWeights(null, 10, 4)).toEqual({ black: null, galv: null });
    const lines = buildPackingLines([{ markNo: 'A1', unitWtKg: 2, pieces: 5 }, { markNo: 'A2', unitWtKg: 1, pieces: 0 }, { markNo: 'A3', unitWtKg: null, pieces: 3 }], null);
    expect(lines.map((l) => [l.slNo, l.markNo, l.bundleNo, l.blackKg, l.galvKg])).toEqual([[1, 'A1', 'B-1', 10, null], [2, 'A3', 'B-2', null, null]]);
    expect(packingTotals(lines)).toMatchObject({ pieces: 8, blackKg: 10, galvKg: null, bundles: 2, missingWeight: 1 });
    expect(actualZincPct([{ blackKg: 1000, galvKg: 1040 }, { blackKg: null, galvKg: 50 }])).toBe(4);
  });
  it('a packing list ticks the call checklist item', () => {
    const base = { lines: [], orderDrawingApproved: false, stageAccepted: new Map(), galvanised: new Map(), rmLots: [], checkQap: false, checkCalibration: false, calibrationValidTill: null, checkPacking: false, today: '2026-12-02' };
    expect(evaluateChecklist(base).find((c) => c.key === 'packing')?.ok).toBe(false);
    const it2 = evaluateChecklist({ ...base, packingListNo: 'PL/X/01' }).find((c) => c.key === 'packing');
    expect(it2).toMatchObject({ ok: true, manual: false });
  });
});
