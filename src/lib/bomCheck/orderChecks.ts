// Order BOM checks (Puja 13-12-2026: "jo checks kar sakte ho lagaa do") – the docket BOM rules C1–C12 that apply to an
// ORDER's BOM (after the PO): C2 material / finish, C4 drawing match, C6 section and weight, C7 quantity, C8 bought-outs,
// C11 supply lengths. C1 scope, C3 unit, C10 history and C12 costing belong to the offer and are not run here.
// Pure (tests/orderChecks.test.ts). Rules only, no AI: the drawing side is the approved drawing library lines (the
// client's BOM on the approved drawing); AI is used earlier, when the drawing is read. Tolerances from the Costing
// Master (kind BOM_CHECK) – a tolerance missing in the master = that comparison is not made (never a constant).

import { drawingKey } from '../drawingmap/mapping';
import { lineApprovedNo } from '../drawingmap/approvedLink';
import { splitMark } from '../planning/jobSteps';
import { isNotFabricated } from '../bom/checks';

export type OrderCheckCode = 'C2' | 'C4' | 'C6' | 'C7' | 'C8' | 'C11';
export const ORDER_CHECK_TITLE: Record<OrderCheckCode, string> = {
  C2: 'Material and finish',
  C4: 'Drawing match (approved drawing BOM)',
  C6: 'Section and weight',
  C7: 'Quantity',
  C8: 'Bought-outs',
  C11: 'Supply lengths',
};

export interface OrderPiece {
  id: number;
  rowNo: number;
  markNo: string | null;
  description: string | null;
  section: string | null;
  sectionKey: string | null;
  lengthMm: number | null;
  qtyPerSet: number | null;
  sets: number | null;
  totalQty: number | null;
  kgPerM: number | null;
  totalWtKg: number | null;
  raw: unknown;
}
export interface DrawingLineIn {
  drawingNo: string;
  markNo: string | null;
  description: string | null;
  section: string | null;
  sectionKey: string | null;
  lengthMm: number | null;
  qtyPerSet: number | null;
  category: string;
}
export interface OrderCheckInput {
  pieces: OrderPiece[];
  drawingLines: DrawingLineIn[];
  /** section key -> standard kg/m and approved flag (section master). */
  sections: Map<string, { kgPerM: number; approved: boolean }>;
  /** Finish of the docket items of the order (null = not stated). */
  finishes: (string | null)[];
  tol: { lenTolMm: number | null; wtTolPct: number | null; kgmTolPct: number | null; maxSupplyMm: number | null };
}
export interface OrderCheckResult {
  code: OrderCheckCode;
  title: string;
  status: 'PASS' | 'FAIL' | 'NA';
  /** Cannot be confirmed with a failure (section missing / quantity missing): correct the BOM. */
  hardFail: boolean;
  reason: string;
  /** One line per difference (row no. first). */
  lines: string[];
}

const up = (s: string | null | undefined) => String(s ?? '').trim().toUpperCase();
const res = (code: OrderCheckCode, status: OrderCheckResult['status'], reason: string, lines: string[] = [], hardFail = false): OrderCheckResult => ({ code, title: ORDER_CHECK_TITLE[code], status, hardFail, reason, lines });
/** Bought-out line: no section, or the row's Category / switch says so (GI pipe, PG clamp, bolt kit – never a section fault). */
const isBought = (p: OrderPiece) => !p.sectionKey || isNotFabricated(p.raw);
const r = (p: OrderPiece) => `Row ${p.rowNo} ${p.markNo ?? ''}`.trim();
/** A section changed on purpose: the BOM line's remark says so (e.g. "accepted by Lanarsy, mail 21-11-2026"). */
const changedOnPurpose = (raw: unknown) => /section changed|accepted by|substitut/i.test(JSON.stringify(raw ?? ''));

export function c2Finish(i: OrderCheckInput): OrderCheckResult {
  if (!i.finishes.length) return res('C2', 'NA', 'No docket item found for the order – finish not checked');
  const missing = i.finishes.filter((f) => !f).length;
  if (missing) return res('C2', 'FAIL', `${missing} docket item(s) without a finish – "Finish not specified – confirm with party"`, [], false);
  return res('C2', 'PASS', `Finish: ${[...new Set(i.finishes)].join(', ')}`);
}

export function c4Drawing(i: OrderCheckInput): OrderCheckResult {
  const byDrawing = new Map<string, DrawingLineIn[]>();
  for (const l of i.drawingLines) byDrawing.set(drawingKey(l.drawingNo), [...(byDrawing.get(drawingKey(l.drawingNo)) ?? []), l]);
  if (!byDrawing.size) return res('C4', 'NA', 'No approved drawing BOM (library lines) for the drawings of this BOM');
  const lines: string[] = [];
  const used = new Set<DrawingLineIn>();
  let compared = 0;
  let noDrawing = 0;
  for (const p of i.pieces) {
    const no = lineApprovedNo(p.markNo, p.raw, p.lengthMm);
    const dl = no ? byDrawing.get(drawingKey(no)) : undefined;
    if (!dl) {
      noDrawing++;
      continue;
    }
    compared++;
    const mark = splitMark(p.markNo ?? '', p.lengthMm, no).mark;
    const cands = dl.filter((l) => up(l.markNo) === mark && !used.has(l));
    const best = cands.find((l) => l.lengthMm === p.lengthMm && l.sectionKey === p.sectionKey) ?? cands.find((l) => l.lengthMm === p.lengthMm) ?? cands[0];
    if (!best) {
      lines.push(`${r(p)}: mark ${mark} is not on approved drawing ${no}`);
      continue;
    }
    used.add(best);
    if (best.sectionKey && p.sectionKey && best.sectionKey !== p.sectionKey && !changedOnPurpose(p.raw)) lines.push(`${r(p)}: section ${p.section} – drawing ${best.section}`);
    if (i.tol.lenTolMm !== null && best.lengthMm && p.lengthMm && Math.abs(best.lengthMm - p.lengthMm) > i.tol.lenTolMm) lines.push(`${r(p)}: length ${p.lengthMm} – drawing ${best.lengthMm} mm`);
    if (best.qtyPerSet !== null && p.qtyPerSet !== null && best.qtyPerSet !== p.qtyPerSet) lines.push(`${r(p)}: qty per set ${p.qtyPerSet} – drawing ${best.qtyPerSet}`);
  }
  // Lines of those drawings with a quantity that no BOM line took (a blank / 0 qty on the drawing BOM = not supplied).
  const bomDrawings = new Set(i.pieces.map((p) => lineApprovedNo(p.markNo, p.raw, p.lengthMm)).filter((x): x is string => !!x).map(drawingKey));
  for (const [k, dl] of byDrawing) {
    if (!bomDrawings.has(k)) continue;
    for (const l of dl) if (!used.has(l) && (l.qtyPerSet ?? 0) > 0 && l.category === 'STRUCTURE') lines.push(`${l.drawingNo} ${l.markNo ?? ''} ${l.description ?? ''} (${l.section ?? ''} L${l.lengthMm ?? '?'} × ${l.qtyPerSet}) – on the drawing, not in the BOM`);
  }
  if (!compared) return res('C4', 'NA', `No BOM line has an approved drawing with its BOM in the library (${noDrawing} line(s) without)`);
  return lines.length ? res('C4', 'FAIL', `${lines.length} difference(s) against the approved drawing BOM`, lines) : res('C4', 'PASS', `${compared} line(s) match the approved drawing BOM${noDrawing ? ` (${noDrawing} without a library drawing BOM)` : ''}`);
}

export function c6Weight(i: OrderCheckInput): OrderCheckResult {
  const lines: string[] = [];
  let hard = false;
  for (const p of i.pieces) {
    if (isBought(p)) continue;
    const std = i.sections.get(p.sectionKey!);
    if (!std) {
      lines.push(`${r(p)}: section ${p.section} not in the section master – cannot be indented / costed`);
      hard = true;
      continue;
    }
    if (i.tol.kgmTolPct !== null && p.kgPerM !== null && std.kgPerM > 0 && (Math.abs(p.kgPerM - std.kgPerM) / std.kgPerM) * 100 > i.tol.kgmTolPct)
      lines.push(`${r(p)}: kg/m ${p.kgPerM} – standard ${std.kgPerM} (${p.section})`);
    if (i.tol.wtTolPct !== null && p.totalWtKg !== null && p.lengthMm && p.totalQty) {
      const exp = (std.kgPerM * p.lengthMm * p.totalQty) / 1000;
      if (exp > 0 && (Math.abs(p.totalWtKg - exp) / exp) * 100 > i.tol.wtTolPct) lines.push(`${r(p)}: weight ${p.totalWtKg} kg – standard ${Math.round(exp * 1000) / 1000} kg`);
    }
  }
  return lines.length ? res('C6', 'FAIL', `${lines.length} line(s) off the section master`, lines, hard) : res('C6', 'PASS', 'Sections in the master, kg/m and weights standard');
}

export function c7Quantity(i: OrderCheckInput): OrderCheckResult {
  const lines: string[] = [];
  for (const p of i.pieces) {
    if (p.totalQty === null) lines.push(`${r(p)}: quantity blank`);
    else if (p.qtyPerSet && p.totalQty > 0 && Math.abs(p.totalQty / p.qtyPerSet - Math.round(p.totalQty / p.qtyPerSet)) > 1e-6) lines.push(`${r(p)}: ${p.totalQty} nos is not whole sets of ${p.qtyPerSet}`);
  }
  return lines.length ? res('C7', 'FAIL', `${lines.length} line(s) with a quantity problem`, lines, lines.some((l) => l.endsWith('quantity blank'))) : res('C7', 'PASS', 'Every line has a whole-set quantity');
}

export function c8BoughtOut(i: OrderCheckInput): OrderCheckResult {
  const bomDrawings = new Set(i.pieces.map((p) => lineApprovedNo(p.markNo, p.raw, p.lengthMm)).filter((x): x is string => !!x).map(drawingKey));
  const onDrawing = i.drawingLines.filter((l) => bomDrawings.has(drawingKey(l.drawingNo)) && l.category !== 'STRUCTURE' && (l.qtyPerSet ?? 0) > 0);
  if (!onDrawing.length) return res('C8', 'NA', 'No bolts / nuts / bought-outs on the approved drawing BOMs');
  const have = i.pieces.filter(isBought).map((p) => up(`${p.markNo} ${p.description}`));
  const lines = onDrawing.filter((l) => !have.some((h) => h.includes(up(l.markNo)) || (l.description && h.includes(up(l.description))))).map((l) => `${l.drawingNo}: ${l.markNo ?? ''} ${l.description ?? ''} × ${l.qtyPerSet} – not in the BOM`);
  return lines.length ? res('C8', 'FAIL', `${lines.length} bought-out(s) of the drawing missing`, lines) : res('C8', 'PASS', `${onDrawing.length} bought-out(s) of the drawing in the BOM`);
}

export function c11Lengths(i: OrderCheckInput): OrderCheckResult {
  if (i.tol.maxSupplyMm === null) return res('C11', 'NA', 'Longest supply length not set (Planning Settings)');
  const lines = i.pieces.filter((p) => !isBought(p) && p.lengthMm && p.lengthMm > i.tol.maxSupplyMm!).map((p) => `${r(p)}: ${p.lengthMm} mm > ${i.tol.maxSupplyMm} mm – single full-length member (no joint) or split?`);
  return lines.length ? res('C11', 'FAIL', `${lines.length} piece(s) longer than the supply length`, lines) : res('C11', 'PASS', `All pieces within ${i.tol.maxSupplyMm} mm`);
}

/** The six order BOM checks, scope-removed / client-supply lines already left out by the caller. */
export function runOrderChecks(i: OrderCheckInput): OrderCheckResult[] {
  return [c2Finish(i), c4Drawing(i), c6Weight(i), c7Quantity(i), c8BoughtOut(i), c11Lengths(i)];
}
