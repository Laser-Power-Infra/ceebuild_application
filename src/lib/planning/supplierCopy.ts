// "Supplier copy" of an RM indent (Puja consolidated list 30-11-2026): supplier lists and indents
// sent outside must never show our client / party names. Only what a mill needs: section and
// grade, length to supply, nos, weight and the length / tolerance terms. No marks, BOM text, PO,
// client, project, State or remarks. Pure: buildSupplierIndentWorkbook + a leak check.
import type { IndentLine, SectionInfo } from './cutting';
import type { IndentWorkbook, XCell } from './indentExcel';
import { fullLengthFlag, supplierLength, type SupplierRule } from './indentView';
import { SUPPLY_CONDITIONS, makeText, type ApprovedSource } from '@/lib/vendor/supplyConditions';

export interface SupplierCopyInput {
  /** Our indent / enquiry ref, e.g. "IND-2-2". */
  ref: string;
  /** dd-mm-yyyy */
  date: string;
  lines: IndentLine[];
  sections: Record<string, SectionInfo>;
  rule: SupplierRule;
  /** nestPlusMm > 0: the cut plan relies on the bars being at least this much over the ordered length (Puja 09-12-2026). */
  settings: { stdBarMm: number; tolPlusMm: number; nestPlusMm?: number };
  /** Approved sources / makes of the vendor(s) the lines are ordered to (vendor master). */
  approvedSources?: ApprovedSource[];
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;

export function buildSupplierIndentWorkbook(input: SupplierCopyInput): IndentWorkbook {
  const { rule, settings } = input;
  // One row per section + length to supply (custom lines of different marks merge).
  const rows = new Map<string, { sectionKey: string; spec: string; lengthMm: number; nos: number; kgPerM: number; type: string; flag: string }>();
  for (const l of input.lines) {
    const sl = supplierLength(l.barLengthMm, l.lineType, rule);
    const nos = l.bars + l.bufferBars;
    if (nos <= 0) continue;
    const type = sl.fullLength ? 'Full length (single piece)' : l.lineType === 'STANDARD' ? 'Standard length' : 'Cut length';
    const key = `${l.sectionKey}|${sl.lengthMm}|${type}`;
    const cur = rows.get(key) ?? {
      sectionKey: l.sectionKey,
      spec: input.sections[l.sectionKey]?.label ?? l.sectionLabel,
      lengthMm: sl.lengthMm,
      nos: 0,
      kgPerM: input.sections[l.sectionKey]?.kgPerM ?? l.kgPerM,
      type,
      flag: sl.fullLength ? `${fullLengthFlag(rule.maxBarMm)}, no joints` : '',
    };
    cur.nos += nos;
    rows.set(key, cur);
  }
  const list = [...rows.values()].sort((a, b) => a.spec.localeCompare(b.spec) || b.lengthMm - a.lengthMm);
  const head: XCell[][] = [
    ['MATERIAL REQUIREMENT – SUPPLIER COPY'],
    [`Ref: ${input.ref} · Date: ${input.date}`],
    [],
    ['Sl', 'Section / specification', 'Length to supply (mm)', 'Length type', 'Nos', 'kg/m', 'Approx. weight (kg)', 'Remarks', 'Approved make'],
  ];
  let nos = 0;
  let wt = 0;
  const body: XCell[][] = list.map((r, i) => {
    const kg = r3((r.lengthMm / 1000) * r.kgPerM * r.nos);
    nos += r.nos;
    wt += kg;
    return [i + 1, r.spec, r.lengthMm, r.type, r.nos, r.kgPerM, { v: kg, z: '#,##0.0' }, r.flag, makeText(r.sectionKey, input.approvedSources ?? [])];
  });
  const total: XCell[] = ['', 'TOTAL', '', '', nos, '', { v: r3(wt), z: '#,##0.0' }, '', ''];
  const terms: XCell[][] = [
    [],
    ['Terms'],
    [`Lengths are exact, in whole 10 mm steps as listed. Tolerance +0 / +${settings.tolPlusMm} mm only: no negative tolerance on any size; bars below the ordered length are rejected.`],
    ...((settings.nestPlusMm ?? 0) > 0 ? [[`Our cutting plan uses the plus supply tolerance: every bar to be at least ${settings.nestPlusMm} mm over the ordered length. No negative tolerance.`] as XCell[]] : []),
    [`Standard length ${settings.stdBarMm} mm.${rule.maxBarMm > 0 ? ` No bar longer than ${rule.maxBarMm} mm, except lines marked "${fullLengthFlag(rule.maxBarMm)}": one piece of the listed length, no joints.` : ''}`],
    ['Weights are approximate (nominal kg/m); billing on weighment.'],
    [],
    ['Supply conditions (every lot)'],
    ...SUPPLY_CONDITIONS.map((c, i) => [`${i + 1}. ${c}`] as XCell[]),
  ];
  return {
    sheets: [{ name: 'REQUIREMENT', rows: [...head, ...body, total, ...terms], widths: [5, 34, 18, 26, 8, 8, 18, 40, 32] }],
    totals: { bars: nos, wtKg: r3(wt), mt: r3(wt / 1000) },
  };
}

/** Every text of a workbook (for the leak check). */
export function workbookText(book: IndentWorkbook): string {
  return book.sheets
    .flatMap((s) => [s.name, ...s.rows.flat().map((c) => (c === null ? '' : typeof c === 'object' ? String(c.v) : String(c)))])
    .join('\n');
}

/** Forbidden strings (client / party / PO / project names) found in a supplier-facing text. */
export function clientLeaks(text: string, forbidden: (string | null | undefined)[]): string[] {
  const hay = text.toUpperCase();
  return [...new Set(forbidden.map((f) => String(f ?? '').trim()).filter((f) => f.length >= 3))].filter((f) => hay.includes(f.toUpperCase()));
}
