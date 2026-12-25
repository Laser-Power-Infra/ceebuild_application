import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { compareTcInternal, internalFromReportRows, paramKey, tcInternalStatus } from '../src/lib/stores/tcInternal';

const lim = [{ param: 'C', min: null, max: 0.23 }, { param: 'YS', min: 250, max: null }];

describe('TC vs internal check (Puja 25-12-2026)', () => {
  it('reads lab property names', () => {
    assert.equal(paramKey('Carbon %'), 'C');
    assert.equal(paramKey('Yield Strength'), 'YS');
    assert.equal(paramKey('El.'), 'EL');
    assert.deepEqual(internalFromReportRows([{ property: 'C', found: '0.20' }, { property: 'UTS', found: '440 MPa' }]), { C: 0.2, UTS: 440 });
  });
  it('no internal check = pending', () => {
    const r = compareTcInternal({ C: 0.2 }, null, lim, 10);
    assert.equal(tcInternalStatus(r), 'INTERNAL_PENDING');
  });
  it('within tolerance = OK, apart = DIFFERS, out of IS = OUT_OF_LIMIT', () => {
    assert.equal(tcInternalStatus(compareTcInternal({ C: 0.2, YS: 300 }, { C: 0.205, YS: 295 }, lim, 10)), 'OK');
    assert.equal(tcInternalStatus(compareTcInternal({ C: 0.15, YS: 300 }, { C: 0.21, YS: 300 }, lim, 10)), 'DIFFERS');
    assert.equal(tcInternalStatus(compareTcInternal({ C: 0.2, YS: 300 }, { C: 0.25, YS: 300 }, lim, 10)), 'OUT_OF_LIMIT');
  });
});
