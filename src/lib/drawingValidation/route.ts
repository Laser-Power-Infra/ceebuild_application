// Route A (internal modification, Satya confirms) vs Route B (client query) for a proposed change to a
// generated part drawing, and the rule checks against the approved drawing, BOM and cutting plan.
// Rules only – AI never decides the route. Pure (tested).

import { fieldDiff, sameSection, type DrawingData } from './data';

/** What the client-approved drawing fixes for the mark (null = not shown on the approved sheet). */
export interface ApprovedFix {
  drawingNo: string | null;
  section: string | null;
  lengthMm: number | null;
  /** Holes shown for the mark on the approved drawing (null = not captured / not shown). */
  holeCount: number | null;
  bendCount: number | null;
}

export type Route = 'A' | 'B';

export interface RouteDecision {
  route: Route;
  /** Why it goes to the client (Route B): each field fixed by the approved drawing. */
  reasons: string[];
}

export function classifyRoute(before: DrawingData, after: DrawingData, approved: ApprovedFix | null, lengthTolMm: number): RouteDecision {
  const diff = fieldDiff(before, after);
  const reasons: string[] = [];
  const dwg = approved?.drawingNo ? `approved drawing ${approved.drawingNo}` : 'the approved drawing';
  for (const d of diff) {
    if (d.field === 'section') {
      // The section is always fixed by the approved drawing; only a correction TO the approved section stays internal.
      if (!approved?.section || !sameSection(after.section, approved.section))
        reasons.push(`Section is fixed by ${dwg}${approved?.section ? ` (${approved.section})` : ''}: ${d.before} → ${d.after}`);
    } else if (d.field === 'lengthMm') {
      if (approved?.lengthMm != null && (after.lengthMm == null || Math.abs(after.lengthMm - approved.lengthMm) > lengthTolMm))
        reasons.push(`Length differs from ${dwg} (${approved.lengthMm} mm): ${d.before} → ${d.after}`);
    } else if (d.field === 'holes') {
      if ((approved?.holeCount ?? 0) > 0) reasons.push(`Hole pattern is shown on ${dwg} (${approved!.holeCount} hole(s)): ${d.before} → ${d.after}`);
    } else if (d.field === 'bends') {
      if ((approved?.bendCount ?? 0) > 0) reasons.push(`Bends are shown on ${dwg} (${approved!.bendCount}): ${d.before} → ${d.after}`);
    }
  }
  return { route: reasons.length ? 'B' : 'A', reasons };
}

export type CheckLevel = 'OK' | 'WARN' | 'ROUTE_B';
export interface RuleCheck {
  code: 'APPROVED' | 'BOM' | 'CUTTING' | 'NO_CHANGE';
  level: CheckLevel;
  text: string;
}

export interface CheckInput {
  before: DrawingData;
  after: DrawingData;
  approved: ApprovedFix | null;
  lengthTolMm: number;
  /** The order BOM line of the mark. */
  bom: { section: string | null; lengthMm: number | null } | null;
  /** Pieces of the mark already cut, and open production card lines carrying it. */
  cutting: { cutPcs: number; openCards: string[] };
}

export function ruleChecks(i: CheckInput): RuleCheck[] {
  const diff = fieldDiff(i.before, i.after);
  if (!diff.length) return [{ code: 'NO_CHANGE', level: 'WARN', text: 'The proposal changes nothing on the drawing.' }];
  const out: RuleCheck[] = [];
  const route = classifyRoute(i.before, i.after, i.approved, i.lengthTolMm);
  if (route.route === 'B') for (const r of route.reasons) out.push({ code: 'APPROVED', level: 'ROUTE_B', text: `${r} – refused in Route A, goes to the client (Route B).` });
  else out.push({ code: 'APPROVED', level: 'OK', text: i.approved?.drawingNo ? `Nothing fixed by approved drawing ${i.approved.drawingNo} changes.` : 'No approved-drawing value is changed (approved sheet values not captured for this mark).' });
  if (i.bom) {
    const bomDiff: string[] = [];
    if (i.bom.section && i.after.section && !sameSection(i.bom.section, i.after.section)) bomDiff.push(`section ${i.bom.section} → ${i.after.section}`);
    if (i.bom.lengthMm != null && i.after.lengthMm != null && i.bom.lengthMm !== i.after.lengthMm) bomDiff.push(`length ${i.bom.lengthMm} → ${i.after.lengthMm} mm`);
    out.push(bomDiff.length ? { code: 'BOM', level: 'WARN', text: `Order BOM line differs after this change (${bomDiff.join(', ')}): correct the BOM line (Drawing mapping › validate) before the indent.` } : { code: 'BOM', level: 'OK', text: 'Order BOM line matches.' });
  } else out.push({ code: 'BOM', level: 'WARN', text: 'Mark not found on the order BOM.' });
  const cutChange = diff.some((d) => d.field === 'section' || d.field === 'lengthMm');
  if (i.cutting.cutPcs > 0 && diff.length) out.push({ code: 'CUTTING', level: 'WARN', text: `${i.cutting.cutPcs} piece(s) of this mark are already cut${cutChange ? ` at ${i.before.lengthMm ?? '?'} mm` : ''} – check them against the new revision.` });
  if (i.cutting.openCards.length) out.push({ code: 'CUTTING', level: 'WARN', text: `On open production card(s) ${i.cutting.openCards.slice(0, 6).join(', ')}: regenerate / re-validate those cards after the revision.` });
  if (!i.cutting.cutPcs && !i.cutting.openCards.length) out.push({ code: 'CUTTING', level: 'OK', text: 'Not cut yet and not on an open card.' });
  return out;
}
