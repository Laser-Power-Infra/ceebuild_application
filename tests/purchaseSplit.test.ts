// Rev 4 §5 purchase split at 2 MT.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { routeWithSplit, type RoutingConfig, type RoutingQuote } from '../src/lib/planning/supplierRouting';
import { orderedToLabel, orderStatus } from '../src/lib/planning/indentView';

const CFG: RoutingConfig = { routeSupplier: 'Aanchal', localPurchaser: 'Avirup', blockedSuppliers: 'Sanjay Steel' };
const SPLIT = { splitMinKg: 2000, smallLotPurchaser: 'Pandeyji' };
const QUOTES: RoutingQuote[] = [{ id: 1, kind: 'RM_RATE', rateType: 'QUOTE', supplier: 'Aanchal', subject: 'ISA50X50X6', value: 49.8, effectiveFrom: '2026-11-28' }];

test('section >= 2 MT (all lengths together) keeps the normal Aanchal / Avirup routing', () => {
  const r = routeWithSplit(
    [
      { sectionKey: 'ISA50X50X6', wtKg: 1200 },
      { sectionKey: 'ISA50X50X6', wtKg: 900 },
      { sectionKey: 'ISMC100X50', wtKg: 2500 },
    ],
    QUOTES, CFG, SPLIT, '2026-12-02',
  );
  assert.equal(r.routed[0].kind, 'SUPPLIER');
  assert.equal(r.routed[0].name, 'Aanchal');
  assert.equal(r.routed[1].name, 'Aanchal');
  assert.equal(r.routed[2].kind, 'LOCAL_PURCHASE');
  assert.equal(r.routed[2].name, 'Avirup');
  assert.equal(r.release.length, 0);
});

test('small section is held, even if Aanchal quoted it', () => {
  const r = routeWithSplit([{ sectionKey: 'ISA50X50X6', wtKg: 800 }], QUOTES, CFG, SPLIT, '2026-12-02');
  assert.equal(r.routed[0].kind, 'HELD');
  assert.match(orderedToLabel(r.routed[0]), /^Held – below 2 MT \(section 800 kg, cumulative 800 kg/);
  assert.equal(orderStatus('HELD', 10, 0), 'NOT_ORDERED');
});

test('cumulative crossing 2 MT releases to Pandeyji, including held lines elsewhere', () => {
  const r = routeWithSplit([{ sectionKey: 'isa50x50x6', wtKg: 900 }], QUOTES, CFG, SPLIT, '2026-12-02', new Map([['ISA50X50X6', 1300]]));
  assert.equal(r.routed[0].kind, 'LOCAL_PURCHASE');
  assert.equal(r.routed[0].name, 'Pandeyji');
  assert.equal(r.release.length, 1);
  assert.equal(r.release[0].sectionKey, 'ISA50X50X6');
  assert.equal(r.release[0].cumulativeKg, 2200);
});

test('below threshold cumulatively stays held; split 0 = off', () => {
  const held = routeWithSplit([{ sectionKey: 'ISA50X50X6', wtKg: 500 }], QUOTES, CFG, SPLIT, '2026-12-02', new Map([['ISA50X50X6', 1000]]));
  assert.equal(held.routed[0].kind, 'HELD');
  assert.equal(held.release.length, 0);
  const off = routeWithSplit([{ sectionKey: 'ISA50X50X6', wtKg: 500 }], QUOTES, CFG, { ...SPLIT, splitMinKg: 0 }, '2026-12-02');
  assert.equal(off.routed[0].name, 'Aanchal');
});
