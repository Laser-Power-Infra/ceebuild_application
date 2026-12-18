import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { featureSignature, pickDefaultDrawing, type DdCandidate, type DdFeature } from '../src/lib/drawingmap/defaultDrawings';

const hole = (positions: string, dia = '18'): DdFeature => ({ kind: 'HOLE', positions, diaMm: dia, offsetMm: '35', face: 'web', count: 2, bendAngle: null, bendRadius: null, weldType: null, weldSize: null, weldLength: null, weldPitch: null });
const cand = (o: Partial<DdCandidate>): DdCandidate => ({ orderId: 11, po: 'NC26Y-00008', sameDocket: true, mark: 'BASE-CHNL-33KV', sectionKey: 'ISMC125X65', lengthMm: 3200, features: [hole('50, 3150')], ...o });
const need = { mark: 'BASE-CHNL-33KV', sectionKey: 'ISMC125X65', lengthMm: 3200 };

describe('rule 264 – default drawing details', () => {
  it('same mark, section and length on the same docket is copied', () => {
    const p = pickDefaultDrawing(need, [cand({}), cand({ orderId: 30, sameDocket: false })], []);
    assert.equal(p.kind, 'FEATURES');
    if (p.kind === 'FEATURES') assert.equal(p.from.orderId, 11);
  });
  it('another length is never copied', () => {
    assert.equal(pickDefaultDrawing(need, [cand({ lengthMm: 3355 })], []).kind, 'NONE');
  });
  it('another mark of the same geometry only when all such parts agree', () => {
    assert.equal(pickDefaultDrawing(need, [cand({ mark: 'X1' }), cand({ mark: 'X2', orderId: 12 })], []).kind, 'FEATURES');
    assert.equal(pickDefaultDrawing(need, [cand({ mark: 'X1' }), cand({ mark: 'X2', features: [hole('60, 3140')] })], []).kind, 'NONE');
  });
  it('legacy drawing of the mark when no details exist', () => {
    const p = pickDefaultDrawing(need, [], [{ id: 5, legacyId: 'L5', project: 'UPCL', mark: 'base-chnl-33kv', saveAs: 'a.pdf' }]);
    assert.equal(p.kind, 'LEGACY');
  });
  it('signature ignores row order and number format', () => {
    assert.equal(featureSignature([hole('50,3150'), hole('100', '14')]), featureSignature([hole('100', '14.00'), hole('50, 3150')]));
  });
});
