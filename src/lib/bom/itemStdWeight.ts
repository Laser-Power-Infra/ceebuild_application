// Standard kg/m of an item-master / BOM line from its section (Puja 09-12-2026, ORDER29_DRAWINGS_0912: items "To
// verify" with a placeholder 1.0 kg/m). Never typed, never guessed:
//  - flats W x T x 0.00785, round bars d² x 0.00617, squares a² x 0.00785 (src/lib/legacy/sectionWeights.ts);
//  - pipes from IS 1239 Pt 1 for the CLASS written on the item / BOM line ("(A)" / light, "(B)" / medium,
//    "(C)" / heavy); no class written = "class to confirm" and no value from here.
// Pure (no DB) – tests/itemStdWeight.test.ts.

import { keyStandard } from '@/lib/legacy/sectionWeights';
import { sectionKey } from '@/lib/bom/parse';

export type PipeClass = 'LIGHT' | 'MEDIUM' | 'HEAVY';

/**
 * IS 1239 (Part 1) mass of black pipe, kg/m, by nominal bore and class. Only rows checked against the standard are
 * listed; a bore not listed = no value (the section master / a person decides).
 * 20 NB: light 1.38 (2.3 mm wall, plain end), medium 1.58 (Puja 11-12-2026, was 1.56 from the GTP section
 * "Pipe 20 NB (B)" of BOM CPL0000108; the published chart's 2.6 mm wall gives 1.56 plain end / 1.57 screwed &
 * socketed, 1.58 = 2.65 mm wall), heavy 1.87 (3.2 mm wall, plain end).
 */
export const IS1239_PT1_KGM: Readonly<Record<number, Readonly<Record<PipeClass, number>>>> = {
  // IS 1239 Pt 1 medium 20 NB – Puja 11-12-2026
  20: { LIGHT: 1.38, MEDIUM: 1.58, HEAVY: 1.87 },
};

/** Pipe class written in any of the texts: "(B)" after NB / "class B" / "medium" … ; several different = null. */
export function pipeClassOf(...texts: (string | null | undefined)[]): PipeClass | null {
  const found = new Set<PipeClass>();
  for (const t of texts) {
    const s = String(t ?? '').toUpperCase();
    if (!s) continue;
    const letter = s.match(/NB\s*\(\s*([ABC])\s*\)/) ?? s.match(/\bCLASS\s*[-:]?\s*([ABC])\b/) ?? s.match(/\(\s*([ABC])\s*\)\s*(?:GI|MS)?\s*PIPE/);
    if (letter) found.add(letter[1] === 'A' ? 'LIGHT' : letter[1] === 'B' ? 'MEDIUM' : 'HEAVY');
    if (/\bLIGHT\b/.test(s)) found.add('LIGHT');
    if (/\bMEDIUM\b/.test(s)) found.add('MEDIUM');
    if (/\bHEAVY\b/.test(s)) found.add('HEAVY');
  }
  return found.size === 1 ? [...found][0] : null;
}

/** Section key of the texts: the stored key when it is a standard one, else read from the text ("Ø20 NB pipe" -> PIPE20NB). */
export function stdSectionKey(storedKey: string | null | undefined, ...texts: (string | null | undefined)[]): string | null {
  if (storedKey && keyStandard(storedKey)) return storedKey.toUpperCase();
  for (const t of texts) {
    const s = String(t ?? '').toUpperCase();
    const nb = s.match(/(\d+)\s*(?:MM)?\s*N\.?B\b/);
    if (nb && /PIPE|\bNB\b/.test(s)) return `PIPE${nb[1]}NB`;
    const k = sectionKey(s.replace(/^\s*(?:MS|GI)\s+/, ''));
    if (k && keyStandard(k)) return k;
  }
  return storedKey ? storedKey.toUpperCase() : null;
}

export interface ItemStdKgm {
  key: string | null;
  kgPerM: number | null;
  basis: string;
  /** Why no value / what to confirm; null = standard found. */
  flag: string | null;
  pipeClass: PipeClass | null;
}

/** Standard kg/m of a section: formula for flats / rounds / squares, IS 1239 Pt 1 by class for pipes. */
export function itemStandardKgm(storedKey: string | null | undefined, texts: (string | null | undefined)[]): ItemStdKgm {
  const key = stdSectionKey(storedKey, ...texts);
  const std = key ? keyStandard(key) : null;
  if (!key || !std) return { key, kgPerM: null, basis: 'not a standard section', flag: `Section ${key ?? '–'} not recognised – kg/m from the section master only`, pipeClass: null };
  if (std.family === 'PIPE') {
    const nb = Number(key.match(/^PIPE(\d+)NB$/)?.[1]);
    const cls = pipeClassOf(...texts);
    if (!cls) return { key, kgPerM: null, basis: 'IS 1239 Pt 1', flag: `Pipe ${nb} NB: class to confirm (light / medium / heavy not written on the item or the BOM line)`, pipeClass: null };
    const v = IS1239_PT1_KGM[nb]?.[cls] ?? null;
    if (v === null) return { key, kgPerM: null, basis: `IS 1239 Pt 1 ${cls.toLowerCase()}`, flag: `Pipe ${nb} NB ${cls.toLowerCase()}: not in the app's IS 1239 table – enter from the standard`, pipeClass: cls };
    return { key, kgPerM: v, basis: `IS 1239 Pt 1 ${cls.toLowerCase()} ${nb} NB (plain end)`, flag: null, pipeClass: cls };
  }
  if (std.formulaKgm === null) return { key, kgPerM: null, basis: std.basis, flag: `${std.basis} section – kg/m from the section master`, pipeClass: null };
  return { key, kgPerM: std.formulaKgm, basis: `formula ${std.basis}`, flag: null, pipeClass: null };
}

/** Piece weights from kg/m: unit = kg/m × length / 1000, total = unit × total qty (3 decimals). */
export function pieceWeights(kgPerM: number, lengthMm: number | null, totalQty: number | null): { unitWtKg: number | null; totalWtKg: number | null } {
  const r3 = (n: number) => Math.round(n * 1000 + 1e-7) / 1000;
  const unit = lengthMm && lengthMm > 0 ? r3((kgPerM * lengthMm) / 1000) : null;
  return { unitWtKg: unit, totalWtKg: unit === null || totalQty === null ? null : r3(unit * totalQty) };
}
