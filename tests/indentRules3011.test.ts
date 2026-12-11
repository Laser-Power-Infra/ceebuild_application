// Puja consolidated list 30-11-2026: indent lengths, supplier routing, supplier copy.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planIndent, type CutSettings, type IndentLine, type SectionInfo } from '../src/lib/planning/cutting';
import { applySupplierRule, capSectionsToMaxBar, supplierLength, type SupplierRule } from '../src/lib/planning/indentView';
import { routeIndentLine, routeLines, type RoutingConfig, type RoutingQuote } from '../src/lib/planning/supplierRouting';
import { buildSupplierIndentWorkbook, clientLeaks, workbookText } from '../src/lib/planning/supplierCopy';
import { buildIndentWorkbook, internalIndentLine } from '../src/lib/planning/indentExcel';

const RULE: SupplierRule = { stepMm: 10, maxBarMm: 7000 };
// Live settings after 30-11: no own cutting margin, kerf 3 mm per cut, 6 m standard.
const S: CutSettings = { stdBarMm: 6000, maxCustomMm: 6000, endAllowanceMm: 0, kerfMm: 3, tolPlusMm: 20, bufferPct: 0, minOffcutMm: 300, customMinBars: 5, customMinMetres: 0 };
const SEC: Record<string, SectionInfo> = { ISMC100X50: { label: 'ISMC 100x50', kgPerM: 9.56, maxBarMm: 6600 }, ISA50X50X6: { label: 'ISA 50x50x6', kgPerM: 4.5, maxBarMm: null } };

test('lengths round UP to the nearest 10 mm (never down: no negative tolerance)', () => {
  assert.equal(supplierLength(2201, 'CUSTOM', RULE).lengthMm, 2210);
  assert.equal(supplierLength(2210, 'CUSTOM', RULE).lengthMm, 2210);
  assert.equal(supplierLength(6597, 'CUSTOM', RULE).lengthMm, 6600);
  assert.equal(supplierLength(6997, 'OVERLENGTH', RULE).lengthMm, 7000);
  // Standard bars are as listed.
  assert.equal(supplierLength(6000, 'STANDARD', RULE).lengthMm, 6000);
  for (const L of [1, 9, 10, 11, 4999, 6994]) assert.ok(supplierLength(L, 'CUSTOM', RULE).lengthMm >= L);
});

test('full-length member > 7 m: one piece of its rounded length, flagged, not blocked; other bars <= 7 m', () => {
  const fl = supplierLength(7455, 'OVERLENGTH', RULE);
  assert.deepEqual(fl, { lengthMm: 7460, extraMm: 5, overMax: false, fullLength: true });
  const multi = supplierLength(7200, 'CUSTOM', RULE);
  assert.equal(multi.fullLength, false);
  assert.equal(multi.overMax, true);

  const plan = planIndent([{ markNo: 'POLE-1', sectionKey: 'ISMC100X50', lengthMm: 7455, qty: 4 }], SEC, S, 'MIXED');
  const ruled = applySupplierRule(plan, RULE, SEC);
  const line = ruled.lines.find((l) => l.forMark === 'POLE-1')!;
  assert.equal(line.lineType, 'OVERLENGTH');
  assert.equal(line.piecesPerBar, 1);
  assert.equal(line.barLengthMm, 7460);
  assert.equal(line.bars, 4);
  assert.ok(ruled.warnings.some((w) => w.includes('Full length > 7 m – single piece') && w.includes('no joints')));
  assert.ok(!ruled.warnings.some((w) => /joint needed|re-plan/.test(w)));
});

test('no own cutting margin: a custom bar is k x piece + kerf between cuts only, then rounded to 10 mm', () => {
  const plan = planIndent([{ markNo: 'A', sectionKey: 'ISMC100X50', lengthMm: 2197, qty: 30 }], SEC, S, 'MIXED');
  const custom = plan.lines.find((l) => l.lineType === 'CUSTOM')!;
  assert.equal(custom.piecesPerBar, 3);
  assert.equal(custom.barLengthMm, 3 * 2197 + 2 * 3); // 6597, no end allowance
  const ruled = applySupplierRule(plan, RULE, SEC);
  assert.equal(ruled.lines.find((l) => l.lineType === 'CUSTOM')!.barLengthMm, 6600);
});

test('custom (multi-piece) bars are capped at the max bar', () => {
  const capped = capSectionsToMaxBar({ A: { label: 'A', kgPerM: 1, maxBarMm: 12000 }, B: { label: 'B', kgPerM: 1, maxBarMm: null } }, 6000, RULE);
  assert.equal(capped.A.maxBarMm, 7000);
  assert.equal(capped.B.maxBarMm, 6000);
  const plan = planIndent([{ markNo: 'X', sectionKey: 'A', lengthMm: 1500, qty: 100 }], capped, S, 'MIXED');
  const ruled = applySupplierRule(plan, RULE, capped);
  for (const l of ruled.lines) assert.ok(l.barLengthMm <= 7000, `${l.barLengthMm}`);
});

const CFG: RoutingConfig = { routeSupplier: 'Aanchal', localPurchaser: 'Avirup', blockedSuppliers: 'Sanjay Steel' };
const Q = (id: number, subject: string, value: number, effectiveFrom: string, supplier = 'Aanchal Ispat', rateType = 'QUOTE'): RoutingQuote => ({ id, kind: 'RM_RATE', rateType, supplier, subject, value, effectiveFrom });
const QUOTES = [Q(1, 'ANGLE', 50, '2026-11-25'), Q(2, 'ISMC100X50', 50.5, '2026-11-25'), Q(3, 'CHANNEL', 49.8, '2026-11-28'), Q(4, 'ROD', 45, '2026-11-28', 'Sanjay Steel Corporation'), Q(5, 'PIPE', 40, '2026-11-28', 'AANCHAL ISPAT LIMITED', 'PO')];

test('routing: quoted sections to Aanchal at the dated rate (latest of size / family)', () => {
  const a = routeIndentLine('ISA50X50X6', QUOTES, CFG, '2026-11-30');
  assert.equal(a.kind, 'SUPPLIER');
  assert.equal(a.name, 'Aanchal');
  assert.equal(a.rate, 50);
  // Size quote 25-11 vs family quote 28-11: the later one.
  assert.equal(routeIndentLine('ISMC100X50', QUOTES, CFG, '2026-11-30').rate, 49.8);
  // Before the 28-11 quote: the size quote.
  assert.equal(routeIndentLine('ISMC100X50', QUOTES, CFG, '2026-11-26').rate, 50.5);
});

test('routing: not quoted by Aanchal -> local purchase Avirup (rate awaited), never Sanjay Steel', () => {
  const rod = routeIndentLine('RB16', QUOTES, CFG, '2026-11-30'); // only Sanjay quoted rods
  assert.equal(rod.kind, 'LOCAL_PURCHASE');
  assert.equal(rod.name, 'Avirup');
  assert.equal(rod.rate, null);
  assert.equal(rod.note, 'rate awaited');
  // A PO-history row is not a quote.
  assert.equal(routeIndentLine('PIPE50', QUOTES, CFG, '2026-11-30').kind, 'LOCAL_PURCHASE');
  // Even if Sanjay Steel were the route supplier, nothing is routed to it.
  const bad = routeIndentLine('RB16', QUOTES, { ...CFG, routeSupplier: 'Sanjay Steel' }, '2026-11-30');
  assert.notEqual(bad.name, 'Sanjay Steel');
  assert.equal(bad.kind, 'LOCAL_PURCHASE');
  // Routing off.
  assert.equal(routeIndentLine('ISA50X50X6', QUOTES, { ...CFG, routeSupplier: '' }, '2026-11-30').kind, 'NOT_ORDERED');
});

test('routing does not overwrite lines already marked', () => {
  const marked = { kind: 'LOCAL_PURCHASE' as const, name: 'Avirup', ref: null, date: '2026-11-28', rate: null, bars: null, rev: null, note: 'rate awaited' };
  const out = routeLines([{ sectionKey: 'ISA50X50X6', ordered: marked }, { sectionKey: 'ISA50X50X6', ordered: null }], QUOTES, CFG, '2026-11-30');
  assert.equal(out[0].ordered, marked);
  assert.equal(out[1].ordered.kind, 'SUPPLIER');
});

test('supplier copy has none of the order client / party / PO / project strings', () => {
  const order = { client: 'Lanarsy Infra Ltd', partyName: 'LANARSY INFRA LIMITED', poNumber: 'LIL/SBPDCL/RDSS/GI Fabrication Material/2026-27/112', project: 'SBPDCL RDSS' };
  const lines: IndentLine[] = [
    { sectionKey: 'ISMC100X50', sectionLabel: 'ISMC 100x50', barLengthMm: 6597, lineType: 'CUSTOM', forMark: 'LIL-SBPDCL-911', piecesPerBar: 3, bars: 10, bufferBars: 0, kgPerM: 9.56, wtKg: 630.7 },
    { sectionKey: 'ISMC100X50', sectionLabel: 'ISMC 100x50', barLengthMm: 7455, lineType: 'OVERLENGTH', forMark: 'POLE-1', piecesPerBar: 1, bars: 4, bufferBars: 0, kgPerM: 9.56, wtKg: 285 },
    { sectionKey: 'ISA50X50X6', sectionLabel: 'ISA 50x50x6', barLengthMm: 6000, lineType: 'STANDARD', forMark: null, piecesPerBar: null, bars: 20, bufferBars: 0, kgPerM: 4.5, wtKg: 540 },
  ];
  const book = buildSupplierIndentWorkbook({ ref: 'IND-2-2', date: '30-11-2026', lines, sections: SEC, rule: RULE, settings: { stdBarMm: 6000, tolPlusMm: 20 } });
  const text = workbookText(book);
  assert.deepEqual(clientLeaks(text, Object.values(order)), []);
  for (const s of ['Lanarsy', 'LANARSY', 'SBPDCL', '112', 'LIL']) assert.ok(!text.includes(s), s);
  // What the supplier needs is there: rounded length, full-length flag, totals.
  assert.ok(text.includes('6600'));
  assert.ok(text.includes('7460'));
  assert.ok(text.includes('Full length > 7 m – single piece'));
  assert.equal(book.totals.bars, 34);

  // The internal workbook is tracked by the indent no. only (Puja 11-12-2026): no party name / PO no. either.
  const internal = buildIndentWorkbook({ orderLine: internalIndentLine('IND-2-2'), revisionLine: 'IND-2-2', plan: { lines, patterns: [] }, settings: S, sections: SEC, bom: [] });
  assert.deepEqual(clientLeaks(workbookText(internal), Object.values(order)), []);
  assert.ok(workbookText(internal).includes('Tracked by indent no. IND-2-2'));
});
