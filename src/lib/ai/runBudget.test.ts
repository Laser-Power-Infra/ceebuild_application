import { describe, expect, it } from 'vitest';
import { costUsd, maxOutputTokens, parseJsonAnswer, RunBudget } from './runBudget';
import { mergeCaptures, normaliseCapture, takeoffBom } from '../drawingCapture/capture';

const WORST = { inUsdPerM: 5, outUsdPerM: 25 };

describe('per-run AI cost cap (USD 1)', () => {
  it('max_tokens keeps input + output under the cap at the worst price', () => {
    const inTok = 40_000; // ~20-page drawing
    const out = maxOutputTokens(inTok, 0, 1, WORST);
    expect(out).toBeGreaterThan(6000);
    expect(costUsd(inTok, out, WORST)).toBeLessThanOrEqual(1);
  });
  it('a file too big for the cap gets 0 output tokens (refused before any call)', () => {
    expect(maxOutputTokens(200_000, 0, 1, WORST)).toBe(0);
  });
  it('spend of earlier parts of the same run counts', () => {
    const b = new RunBudget(1);
    b.add(0.6);
    const out = maxOutputTokens(20_000, b.spentUsd, b.capUsd, WORST);
    expect(b.spentUsd + costUsd(20_000, out, WORST)).toBeLessThanOrEqual(1);
  });
  it('parses JSON inside fences', () => {
    expect(parseJsonAnswer('```json\n{"a":1}\n```')).toEqual({ a: 1 });
  });
});

describe('drawing capture from Claude', () => {
  const part = (members: unknown[]) => normaliseCapture({ header: {}, productType: {}, gtp: [], dimensions: [], members, remarks: [] });
  it('merges page parts, keeps printed marks, holes and bought-out', () => {
    const a = part([{ mark: '4P-5', name: 'Main column', section: 'ISMC 200', confidence: 0.9 }]);
    const b = part([
      { mark: '4P-5', name: 'Main column', section: 'ISMC 200', lengthMm: 6914, qtyPerSet: 2, confidence: 0.95, holes: [{ diaMm: 18, nos: 2, positionMm: 50, face: 'WEB', purpose: 'M16 bolt' }], page: 2 },
      { mark: 'BO-15', name: 'Bolt M16 x 50', section: 'M16', qtyPerSet: 8, confidence: 0.9 },
    ]);
    const m = mergeCaptures([
      { capture: a, firstPage: 1 },
      { capture: b, firstPage: 11 },
    ]);
    expect(m.members).toHaveLength(2);
    const col = m.members.find((x) => x.mark === '4P-5')!;
    expect(col.lengthMm).toBe(6914);
    expect(col.page).toBe(12);
    const bom = takeoffBom(m, 4, () => 22.1);
    expect(bom.lines.map((l) => l.mark)).toEqual(['4P-5', 'BO-15']);
    expect(bom.lines[0].holes?.[0].diaMm).toBe(18);
    expect(bom.lines[1].category).toBe('BOUGHT_OUT');
  });
});
