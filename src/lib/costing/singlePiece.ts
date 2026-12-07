// Single piece by section + length (Puja 07-12-2026, CEE-000545: "BOM to auto run hona tha enquiry ke against as per
// IS standards"): an enquiry line that names ONE rolled section and ONE length and is sold per No. / Set / piece
// ("Cross Arm channel for Single Pole (Section - ISMC 200x75x6.2 and Length - 900mm)", "Welded Plate for Cross Arm
// (Section - PL. 200 x 12 and Length - 330mm)") is one cut piece: its BOM is made by rule – one line, the section,
// the cut length, qty per set 1. Weights stay standard: flats / plates W x t x 0.00785 kg/m (x length), rounds d² x
// 0.00617, squares a² x 0.00785; channels / angles / beams / pipes only from the section master (IS 808 / IS 1239) –
// never a typed or invented weight. Lines that cannot be made by rule get a plain reason (noRuleReason).
// Pure (tests/singlePieceBom.test.ts).
import { sectionKey } from '@/lib/bom/parse';
import { flatKgm, roundKgm, squareKgm } from '@/lib/legacy/sectionWeights';
import { normUnit } from './unitAlias';

export type PieceFamily = 'CHANNEL' | 'BEAM' | 'ANGLE' | 'FLAT' | 'PLATE' | 'PIPE' | 'ROUND' | 'SQUARE';

export interface SinglePiece {
  /** Section as written on the BOM line (its sectionKey() is `key`), e.g. "ISMC 200x75", "FLAT 200x12". */
  section: string;
  key: string;
  family: PieceFamily;
  /** The section as the enquiry wrote it ("PL. 200 x 12"). */
  asWritten: string;
  lengthMm: number;
  /** Standard kg/m by formula (flat / plate / round / square); null = must come from the section master (IS 808 / IS 1239). */
  formulaKgm: number | null;
  /** Formula basis shown in the master / logs. */
  basis: string;
}

// An assembly / kit / bought-out is never one piece, even when it names a pipe and a length
// ("Earthing complete with 40mm GI Pipe, 2.5 mts long alongwith Batonite").
const NOT_ONE_PIECE =
  /\b(COMPLETE|ALONG\s*WITH|WITH|ASSEMBL\w*|KIT|SETS?\s+OF|BOLTS?|NUTS?|WASHERS?|EARTHING|BRICK\w*|BENTONITE|BATONITE|INSULATORS?|FITTINGS?|HARDWARE|BARBED|DANGER|BOARD|STAY\s+SET|CLAMPS?|STRUCTURES?|FRAME|FENCING|TOWER|GANTRY)\b/;

const N = String.raw`(\d+(?:\.\d+)?)`;
const X = String.raw`\s*(?:MM)?\s*[X×*]\s*`;

type Pat = { re: RegExp; build: (m: RegExpMatchArray) => { section: string; family: PieceFamily; formulaKgm: number | null; basis: string; lengthMm?: number } | null };

const num = (s: string | undefined) => (s === undefined ? NaN : Number(s));

const PATTERNS: Pat[] = [
  // Channel: ISMC 200x75x6.2 / ISMC 200 / MC 100 / Channel 100x50 (web thickness dropped: one ISMC per depth in IS 808).
  {
    re: new RegExp(String.raw`\b(?:ISMC|MC|CHANNEL)\s*\.?\s*${N}(?:${X}${N})?(?:${X}${N})?`, 'g'),
    build: (m) => ({ section: `ISMC ${m[1]}${m[2] ? `x${m[2]}` : ''}`, family: 'CHANNEL', formulaKgm: null, basis: 'IS 808 (section master)' }),
  },
  // Beam: ISMB / ISJB / ISLB / ISWB 200.
  {
    re: new RegExp(String.raw`\b(ISMB|ISJB|ISLB|ISWB|ISHB)\s*\.?\s*${N}`, 'g'),
    build: (m) => ({ section: `${m[1]} ${m[2]}`, family: 'BEAM', formulaKgm: null, basis: 'IS 808 (section master)' }),
  },
  // Angle: ISA. 110 x 110 x 16 / Angle 50x50x6 / L 65x65x6.
  {
    re: new RegExp(String.raw`\b(?:ISA|ANGLE|L)\s*\.?\s*${N}${X}${N}${X}${N}`, 'g'),
    build: (m) => ({ section: `ISA ${m[1]}x${m[2]}x${m[3]}`, family: 'ANGLE', formulaKgm: null, basis: 'IS 808 (section master)' }),
  },
  // Plate: PL. 200 x 12 (width x thickness; the length is given separately) or PL 330x200x12 (L x W x t).
  {
    re: new RegExp(String.raw`\b(?:PL|PLATE)\s*\.?\s*${N}${X}${N}(?:${X}${N})?`, 'g'),
    build: (m) => {
      const d = [m[1], m[2], m[3]].filter((v) => v !== undefined).map(Number);
      if (d.length === 2) {
        const [w, t] = d[0] >= d[1] ? d : [d[1], d[0]];
        return { section: `FLAT ${w}x${t}`, family: 'PLATE', formulaKgm: flatKgm(w, t), basis: 'plate width x thk x 0.00785 kg/m (7.85 kg/dm³)' };
      }
      // L x W x t: the thickness is the smallest figure, the length the largest.
      const s = [...d].sort((a, b) => b - a);
      const [l, w, t] = s;
      return { section: `FLAT ${w}x${t}`, family: 'PLATE', formulaKgm: flatKgm(w, t), basis: 'plate L x W x t x 7.85 kg/dm³', lengthMm: l };
    },
  },
  // Flat / strip: Flat 50x6, FL 65 x 8, Strip 25x3.
  {
    re: new RegExp(String.raw`\b(?:FLAT|FLT|FL|STRIP)\s*\.?\s*${N}${X}${N}`, 'g'),
    build: (m) => {
      const a = num(m[1]);
      const b = num(m[2]);
      const [w, t] = a >= b ? [a, b] : [b, a];
      return { section: `FLAT ${w}x${t}`, family: 'FLAT', formulaKgm: flatKgm(w, t), basis: 'width x thk x 0.00785 kg/m' };
    },
  },
  // Pipe: 40 NB pipe / Pipe 40 NB / 40mm NB.
  {
    re: new RegExp(String.raw`\bPIPE\s*\.?\s*${N}\s*(?:MM)?\s*NB\b|\b${N}\s*(?:MM)?\s*NB\b`, 'g'),
    build: (m) => {
      const nb = m[1] ?? m[2];
      return nb ? { section: `PIPE ${nb} NB`, family: 'PIPE', formulaKgm: null, basis: 'IS 1239 Pt 1 (section master)' } : null;
    },
  },
  // Round bar: RB 16 / Round bar 20 / Rod 12 / 16 dia round.
  {
    re: new RegExp(String.raw`\b(?:RB|ROUND\s*BAR|ROUND|ROD)\s*\.?\s*(?:DIA\.?\s*)?${N}`, 'g'),
    build: (m) => ({ section: `RB ${m[1]}`, family: 'ROUND', formulaKgm: roundKgm(num(m[1])), basis: 'dia² x 0.00617 kg/m' }),
  },
  // Square bar: SQ 12 / Square bar 16.
  {
    re: new RegExp(String.raw`\b(?:SQUARE\s*BAR|SQ\s*\.?\s*BAR|SQ)\s*\.?\s*${N}`, 'g'),
    build: (m) => ({ section: `SQ ${m[1]}`, family: 'SQUARE', formulaKgm: squareKgm(num(m[1])), basis: 'side² x 0.00785 kg/m' }),
  },
];

// "Length - 900mm", "Length: 2.5 m", "L = 330", "330 mm long", "330 mm lg".
const LENGTHS: { re: RegExp; unitAt: number; valueAt: number }[] = [
  { re: /\b(?:LENGTH|LENGHT|LEN|LG)\s*\.?\s*(?:OF\s*)?[-:=]?\s*(\d+(?:\.\d+)?)\s*(MM|MTRS?|MTS|METRES?|METERS?|M)?\b/g, valueAt: 1, unitAt: 2 },
  { re: /\bL\s*=\s*(\d+(?:\.\d+)?)\s*(MM|MTRS?|MTS|METRES?|METERS?|M)?\b/g, valueAt: 1, unitAt: 2 },
  { re: /\b(\d+(?:\.\d+)?)\s*(MM|MTRS?|MTS|METRES?|METERS?|M)\s*(?:LONG|LG|LENGTH)\b/g, valueAt: 1, unitAt: 2 },
];

/** Upper bound of a single cut piece (sanity only; supply length rules stay in BOM check C11). */
const MAX_PIECE_MM = 13_000;

function lengthsOf(text: string): number[] {
  const out = new Set<number>();
  for (const l of LENGTHS) {
    for (const m of text.matchAll(l.re)) {
      const v = Number(m[l.valueAt]);
      const u = m[l.unitAt] ?? 'MM';
      const mm = u === 'MM' ? v : v * 1000;
      if (mm > 0 && mm <= MAX_PIECE_MM) out.add(Math.round(mm));
    }
  }
  return [...out];
}

/**
 * The single cut piece an enquiry line asks for, or null: the unit must be per No. / Set / piece, the line names
 * exactly one section and exactly one length, and it is not an assembly / kit / bought-out.
 */
export function singlePieceOf(name: string | null | undefined, uom: string | null | undefined): SinglePiece | null {
  const unit = normUnit(uom);
  if (unit !== 'NOS' && unit !== 'SET') return null;
  const text = ` ${String(name ?? '').toUpperCase()} `;
  if (!text.trim() || NOT_ONE_PIECE.test(text)) return null;
  const found = new Map<string, SinglePiece & { ownLength?: number }>();
  // Spans already taken by an earlier family (a plate "PL 200x12" is not also read as a flat).
  const taken: [number, number][] = [];
  for (const p of PATTERNS) {
    for (const m of text.matchAll(p.re)) {
      const at = m.index ?? 0;
      const end = at + m[0].length;
      if (taken.some(([a, b]) => at < b && end > a)) continue;
      const b = p.build(m);
      if (!b) continue;
      const key = sectionKey(b.section);
      if (!key) continue;
      taken.push([at, end]);
      found.set(key, { section: b.section, key, family: b.family, asWritten: m[0].trim(), lengthMm: 0, formulaKgm: b.formulaKgm, basis: b.basis, ownLength: b.lengthMm });
    }
  }
  if (found.size !== 1) return null;
  const piece = [...found.values()][0];
  // The section's own figures are not a length ("PL 200 x 12" – 200 is the width).
  const rest = text.replace(piece.asWritten, ' ');
  const lengths = lengthsOf(rest);
  const lengthMm = piece.ownLength && !lengths.length ? piece.ownLength : lengths.length === 1 ? lengths[0] : null;
  if (!lengthMm) return null;
  const { ownLength: _own, ...out } = piece;
  void _own;
  return { ...out, lengthMm };
}

/** Standard weight of the piece (kg) from a kg/m (formula or section master): kg/m x length / 1000, 3 decimals. */
export const pieceKg = (kgPerM: number, lengthMm: number) => Math.round(((kgPerM * lengthMm) / 1000) * 1000) / 1000;

export const ASSEMBLY_REASON = 'Assembly – BOM from drawing / library needed';
export const BOUGHT_OUT_REASON = 'Bought-out – rate needed';

const BOUGHT_OUT =
  /\b(BOLTS?|NUTS?|WASHERS?|FASTENERS?|INSULATORS?|FITTINGS?|HARDWARE|H\s*\/\s*W|BARBED|ANTI[\s-]*CLIMB\w*|CONDUCTOR|CABLES?|LUGS?|CONNECTORS?|THIMBLES?|TURN\s*BUCKLES?|SHACKLES?|PIN\s+INSULATOR|DISC)\b/;

/** Why a line has no rule-made BOM (shown per line on the enquiry draft). */
export function noRuleReason(name: string | null | undefined): string {
  const text = String(name ?? '').toUpperCase();
  return BOUGHT_OUT.test(text) ? BOUGHT_OUT_REASON : ASSEMBLY_REASON;
}
