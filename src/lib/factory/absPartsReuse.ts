// Galvanised "absolute parts" in store reused for open marks (Puja 09-12-2026, approved). Pure rules –
// tests/absPartsReuse.test.ts; the Maintenance job ABS_PARTS_REUSE_0912 (src/modules/maintenance/server/jobAbsPartsReuse.ts)
// reads / writes the data.
//  - Source = Puja's brief figures below (AUTHORITATIVE). The GALV sheet "Absolute Parts Details" turned out scrambled:
//    its row nos. are reference only, the store location is "verify at count", weight = standard kg/m × length,
//    "presumptive – verify at count".
//  - Old mark → new mark (substitution approved by Puja 09-12-2026). A piece goes to a mark only up to its OPEN qty
//    (BOM qty − cut − allocated); orders in priority (High > Normal > Low), then due date; least wastage: the pieces
//    nearest the BOM length (longer = trim) first, a piece SHORTER than the BOM length only with a flag (QC check vs
//    the drawing) – or kept free (short=free). Pieces not needed stay free galvanised offcut.
//  - reducePlanned: cutting job / card quantities come down by the assigned pieces, never below what is already cut.
import { markKey } from './readyParts';

export const ABS_JOB_TAG = 'ABS_PARTS_REUSE_0912';
export const ABS_STOCK_TEXT = 'OFFCUT – ready, galvanised, unallocated';
export const ABS_SOURCE = 'Puja brief 09-12-2026 – galvanised absolute parts in store (GALV sheet "Absolute Parts Details": row nos. reference only)';
export const ABS_LOCATION = 'verify at count';
export const ABS_APPROVED = 'substitution approved by Puja 09-12-2026';
export const ABS_WEIGHT_NOTE = 'weight presumptive (standard kg/m × length) – verify at count';

export interface AbsPiece {
  /** Mark painted / punched on the piece (old order). */
  oldMark: string;
  pcs: number;
  lengthMm: number;
  /** GALV sheet rows (reference only). */
  rows: number[];
  note?: string;
}

export interface AbsGroup {
  /** Stable key (payloads / report). */
  key: string;
  /** Section as written in the brief. */
  section: string;
  /** Mark of the receiving order's BOM. */
  newMark: string;
  /** Receiving orders (PO key: letters / digits, upper case). */
  poKeys: string[];
  /** Cutting jobs Puja named for the mark – reduced first. */
  jobs?: string[];
  /** Drawing of the QC check (brief); else the BOM line's drawing. */
  drawing?: string;
  /** BOM length quoted in the brief – checked against the BOM (the BOM wins, a difference is flagged). */
  briefBomLengthMm?: number;
  pieces: AbsPiece[];
}

const OZ = ['OZ26826003'];
const UPCL = ['NC26Y00008', 'NC26Y00016'];
const ASSAM_DRG = 'RDSS/ASSAM/22';

/** Puja's brief 09-12-2026 (authoritative). */
export const ABS_GROUPS: AbsGroup[] = [
  { key: 'OZ-B2', section: 'Flat 75x6', newMark: 'B2', poKeys: OZ, jobs: ['J-9-10'], drawing: ASSAM_DRG, pieces: [{ oldMark: '108-B2', pcs: 10, lengthMm: 1870, rows: [180] }] },
  {
    key: 'OZ-A3',
    section: 'Angle 75x75x6',
    newMark: 'A3',
    poKeys: OZ,
    jobs: ['J-9-7', 'J-9-9'],
    drawing: ASSAM_DRG,
    pieces: [
      { oldMark: '108 A3', pcs: 1, lengthMm: 2340, rows: [230] },
      { oldMark: '108A3', pcs: 1, lengthMm: 2324, rows: [276], note: `16 mm short – QC to check vs drawing ${ASSAM_DRG}` },
    ],
  },
  { key: 'OZ-A1', section: 'Angle 75x75x6', newMark: 'A1', poKeys: OZ, jobs: ['J-9-7', 'J-9-9'], drawing: ASSAM_DRG, pieces: [{ oldMark: '65A1', pcs: 1, lengthMm: 2324, rows: [274], note: `16 mm short – QC to check vs drawing ${ASSAM_DRG}` }] },
  {
    key: 'UPCL-TOP',
    section: 'ISMC 100x50',
    newMark: 'TOP-CHNL-11KV',
    poKeys: UPCL,
    pieces: [
      { oldMark: '42dp-4', pcs: 3, lengthMm: 2200, rows: [173, 174, 175, 186, 198, 199, 211, 284, 287] },
      { oldMark: 'DTR-2A', pcs: 6, lengthMm: 2200, rows: [173, 174, 175, 186, 198, 199, 211, 284, 287], note: '5 + 1 (two sheet rows)' },
      { oldMark: 'DP-1', pcs: 6, lengthMm: 2200, rows: [173, 174, 175, 186, 198, 199, 211, 284, 287] },
      { oldMark: '68-DTR-2A', pcs: 1, lengthMm: 2200, rows: [173, 174, 175, 186, 198, 199, 211, 284, 287] },
      { oldMark: 'DTR-3', pcs: 9, lengthMm: 2200, rows: [173, 174, 175, 186, 198, 199, 211, 284, 287] },
      { oldMark: 'DTR-2C', pcs: 1, lengthMm: 2200, rows: [173, 174, 175, 186, 198, 199, 211, 284, 287] },
      { oldMark: '113-DTR 2B', pcs: 1, lengthMm: 2200, rows: [173, 174, 175, 186, 198, 199, 211, 284, 287] },
      { oldMark: '68-DTR-3', pcs: 1, lengthMm: 2200, rows: [173, 174, 175, 186, 198, 199, 211, 284, 287] },
    ],
  },
  {
    key: 'UPCL-BELT',
    section: 'Angle 50x50x6',
    newMark: 'BELTING-ANGLE',
    poKeys: UPCL,
    pieces: [
      { oldMark: '69-03-05', pcs: 3, lengthMm: 1780, rows: [226, 227, 232, 266, 280] },
      { oldMark: '54-DP-2', pcs: 3, lengthMm: 1780, rows: [226, 227, 232, 266, 280] },
      { oldMark: '12DP-2', pcs: 2, lengthMm: 1780, rows: [226, 227, 232, 266, 280] },
      { oldMark: '68-STP-DP2', pcs: 2, lengthMm: 1780, rows: [226, 227, 232, 266, 280] },
      { oldMark: '68-STR-DP2', pcs: 1, lengthMm: 1780, rows: [226, 227, 232, 266, 280] },
    ],
  },
  {
    key: 'UPCL-BRACE',
    section: 'Angle 50x50x6',
    newMark: 'BRACING-ANGLE',
    poKeys: UPCL,
    briefBomLengthMm: 2372,
    pieces: [
      { oldMark: 'STP-DP-3', pcs: 1, lengthMm: 2380, rows: [244, 272], note: 'trim 8 mm (brief)' },
      { oldMark: 'T2-10S', pcs: 2, lengthMm: 2370, rows: [244, 272] },
    ],
  },
];

export const groupPcs = (g: AbsGroup) => g.pieces.reduce((a, p) => a + p.pcs, 0);

// ------------------------------------------------------------------ allocation

/** One BOM line of a receiving order that can take the pieces of a group. */
export interface ReuseTarget {
  orderId: number;
  poNumber: string;
  /** Production priority rank (1 High, 2 Normal, 3 Low); null = Normal. */
  rank: number | null;
  /** Delivery due yyyy-mm-dd; null = last. */
  due: string | null;
  bomPieceId: number;
  mark: string;
  /** Section key (same key function as the group's). */
  sectionKey: string | null;
  bomLengthMm: number;
  bomQty: number;
  /** Pieces of the mark already cut or allocated (pending / approved) on this line. */
  done: number;
}

export interface GroupIn extends AbsGroup {
  /** Section key of the brief section (same key function as the targets'). */
  sectionKey: string | null;
}

export interface PieceTake {
  /** Index of the piece line in its group (the store row it comes from). */
  pieceIdx: number;
  oldMark: string;
  pcs: number;
  pieceLengthMm: number;
  /** Piece longer than the BOM: cut off before use. */
  trimMm: number;
  /** Piece shorter than the BOM: QC check vs the drawing before use. */
  shortMm: number;
  rows: number[];
  note: string | null;
}

export interface ReuseAlloc {
  groupKey: string;
  orderId: number;
  poNumber: string;
  bomPieceId: number;
  newMark: string;
  bomLengthMm: number;
  pcs: number;
  takes: PieceTake[];
}

export interface ReuseBalance {
  groupKey: string;
  orderId: number;
  poNumber: string;
  mark: string;
  bomPieceId: number;
  bomLengthMm: number;
  bomQty: number;
  done: number;
  openBefore: number;
  assigned: number;
  openAfter: number;
  why: string;
}

export interface PieceLeft {
  groupKey: string;
  pieceIdx: number;
  oldMark: string;
  pieceLengthMm: number;
  pcs: number;
  assigned: number;
  free: number;
  why: string;
}

export interface ReusePlan {
  allocs: ReuseAlloc[];
  balance: ReuseBalance[];
  left: PieceLeft[];
  flags: { group: string; mark: string; flag: string }[];
}

export interface ReuseOpts {
  /** Shorter-than-BOM pieces: assigned with a QC flag (default) or kept free. */
  short?: 'allocate' | 'free';
}

const byPriority = (a: ReuseTarget, b: ReuseTarget) =>
  (a.rank ?? 2) - (b.rank ?? 2) || (a.due ?? '9999-99-99').localeCompare(b.due ?? '9999-99-99') || a.orderId - b.orderId || b.bomLengthMm - a.bomLengthMm || a.bomPieceId - b.bomPieceId;

/**
 * Pieces of each group to its receiving BOM lines: orders by priority / due date, each line up to its open qty
 * (BOM qty − done); pieces of the BOM length or longer first (least trim), then shorter ones (flagged) unless
 * short = 'free'. A line of another section takes nothing (flagged). Never more than the pieces in the brief.
 */
export function planAbsReuse(groups: GroupIn[], targets: Map<string, ReuseTarget[]>, opts: ReuseOpts = {}): ReusePlan {
  const allocs: ReuseAlloc[] = [];
  const balance: ReuseBalance[] = [];
  const left: PieceLeft[] = [];
  const flags: ReusePlan['flags'] = [];
  const shortMode = opts.short ?? 'allocate';
  for (const g of groups) {
    const avail = g.pieces.map((p, idx) => ({ ...p, idx, left: Math.max(0, Math.floor(p.pcs)) }));
    const ts = [...(targets.get(g.key) ?? [])].sort(byPriority);
    if (!ts.length) flags.push({ group: g.key, mark: g.newMark, flag: `${g.newMark}: no BOM line of this mark on the receiving PO(s) – the ${groupPcs(g)} pcs stay free galvanised offcut` });
    for (const t of ts) {
      const L = Math.round(t.bomLengthMm);
      const openBefore = Math.max(0, Math.floor(t.bomQty) - Math.max(0, Math.floor(t.done)));
      const base = { groupKey: g.key, orderId: t.orderId, poNumber: t.poNumber, mark: t.mark, bomPieceId: t.bomPieceId, bomLengthMm: L, bomQty: Math.floor(t.bomQty), done: Math.floor(t.done), openBefore };
      if (g.briefBomLengthMm && g.briefBomLengthMm !== L) flags.push({ group: g.key, mark: t.mark, flag: `${t.poNumber} ${t.mark}: BOM length ${L} mm, brief ${g.briefBomLengthMm} mm – the BOM length is used` });
      if (t.sectionKey && g.sectionKey && t.sectionKey !== g.sectionKey) {
        flags.push({ group: g.key, mark: t.mark, flag: `${t.poNumber} ${t.mark}: BOM section ${t.sectionKey}, pieces ${g.sectionKey} – nothing assigned (other section)` });
        balance.push({ ...base, assigned: 0, openAfter: openBefore, why: 'other section – nothing assigned' });
        continue;
      }
      if (!(L > 0)) {
        flags.push({ group: g.key, mark: t.mark, flag: `${t.poNumber} ${t.mark}: BOM line has no length – nothing assigned` });
        balance.push({ ...base, assigned: 0, openAfter: openBefore, why: 'no BOM length – nothing assigned' });
        continue;
      }
      let need = openBefore;
      const cands = avail.filter((p) => p.left > 0);
      const long = cands.filter((p) => p.lengthMm >= L).sort((a, b) => a.lengthMm - L - (b.lengthMm - L) || a.idx - b.idx);
      const short = shortMode === 'free' ? [] : cands.filter((p) => p.lengthMm < L).sort((a, b) => L - a.lengthMm - (L - b.lengthMm) || a.idx - b.idx);
      const takes: PieceTake[] = [];
      for (const p of [...long, ...short]) {
        if (need <= 0) break;
        const n = Math.min(need, p.left);
        if (n <= 0) continue;
        p.left -= n;
        need -= n;
        const take: PieceTake = { pieceIdx: p.idx, oldMark: p.oldMark, pcs: n, pieceLengthMm: p.lengthMm, trimMm: Math.max(0, p.lengthMm - L), shortMm: Math.max(0, L - p.lengthMm), rows: p.rows, note: p.note ?? null };
        takes.push(take);
        if (take.shortMm > 0) flags.push({ group: g.key, mark: t.mark, flag: `${t.poNumber} ${t.mark}: ${n} pc(s) ex ${p.oldMark} ${p.lengthMm} mm is ${take.shortMm} mm SHORTER than the BOM ${L} mm – QC to check vs the drawing before use${p.note ? ` (${p.note})` : ''}` });
      }
      const assigned = takes.reduce((a, x) => a + x.pcs, 0);
      if (assigned) allocs.push({ groupKey: g.key, orderId: t.orderId, poNumber: t.poNumber, bomPieceId: t.bomPieceId, newMark: t.mark, bomLengthMm: L, pcs: assigned, takes });
      balance.push({ ...base, assigned, openAfter: openBefore - assigned, why: !openBefore ? 'no open qty (all cut / allocated) – nothing assigned' : assigned < openBefore ? `${openBefore - assigned} pcs still to make` : 'open qty covered' });
    }
    for (const p of avail) {
      const assigned = p.pcs - p.left;
      const why = !p.left ? 'all assigned' : shortMode === 'free' && ts.length && p.lengthMm < Math.min(...ts.map((t) => t.bomLengthMm)) ? 'kept free – shorter than the BOM length (short=free)' : ts.length ? 'not needed (open qty covered) – free galvanised offcut' : 'no receiving BOM line – free galvanised offcut';
      left.push({ groupKey: g.key, pieceIdx: p.idx, oldMark: p.oldMark, pieceLengthMm: p.lengthMm, pcs: p.pcs, assigned, free: p.left, why });
    }
  }
  return { allocs, balance, left, flags };
}

// ------------------------------------------------------------------ cutting jobs / cards after approval

export interface PlannedLine {
  id: number;
  /** Job / card no. for the report. */
  ref: string;
  planned: number;
  /** Pieces already cut / entered on the line – never gone below. */
  floor: number;
  /** Named by Puja (reduced first). */
  preferred?: boolean;
}

/** Planned quantities reduced by `pcs` in total: Puja's named lines first, then in the order given; never below the floor. */
export function reducePlanned(lines: PlannedLine[], pcs: number): { changes: { id: number; ref: string; oldPlanned: number; newPlanned: number; floor: number }[]; left: number } {
  let left = Math.max(0, Math.floor(pcs));
  const order = [...lines.filter((l) => l.preferred), ...lines.filter((l) => !l.preferred)];
  const changes: { id: number; ref: string; oldPlanned: number; newPlanned: number; floor: number }[] = [];
  for (const l of order) {
    if (left <= 0) break;
    const room = Math.max(0, l.planned - Math.max(0, l.floor));
    const n = Math.min(room, left);
    if (n <= 0) continue;
    left -= n;
    changes.push({ id: l.id, ref: l.ref, oldPlanned: l.planned, newPlanned: l.planned - n, floor: l.floor });
  }
  return { changes, left };
}

/** Pieces already taken off for request #req by earlier runs, read from the "[ABS_PARTS_REUSE_0912 #req −n]" notes. */
export function reducedBefore(notes: (string | null | undefined)[], req: number): number {
  const re = new RegExp(`\\[${ABS_JOB_TAG} #${req} [−-](\\d+)\\]`, 'g');
  let n = 0;
  for (const t of notes) for (const m of String(t ?? '').matchAll(re)) n += Number(m[1]) || 0;
  return n;
}
export const reduceNote = (req: number, n: number) => `[${ABS_JOB_TAG} #${req} −${n}] galvanised parts from store`;

// ------------------------------------------------------------------ old mark → new mark text

/** "ex 108-B2 x10" / "ex 42dp-4 x3, DTR-2A x6" (same old mark added up, order kept; plain ASCII – printed on PDFs). */
export function exMarkText(list: { oldMark: string; pcs: number }[]): string {
  const by = new Map<string, { oldMark: string; pcs: number }>();
  for (const x of list) {
    const k = markKey(x.oldMark);
    const cur = by.get(k) ?? { oldMark: x.oldMark.trim(), pcs: 0 };
    cur.pcs += Math.max(0, Number(x.pcs) || 0);
    by.set(k, cur);
  }
  const parts = [...by.values()].filter((x) => x.pcs > 0).map((x) => `${x.oldMark} x${x.pcs}`);
  return parts.length ? `ex ${parts.join(', ')}` : '';
}

/** "B2 (ex 108-B2 x10)"; no ex text = the mark. */
export const markWithEx = (mark: string, ex: string | null | undefined) => (ex ? `${mark} (${ex})` : mark);

/** The QC / rework steps of a reused galvanised piece (Puja 09-12-2026). */
export function reworkSteps(drawing: string | null): string[] {
  return [
    `QC check hole pattern vs the new order drawing${drawing ? ` ${drawing}` : ''}`,
    're-drill if modified',
    'zinc-rich touch-up (re-drilled holes, trimmed ends, damaged coating)',
    'marking by metal tag / paint (NO punching on the galvanised surface)',
  ];
}

/** Rework item text: what, from where, the steps, length notes. */
export function reworkDescription(a: Pick<ReuseAlloc, 'poNumber' | 'newMark' | 'bomLengthMm' | 'pcs' | 'takes'>, section: string, drawing: string | null, requestId: number | null): string {
  const ex = exMarkText(a.takes);
  const len = a.takes
    .filter((t) => t.trimMm || t.shortMm)
    .map((t) => `${t.oldMark} ${t.pieceLengthMm} mm: ${t.trimMm ? `trim ${t.trimMm} mm` : `${t.shortMm} mm SHORT – QC to check vs the drawing`}`)
    .join('; ');
  const steps = reworkSteps(drawing)
    .map((s, i) => `${i + 1}. ${s}`)
    .join(' → ');
  return `Galvanised parts from store reused (${ABS_APPROVED}): ${a.pcs} pcs ${markWithEx(a.newMark, ex)}, ${section} × ${a.bomLengthMm} mm, PO ${a.poNumber}. ${steps}.${len ? ` Length: ${len}.` : ''} Already galvanised – never sent for galvanising (hold point 4.1 cleared on Puja's instruction where the order has a QAP).${requestId ? ` Stock allocation request #${requestId}.` : ''} [${ABS_JOB_TAG}]`.slice(0, 1000);
}
