// BOM check gate (A15 step 1). Pure: works on piece values plus the section master.
import { saleItemOfRaw } from './saleItems';
import { NO_ACCEPTANCES, blankQtyText, fractionalAcceptKey, fractionalText, markLengthAcceptKey, sectionAcceptKey, type BomAcceptances } from './flagAccept';
import { fabOverrideOf } from './fabOverride';

export interface CheckPiece {
  markNo: string | null;
  sectionKey: string | null;
  lengthMm: number | null;
  qtyPerSet: number | null;
  sets: number | null;
  totalQty: number | null;
  kgPerM: number | null;
  unitWtKg: number | null;
  /** The spreadsheet row as read: a "Category" column of BOUGHT-OUT marks a non-fabricated line. */
  raw?: unknown;
}

/**
 * Bought-out / non-fabricated BOM line (bolts, nuts, washers, anchor bolts, junction boxes): the
 * row's Category column says "Bought-out" (any spelling). It has no section or cut length, is not
 * planned, cut or indented as RM, and is not flagged for a missing section.
 */
export function isBoughtOut(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object') return false;
  // Rule 228: the Bought-out <-> Fabricated switch on the BOM row (raw.fabOverride) wins over the Category column.
  const o = fabOverrideOf(raw);
  if (o) return o === 'BOUGHT_OUT';
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (/^(category|type|item ?type|kind)$/i.test(k.trim()) && /bought|non[- ]?fab|^bo$/i.test(String(v ?? '').trim())) return true;
  }
  return false;
}

/**
 * Not a fabricated structure line: a bought-out, or a per-piece sale item clubbed in the structure BOM
 * (Puja 09-12-2026, src/lib/bom/saleItems.ts – badge in raw). No RM, indent, cutting, plan or production.
 */
export function isNotFabricated(raw: unknown): boolean {
  const o = fabOverrideOf(raw);
  if (o) return o === 'BOUGHT_OUT';
  return isBoughtOut(raw) || saleItemOfRaw(raw) !== null;
}

export interface SectionStd {
  kgPerM: number;
  approved: boolean;
}

export interface PieceFlags {
  flagMarkLength: boolean;
  flagBlankQty: boolean;
  flagKgm: boolean;
  flagFractionalSets: boolean;
  flagSection: boolean;
  issues: string | null;
}

/** GTP weight tolerance (SBPDCL letter 2333: ±5%). */
export const KGM_TOLERANCE = 0.05;
const EPS = 1e-6;

const isWhole = (n: number) => Math.abs(n - Math.round(n)) < EPS;
const fmt = (n: number) => String(Math.round(n * 1000) / 1000);
const markKey = (m: string | null) => (m ?? '').trim().toUpperCase();

/**
 * Flags for every piece, in input order.
 * - mark/length clash: the same mark appears with different lengths;
 * - blank qty: no total qty – neither total qty nor qty per set, or qty per set given with Sets and Total qty blank
 *   (Puja 10-12-2026, UPCL NC26Y-00008: Qty/set 1, Sets + Total blank showed "Blank qty 0"); a quantity is never assumed;
 * - fractional sets: sets not whole, or total qty / qty per set not whole;
 * - kg/m: given kg/m (or unit wt / length) more than ±5% off the section standard;
 * - section: not an approved section. Section checks only run when the master has entries.
 * `accepted` (bom_flag_acceptances of the order, src/lib/bom/flagAccept.ts): a section accepted for the order, a mark's
 * lengths accepted as on purpose and a fractional row accepted with a reason are not flagged. Blank qty and kg/m never.
 */
export function checkPieces(pieces: CheckPiece[], master: Map<string, SectionStd>, accepted: BomAcceptances = NO_ACCEPTANCES): PieceFlags[] {
  const lengthsByMark = new Map<string, Set<number>>();
  for (const p of pieces) {
    const k = markKey(p.markNo);
    if (!k || p.lengthMm === null) continue;
    if (!lengthsByMark.has(k)) lengthsByMark.set(k, new Set());
    lengthsByMark.get(k)!.add(p.lengthMm);
  }
  const masterFilled = master.size > 0;

  return pieces.map((p) => {
    const issues: string[] = [];

    const lengths = lengthsByMark.get(markKey(p.markNo));
    const flagMarkLength = !!lengths && lengths.size > 1 && !accepted.markLengths.has(markLengthAcceptKey(p.markNo, lengths));
    if (flagMarkLength) issues.push(`Mark ${p.markNo} has different lengths: ${[...lengths!].sort((a, b) => a - b).join(', ')} mm`);

    // A row's quantity is its total qty (qty/set × sets is filled in by the import / a cell edit); none = unknown.
    const flagBlankQty = p.totalQty === null;
    if (flagBlankQty) issues.push(blankQtyText(p));

    const fractional =
      (p.sets !== null && !isWhole(p.sets)) ||
      (p.totalQty !== null && p.qtyPerSet !== null && p.qtyPerSet > 0 && !isWhole(p.totalQty / p.qtyPerSet));
    const flagFractionalSets = fractional && !accepted.fractional.has(fractionalAcceptKey(p));
    if (flagFractionalSets) issues.push(fractionalText(p));

    let flagKgm = false;
    let flagSection = false;
    if (masterFilled && !isNotFabricated(p.raw)) {
      const std = p.sectionKey ? master.get(p.sectionKey) : undefined;
      if (!p.sectionKey) {
        flagSection = true;
        issues.push('Section is blank');
      } else if ((!std || !std.approved) && !accepted.sections.has(sectionAcceptKey(p.sectionKey))) {
        flagSection = true;
        issues.push(`Section ${p.sectionKey} is not in the approved GTP list`);
      }
      const given =
        p.kgPerM ?? (p.unitWtKg !== null && p.lengthMm ? (p.unitWtKg * 1000) / p.lengthMm : null);
      if (std && given !== null && std.kgPerM > 0 && Math.abs(given - std.kgPerM) / std.kgPerM > KGM_TOLERANCE + EPS) {
        flagKgm = true;
        const pct = ((given - std.kgPerM) / std.kgPerM) * 100;
        issues.push(`kg/m ${fmt(given)} vs standard ${fmt(std.kgPerM)} (${pct > 0 ? '+' : ''}${pct.toFixed(1)}%)`);
      }
    }

    return {
      flagMarkLength,
      flagBlankQty,
      flagKgm,
      flagFractionalSets,
      flagSection,
      issues: issues.length ? issues.join('; ') : null,
    };
  });
}

export const hasFlag = (f: PieceFlags) =>
  f.flagMarkLength || f.flagBlankQty || f.flagKgm || f.flagFractionalSets || f.flagSection;
