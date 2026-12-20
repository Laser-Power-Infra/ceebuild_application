import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { checkDiSheet, clientQtyOf, diBalances, suggestMark, uomKind } from '../src/lib/dispatch/diGrid';

describe('rule 277 – dispatch by DI', () => {
  it('works out the qty in the DI unit', () => {
    assert.equal(uomKind('Nos'), 'NOS');
    assert.equal(clientQtyOf(10, 'KG', { unitWtKg: 2.5, lengthMm: 3000 }), 25);
    assert.equal(clientQtyOf(10, 'MTR', { unitWtKg: 2.5, lengthMm: 3000 }), 30);
    assert.equal(clientQtyOf(1000, 'KM', { unitWtKg: 1, lengthMm: 3000 }), 3);
    assert.equal(clientQtyOf(5, 'SET', null), 5);
    assert.equal(clientQtyOf(5, 'LOT', { unitWtKg: 1, lengthMm: 1 }), null);
  });
  it('DI balance = DI qty − sent on that line', () => {
    const b = diBalances([{ lineNo: 1, description: 'x', uom: 'KM', qty: 2.9 }], [{ diLineNo: 1, clientQty: 1.2 }, { diLineNo: 2, clientQty: 9 }]);
    assert.equal(b[0].balance, 1.7);
  });
  it('suggests the mark by size words, earlier line first', () => {
    const marks = [
      { key: 'BASE-CHNL-33KV', markNo: 'BASE-CHNL-33KV', item: 'Base channel 125x65x6', section: 'ISMC 125X65', lengthMm: 3200, unitWtKg: 42 },
      { key: 'TOP-CHNL-11KV', markNo: 'TOP-CHNL-11KV', item: 'Top channel 100x50x6', section: 'ISMC 100X50', lengthMm: 2200, unitWtKg: 20 },
    ];
    assert.equal(suggestMark({ lineNo: 1, description: '33kV Base channel 125 x 65 x 6 - 3.2 m', uom: 'Nos', qty: 2 }, marks), 'BASE-CHNL-33KV');
    assert.equal(suggestMark({ lineNo: 1, description: 'anything', uom: 'Nos', qty: 2 }, marks, 'TOP-CHNL-11KV'), 'TOP-CHNL-11KV');
  });
  it('refuses over-balance, missing vehicle and one mark on two lines', () => {
    const bal = [{ lineNo: 1, balance: 10, uom: 'Nos', description: 'a' }, { lineNo: 2, balance: 5, uom: 'Nos', description: 'b' }];
    const t = (v: string, cells: { lineNo: number; markKey: string; pieces: number; clientQty: number | null }[]) => ({ vehicleNo: v, date: '2026-12-20', cells });
    assert.equal(checkDiSheet([t('WB1', [{ lineNo: 1, markKey: 'A', pieces: 6, clientQty: 6 }]), t('WB2', [{ lineNo: 1, markKey: 'A', pieces: 4, clientQty: 4 }])], bal), null);
    assert.match(checkDiSheet([t('WB1', [{ lineNo: 1, markKey: 'A', pieces: 6, clientQty: 6 }]), t('WB2', [{ lineNo: 1, markKey: 'A', pieces: 5, clientQty: 5 }])], bal) ?? '', /more than the DI balance/);
    assert.match(checkDiSheet([t('', [{ lineNo: 1, markKey: 'A', pieces: 1, clientQty: 1 }])], bal) ?? '', /vehicle no/);
    assert.match(checkDiSheet([t('WB1', [{ lineNo: 1, markKey: 'A', pieces: 1, clientQty: 1 }, { lineNo: 2, markKey: 'A', pieces: 1, clientQty: 1 }])], bal) ?? '', /one line/);
  });
});
