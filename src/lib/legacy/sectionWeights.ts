// Legacy load step 4 (Puja 30-11): standard kg/m of a section, never typed.
//  - Flats / strips / plates given as W x T: W x T x 0.00785 kg/m.
//  - Round bars: d² x 0.00617 kg/m.   Square bars: a² x 0.00785 kg/m.
//  - Angles / channels: IS 808 table, pipes: IS 1239 Pt 1 for the class (these come from the
//    section master / Puja's derived section list, not from a formula).
//  - Bought-out items (bolts, nuts, washers, mesh, thimbles …) have no kg/m: weight per piece.
// Pure functions (no DB) – tests/legacyMasters.test.ts.

import { sectionKey } from '@/lib/bom/parse';

export const STEEL_KG_PER_M_PER_MM2 = 0.00785;
export const ROUND_KG_PER_M_PER_D2 = 0.00617;

/** 3 decimals, half up (75 x 6 x 0.00785 = 3.5325 -> 3.533 despite float error). */
const r3 = (n: number) => Math.round(n * 1000 + 1e-7) / 1000;

export const flatKgm = (w: number, t: number) => r3(w * t * STEEL_KG_PER_M_PER_MM2);
export const roundKgm = (d: number) => r3(d * d * ROUND_KG_PER_M_PER_D2);
export const squareKgm = (a: number) => r3(a * a * STEEL_KG_PER_M_PER_MM2);
/** Pipe from OD and wall (used only when the class table has no row): (OD − t) × t × π × 0.00785. */
export const pipeKgmFromWall = (od: number, t: number) => r3((od - t) * t * Math.PI * STEEL_KG_PER_M_PER_MM2);

export type SectionFamily = 'ANGLE' | 'CHANNEL' | 'FLAT' | 'ROUND' | 'SQUARE' | 'PIPE' | 'PLATE' | 'BOUGHT_OUT';

export interface LegacySection {
  /** Match key, the same as `section_master.section_key` (sectionKey()). */
  key: string;
  label: string;
  family: SectionFamily;
  /** Raw material (steel section) or bought-out / other. */
  rawMaterial: boolean;
  /** kg/m from a formula (flats, rounds, squares); null when it must come from IS 808 / IS 1239 or is bought-out. */
  formulaKgm: number | null;
  /** Basis text shown in the master. */
  basis: string;
  /** Weight of one piece for a sized plate (L x W x t), else null. */
  pieceWtKg: number | null;
}

/** Key of a bought-out / non-standard item: its spelling without spaces ("HEX NUT M16" -> HEXNUTM16, decimals kept). */
const boughtOutKey = (label: string) => label.toUpperCase().replace(/Ø|Φ/g, 'DIA').replace(/[^A-Z0-9.&()X]/g, '');

const BOUGHT_OUT = /BOLT|NUT|WASHER|MESH|WIRE|THIMBLE|HINGE|KABJA|FASTENER|SHEET|EYE/;

/**
 * Section key + family + formula weight from the legacy RM TYPE / SECTION spelling (S1, S4, tab 8a),
 * e.g. ("FLAT","50X6") -> FLAT50X6 2.355; ("MS ROUND","Ø16MM") -> RB16 1.58; ("CHANNEL","100X50X6") -> ISMC100X50;
 * ("GI PIPE-MEDIUM","40NB(3.2MMWALLTHIK)") -> PIPE40NB; ("PLATE","100X6") -> FLAT100X6;
 * ("PLATE","200X200X6") -> plate piece 1.884 kg; ("HEX NUT","M16") -> bought-out.
 */
export function legacySection(rmTypeIn: string | null | undefined, sectionIn: string | null | undefined): LegacySection | null {
  const rmType = String(rmTypeIn ?? '').trim().toUpperCase();
  // "ISMC" + "ismc125x65": the family word repeated in the section is dropped.
  const section = String(sectionIn ?? '').trim().toUpperCase().replace(/^(?:ISMC|MC|CHANNEL|ISA|ANGLE)\s*(?=\d)/, '');
  if (!section && !rmType) return null;
  const label = [rmType, section].filter(Boolean).join(' ');
  const dims = (s: string) => (s.match(/\d+(?:\.\d+)?/g) ?? []).map(Number);

  if (BOUGHT_OUT.test(rmType) || /^M\d+$/.test(section) || (rmType === 'FLAT' && /INCH/.test(section))) {
    const key = boughtOutKey(label);
    return { key, label, family: 'BOUGHT_OUT', rawMaterial: false, formulaKgm: null, basis: 'Bought-out – weight per piece', pieceWtKg: null };
  }
  if (/PIPE/.test(rmType) || /NB/.test(section)) {
    const nb = section.match(/(\d+)\s*(?:MM)?[-\s]*NB/);
    if (nb) {
      const cls = /LIGHT/.test(rmType) ? 'light' : /HEAVY/.test(rmType) ? 'heavy' : 'medium';
      return { key: `PIPE${nb[1]}NB`, label: `Pipe ${nb[1]} NB (${cls})`, family: 'PIPE', rawMaterial: true, formulaKgm: null, basis: `IS 1239 Pt 1 ${cls} ${nb[1]} NB`, pieceWtKg: null };
    }
  }
  if (/ROUND|^RB$|ROD/.test(rmType) || /^[ØΦ]/.test(section)) {
    const d = dims(section)[0];
    if (d) return { key: `RB${d}`, label: `Round bar ${d} dia`, family: 'ROUND', rawMaterial: true, formulaKgm: roundKgm(d), basis: 'dia² x 0.00617', pieceWtKg: null };
  }
  if (/SQ/.test(rmType)) {
    const [a, b] = dims(section);
    if (a && (!b || b === a)) return { key: `SQ${a}`, label: `Square bar ${a}`, family: 'SQUARE', rawMaterial: true, formulaKgm: squareKgm(a), basis: 'side² x 0.00785', pieceWtKg: null };
  }
  if (/ANGLE|^ISA$/.test(rmType)) {
    const key = sectionKey(`ISA ${section}`);
    if (key) return { key, label: `Angle ${section.toLowerCase()}`, family: 'ANGLE', rawMaterial: true, formulaKgm: null, basis: 'IS 808', pieceWtKg: null };
  }
  if (/CHANNEL|^ISMC$/.test(rmType)) {
    const key = sectionKey(`ISMC ${section}`);
    if (key) return { key, label: `ISMC ${key.replace(/^ISMC/, '').toLowerCase()}`, family: 'CHANNEL', rawMaterial: true, formulaKgm: null, basis: 'IS 808 (ISMC)', pieceWtKg: null };
  }
  if (/FLAT|PLATE|STRIP/.test(rmType)) {
    const d = dims(section);
    if (d.length === 2 && d[0] > 0 && d[1] > 0) {
      const [w, t] = d[0] >= d[1] ? d : [d[1], d[0]];
      return { key: `FLAT${w}X${t}`, label: `Flat / plate ${w}x${t}`, family: 'FLAT', rawMaterial: true, formulaKgm: flatKgm(w, t), basis: 'width x thk x 0.00785', pieceWtKg: null };
    }
    if (d.length === 3 && d.every((x) => x > 0)) {
      // Sized plate L x W x t (e.g. base plate 200x200x6): a piece, kg = L x W x t x 7.85 kg/dm³.
      const [l, w, t] = d;
      return {
        key: `PLATE${l}X${w}X${t}`,
        label: `Plate ${l}x${w}x${t}`,
        family: 'PLATE',
        rawMaterial: false,
        formulaKgm: null,
        basis: 'L x W x t x 7.85 kg/dm³ (per piece)',
        pieceWtKg: r3((l * w * t * 7.85) / 1e6),
      };
    }
  }
  const key = boughtOutKey(label);
  return key ? { key, label, family: 'BOUGHT_OUT', rawMaterial: false, formulaKgm: null, basis: 'Not a standard section – weight per piece', pieceWtKg: null } : null;
}

/**
 * Family, basis and formula weight of an existing section-master key (FLAT50X6, RB16, SQ12, ISA…, ISMC…,
 * PIPE20NB, PLATE6 = kg per m²). Null for keys that are not a standard steel section.
 */
export function keyStandard(key: string): { family: SectionFamily; basis: string; formulaKgm: number | null } | null {
  const k = key.toUpperCase();
  let m = k.match(/^FLAT(\d+(?:\.\d+)?)X(\d+(?:\.\d+)?)$/);
  if (m) return { family: 'FLAT', basis: 'width x thk x 0.00785', formulaKgm: flatKgm(Number(m[1]), Number(m[2])) };
  m = k.match(/^RB(\d+(?:\.\d+)?)$/);
  if (m) return { family: 'ROUND', basis: 'dia² x 0.00617', formulaKgm: roundKgm(Number(m[1])) };
  m = k.match(/^SQ(\d+(?:\.\d+)?)$/);
  if (m) return { family: 'SQUARE', basis: 'side² x 0.00785', formulaKgm: squareKgm(Number(m[1])) };
  m = k.match(/^PLATE(\d+(?:\.\d+)?)$/);
  if (m) return { family: 'PLATE', basis: 'kg per m² = thk x 7.85', formulaKgm: r3(Number(m[1]) * 7.85) };
  if (/^ISA\d/.test(k)) return { family: 'ANGLE', basis: 'IS 808', formulaKgm: null };
  if (/^ISMC\d/.test(k)) return { family: 'CHANNEL', basis: 'IS 808 (ISMC)', formulaKgm: null };
  if (/^PIPE\d+NB$/.test(k)) return { family: 'PIPE', basis: 'IS 1239 Pt 1', formulaKgm: null };
  return null;
}

/** Signed % difference of `old` against the standard `std` (null when either is missing / std 0). */
export function pctDiff(old: number | null | undefined, std: number | null | undefined): number | null {
  if (old == null || std == null || !Number.isFinite(old) || !Number.isFinite(std) || std === 0) return null;
  return Math.round(((old - std) / std) * 10000) / 100;
}

/** Standard weight of one piece: kg/m x length / 1000 (3 decimals); weight per piece for bought-outs. */
export function stdUnitWt(kgPerM: number | null | undefined, lengthMm: number | null | undefined, wtPerPiece?: number | null): number | null {
  if (kgPerM && kgPerM > 0 && lengthMm && lengthMm > 0) return r3((kgPerM * lengthMm) / 1000);
  return wtPerPiece && wtPerPiece > 0 ? wtPerPiece : null;
}

/** Legacy numbers as text: "1,234.5" -> 1234.5; "", "#N/A", "#REF!" -> null. */
export function legacyNum(v: unknown): number | null {
  const s = String(v ?? '').replace(/,/g, '').trim();
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  return Number(s);
}
