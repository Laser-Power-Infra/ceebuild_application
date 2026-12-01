import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const has = (o: object, part: Record<string, unknown>) => assert.deepEqual(Object.fromEntries(Object.keys(part).map((k) => [k, (o as Record<string, unknown>)[k]])), part);
import { assertNotKeyway, binBalance, cardState, checkNextStage, checkReceive, checkSend, coarsePitch, detectThreading, isSquareBar, outsideNo, parseThreadSize, requiredBy } from '../src/lib/outsideJob/rules';

describe('threading detection', () => {
  it('finds threaded parts from description or mark', () => {
    assert.equal(detectThreading('Foundation bolt M20 x 615'), true);
    assert.equal(detectThreading('Stay rod 16 dia'), true);
    assert.equal(detectThreading('EYE BOLT M16'), true);
    assert.equal(detectThreading('Threaded rod'), true);
    assert.equal(detectThreading('J-bolt'), true);
    assert.equal(detectThreading('Round bar', 'FB-1'), true);
  });
  it('ignores clamps, eye hooks and bolt holes', () => {
    assert.equal(detectThreading('STAY CLAMP'), false);
    assert.equal(detectThreading('Pole Clamp for Eye Hook'), false);
    assert.equal(detectThreading('Plate with bolt holes'), false);
    assert.equal(detectThreading('Channel', 'SC-1'), false);
  });
  it('reads thread size and coarse pitch', () => {
    assert.equal(parseThreadSize('Foundation bolt M20 x 615'), 'M20');
    assert.equal(parseThreadSize('eye bolt M 16'), 'M16');
    assert.equal(parseThreadSize('ISMC 100'), null);
    assert.equal(parseThreadSize('M12x40 bolt'), 'M12');
    assert.equal(detectThreading('M12x40 bolt nut plain washer spring washer set'), false);
    assert.equal(coarsePitch('M20'), 2.5);
    assert.equal(coarsePitch('M16'), 2);
    assert.equal(coarsePitch('M7'), null);
  });
});

describe('square bar', () => {
  it('detects square bar sections', () => {
    assert.equal(isSquareBar('SQ12'), true);
    assert.equal(isSquareBar('FLAT50X6'), false);
    assert.equal(isSquareBar('X', 'SQUARE'), true);
    assert.throws(() => assertNotKeyway('SQ10'), /never scrap/);
    assert.doesNotThrow(() => assertNotKeyway('ISA50X50X6'));
  });
  it('bin balance nets IN and OUT', () => {
    const b = binBalance([
      { direction: 'IN', sectionKey: 'SQ12', pieces: 10, weightKg: 2.5 },
      { direction: 'OUT', sectionKey: 'SQ12', pieces: 4, weightKg: 1 },
      { direction: 'IN', sectionKey: 'SQ10', pieces: 3, weightKg: null },
    ]);
    assert.deepEqual(b.get('SQ12'), { pieces: 6, kg: 1.5 });
    assert.deepEqual(b.get('SQ10'), { pieces: 3, kg: 0 });
  });
});

describe('card state', () => {
  const base = { qty: 16, sent: 0, received: 0, checked: 0, rejected: 0, requiredBy: '2026-12-05', today: '2026-12-01' };
  it('moves OPEN -> AT_PARTY -> CHECK_PENDING -> CLEARED', () => {
    assert.equal(cardState(base).stage, 'OPEN');
    has(cardState({ ...base, sent: 16 }), { stage: 'AT_PARTY', withParty: 16, toSend: 0 });
    has(cardState({ ...base, sent: 16, received: 10 }), { stage: 'CHECK_PENDING', withParty: 6, toCheck: 10 });
    has(cardState({ ...base, sent: 16, received: 16, checked: 16, rejected: 1 }), { stage: 'PART_SENT', cleared: 15, toCheck: 0, toSend: 1 });
    assert.equal(cardState({ ...base, sent: 16, received: 16, checked: 16 }).stage, 'CLEARED');
  });
  it('flags overdue past required-by unless cleared / closed', () => {
    assert.equal(cardState({ ...base, sent: 16, today: '2026-12-06' }).overdue, true);
    assert.equal(cardState({ ...base, sent: 16, received: 16, checked: 16, today: '2026-12-06' }).overdue, false);
    assert.equal(cardState({ ...base, closed: true, today: '2026-12-06' }).overdue, false);
  });
});

describe('challan and stage checks', () => {
  it('send: not more than left or cut', () => {
    assert.equal(checkSend({ qty: 5, toSend: 16, cut: 10, sent: 0 }), null);
    assert.match(String(checkSend({ qty: 20, toSend: 16, cut: null, sent: 0 })), /left to send/);
    assert.match(String(checkSend({ qty: 5, toSend: 16, cut: 8, sent: 4 })), /cut so far/);
  });
  it('receive: not more than with party', () => {
    assert.equal(checkReceive(3, 5), null);
    assert.match(String(checkReceive(6, 5)), /with the party/);
  });
  it('next stage blocked above cleared', () => {
    const a = { processLabel: 'Threading', checkLabel: 'Thread fit checked (nut runs freely)' };
    assert.equal(checkNextStage({ ...a, madeAfter: 5, qty: 5, cleared: 5 }), null);
    assert.match(String(checkNextStage({ ...a, madeAfter: 6, qty: 1, cleared: 5 })), /Blocked/);
    assert.equal(checkNextStage({ ...a, madeAfter: 6, qty: -1, cleared: 0 }), null);
  });
  it('numbers and dates', () => {
    assert.equal(outsideNo('OJ', '2026-12-01', 7), 'OJ-261201-007');
    assert.equal(requiredBy('2026-12-30', 3), '2027-01-02');
  });
});
