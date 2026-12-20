// LANARSY_L50_HOLES_1812 (Puja 18-12-2026). Lanarsy PO LIL/SBPDCL/RDSS/GI Fabrication Material/2026-27/112: the
// per-mark part drawings of the L50x50x6 bracing / belting angles printed "Holes not captured – see approved drawing"
// (15 marks) or carried holes taken from the old 354DM belting angle (HT-028/907, HT-029/909, HT-029/910 – wrong
// positions). The values below were read from the SBPDCL APPROVED drawings (EPC-PD-2023-HT-010/011/013/014/015 and
// HT-025/026/027/028/029, Rev 00, stamped "APPROVED", Chief Engineer P&E) and checked by hand against each sheet:
//   2344 bracing angle (item 12, ERE R08)  Ø18x25 slot × 3 at 29 / 1172 / 2315, gauge 28, end corner cut BC 16x28 both ends (Detail 'A', read 19-12 / corrected 20-12-2026)
//   2296 bracing angle(-A) (ERE 907)       Ø18 × 3 at 25 / 1148 / 2271, gauge 28, end cuts BC 14x27 + BC 17x33
//   2234 bracing angle-B (ERE 908)         Ø18 × 3 at 25 / 1114 / 2209, gauge 28, end cuts BC 14x27 + BC 17x33
//   1940 belting angle-B (ERE 909)         Ø18x36 slot at 55 / 385 / 535 / 1405 / 1555 / 1885, Ø10 at 860 / 1080
//   1737 belting angle-A (ERE 910)         Ø18x36 slot at 30 / 211 / 357 / 1380 / 1526 / 1707, Ø10 at 758 / 978
// Two approved-sheet doubts stay "to confirm" on the sheet (first-off piece): 1940 – label "4 NOS" but 6 slots drawn;
// 2234 – chain 25 + 1089 + 1092 + 25 = 2231 (centre hole). A mark is changed only when its section is L50X50X6 and its
// cut length equals the approved length (anything else = skipped, shown in the report). Pure – tests/lanarsyL50Holes.test.ts.
import type { FabFeature } from '@/lib/fabdrawing/geometry';

export const LANARSY_L50_JOB = 'LANARSY_L50_HOLES_1812';
export const LANARSY_PO_DEFAULT = 'LIL/SBPDCL/RDSS/GI Fabrication Material/2026-27/112';
export const LANARSY_L50_FROM = 'SBPDCL approved drawing (checked against the sheet, Puja 18-12-2026)';

type Kind = 'B2344' | 'B2296' | 'B2234' | 'L1940' | 'L1737';

export interface ApprovedPattern {
  lengthMm: number;
  member: string;
  slots: { diaMm: number; lengthMm: number; positions: number[] } | null;
  holes: { diaMm: number; positions: number[] }[];
  gaugeMm: number;
  endCuts: { atMm: number; sizeMm: number; lengthMm: number; note: string }[];
  /** Approved-sheet doubt printed "to confirm" (first-off piece). */
  doubt: string | null;
}

export const L50_PATTERNS: Record<Kind, ApprovedPattern> = {
  B2344: { lengthMm: 2344, member: 'BRACING ANGLE, end corner cut as per Detail A', slots: { diaMm: 18, lengthMm: 25, positions: [29, 1172, 2315] }, holes: [], gaugeMm: 28, endCuts: [{ atMm: 0, sizeMm: 16, lengthMm: 28, note: 'end corner cut BC 16x28 on the slotted leg toe (Detail A at 600 dpi: 16 along the length, 28 toe to gauge line, 30 deg; slot 29 from the end = 13 + 16)' }, { atMm: 2344, sizeMm: 16, lengthMm: 28, note: 'end corner cut BC 16x28 on the slotted leg toe (Detail A; both ends dimensioned 13 / 29 on the elevation)' }], doubt: null },
  B2296: { lengthMm: 2296, member: 'BRACING ANGLE-A', slots: null, holes: [{ diaMm: 18, positions: [25, 1148, 2271] }], gaugeMm: 28, endCuts: [{ atMm: 0, sizeMm: 14, lengthMm: 27, note: 'end cut BC 14x27' }, { atMm: 2296, sizeMm: 17, lengthMm: 33, note: 'end cut BC 17x33' }], doubt: null },
  B2234: { lengthMm: 2234, member: 'BRACING ANGLE-B', slots: null, holes: [{ diaMm: 18, positions: [25, 1114, 2209] }], gaugeMm: 28, endCuts: [{ atMm: 0, sizeMm: 14, lengthMm: 27, note: 'end cut BC 14x27' }, { atMm: 2234, sizeMm: 17, lengthMm: 33, note: 'end cut BC 17x33' }], doubt: 'approved chain 25+1089+1092+25 = 2231 – centre hole to confirm on the first-off piece' },
  L1940: { lengthMm: 1940, member: 'BELTING ANGLE-B', slots: { diaMm: 18, lengthMm: 36, positions: [55, 385, 535, 1405, 1555, 1885] }, holes: [{ diaMm: 10, positions: [860, 1080] }], gaugeMm: 28, endCuts: [], doubt: 'approved label "Ø18x36 SLOT, 4 NOS" but 6 slots drawn – to confirm' },
  L1737: { lengthMm: 1737, member: 'BELTING ANGLE-A', slots: { diaMm: 18, lengthMm: 36, positions: [30, 211, 357, 1380, 1526, 1707] }, holes: [{ diaMm: 10, positions: [758, 978] }], gaugeMm: 28, endCuts: [], doubt: null },
};

/** Approved drawing + ERE code → pattern (the Lanarsy BOM marks: "EPC-PD-2023-HT-010/R09-2344", "EPC-PD-2023-HT-028/907" …). */
const BY_DRAWING: Record<string, { codes: string[]; kind: Kind }[]> = {
  '010': [{ codes: ['R08', 'R09'], kind: 'B2344' }],
  '011': [{ codes: ['R08'], kind: 'B2344' }],
  '013': [{ codes: ['R08'], kind: 'B2344' }],
  '014': [{ codes: ['R08'], kind: 'B2344' }],
  '015': [{ codes: ['R08'], kind: 'B2344' }],
  '025': [{ codes: ['907'], kind: 'B2296' }, { codes: ['910'], kind: 'L1737' }],
  '026': [{ codes: ['907'], kind: 'B2296' }, { codes: ['910'], kind: 'L1737' }],
  '027': [{ codes: ['907'], kind: 'B2296' }, { codes: ['910'], kind: 'L1737' }],
  '028': [{ codes: ['907'], kind: 'B2296' }, { codes: ['908'], kind: 'B2234' }, { codes: ['909'], kind: 'L1940' }, { codes: ['910'], kind: 'L1737' }],
  '029': [{ codes: ['907'], kind: 'B2296' }, { codes: ['908'], kind: 'B2234' }, { codes: ['909'], kind: 'L1940' }, { codes: ['910'], kind: 'L1737' }],
};

export interface L50Match {
  drawingNo: string;
  code: string;
  kind: Kind;
  pattern: ApprovedPattern;
}

/** The approved pattern of a Lanarsy mark ("EPC-PD-2023-HT-028/907", "…HT-010/R09-2344"); null = not one of these marks. */
export function matchL50Mark(mark: string | null | undefined): L50Match | null {
  const m = String(mark ?? '').toUpperCase().match(/HT-?0?(\d{2,3})\s*\/\s*(R?\d{2,3})\b/);
  if (!m) return null;
  const d = m[1].padStart(3, '0');
  const code = m[2];
  const hit = (BY_DRAWING[d] ?? []).find((x) => x.codes.includes(code));
  if (!hit) return null;
  return { drawingNo: `EPC-PD-2023-HT-${d}`, code, kind: hit.kind, pattern: L50_PATTERNS[hit.kind] };
}

/** The sheet may be changed: section L50X50X6 (any spelling) and cut length = approved length. */
export function l50SheetFits(p: ApprovedPattern, sheet: { section: string | null | undefined; lengthMm: number | null | undefined }): { ok: boolean; reason: string } {
  const sec = String(sheet.section ?? '').toUpperCase().replace(/[^0-9X]/g, '');
  if (!/^50X50X6$/.test(sec.replace(/^X+/, ''))) return { ok: false, reason: `section ${sheet.section ?? '–'} is not L50X50X6 – not changed` };
  if (Number(sheet.lengthMm) !== p.lengthMm) return { ok: false, reason: `cut length ${sheet.lengthMm ?? '–'} ≠ approved ${p.lengthMm} – not changed` };
  return { ok: true, reason: '' };
}

/** Feature rows (source DRAWING) of a mark from its approved pattern. */
export function l50Features(markNo: string, match: L50Match): FabFeature[] {
  const p = match.pattern;
  const note = `as per approved drawing ${match.drawingNo} (${p.member})`;
  const base = { markNo, diaMm: null, offsetMm: p.gaugeMm, face: 'A', count: null, bendAngle: null, bendRadius: null, weldType: null, weldSize: null, weldLength: null, weldPitch: null, source: 'DRAWING' as const, toConfirm: false, note };
  const out: FabFeature[] = [];
  if (p.slots) out.push({ ...base, kind: 'SLOT', diaMm: p.slots.diaMm, weldLength: p.slots.lengthMm, positionsMm: p.slots.positions, count: p.slots.positions.length, toConfirm: !!p.doubt && match.kind === 'L1940', note: `Ø${p.slots.diaMm}x${p.slots.lengthMm} slot · ${note}${p.doubt && match.kind === 'L1940' ? ` · ${p.doubt}` : ''}` });
  for (const h of p.holes) out.push({ ...base, kind: 'HOLE', diaMm: h.diaMm, positionsMm: h.positions, count: h.positions.length, toConfirm: !!p.doubt && match.kind === 'B2234', note: `${note}${p.doubt && match.kind === 'B2234' ? ` · ${p.doubt}` : ''}` });
  for (const c of p.endCuts) out.push({ ...base, kind: 'NOTCH', offsetMm: null, diaMm: c.sizeMm, weldLength: c.lengthMm, positionsMm: [c.atMm], count: 1, note: `${c.note} · ${note}` });
  return out;
}

/** "po=<PO>|<PO>" (any spelling); empty = the Lanarsy PO. */
export function parseL50Input(input: Record<string, unknown> | null | undefined): { pos: string[]; kinds: string[] } {
  const raw = input?.po ?? input?.pos ?? null;
  const pos = (Array.isArray(raw) ? raw.map(String) : raw == null ? [] : String(raw).split('|')).map((s) => s.trim()).filter(Boolean);
  const kr = input?.kinds ?? input?.kind ?? null;
  const kinds = (Array.isArray(kr) ? kr.map(String) : kr == null ? [] : String(kr).split('|')).map((x) => x.trim().toUpperCase()).filter(Boolean);
  return { pos: pos.length ? pos : [LANARSY_PO_DEFAULT], kinds };
}
