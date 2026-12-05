/**
 * R96 – indent check before issue (Puja 05-12-2026): the indent is compared with the approved drawing and the
 * BOM, mark by mark. Every drawing mark has a BOM line and an indent cut; BOM qty per set × sets = indent qty;
 * section and cut length match within +0 / +20 mm. Any miss blocks the issue (Puja approves an override).
 */
import { LEN_TOL_PLUS_MM, lengthFits } from '@/lib/planning/mappingFix';

export interface CheckBomLine {
  markNo: string;
  sectionKey: string | null;
  lengthMm: number | null;
  qtyPerSet: number | null;
  sets: number | null;
  totalQty: number | null;
  boughtOut?: boolean;
}

export interface CheckCut {
  markNo: string;
  sectionKey: string;
  lengthMm: number;
  /** Pieces of this mark in the indent's bar patterns (cuts × bar count). */
  pcs: number;
}

export interface IndentMiss {
  markNo: string;
  kind: 'NOT_IN_BOM' | 'NOT_IN_INDENT' | 'QTY' | 'SECTION' | 'LENGTH' | 'QTY_PER_SET';
  detail: string;
}

const norm = (m: string | null | undefined) => (m ?? '').toUpperCase().replace(/\s+/g, '');

/** Indent pieces per mark from the stored plan patterns (cuts are per bar; count = identical bars). */
export function cutsFromPatterns(patterns: { sectionKey: string; count: number; cuts: { markNo: string; lengthMm: number }[] }[]): CheckCut[] {
  const m = new Map<string, CheckCut>();
  for (const p of patterns ?? []) {
    for (const c of p.cuts ?? []) {
      const k = `${norm(c.markNo)}|${p.sectionKey}|${c.lengthMm}`;
      const cur = m.get(k) ?? { markNo: c.markNo, sectionKey: p.sectionKey, lengthMm: c.lengthMm, pcs: 0 };
      cur.pcs += Math.max(0, p.count || 0);
      m.set(k, cur);
    }
  }
  return [...m.values()];
}

/**
 * Misses of one indent. `drawingMarks` = marks on the approved drawing (null = drawing not captured: that part
 * of the check is skipped and reported as a note, not a block). Stock pieces already cover part of a BOM line
 * (`fromStock` per mark) – the indent need only make the rest.
 */
export function checkIndent(
  bom: CheckBomLine[],
  cuts: CheckCut[],
  drawingMarks: string[] | null,
  fromStock: Map<string, number> = new Map(),
): { misses: IndentMiss[]; notes: string[] } {
  const misses: IndentMiss[] = [];
  const notes: string[] = [];
  const fab = bom.filter((b) => !b.boughtOut && norm(b.markNo));
  const bomBy = new Map<string, CheckBomLine[]>();
  for (const b of fab) bomBy.set(norm(b.markNo), [...(bomBy.get(norm(b.markNo)) ?? []), b]);
  if (drawingMarks === null) notes.push('Approved drawing marks not captured – drawing ↔ BOM part of the check skipped.');
  else for (const d of drawingMarks) if (norm(d) && !bomBy.has(norm(d))) misses.push({ markNo: d, kind: 'NOT_IN_BOM', detail: `Drawing mark ${d} has no BOM line` });
  for (const [mark, lines] of bomBy) {
    for (const b of lines) {
      if (b.qtyPerSet !== null && b.sets !== null && b.totalQty !== null && Math.abs(b.qtyPerSet * b.sets - b.totalQty) > 0.001) {
        misses.push({ markNo: b.markNo, kind: 'QTY_PER_SET', detail: `${b.markNo}: qty/set ${b.qtyPerSet} × ${b.sets} sets = ${b.qtyPerSet * b.sets}, BOM total ${b.totalQty}` });
      }
    }
    const need = lines.reduce((s, b) => s + (b.totalQty ?? (b.qtyPerSet ?? 0) * (b.sets ?? 0)), 0) - (fromStock.get(mark) ?? 0);
    const mine = cuts.filter((c) => norm(c.markNo) === mark);
    if (!mine.length) {
      if (need > 0) misses.push({ markNo: lines[0].markNo, kind: 'NOT_IN_INDENT', detail: `${lines[0].markNo}: ${need} pcs in the BOM, no indent line` });
      continue;
    }
    const sec = lines[0].sectionKey;
    const wrongSec = mine.filter((c) => sec && c.sectionKey.toUpperCase() !== sec.toUpperCase());
    if (wrongSec.length) misses.push({ markNo: lines[0].markNo, kind: 'SECTION', detail: `${lines[0].markNo}: BOM ${sec}, indent ${[...new Set(wrongSec.map((c) => c.sectionKey))].join(', ')}` });
    const len = lines[0].lengthMm;
    const wrongLen = len ? mine.filter((c) => !lengthFits(c.lengthMm, len)) : [];
    if (wrongLen.length) misses.push({ markNo: lines[0].markNo, kind: 'LENGTH', detail: `${lines[0].markNo}: BOM ${len} mm, indent ${[...new Set(wrongLen.map((c) => c.lengthMm))].join(' / ')} mm (allowed +0 / +${LEN_TOL_PLUS_MM})` });
    const have = mine.reduce((s, c) => s + c.pcs, 0);
    if (need > 0 && have < need) misses.push({ markNo: lines[0].markNo, kind: 'QTY', detail: `${lines[0].markNo}: BOM needs ${need} pcs, indent gives ${have}` });
  }
  for (const c of cuts) if (!bomBy.has(norm(c.markNo))) misses.push({ markNo: c.markNo, kind: 'NOT_IN_BOM', detail: `Indent cut ${c.markNo} (${c.sectionKey} × ${c.lengthMm}) is not in the BOM` });
  return { misses, notes };
}
