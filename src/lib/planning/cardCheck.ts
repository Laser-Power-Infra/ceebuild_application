// Card check before validation (Puja 20-12-2026: "validate dekh kr tum krdo, dhyaan se dekhna").
// Pure rules; a card is validated by the system only when it has no FAIL.

export type CheckPattern = { bars: number; cuts: number[] };
export type CheckLine = {
  id: number; orderId: number; poNumber: string; markNo: string; cutLengthMm: number; plannedPcs: number;
  orderDead: string | null;
  bom: null | { lengthMm: number | null; sectionKey: string | null; totalQty: number | null; hold: string | null; substitutionOk?: boolean };
  /** + tolerance of the mark's approved drawing (confirmed); null = plan settings. */
  tolPlusMm?: number | null;
  plannedAllOpenCards: number; // same order + mark + length on every open card
};
export type CheckCard = { cardNo: string; sectionKey: string; barLengthMm: number; barsUsed: number; pattern: CheckPattern[]; lines: CheckLine[] };

const key = (s: string | null | undefined) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

export function checkCard(c: CheckCard, kerfMm: number, tolPlusMm: number): { fails: string[]; notes: string[] } {
  const fails: string[] = []; const notes: string[] = [];
  const live = c.lines.filter((l) => !l.orderDead);
  for (const l of c.lines.filter((x) => x.orderDead)) fails.push(`${l.poNumber} ${l.markNo}: order ${l.orderDead}`);
  if (!live.length) fails.push('no line of a live order');
  for (const l of live) {
    const tag = `${l.poNumber} ${l.markNo} ${l.cutLengthMm}`;
    if (!l.bom) { fails.push(`${tag}: BOM line missing`); continue; }
    if (l.bom.hold) fails.push(`${tag}: BOM line ${l.bom.hold}`);
    if (l.bom.lengthMm == null) fails.push(`${tag}: BOM length blank`);
    else if (l.bom.lengthMm !== l.cutLengthMm) {
      const d = l.cutLengthMm - l.bom.lengthMm;
      if (d > 0 && d <= Math.max(tolPlusMm, l.tolPlusMm ?? 0)) notes.push(`${tag}: +${d} mm over BOM ${l.bom.lengthMm} (within + tolerance)`);
      else fails.push(`${tag}: cut length ≠ BOM ${l.bom.lengthMm}`);
    }
    if (l.bom.sectionKey && key(l.bom.sectionKey) !== key(c.sectionKey) && l.bom.substitutionOk) notes.push(`${tag}: BOM ${l.bom.sectionKey} cut from ${c.sectionKey} (approved substitution)`);
    else if (l.bom.sectionKey && key(l.bom.sectionKey) !== key(c.sectionKey)) fails.push(`${tag}: BOM section ${l.bom.sectionKey} ≠ card ${c.sectionKey}`);
    if (l.plannedPcs <= 0) fails.push(`${tag}: planned 0`);
    if (l.bom.totalQty != null && l.plannedAllOpenCards > l.bom.totalQty) fails.push(`${tag}: ${l.plannedAllOpenCards} pcs on open cards > BOM ${l.bom.totalQty}`);
  }
  if (!c.pattern.length) fails.push('no cutting pattern');
  const got = new Map<number, number>();
  let bars = 0;
  for (const p of c.pattern) {
    bars += p.bars;
    const used = p.cuts.reduce((a, b) => a + b, 0) + kerfMm * Math.max(0, p.cuts.length - 1);
    if (used > c.barLengthMm) fails.push(`pattern ${p.cuts.join('+')} = ${used} mm > bar ${c.barLengthMm}`);
    for (const x of p.cuts) got.set(x, (got.get(x) ?? 0) + p.bars);
  }
  const need = new Map<number, number>();
  for (const l of live) need.set(l.cutLengthMm, (need.get(l.cutLengthMm) ?? 0) + l.plannedPcs);
  for (const [len, n] of need) if ((got.get(len) ?? 0) < n) fails.push(`${len} mm: pattern gives ${got.get(len) ?? 0} pcs, lines need ${n}`);
  if (bars !== c.barsUsed) notes.push(`bars in pattern ${bars} vs bars used ${c.barsUsed}`);
  return { fails, notes };
}
