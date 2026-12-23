// Finished (READY) parts loaded as mark-wise piece stock and allocated to an order (Puja 09-12-2026, Satya "Fencing -
// planning 65"). Pure helpers – tests/readyParts.test.ts.
//  - Finished parts live in cut_piece_stock (the mark-level piece stock the "From stock" allocation uses), tagged in the
//    note: [FINISHED] = a made part (holes / marking done) – only ever used for the SAME mark and length, never re-cut;
//    [ON HOLD] = not usable until decided (never matched, never free). Untagged rows are ordinary cut pieces.
//  - planReadyLoad: quantities against the order's BOM mark lines – standard kg (section kg/m × length × pcs), never
//    capped silently (above the open qty = free + flagged), mark not on the BOM = flagged, not loaded.
//  - compareBomRows: a sent BOM sheet vs the order's BOM, mark by mark (added / missing / changed field) – flag only.

export const FINISHED_TAG = '[FINISHED]';
export const HOLD_TAG = '[ON HOLD]';
/**
 * Already galvanised made parts in store (Puja 09-12-2026, "absolute parts" reuse – src/lib/factory/absPartsReuse.ts):
 * like [FINISHED] they are never re-cut or matched to another mark by the open-stock match – they go to a new mark only
 * through an allocation Puja approves (old mark → new mark), with a QC / rework item.
 */
export const GALV_TAG = '[GALVANISED]';

/**
 * Old pieces with work on them, entered at the stock take (rule 303, Puja 22-12-2026, src/lib/factory/madeStock.ts):
 * [MADE] = the mark is not settled yet, never matched to an order; [MADE OK] = drawing and piece agree, same mark only.
 */
export const MADE_TAG = '[MADE]';
export const MADE_OK_TAG = '[MADE OK]';

/** How a cut-piece stock row may be used by the open-stock match. */
export type CutPieceUse = 'ANY' | 'SAME_MARK' | 'HOLD';
export function cutPieceUse(note: string | null | undefined): CutPieceUse {
  const t = String(note ?? '').toUpperCase();
  if (t.includes(HOLD_TAG) || t.includes(MADE_TAG)) return 'HOLD';
  if (t.includes(FINISHED_TAG) || t.includes(GALV_TAG) || t.includes(MADE_OK_TAG)) return 'SAME_MARK';
  return 'ANY';
}

/** A galvanised (already zinc-coated) piece row. */
export const isGalvanisedPiece = (note: string | null | undefined) => String(note ?? '').toUpperCase().includes(GALV_TAG);

/** Reason written after the hold tag ("[ON HOLD] cut 50 mm, BOM 65 mm | source …" -> "cut 50 mm, BOM 65 mm"). */
export function holdReasonOf(note: string | null | undefined): string {
  const t = String(note ?? '');
  const i = t.toUpperCase().indexOf(HOLD_TAG);
  if (i < 0) return t.toUpperCase().includes(MADE_TAG) ? 'Work done on it – mark to be matched' : 'not usable until decided';
  return t.slice(i + HOLD_TAG.length).split('|')[0].trim() || 'not usable until decided';
}

/** Mark key: upper case, spaces / hyphens / dots dropped ("G-1 KIT-2" = "G1KIT2", "A1-KIT" = "A1KIT"). */
export const markKey = (m: string | null | undefined) => String(m ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

const r3 = (n: number) => Math.round(n * 1000) / 1000;

export interface ReadyItem {
  mark: string;
  pcs: number;
  /** Load free (never allocated) – e.g. B1 extra pieces kept for a later decision. */
  free?: boolean;
  /** Load on hold (never allocated, never free) – e.g. cut to a wrong length. */
  hold?: boolean;
  /** Actual piece length when it differs from the BOM line (hold rows). */
  actualLengthMm?: number;
  note?: string;
}

export interface BomMarkLine {
  bomPieceId: number;
  mark: string;
  section: string | null;
  sectionKey: string | null;
  lengthMm: number | null;
  /** BOM total qty of the line (all sets). */
  totalQty: number;
  /** Standard kg/m of the section (section master / formula); null = not found. */
  kgPerM: number | null;
  boughtOut: boolean;
}

export interface ReadyRow {
  mark: string;
  bomMark: string | null;
  bomPieceId: number | null;
  section: string | null;
  sectionKey: string | null;
  lengthMm: number | null;
  bomLengthMm: number | null;
  pcs: number;
  kgPerM: number | null;
  kg: number | null;
  status: 'ALLOCATED' | 'FREE' | 'ON_HOLD' | 'NOT_LOADED' | 'NOTHING';
  why: string;
}

export interface ReadyPlan {
  rows: ReadyRow[];
  flags: { mark: string; flag: string }[];
  /** Per BOM mark: pieces asked, allocated (after approval these are done), open before / after. */
  open: { mark: string; bomPieceId: number; bomQty: number; doneBefore: number; openBefore: number; allocated: number; openAfter: number }[];
}

/** One BOM line per mark: exact mark (trim / upper) first, else the same mark key when it is unique. */
export function findBomLine(mark: string, lines: BomMarkLine[]): BomMarkLine | null {
  const u = mark.trim().toUpperCase();
  const exact = lines.filter((l) => l.mark.trim().toUpperCase() === u);
  if (exact.length) return exact[0];
  const k = lines.filter((l) => markKey(l.mark) === markKey(mark));
  return k.length === 1 ? k[0] : null;
}

/**
 * Ready parts against the order's BOM. `done` = pieces of a mark already cut / allocated (by mark key) – the open qty
 * is BOM qty − done; an asked quantity above it is allocated up to the open qty, the rest loaded free and flagged.
 */
export function planReadyLoad(items: ReadyItem[], lines: BomMarkLine[], done: Map<string, number> = new Map()): ReadyPlan {
  const rows: ReadyRow[] = [];
  const flags: ReadyPlan['flags'] = [];
  const taken = new Map<number, number>();
  for (const it of items) {
    const base = { mark: it.mark, bomMark: null, bomPieceId: null, section: null, sectionKey: null, lengthMm: null, bomLengthMm: null, kgPerM: null, kg: null };
    if (!(it.pcs > 0)) {
      rows.push({ ...base, pcs: 0, status: 'NOTHING', why: '0 pcs in Satya\'s list – nothing to load' });
      continue;
    }
    const l = findBomLine(it.mark, lines);
    if (!l) {
      rows.push({ ...base, pcs: it.pcs, status: 'NOT_LOADED', why: 'Mark not on the order\'s BOM – not loaded' });
      flags.push({ mark: it.mark, flag: `Mark ${it.mark} (${it.pcs} pcs) not found on the BOM – not loaded` });
      continue;
    }
    const len = it.actualLengthMm ?? l.lengthMm;
    const common = { mark: it.mark, bomMark: l.mark, bomPieceId: l.bomPieceId, section: l.section, sectionKey: l.sectionKey, lengthMm: len, bomLengthMm: l.lengthMm, kgPerM: l.kgPerM };
    const kgOf = (pcs: number) => (l.kgPerM && len && len > 0 ? r3((l.kgPerM * len * pcs) / 1000) : null);
    if (l.boughtOut || !l.sectionKey || !len || len <= 0) {
      rows.push({ ...common, pcs: it.pcs, kg: null, status: 'NOT_LOADED', why: l.boughtOut ? 'Bought-out line (not a steel piece) – not loaded into piece stock' : 'BOM line has no section / length – not loaded' });
      flags.push({ mark: it.mark, flag: `${it.mark}: ${l.boughtOut ? 'bought-out line' : 'no section / length on the BOM line'} – ${it.pcs} pcs not loaded (enter in Stores as a finished item if needed)` });
      continue;
    }
    if (!l.kgPerM) flags.push({ mark: it.mark, flag: `${it.mark}: section ${l.sectionKey} has no standard kg/m – kg not shown` });
    if (it.hold) {
      rows.push({ ...common, pcs: it.pcs, kg: kgOf(it.pcs), status: 'ON_HOLD', why: it.note ?? 'On hold – not allocated' });
      flags.push({ mark: it.mark, flag: `${it.mark}: ${it.pcs} pcs loaded ON HOLD – ${it.note ?? 'not allocated'}` });
      continue;
    }
    if (it.free) {
      rows.push({ ...common, pcs: it.pcs, kg: kgOf(it.pcs), status: 'FREE', why: it.note ?? 'Kept free – not allocated' });
      continue;
    }
    const used = (done.get(markKey(l.mark)) ?? 0) + (taken.get(l.bomPieceId) ?? 0);
    const open = Math.max(0, Math.floor(l.totalQty) - used);
    const alloc = Math.min(it.pcs, open);
    if (alloc > 0) {
      taken.set(l.bomPieceId, (taken.get(l.bomPieceId) ?? 0) + alloc);
      rows.push({ ...common, pcs: alloc, kg: kgOf(alloc), status: 'ALLOCATED', why: `To the order (BOM ${Math.floor(l.totalQty)} pcs, open ${open}) – pending Puja's approval` });
    }
    const extra = it.pcs - alloc;
    if (extra > 0) {
      rows.push({ ...common, pcs: extra, kg: kgOf(extra), status: 'FREE', why: `Above the open qty of the mark (BOM ${Math.floor(l.totalQty)}, already cut / allocated ${used}) – kept free` });
      flags.push({ mark: it.mark, flag: `${it.mark}: ${it.pcs} pcs > open ${open} (BOM ${Math.floor(l.totalQty)} − cut / allocated ${used}) – ${alloc} allocated, ${extra} loaded FREE` });
    }
  }
  const open: ReadyPlan['open'] = [];
  for (const l of lines) {
    if (l.boughtOut) continue;
    const doneBefore = done.get(markKey(l.mark)) ?? 0;
    const bomQty = Math.floor(l.totalQty);
    const allocated = taken.get(l.bomPieceId) ?? 0;
    const openBefore = Math.max(0, bomQty - doneBefore);
    if (!allocated && !items.some((i) => findBomLine(i.mark, [l]))) continue;
    open.push({ mark: l.mark, bomPieceId: l.bomPieceId, bomQty, doneBefore, openBefore, allocated, openAfter: Math.max(0, openBefore - allocated) });
  }
  return { rows, flags, open };
}

// ------------------------------------------------------------------ sent BOM sheet vs order BOM

export interface SheetRow {
  mark: string;
  member?: string | null;
  item?: string | null;
  section: string | null;
  kgPerM: number | null;
  lengthMm: number | null;
  qtyPerSet: number | null;
  status?: string | null;
  remarks?: string | null;
}

export interface OrderBomRow {
  mark: string;
  description: string | null;
  section: string | null;
  sectionKey: string | null;
  lengthMm: number | null;
  qtyPerSet: number | null;
  kgPerM: number | null;
}

export interface BomDiffRow {
  mark: string;
  change: 'ADDED in sheet' | 'MISSING in sheet' | 'CHANGED';
  field: string;
  sheet: string;
  bom: string;
}

const s = (v: unknown) => (v == null || v === '' ? '–' : String(v));
const sameNum = (a: number | null, b: number | null, tol = 0.0005) => (a == null && b == null) || (a != null && b != null && Math.abs(a - b) <= tol);
const words = (t: string | null | undefined) => String(t ?? '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();

/**
 * Mark-by-mark comparison of a sent BOM sheet with the order's BOM (section by its key, length, qty / set, kg/m,
 * description). `keyOf` turns a section text into the app's section key (same function both sides). Flag only.
 */
export function compareBomRows(sheet: SheetRow[], bom: OrderBomRow[], keyOf: (section: string | null) => string | null): BomDiffRow[] {
  const out: BomDiffRow[] = [];
  const bomBy = new Map<string, OrderBomRow>();
  for (const b of bom) if (!bomBy.has(markKey(b.mark))) bomBy.set(markKey(b.mark), b);
  const seen = new Set<string>();
  for (const r of sheet) {
    const k = markKey(r.mark);
    const b = bomBy.get(k);
    const desc = [r.member, r.item].filter(Boolean).join(' – ');
    if (!b) {
      out.push({ mark: r.mark, change: 'ADDED in sheet', field: 'whole line', sheet: `${s(r.section)} × ${s(r.lengthMm)} mm, ${s(r.qtyPerSet)}/set, ${s(r.kgPerM)} kg/m – ${desc}${r.status ? ` (${r.status})` : ''}`, bom: 'not on the BOM' });
      continue;
    }
    seen.add(k);
    if (r.mark.trim().toUpperCase() !== b.mark.trim().toUpperCase()) out.push({ mark: r.mark, change: 'CHANGED', field: 'mark written', sheet: r.mark, bom: b.mark });
    const ks = keyOf(r.section);
    const kb = b.sectionKey ?? keyOf(b.section);
    if ((ks ?? words(r.section)) !== (kb ?? words(b.section))) out.push({ mark: r.mark, change: 'CHANGED', field: 'section', sheet: `${s(r.section)} (${s(ks)})`, bom: `${s(b.section)} (${s(kb)})` });
    if (!sameNum(r.lengthMm, b.lengthMm, 0.5)) out.push({ mark: r.mark, change: 'CHANGED', field: 'length mm', sheet: s(r.lengthMm), bom: s(b.lengthMm) });
    if (!sameNum(r.qtyPerSet, b.qtyPerSet)) out.push({ mark: r.mark, change: 'CHANGED', field: 'qty / set', sheet: s(r.qtyPerSet), bom: s(b.qtyPerSet) });
    if (!sameNum(r.kgPerM, b.kgPerM, 0.001)) out.push({ mark: r.mark, change: 'CHANGED', field: 'kg/m', sheet: s(r.kgPerM), bom: s(b.kgPerM) });
    if (desc && b.description && words(desc) !== words(b.description)) out.push({ mark: r.mark, change: 'CHANGED', field: 'description', sheet: desc, bom: b.description });
  }
  for (const b of bom) {
    if (seen.has(markKey(b.mark))) continue;
    out.push({ mark: b.mark, change: 'MISSING in sheet', field: 'whole line', sheet: 'not in the sheet', bom: `${s(b.section)} × ${s(b.lengthMm)} mm, ${s(b.qtyPerSet)}/set, ${s(b.kgPerM)} kg/m – ${s(b.description)}` });
  }
  return out;
}
