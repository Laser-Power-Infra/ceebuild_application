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

/**
 * IS 808:1989 standard mass, kg/m (user 15-12-2026 "sab section ka weight ana chaiye"). Equal angles by "AxAxT",
 * ISMC channels by depth. Every value the section master already had (ISA 35x35x5 2.6, 40x40x6 3.5, 45x45x5 3.4,
 * 50x50x6 4.5, 65x65x6 5.8, 75x75x6 6.8, 75x75x8 8.9, 75x75x10 11, 90x90x6 8.2; ISMC 75 7.14, 100 9.56, 125 13.1,
 * 150 16.8, 200 22.3) is the same here. A size not listed = no value from here.
 */
const ISA_EQUAL_KGM: Readonly<Record<string, number>> = {
  '20X3': 0.9, '20X4': 1.1, '25X3': 1.1, '25X4': 1.4, '25X5': 1.8, '30X3': 1.4, '30X4': 1.8, '30X5': 2.2,
  '35X3': 1.6, '35X4': 2.1, '35X5': 2.6, '35X6': 3.0, '40X3': 1.8, '40X4': 2.4, '40X5': 3.0, '40X6': 3.5,
  '45X3': 2.1, '45X4': 2.7, '45X5': 3.4, '45X6': 4.0, '50X3': 2.3, '50X4': 3.0, '50X5': 3.8, '50X6': 4.5,
  '55X5': 4.1, '55X6': 4.9, '55X8': 6.4, '60X5': 4.5, '60X6': 5.4, '60X8': 7.0, '60X10': 8.6,
  '65X5': 4.9, '65X6': 5.8, '65X8': 7.7, '65X10': 9.4, '70X5': 5.3, '70X6': 6.3, '70X8': 8.3, '70X10': 10.2,
  '75X5': 5.7, '75X6': 6.8, '75X8': 8.9, '75X10': 11.0, '80X6': 7.3, '80X8': 9.6, '80X10': 11.8, '80X12': 14.0,
  '90X6': 8.2, '90X8': 10.8, '90X10': 13.4, '90X12': 15.8, '100X6': 9.2, '100X8': 12.1, '100X10': 14.9, '100X12': 17.7,
  '110X8': 13.4, '110X10': 16.6, '110X12': 19.7, '130X8': 15.9, '130X10': 19.7, '130X12': 23.5,
  '150X10': 22.9, '150X12': 27.3, '150X16': 35.8, '200X12': 36.9, '200X16': 48.7,
};
const ISMC_KGM: Readonly<Record<string, number>> = {
  '75': 7.14, '100': 9.56, '125': 13.1, '150': 16.8, '175': 19.6, '200': 22.3, '225': 26.1, '250': 30.6, '300': 36.3, '350': 42.1, '400': 49.4,
};

/** IS 808 kg/m of an angle / channel key (ISA50X50X6, ISMC100X50, ISMC100); null = not in the table. */
export function is808Kgm(key: string | null | undefined): number | null {
  const k = String(key ?? '').toUpperCase();
  const a = k.match(/^ISA(\d+)X(\d+)X(\d+)$/);
  if (a) return a[1] === a[2] ? ISA_EQUAL_KGM[`${a[1]}X${a[3]}`] ?? null : null;
  const c = k.match(/^ISMC(\d+)(?:X\d+(?:\.\d+)?)?$/);
  return c ? ISMC_KGM[c[1]] ?? null : null;
}

/**
 * Approximate kg/m of an angle not in the IS 808 table (unequal / odd size): (A + B − T) × T × 0.00785 (root radius
 * left out, ~1–2 % under IS 808). Only for showing an estimate, marked "approx" – never stored as a standard.
 */
export function angleApproxKgm(key: string | null | undefined): number | null {
  const a = String(key ?? '').toUpperCase().match(/^ISA(\d+(?:\.\d+)?)X(\d+(?:\.\d+)?)X(\d+(?:\.\d+)?)$/);
  if (!a) return null;
  const [A, B, T] = [Number(a[1]), Number(a[2]), Number(a[3])];
  return Math.round((A + B - T) * T * 0.00785 * 1000) / 1000;
}

/**
 * Section key of a section typed / picked by hand (RM inward manual entry): reads the master's own wording
 * ("Flat / plate 145x6"), a leading MS / GI, a "(…)" note (pipe class "(B)" kept) and size-first flats ("145x6 flat").
 * Returns the key and the text it was read from (for the pipe class).
 */
export function typedSectionKey(text: string): { key: string | null; norm: string } {
  const norm = String(text ?? '')
    .trim()
    .replace(/\((?![ABC]\))[^)]*\)/gi, ' ')
    .replace(/\b(?:flat|fl)\s*\/\s*(?:plate|strip)\b/gi, 'Flat')
    .replace(/^\s*(?:ms|gi)\s+/i, '')
    .trim();
  const sizeFirst = /^(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)\s*(?:mm)?\s*(?:ms\s*)?(?:flat|fl|strip|plate)$/i.exec(norm);
  // "Plate 145x6" / "Strip 50x5" (user 15-12-2026, RM inward manual entry): word first, width × thk = a flat.
  const plateFirst = /^(?:plate|strip|pl)\s*(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)\s*(?:mm)?$/i.exec(norm);
  const wt = sizeFirst ?? plateFirst;
  return { key: wt ? `FLAT${wt[1]}X${wt[2]}` : sectionKey(norm), norm };
}

/** Piece weights from kg/m: unit = kg/m × length / 1000, total = unit × total qty (3 decimals). */
export function pieceWeights(kgPerM: number, lengthMm: number | null, totalQty: number | null): { unitWtKg: number | null; totalWtKg: number | null } {
  const r3 = (n: number) => Math.round(n * 1000 + 1e-7) / 1000;
  const unit = lengthMm && lengthMm > 0 ? r3((kgPerM * lengthMm) / 1000) : null;
  return { unitWtKg: unit, totalWtKg: unit === null || totalQty === null ? null : r3(unit * totalQty) };
}
