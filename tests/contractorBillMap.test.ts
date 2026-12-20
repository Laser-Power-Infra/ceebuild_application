import { test as it } from 'node:test';
import assert from 'node:assert/strict';
import { mapLine, markKey, sizeFits, type CbCandidate } from '../src/lib/accounts/contractorBillMap';
const describe = (_: string, f: () => void) => f();

const c = (orderId: number, mark: string, sectionKey: string, lengthMm: number, cutDates: string[] = []): CbCandidate => ({ orderId, label: `PO-${orderId}`, mark, sectionKey, lengthMm, cutDates });
const opt = { lenTolMm: 2, cutDays: 60 };

describe('contractor bill line -> order', () => {
  it('normalises marks and sizes', () => {
    assert.equal(markKey('8 abcl-1'), '8ABCL-1');
    assert.equal(sizeFits('100X50', 'ISMC100X50'), true);
    assert.equal(sizeFits('50X8', 'FL50X6'), false);
    assert.equal(sizeFits('65X65X6', 'ISA65X65'), true);
  });
  it('one order with mark + size + length = AUTO', () => {
    const r = mapLine({ lineNo: 1, date: '2026-09-10', mark: '72-02', size: '50X8', lengthMm: 357 }, [c(1, '72-02', 'FL50X8', 358), c(2, '72-02', 'FL50X6', 357)], opt);
    assert.equal(r.state, 'AUTO'); assert.equal(r.orderId, 1);
  });
  it('several orders: the only one that cut it in the window wins, else FIX', () => {
    const line = { lineNo: 1, date: '2026-10-27', mark: 'SC-1', size: '50X6', lengthMm: 446 };
    const a = mapLine(line, [c(1, 'SC-1', 'FL50X6', 446, ['2026-10-20']), c(2, 'SC-1', 'FL50X6', 446, ['2026-05-01'])], opt);
    assert.equal(a.state, 'AUTO'); assert.equal(a.orderId, 1);
    const b = mapLine(line, [c(1, 'SC-1', 'FL50X6', 446, ['2026-10-20']), c(2, 'SC-1', 'FL50X6', 446, ['2026-10-25'])], opt);
    assert.equal(b.state, 'FIX');
    assert.equal(b.candidates.length, 2);
  });
  it('GI-out record of the mark near the line date decides the order', () => {
    const line = { lineNo: 1, date: '2026-10-27', mark: 'SC-1', size: '50X6', lengthMm: 446, nos: 500 };
    const cs = [c(1, 'SC-1', 'FL50X6', 446), c(2, 'SC-1', 'FL50X6', 446)];
    const gi = [{ orderId: 2, label: 'PO-2', mark: 'SC-1', date: '2026-10-26', pcs: 500, source: 'legacy GI-out register' }, { orderId: 1, label: 'PO-1', mark: 'SC-1', date: '2026-08-01', pcs: 100, source: 'app GI challan' }];
    const r = mapLine(line, cs, { ...opt, giDays: 3 }, gi);
    assert.equal(r.state, 'AUTO');
    assert.equal(r.orderId, 2);
  });
  it('a mark in no BOM is never guessed', () => {
    const r = mapLine({ lineNo: 1, date: '2026-09-04', mark: 'EW-ROD-20X2500', size: 'Ø20MM', lengthMm: 2500 }, [c(1, '72-02', 'FL50X8', 357)], opt);
    assert.equal(r.state, 'NOT_IN_BOM'); assert.equal(r.orderId, null);
  });
  it('length outside the tolerance = Fix with the mark + size orders, never auto', () => {
    const r = mapLine({ lineNo: 1, date: null, mark: '38-01', size: '100X50', lengthMm: 3794 }, [c(1, '38-01', 'ISMC100X50', 3800)], opt);
    assert.equal(r.state, 'FIX');
    assert.equal(r.candidates.length, 1);
    assert.equal(markKey('02-02.'), markKey('2-02'));
  });
});
