import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { coveredBy, entryNosNamed, groupOldSaves, parseSaveExtras, scrapCover, type OldEntry } from '../src/lib/production/scrapRebook';

const e = (id: number, o: Partial<OldEntry> = {}): OldEntry => ({ id, cardId: 7, operation: 'CROPPING', machineId: 2, enteredById: 5, date: '2026-12-08', enteredAtMs: 1_000_000 + id * 1000, splitGroup: null, remark: null, ...o });

describe('scrap re-booking for older entries', () => {
  it('reads bars used / rejected pcs only as recorded in the remark', () => {
    const x = parseSaveExtras('Sample check: length 2400 mm · bars used 3 · rejected 2 pcs – bent end · done by employee – OK');
    assert.equal(x.barsUsed, 3);
    assert.equal(x.rejectedPcs, 2);
    assert.equal(x.rejectReason, 'bent end');
    assert.ok(x.token);
    const y = parseSaveExtras('Sample check: length 2400 mm · rejected 1 pcs – burr – NOT OK');
    assert.equal(y.rejectReason, 'burr');
    assert.equal(y.barsUsed, null);
    const z = parseSaveExtras('Sample check: length 2400 mm – OK');
    assert.deepEqual(z, { barsUsed: null, rejectedPcs: 0, rejectReason: null, token: '' });
  });

  it('groups one inline save (same card / op / machine / person / date / recorded text, close in time); others stay alone', () => {
    const t = 'Sample check: x · bars used 4 – OK';
    const saves = groupOldSaves([e(1, { remark: t }), e(2, { remark: t }), e(3), e(4, { remark: t, enteredAtMs: 9_000_000 }), e(5, { remark: t, cardId: 8 })]);
    assert.deepEqual(saves.map((s) => s.ids), [[1, 2], [3], [4], [5]]);
    assert.equal(saves[0].group, 'RB1');
    assert.equal(saves[0].extras.barsUsed, 4);
    assert.equal(saves[1].group, null);
  });

  it('a confirmed split stays one save under its split group', () => {
    const saves = groupOldSaves([e(10, { splitGroup: 'Sabc-1' }), e(11, { splitGroup: 'Sabc-1' }), e(12, { splitGroup: 'Sxyz-1' })]);
    assert.deepEqual(saves.map((s) => [s.group, s.ids]), [['Sabc-1', [10, 11]], [null, [12]]]);
  });

  it('never two rows for one entry: own row, a row naming the entry, or the card in "Book scrap from older cuts"', () => {
    assert.deepEqual(entryNosNamed('Card PC-1 · entry #42; see Entry # 7'), [42, 7]);
    const cover = scrapCover([
      { id: 1, source: 'STAGE_AUTO', productionEntryId: 20, cardId: 7, ref: 'Card PC-1 · entry #20', remarks: null, kg: 1 },
      { id: 2, source: 'MANUAL', productionEntryId: null, cardId: null, ref: 'rejected – entry #21', remarks: null, kg: 2 },
      { id: 3, source: 'CUT_AUTO', productionEntryId: null, cardId: 9, ref: 'Card PC-9', remarks: null, kg: 3 },
    ]);
    assert.match(coveredBy({ id: 20, cardId: 7, cutting: true }, cover)!, /#1/);
    assert.match(coveredBy({ id: 21, cardId: 7, cutting: false }, cover)!, /manual/);
    assert.match(coveredBy({ id: 22, cardId: 9, cutting: true }, cover)!, /older cuts/);
    assert.equal(coveredBy({ id: 23, cardId: 9, cutting: false }, cover), null);
    assert.equal(coveredBy({ id: 24, cardId: 7, cutting: true }, cover), null);
  });
});
