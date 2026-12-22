// Stock take of old pieces with work already done on them, and the offcut cutting plan (rule 301, Puja 22-12-2026).
//  - Offcut = plain cut piece: no hole, slot, notch, bend or weld. Anything with work on it is "made" stock, entered by
//    shape with what is measured, then matched to a mark's drawing.
//  - Work is written in one line, every distance from END A (never from the previous hole), at the centre of the hole:
//      "H18 @ 50, S18/36 @ 65, N @ 2150"   H = hole (dia), S = slot (width/length), N = notch
//    "S18/36 @ 50+15" is added up (65). A distance smaller than the one before it is refused: that is the usual sign of a
//    distance taken from the previous hole.
//  - A size that was not measured stays open (null); nothing is estimated. A size the drawing record does not hold is
//    "cannot check", never a match.
// Pure – tests/madeStock.test.ts.

export const SHAPES = [
  { key: 'CLAMP', en: 'Clamp', hi: 'क्लैंप' },
  { key: 'V_CROSS_ARM', en: 'V cross arm', hi: 'वी क्रॉस आर्म' },
  { key: 'CHANNEL', en: 'Channel', hi: 'चैनल' },
  { key: 'ANGLE', en: 'Plain angle', hi: 'प्लेन एंगल' },
  { key: 'BAR', en: 'Plain bar / flat', hi: 'प्लेन बार / फ्लैट' },
  { key: 'U_BEND', en: 'U bend', hi: 'यू बेंड' },
] as const;
export type Shape = (typeof SHAPES)[number]['key'];
/** Bent shapes: height and inside bend are asked. */
export const BENT_SHAPES: readonly string[] = ['CLAMP', 'V_CROSS_ARM', 'U_BEND'];

export const MADE_STAGES = [
  { key: 'PUNCHING', en: 'Punched / drilled', hi: 'पंचिंग तक' },
  { key: 'NOTCHING', en: 'Notched', hi: 'नॉचिंग तक' },
  { key: 'BENDING', en: 'Bent', hi: 'बेंडिंग तक' },
  { key: 'WELDING', en: 'Welded', hi: 'वेल्डिंग तक' },
  { key: 'MARKING', en: 'Marked only', hi: 'सिर्फ मार्किंग' },
  { key: 'GALVANISED', en: 'Galvanised', hi: 'गैल्वनाइज्ड' },
] as const;

export interface WorkItem {
  kind: 'HOLE' | 'SLOT' | 'NOTCH';
  /** Hole dia / slot width / notch size; null = notch without a size. */
  a: number | null;
  /** Slot length / second notch size. */
  b: number | null;
  /** From end A, mm. */
  pos: number;
}

const NUM = String.raw`\d+(?:\.\d+)?`;
const ITEM = new RegExp(String.raw`([HSN])\s*(${NUM})?(?:\s*[/xX×*]\s*(${NUM}))?\s*(?:@|->|→|>|=)\s*(${NUM}(?:\s*\+\s*${NUM})*)`, 'gi');
const r1 = (n: number) => Math.round(n * 10) / 10;

/** One-line entry -> items; every part not understood is an error, nothing is guessed. */
export function parseWorkLine(text: string, lengthMm: number | null): { items: WorkItem[]; errors: string[] } {
  const items: WorkItem[] = [];
  const errors: string[] = [];
  const src = String(text ?? '').trim();
  if (!src) return { items, errors };
  let last = 0;
  const gap = (s: string) => {
    const rest = s.replace(/->|[→>,;\s]/g, '');
    if (rest) errors.push(`"${s.trim()}" not understood – write H18 @ 50, S18/36 @ 65`);
  };
  for (const m of src.matchAll(ITEM)) {
    gap(src.slice(last, m.index));
    last = m.index + m[0].length;
    const code = m[1].toUpperCase();
    const a = m[2] ? Number(m[2]) : null;
    const b = m[3] ? Number(m[3]) : null;
    const pos = r1(m[4].split('+').reduce((t, x) => t + Number(x), 0));
    const part = m[0].trim();
    if (code === 'H' && (!a || b)) errors.push(`"${part}": a hole needs one dia (H18 @ 50)`);
    else if (code === 'S' && (!a || !b)) errors.push(`"${part}": a slot needs width / length (S18/36 @ 65)`);
    else if (code === 'S' && b! <= a!) errors.push(`"${part}": slot length must be more than its width`);
    else if (lengthMm !== null && pos > lengthMm) errors.push(`"${part}": ${pos} mm is beyond the piece length ${lengthMm} mm`);
    else if (items.length && pos < items[items.length - 1].pos) errors.push(`"${part}": ${pos} mm is less than the one before it (${items[items.length - 1].pos} mm) – give every distance from end A, not from the previous hole (or write ${items[items.length - 1].pos}+${pos})`);
    else items.push({ kind: code === 'H' ? 'HOLE' : code === 'S' ? 'SLOT' : 'NOTCH', a, b, pos });
  }
  gap(src.slice(last));
  return { items, errors };
}

export const workText = (items: WorkItem[]) =>
  items.map((i) => `${i.kind[0]}${i.a ?? ''}${i.b ? `/${i.b}` : ''} @ ${i.pos}`).join(', ');

// ------------------------------------------------------------------ match with a mark's drawing

export interface MadePiece {
  sectionKey: string;
  shape: string;
  cutLengthMm: number | null;
  insideBendMm: number | null;
  heightMm: number | null;
  work: WorkItem[];
  typedMark: string | null;
}

export interface DrawingMark {
  orderId: number;
  mark: string;
  sectionKey: string | null;
  lengthMm: number | null;
  /** Holes and slots on the drawing record; null = never read from the drawing. */
  work: WorkItem[] | null;
  notches: number;
  bends: number;
  openPcs: number;
}

export interface MarkMatch {
  orderId: number;
  mark: string;
  openPcs: number;
  drawingLengthMm: number | null;
  /** SAME = everything on the drawing record agrees; DIFFERENT = something measured does not; CHECK = something cannot be checked. */
  result: 'SAME' | 'CHECK' | 'DIFFERENT';
  differences: string[];
  notChecked: string[];
  isTyped: boolean;
}

const norm = (s: string | null | undefined) => String(s ?? '').trim().toUpperCase().replace(/\s+/g, ' ');
/** The stamped text names this mark: whole mark, or its code after the drawing no. ("R05" of EPC-…/R05). */
export function sameMark(typed: string | null | undefined, mark: string): boolean {
  const t = norm(typed);
  const m = norm(mark);
  if (!t) return false;
  return t === m || m.endsWith(`/${t}`);
}

/** "925-104x85" = inside top 104, height 85 (clamp marks, Puja 21-12-2026); null = the mark carries no bend sizes. */
export function bendSizesOf(mark: string): { inside: number; height: number } | null {
  const m = new RegExp(`-(${NUM})X(${NUM})$`).exec(norm(mark));
  return m ? { inside: Number(m[1]), height: Number(m[2]) } : null;
}

const holeName = (i: WorkItem) => (i.kind === 'SLOT' ? `slot ${i.a}/${i.b ?? '?'}` : `hole ${i.a}`);

function compareWork(mine: WorkItem[], drg: WorkItem[], tol: number): string[] {
  const out: string[] = [];
  const left = [...drg];
  for (const i of mine) {
    const at = left.filter((d) => Math.abs(d.pos - i.pos) <= tol);
    const k = at.find((d) => d.kind === i.kind && d.a === i.a && (i.b === null || d.b === null || d.b === i.b));
    if (k) left.splice(left.indexOf(k), 1);
    else if (at.length) {
      out.push(`at ${i.pos}: piece has ${holeName(i)}, drawing ${holeName(at[0])}`);
      left.splice(left.indexOf(at[0]), 1);
    } else out.push(`${holeName(i)} at ${i.pos} is not on the drawing`);
  }
  for (const d of left) out.push(`${holeName(d)} at ${d.pos} of the drawing is not on the piece`);
  return out;
}

/** One piece against one mark. tolMm = Costing Master BOM_CHECK LEN_TOL_MM. */
export function matchMark(p: MadePiece, d: DrawingMark, tolMm: number): MarkMatch {
  const differences: string[] = [];
  const notChecked: string[] = [];
  if (p.cutLengthMm === null) notChecked.push('cut length open');
  else if (d.lengthMm === null) notChecked.push('no length on the BOM');
  else if (Math.abs(p.cutLengthMm - d.lengthMm) > tolMm) differences.push(`length ${p.cutLengthMm}, drawing ${d.lengthMm}`);

  const mine = p.work.filter((i) => i.kind !== 'NOTCH');
  const len = p.cutLengthMm;
  if (d.work === null) notChecked.push('holes not read from the drawing yet');
  else if (len === null) {
    // Distances on a bent piece without its cut length cannot be laid on the drawing: only sizes and number.
    const count = (w: WorkItem[]) => [...w].map(holeName).sort().join(', ');
    if (count(mine) !== count(d.work)) differences.push(`holes ${count(mine) || 'none'}, drawing ${count(d.work) || 'none'}`);
    else if (mine.length) notChecked.push('hole distances (cut length open)');
  } else {
    // A piece may have been measured from its other end.
    const fwd = compareWork(mine, d.work, tolMm);
    const rev = compareWork(mine.map((i) => ({ ...i, pos: r1(len - i.pos) })), d.work, tolMm);
    differences.push(...(rev.length < fwd.length ? rev : fwd));
    if (d.work.some((x) => x.kind === 'SLOT' && x.b === null)) notChecked.push('slot length not on the drawing record');
  }
  const notches = p.work.filter((i) => i.kind === 'NOTCH').length;
  if (notches !== d.notches) differences.push(`${notches} notch(es), drawing ${d.notches}`);
  else if (notches) notChecked.push('notch size');

  const bent = BENT_SHAPES.includes(p.shape);
  const sizes = bendSizesOf(d.mark);
  if (bent && sizes) {
    for (const [what, a, b] of [['inside bend', p.insideBendMm, sizes.inside], ['height', p.heightMm, sizes.height]] as const) {
      if (a === null) notChecked.push(`${what} open`);
      else if (Math.abs(a - b) > tolMm) differences.push(`${what} ${a}, drawing ${b}`);
    }
  } else if (bent) notChecked.push('inside bend / height not on the drawing record');
  else if (d.bends > 0) notChecked.push(`drawing has ${d.bends} bend(s), piece is not bent yet`);

  return {
    orderId: d.orderId,
    mark: d.mark,
    openPcs: d.openPcs,
    drawingLengthMm: d.lengthMm,
    result: differences.length ? 'DIFFERENT' : notChecked.length ? 'CHECK' : 'SAME',
    differences,
    notChecked,
    isTyped: sameMark(p.typedMark, d.mark),
  };
}

/** Marks of the same section: the stamped mark first, then same / to check / different (fewest differences first). */
export function matchMarks(p: MadePiece, marks: DrawingMark[], tolMm: number): MarkMatch[] {
  const rank = { SAME: 0, CHECK: 1, DIFFERENT: 2 };
  return marks
    .filter((d) => d.sectionKey === p.sectionKey)
    .map((d) => matchMark(p, d, tolMm))
    .sort((a, b) => Number(b.isTyped) - Number(a.isTyped) || rank[a.result] - rank[b.result] || a.differences.length - b.differences.length || b.openPcs - a.openPcs || a.mark.localeCompare(b.mark));
}

// ------------------------------------------------------------------ assigned offcuts: mark + cutting plan

export interface AssignedOffcut {
  id: number;
  orderId: number;
  sectionKey: string;
  lengthMm: number;
  qty: number;
  /** Piece length the bars are kept for (rm_store_stock.for_piece_length_mm). */
  forLengthMm: number | null;
}
export interface OffcutNeed { orderId: number; mark: string; sectionKey: string; cutLengthMm: number; openPcs: number }
export interface OffcutPlan { offcutId: number; mark: string; cutLengthMm: number; perBar: number; pcs: number; leftMm: number }

/**
 * Cutting plan of assigned offcuts that have no mark yet: the open mark of the SAME order that uses the most of the
 * offcut. One mark per offcut row; pieces already planned on an earlier row are not planned twice. No fit = no plan.
 */
export function planOffcuts(offcuts: AssignedOffcut[], needs: OffcutNeed[], kerfMm: number): Map<number, OffcutPlan> {
  const open = needs.map((n) => ({ ...n }));
  const out = new Map<number, OffcutPlan>();
  for (const o of [...offcuts].sort((a, b) => a.lengthMm - b.lengthMm || a.id - b.id)) {
    let best: { n: (typeof open)[number]; perBar: number; used: number } | null = null;
    for (const n of open) {
      if (n.orderId !== o.orderId || n.sectionKey !== o.sectionKey || n.openPcs <= 0 || n.cutLengthMm <= 0 || n.cutLengthMm > o.lengthMm) continue;
      if (o.forLengthMm && n.cutLengthMm !== o.forLengthMm) continue;
      const perBar = Math.min(n.openPcs, Math.max(1, Math.floor((o.lengthMm + kerfMm) / (n.cutLengthMm + kerfMm))));
      const used = perBar * n.cutLengthMm;
      if (!best || used > best.used) best = { n, perBar, used };
    }
    if (!best) continue;
    const pcs = Math.min(best.n.openPcs, best.perBar * o.qty);
    best.n.openPcs -= pcs;
    const cuts = o.lengthMm === best.used ? best.perBar - 1 : best.perBar;
    out.set(o.id, { offcutId: o.id, mark: best.n.mark, cutLengthMm: best.n.cutLengthMm, perBar: best.perBar, pcs, leftMm: Math.max(0, o.lengthMm - best.used - cuts * kerfMm) });
  }
  return out;
}

/** Mark fixed on an assigned offcut, kept in the store row's note: "[MARK EPC-…/R05 × 4]". */
export const offcutMarkTag = (mark: string, pcs: number) => `[MARK ${mark} × ${pcs}]`;
export function offcutMarkOf(note: string | null | undefined): { mark: string; pcs: number } | null {
  const m = /\[MARK (.+?) × (\d+)\]/.exec(String(note ?? ''));
  return m ? { mark: m[1], pcs: Number(m[2]) } : null;
}

/** State of the stock-take entry form (n = attempts, re-keys the form). */
export interface MadeFormState { n: number; error: string | null; msg: string | null; values: Record<string, string> }
