// BASE_CHNL_HINGE_1912 (Puja 19-12-2026 "recheck nd fix" / "fix it").
// 1. UPCL Rishikesh Lot 2 (PO NC26Y-00016): the base channels were printed with 2 round Ø17.5 holes at 65 mm from each
//    end (carried from an earlier validation). The client drawings sent by Laser (Saurav Banerjee, 16-12-2026; taken as
//    DP-6 / DP-4 in Puja's mail of 18-12-2026) show the pipe support channel pattern, read and checked by hand:
//      BASE-CHNL-33KV = UK-STP-DP-6, ISMC 125x65x6 × 3200 (LPIL/RDSS/GA/UTTARAKHAND/005 Rev 00)
//      BASE-CHNL-11KV = UK-STP-DP-4, ISMC 100x50x6 × 2200 (LPIL/RDSS/GA/UTTARAKHAND/001 Rev 00)
//    Both: 4 × Ø18x36 slots + 8 × Ø18x27 slots on the web centre line, chain end + 272 + [54 + (232 + 64) × 3 + 232 + 54]
//    + 272 + end (end = 714 for 3200 – drawing 713.9 – and 214 for 2200; both chains add up to the length).
//    These REPLACE the sheet's holes (new revision, old one superseded, waits for validation).
// 2. KESCo DTR fencing (PO N926Y-00023): hinge pins 1-FHP-1 / 3-FHP-1 (RD 16 × 168, "ADDED") are not on the KESCo
//    approved drawing – a Ceebuild design (Puja: "we have to make it ourselves"): L-pin, 40 mm leg bent 90° at end A
//    (inside radius 16 = 1 d), straight 128 mm through the two FH-1 rolled eyes (Ø16 bore, 2 × 50 wide + clearance),
//    Ø5 split-pin hole for a 4 mm split pin (IS 549) at 10 mm from end B. Stored on the order (not the client's library
//    drawing) as "Ceebuild design – For approval", to confirm on the first-off trial fit with FH-1.
// Pure – tests/baseChnlHinge1912.test.ts.
import type { FabFeature } from '@/lib/fabdrawing/geometry';

export const BASE_CHNL_HINGE_JOB = 'BASE_CHNL_HINGE_1912';
export const UPCL_PO = 'NC26Y-00016';
export const KESCO_PO = 'N926Y-00023';
export const BASE_CHNL_FROM = 'UPCL line formation drawings DP-6 / DP-4 (Laser mail 16-12-2026, checked by hand, Puja 19-12-2026)';

export interface ChannelPattern {
  mark: string;
  member: string;
  drawingNo: string;
  section: RegExp;
  lengthMm: number;
  webCentreMm: number;
  longSlots: number[];
  shortSlots: number[];
}

/** Slot chain of the pipe support channel for an end distance e (positions from end A). */
export function pipeSupportSlots(e: number, lengthMm: number): { longSlots: number[]; shortSlots: number[] } {
  const a = e;
  const b = a + 272;
  const short: number[] = [];
  let x = b + 54;
  short.push(x);
  for (let i = 0; i < 3; i++) {
    x += 232;
    short.push(x);
    x += 64;
    short.push(x);
  }
  x += 232;
  short.push(x);
  const c = x + 54;
  const d = c + 272;
  if (lengthMm - d !== e) throw new Error(`chain ${d} + ${e} ≠ ${lengthMm}`);
  return { longSlots: [a, b, c, d], shortSlots: short };
}

export const CHANNELS: ChannelPattern[] = [
  { mark: 'BASE-CHNL-33KV', member: 'UK-STP-DP-6 pipe support channel', drawingNo: 'LPIL/RDSS/GA/UTTARAKHAND/005 Rev 00', section: /125\s*X\s*65/i, lengthMm: 3200, webCentreMm: 62.5, ...pipeSupportSlots(714, 3200) },
  { mark: 'BASE-CHNL-11KV', member: 'UK-STP-DP-4 pipe support channel', drawingNo: 'LPIL/RDSS/GA/UTTARAKHAND/001 Rev 00', section: /100\s*X\s*50/i, lengthMm: 2200, webCentreMm: 50, ...pipeSupportSlots(214, 2200) },
];

const blank = { diaMm: null, offsetMm: null, face: 'A', count: null, bendAngle: null, bendRadius: null, weldType: null, weldSize: null, weldLength: null, weldPitch: null } as const;

export function channelFeatures(p: ChannelPattern): FabFeature[] {
  const note = `as per ${p.drawingNo} (${p.member}) – web centre line, slots along the length`;
  return [
    { ...blank, markNo: p.mark, kind: 'SLOT', diaMm: 18, weldLength: 36, offsetMm: p.webCentreMm, positionsMm: p.longSlots, count: p.longSlots.length, source: 'DRAWING', toConfirm: false, note: `Ø18x36 slot · ${note}` },
    { ...blank, markNo: p.mark, kind: 'SLOT', diaMm: 18, weldLength: 27, offsetMm: p.webCentreMm, positionsMm: p.shortSlots, count: p.shortSlots.length, source: 'DRAWING', toConfirm: false, note: `Ø18x27 slot · ${note}` },
  ];
}

/** The sheet may be changed: same channel section and the approved length. */
export function channelSheetFits(p: ChannelPattern, sheet: { section: string | null | undefined; lengthMm: number | null | undefined }): { ok: boolean; reason: string } {
  if (!p.section.test(String(sheet.section ?? ''))) return { ok: false, reason: `section ${sheet.section ?? '–'} is not the ${p.member} section – not changed` };
  if (Number(sheet.lengthMm) !== p.lengthMm) return { ok: false, reason: `cut length ${sheet.lengthMm ?? '–'} ≠ ${p.lengthMm} – not changed` };
  return { ok: true, reason: '' };
}

export const HINGE_PIN_MARKS = ['1-FHP-1', '3-FHP-1'];
export const HINGE_PIN = { section: /\b(RD|RB|RND|ROUND(\s*BAR)?)\s*-?\s*16\b|16\s*(MM)?\s*(DIA|Ø|RD|RB)/i, lengthMm: 168, legMm: 40, holeDiaMm: 5, holeFromEndBMm: 10 };
export const HINGE_PIN_NOTE = 'Ceebuild design (not on the KESCo approved drawing) – For approval; L-pin to fit the FH-1 rolled eyes (Ø16 bore), confirm on the first-off trial fit';

export function hingePinFeatures(mark: string): FabFeature[] {
  const h = HINGE_PIN;
  return [
    { ...blank, markNo: mark, kind: 'BEND', bendAngle: 90, bendRadius: 16, positionsMm: [h.legMm], count: 1, source: 'MANUAL', toConfirm: true, note: `90° bend at ${h.legMm} from end A (handle leg ${h.legMm}, inside radius 16 = 1 d) · ${HINGE_PIN_NOTE}` },
    { ...blank, markNo: mark, kind: 'HOLE', diaMm: h.holeDiaMm, positionsMm: [h.lengthMm - h.holeFromEndBMm], count: 1, source: 'MANUAL', toConfirm: true, note: `Ø${h.holeDiaMm} split-pin hole (4 mm split pin, IS 549) at ${h.holeFromEndBMm} from end B, through the centre · ${HINGE_PIN_NOTE}` },
  ];
}

export function hingePinFits(line: { section: string | null | undefined; lengthMm: number | null | undefined }): { ok: boolean; reason: string } {
  if (!HINGE_PIN.section.test(String(line.section ?? ''))) return { ok: false, reason: `section ${line.section ?? '–'} is not RD / RB 16 – not changed` };
  if (Number(line.lengthMm) !== HINGE_PIN.lengthMm) return { ok: false, reason: `cut length ${line.lengthMm ?? '–'} ≠ ${HINGE_PIN.lengthMm} – not changed` };
  return { ok: true, reason: '' };
}
