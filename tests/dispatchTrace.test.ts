import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guessSection, sectionLinesOf, traceBack } from '../src/lib/registers/dispatchTrace';

test('section read from the description when the copy has no section column', () => {
  assert.equal(guessSection('MS ANGLE 50X50X6 HDG'), 'ANGLE 50X50X6');
  assert.equal(guessSection('GI Flat 75 x 6 – clamp strip'), 'FLAT 75X6');
  const l = sectionLinesOf({ lines: [{ description: 'MS Channel ISMC 100x50 galvanised', pcs: 37, wtKg: '495.2' as unknown as number }] });
  assert.equal(l[0].sectionKey?.startsWith('ISMC'), true);
  assert.equal(l[0].wtKg, 495.2);
});

const lots = [
  { lotId: 2, receiptNo: 'R2', receiptDate: '2026-11-10', supplier: 'Aanchal', invoiceNo: 'AIL/1340', invoiceRate: 50, sectionKey: 'ISA50X50X6', kg: 1000 },
  { lotId: 1, receiptNo: 'R1', receiptDate: '2026-11-01', supplier: 'Aanchal', invoiceNo: 'AIL/1300', invoiceRate: 49.8, sectionKey: 'ISA50X50X6', kg: 400 },
  { lotId: 3, receiptNo: 'R3', receiptDate: '2026-11-15', supplier: 'Avirup', invoiceNo: null, invoiceRate: null, sectionKey: 'FLAT75X6', kg: 100 },
];

test('backward mapping: FIFO over incoming invoices, each lot used once', () => {
  const t = traceBack(
    [
      { ref: 'D2', date: '2026-12-03', sectionKey: 'ISA50X50X6', kg: 500 },
      { ref: 'D1', date: '2026-12-01', sectionKey: 'ISA50X50X6', kg: 600 },
    ],
    lots,
  );
  // D1 (earlier) takes the oldest invoice first: 400 from AIL/1300 + 200 from AIL/1340
  assert.equal(t[0].ref, 'D1');
  assert.deepEqual(t[0].from.map((f) => [f.invoiceNo, f.kg]), [['AIL/1300', 400], ['AIL/1340', 200]]);
  assert.equal(t[0].cost, 400 * 49.8 + 200 * 50);
  assert.deepEqual(t[1].from.map((f) => [f.invoiceNo, f.kg]), [['AIL/1340', 500]]);
  assert.equal(t[1].uncoveredKg, 0);
});

test('not covered / no rate / no section are shown, never guessed', () => {
  const t = traceBack(
    [
      { ref: 'D3', date: '2026-12-02', sectionKey: 'ISA50X50X6', kg: 1500 },
      { ref: 'D4', date: '2026-12-02', sectionKey: 'FLAT75X6', kg: 50 },
      { ref: 'D5', date: '2026-12-02', sectionKey: null, kg: 10 },
    ],
    lots,
  );
  const d3 = t.find((x) => x.ref === 'D3')!;
  assert.equal(d3.uncoveredKg, 100);
  assert.match(d3.note ?? '', /not from a receipt/);
  const d4 = t.find((x) => x.ref === 'D4')!;
  assert.equal(d4.cost, null);
  assert.match(d4.note ?? '', /no rate/);
  assert.equal(t.find((x) => x.ref === 'D5')!.note, 'Section not read from the copy – cannot trace');
});

test('execution map: first gap in BOM → indent → received → produced → dispatched', async () => {
  const { execGap } = await import('../src/lib/registers/dispatchTrace');
  const base = { sectionKey: 'ISA50X50X6', bomKg: 1000, indentKg: 1000, receivedKg: 1000, producedKg: 1000, dispatchedKg: 1000 };
  assert.equal(execGap(base, 1), null);
  assert.equal(execGap({ ...base, indentKg: 500, receivedKg: 500 }, 1), 'Indent short of the BOM');
  assert.equal(execGap({ ...base, indentKg: 0, receivedKg: 1000 }, 1), null); // from stock / received without indent
  assert.equal(execGap({ ...base, receivedKg: 600 }, 1), 'Material not yet received against the indent');
  assert.equal(execGap({ ...base, producedKg: 700, dispatchedKg: 700 }, 1), 'Production short of the BOM');
  assert.equal(execGap({ ...base, dispatchedKg: 400 }, 1), 'Produced, not yet dispatched');
  assert.equal(execGap({ ...base, bomKg: 0 }, 1), 'Not in the BOM');
});

test('weights read from a copy are validated by rules', async () => {
  const { validateLineWeights } = await import('../src/lib/registers/dispatchTrace');
  const ref = { markUnitKg: new Map([['M1', 5]]), sectionKgm: new Map([['ISA50X50X6', 4.5], ['FLAT75X6', 3.53]]), sectionUnitKg: new Map([['ISA50X50X6', 10]]), zincPct: 4, galvanised: true, tolPct: 2 };
  const line = (o: object) => ({ sectionKey: 'FLAT75X6', sectionLabel: null, markNo: null, description: null, pcs: 10, wtKg: 52, rate: null, amount: null, ...o });
  const r = validateLineWeights([line({ markNo: 'M1' }), line({ markNo: 'M1', wtKg: 60 }), line({ sectionKey: 'ISA50X50X6', wtKg: 104 }), line({ sectionKey: 'PLATE10', wtKg: 5 }), line({ pcs: null })], 400, ref);
  assert.match(r.lines[0].check ?? '', /^OK/); // 5 kg × 1.04 = 5.2 kg/pc
  assert.match(r.lines[1].check ?? '', /^WEIGHT OFF \+15\.4 %/);
  assert.match(r.lines[2].check ?? '', /^OK/); // section unit 10 × 1.04
  assert.match(r.lines[3].check ?? '', /no kg\/m in the section master/);
  assert.match(r.lines[4].check ?? '', /pcs not read/);
  assert.match(r.notes.join(' '), /add up to/);
  assert.match(validateLineWeights([line({ markNo: 'M1' })], null, { ...ref, tolPct: null }).notes[0], /not set/);
});
