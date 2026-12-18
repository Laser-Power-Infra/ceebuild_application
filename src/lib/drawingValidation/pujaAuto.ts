// Part drawings validated on Puja's behalf (Puja 18-12-2026: "Satya ko rule se hata do, sab ko mere behalf par validate
// kar do, ek bar check karke"). Every pending part drawing is checked once by these rules; all pass = VALIDATED in Puja's
// name (no Satya step); any fail = stays "to validate" with the reason. Pure – tests/pujaAuto.test.ts.
import { sectionKey } from '@/lib/bom/parse';
import type { DrawingData } from './data';

export const PUJA_AUTO_BY = 'Puja Agarwal (auto – rule check)';
export const PUJA_AUTO_REMARK = 'Validated on Puja\'s behalf after the rule check (Puja 18-12-2026 – no Satya validation)';

export interface PujaAutoFacts {
  /** The mark has a current part drawing. */
  hasDrawing: boolean;
  /** Open change request (Route A proposed / Route B) on the mark. */
  openRequest: boolean;
  /** Approved drawing no. the BOM line is mapped to (null = not mapped). */
  approvedNo: string | null;
  /** BOM line section / cut length. */
  bomSection: string | null;
  bomLengthMm: number | null;
  /** Approved drawing values where the library has them. */
  approvedSection: string | null;
  approvedLengthMm: number | null;
  approvedHoles: number | null;
  /** What the part drawing shows. */
  data: DrawingData;
  /** A value on the drawing marked "to confirm". */
  toConfirm: boolean;
}

const key = (s: string | null | undefined) => sectionKey(s) ?? (String(s ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '') || null);

/** The rule check: [] = all pass, else the reasons. */
export function pujaAutoCheck(f: PujaAutoFacts): string[] {
  const why: string[] = [];
  if (!f.hasDrawing) return ['no part drawing yet'];
  if (f.openRequest) why.push('change request open');
  if (!f.approvedNo) why.push('not mapped to an approved drawing');
  const sec = key(f.data.section);
  const len = f.data.lengthMm == null ? null : Number(f.data.lengthMm);
  if (!sec) why.push('section missing on the drawing');
  else if (f.bomSection && key(f.bomSection) !== sec) why.push(`section ${f.data.section} ≠ BOM ${f.bomSection}`);
  else if (f.approvedSection && key(f.approvedSection) !== sec) why.push(`section ${f.data.section} ≠ approved ${f.approvedSection}`);
  if (len == null || !(len > 0)) why.push('cut length missing on the drawing');
  else if (f.bomLengthMm != null && Number(f.bomLengthMm) !== len) why.push(`length ${len} ≠ BOM ${f.bomLengthMm}`);
  else if (f.approvedLengthMm != null && Number(f.approvedLengthMm) !== len) why.push(`length ${len} ≠ approved ${f.approvedLengthMm}`);
  if (f.data.holes == null) why.push('holes not captured – check the approved drawing');
  else if (f.approvedHoles != null && f.approvedHoles !== f.data.holes.length) why.push(`${f.data.holes.length} hole(s) ≠ approved ${f.approvedHoles}`);
  if (f.toConfirm) why.push('a value is marked "to confirm"');
  return why;
}
