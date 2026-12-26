/**
 * Item mapping (MD review 28-11-2026, Puja's mail "M14 – Points from review with MD", messages 1, 2 and 9).
 *
 * One row per BOM line / mark:  PO item -> BOM line -> approved (party) drawing -> production (part)
 * drawing -> indent line / job card, with the mismatch and "Drawing mapping missing" flags that gate
 * the indent, and the drawing stage per item. Pure: the server loads the rows, this decides.
 */
import { isCombinedFor, sheetFileFacts } from './sheetKind';

export const norm = (s: string | null | undefined) => String(s ?? '').trim().toUpperCase();
/** Drawing numbers compared without spaces / punctuation ("EPC-PD-2023-HT-015" = "EPC PD 2023 HT 015"). */
export const drawingKey = (s: string | null | undefined) => norm(s).replace(/[^A-Z0-9]/g, '');
/**
 * Mark text compared the way it is printed (backlog 1.6, Puja 09-12-2026): no spaces / punctuation, leading zeros of a
 * number dropped – "R01" = "R1" = "R-1", "A 01" = "A1". Used only when the exact mark is not found (one match only).
 */
export const markKey = (s: string | null | undefined) => drawingKey(s).replace(/\d+/g, (d) => String(Number(d)));

export interface MapPiece {
  id: number;
  rowNo: number;
  markNo: string | null;
  description: string | null;
  section: string | null;
  sectionKey: string | null;
  lengthMm: number | null;
  qtyPerSet: number | null;
  sets: number | null;
  totalQty: number | null;
  totalWtKg: number | null;
  /** Item (PO / docket item or structure) the line belongs to. */
  itemKey: string;
  itemLabel: string;
  /** Approved drawing no. this line comes from (item BOM / structure / mark prefix), if known. */
  drawingNo: string | null;
  /** The mark as shown on the drawing (without item / structure prefix). */
  drawingMark: string;
  /** Item BOM (quotation) the line was copied from, for the generated production drawings. */
  itemBomId: number | null;
  /** Bought-out / junction box / fastener line (src/lib/drawingmap/notMapped.ts isBoughtOutPiece): no drawing needed. */
  boughtOut?: boolean;
}

export interface LibLine {
  markNo: string | null;
  sectionKey: string | null;
  section: string | null;
  lengthMm: number | null;
  qtyPerSet: number | null;
}
export interface LibDrawing {
  id: number;
  drawingNo: string;
  revision: string;
  status: string;
  lines: LibLine[];
  /** Approved via (item) (Puja 08-12-2026): the item drawing whose sheet is this drawing's approval. */
  approvedVia?: string | null;
  /** Utility / client of the approval (SBPDCL, UPCL …): "own SBPDCL sheet awaited" (backlog 1.5). */
  utility?: string | null;
}
export interface DrawingFileRef {
  id: number;
  kind: 'APPROVED' | 'PRODUCTION' | 'GTP';
  orderId: number | null;
  drawingNo: string;
  basisDrawingNo: string | null;
  revision: string;
  sheet: string | null;
  /** Upper-case marks on the file; empty = whole drawing (item / assembly drawing). */
  marks: string[];
  status: string;
  fileName: string;
  createdAt: string;
  /** Page map (meta.pageMarks, upper case): page n = mark n; null / undefined = none. */
  pageMarks?: string[] | null;
  /** One part on the file (part code drawing, meta.partModel). */
  onePart?: boolean;
  source?: string | null;
}
export interface FabSetRef {
  id: number;
  itemBomId: number | null;
  drawingNo: string;
  rev: number;
  status: string;
  hasPdf: boolean;
  marks: string[];
  /** Cutting list rows stored with the revision (sets made after 30-11-2026). */
  cutting: { markNo: string; sectionKey: string | null; section: string | null; lengthMm: number | null; qtyPerSet: number | null }[] | null;
  createdAt: string;
}
export interface FeatureCount {
  holes: number;
  slots: number;
  notches: number;
  bends: number;
  welds: number;
}
export interface IndentRef {
  id: number;
  indentNo: string;
  status: string;
  createdAt: string;
  patterns: { sectionKey: string; barLengthMm: number; lineType: string; count: number; cuts: { markNo: string; lengthMm: number }[] }[];
}
export interface JobRef {
  jobNo: string;
  markNo: string;
  barLengthMm: number | null;
  sourceType: string;
  piecesPlanned: number;
}
export interface ValidationRef {
  status: 'ACCEPTED' | 'CORRECTION';
  lengthMm: number | null;
  totalQty: number | null;
  sectionKey: string | null;
  drawingRefs: string | null;
  remark: string | null;
  byName: string | null;
  at: string;
}

export interface MappingInput {
  orderId: number;
  pieces: MapPiece[];
  library: LibDrawing[];
  files: DrawingFileRef[];
  fabSets: FabSetRef[];
  /** `${drawingId}|${MARK}` or `bom:${itemBomId}|${MARK}` -> counts. */
  features: Map<string, FeatureCount>;
  indent: IndentRef | null;
  jobs: JobRef[];
  validations: Map<number, ValidationRef>;
  /** Approved section substitutions (fromKey -> toKey). */
  substitutions: { fromKey: string; toKey: string }[];
}

export type FlagCode =
  | 'MAPPING_MISSING'
  | 'SECTION_MISMATCH'
  | 'LENGTH_MISMATCH'
  | 'QTY_MISMATCH'
  | 'FILE_MISSING'
  | 'ORDER_LEVEL'
  | 'OWN_SHEET_AWAITED'
  | 'REVISED';
export interface MapFlag {
  code: FlagCode;
  text: string;
  /** Blocks the indent issue (Admin override with remark only). */
  blocking: boolean;
}

export interface ApprovedSide {
  drawingId: number;
  drawingNo: string;
  revision: string;
  mark: string;
  section: string | null;
  sectionKey: string | null;
  lengthMm: number | null;
  qtyPerSet: number | null;
  /** Latest file of the drawing (sheet showing the mark first). */
  file: { id: number; revision: string; sheet: string | null; fileName: string } | null;
  /** The file is the sheet of the item drawing the drawing is approved via (own sheet still awaited). */
  via?: string | null;
  /** Utility / client of the approval (library row). */
  utility?: string | null;
}
export interface ProductionSide {
  source: 'GENERATED' | 'UPLOADED';
  drawingNo: string;
  rev: string;
  status: string;
  sheet: string | null;
  /** Link target: fab set id (GENERATED) or drawing file id (UPLOADED). */
  setId: number | null;
  fileId: number | null;
  hasFile: boolean;
  sectionKey: string | null;
  section: string | null;
  lengthMm: number | null;
  qtyPerSet: number | null;
  features: FeatureCount | null;
  /** Rule 216: only a combined / multi-mark drawing lists the mark – a reference, not its part drawing (per-mark sheet to make). */
  combined?: boolean;
  /** The combined drawing that also lists the mark, beside its own sheet ("Reference: combined drawing <no.>"). */
  reference?: { fileId: number; drawingNo: string; rev: string } | null;
}
export interface IndentSide {
  lineType: string;
  barLengthMm: number;
  piecesPerBar: number;
  bars: number;
  pieces: number;
}

export type ValidationState = 'PENDING' | 'ACCEPTED' | 'CORRECTED' | 'RECHECK';

export interface MappingRow {
  pieceId: number;
  rowNo: number;
  itemKey: string;
  itemLabel: string;
  itemBomId: number | null;
  markNo: string;
  description: string | null;
  section: string | null;
  sectionKey: string | null;
  lengthMm: number | null;
  qtyPerSet: number | null;
  sets: number | null;
  totalQty: number | null;
  totalWtKg: number | null;
  approved: ApprovedSide | null;
  /** Approved drawing no. known for the line even when it is not in the library. */
  approvedNo: string | null;
  /** Why no approved drawing is linked (null = linked): no drawing no. / not in the library / mark not on the drawing. */
  approvedMiss?: import('./notMapped').ApprovedMiss | null;
  /** Bought-out line: no drawing needed (backlog 1.6). */
  boughtOut?: boolean;
  /** The mark as on the drawing (without the drawing-no. prefix). */
  drawingMark?: string;
  production: ProductionSide | null;
  indent: IndentSide[];
  jobs: { jobNo: string; barLengthMm: number | null; sourceType: string; pieces: number }[];
  flags: MapFlag[];
  blocking: boolean;
  validation: ValidationRef | null;
  validationState: ValidationState;
  /** "<approved no> r<rev> | <production no> r<rev>": what a validation is valid against. */
  drawingRefs: string;  /** Common part code of the mark (item 24), set by the loader: "P-0231" or "P-0231 (suggested)". */
  partCode?: string | null;
}

export const STAGES = ['Approved drawing linked', 'Item drawing generated', 'Part drawings generated', 'Validated by factory'] as const;

export interface ItemStage {
  itemKey: string;
  itemLabel: string;
  lines: number;
  approvedLinked: number;
  partDrawings: number;
  validated: number;
  itemDrawing: boolean;
  flagged: number;
  /** Number of stages reached in order (0-4). */
  stage: number;
}

export interface MappingResult {
  rows: MappingRow[];
  items: ItemStage[];
  totals: { lines: number; blocking: number; missing: number; mismatched: number; validated: number; pending: number };
}

const revNum = (r: string) => {
  const n = Number(r);
  return Number.isFinite(n) ? n : r.toUpperCase().charCodeAt(0) - 64 + 1000;
};
/** Newer revision first. */
export const cmpRev = (a: string, b: string) => revNum(b) - revNum(a);

/** Latest CURRENT file of each drawing no. + sheet; the rest are history (superseded). */
export function latestFiles(files: DrawingFileRef[]): DrawingFileRef[] {
  const best = new Map<string, DrawingFileRef>();
  for (const f of files) {
    if (f.status !== 'CURRENT') continue;
    const k = `${f.kind}|${drawingKey(f.drawingNo)}|${norm(f.sheet)}|${f.orderId ?? ''}`;
    const cur = best.get(k);
    if (!cur || cmpRev(f.revision, cur.revision) < 0 || (f.revision === cur.revision && f.createdAt > cur.createdAt)) best.set(k, f);
  }
  return [...best.values()];
}

function sameSection(a: string | null, b: string | null, subs: { fromKey: string; toKey: string }[]) {
  if (!a || !b) return true;
  if (a === b) return true;
  return subs.some((s) => (s.fromKey === a && s.toKey === b) || (s.fromKey === b && s.toKey === a));
}

/** Pick the drawing line of a mark: the one with the same length, else the same section, else the first. */
function pickLine<T extends { lengthMm: number | null; sectionKey: string | null }>(lines: T[], p: { lengthMm: number | null; sectionKey: string | null }): T | null {
  if (lines.length === 0) return null;
  return lines.find((l) => l.lengthMm === p.lengthMm && l.sectionKey === p.sectionKey) ?? lines.find((l) => l.lengthMm === p.lengthMm) ?? lines.find((l) => l.sectionKey === p.sectionKey) ?? lines[0];
}

function compare(side: 'approved' | 'production', label: string, bom: MapPiece, other: { sectionKey: string | null; section: string | null; lengthMm: number | null; qtyPerSet: number | null }, subs: MappingInput['substitutions']): MapFlag[] {
  const out: MapFlag[] = [];
  if (!sameSection(bom.sectionKey, other.sectionKey, subs)) out.push({ code: 'SECTION_MISMATCH', blocking: true, text: `Section: BOM ${bom.section ?? bom.sectionKey}, ${label} ${other.section ?? other.sectionKey}` });
  if (bom.lengthMm !== null && other.lengthMm !== null && bom.lengthMm !== other.lengthMm) out.push({ code: 'LENGTH_MISMATCH', blocking: true, text: `Length: BOM ${bom.lengthMm} mm, ${label} ${other.lengthMm} mm` });
  if (bom.qtyPerSet !== null && other.qtyPerSet !== null && Math.abs(bom.qtyPerSet - other.qtyPerSet) > 1e-6) out.push({ code: 'QTY_MISMATCH', blocking: true, text: `Qty / set: BOM ${bom.qtyPerSet}, ${label} ${other.qtyPerSet}` });
  void side;
  return out;
}

/** The validation of a line stands while the line and the drawing revisions are as validated. */
export function validationState(v: ValidationRef | null, p: { lengthMm: number | null; totalQty: number | null; sectionKey: string | null }, drawingRefs: string): ValidationState {
  if (!v) return 'PENDING';
  const same = v.lengthMm === p.lengthMm && (v.totalQty ?? null) === (p.totalQty ?? null) && (v.sectionKey ?? null) === (p.sectionKey ?? null) && (v.drawingRefs ?? '') === drawingRefs;
  if (!same) return 'RECHECK';
  return v.status === 'CORRECTION' ? 'CORRECTED' : 'ACCEPTED';
}

export function buildMapping(input: MappingInput): MappingResult {
  const lib = new Map<string, LibDrawing>();
  // Latest APPROVED revision per drawing no. (superseded ones only when nothing else exists).
  for (const d of [...input.library].sort((a, b) => (a.status === 'APPROVED' ? 0 : 1) - (b.status === 'APPROVED' ? 0 : 1) || cmpRev(a.revision, b.revision))) {
    const k = drawingKey(d.drawingNo);
    if (!lib.has(k)) lib.set(k, d);
  }
  const current = latestFiles(input.files);
  const approvedFiles = current.filter((f) => f.kind === 'APPROVED' && (f.orderId === null || f.orderId === input.orderId));
  const prodFiles = current.filter((f) => f.kind === 'PRODUCTION' && (f.orderId === null || f.orderId === input.orderId));

  // Generated production drawings: latest non-superseded revision per drawing no., per item BOM.
  const fabByBom = new Map<number, FabSetRef[]>();
  const seenFab = new Set<string>();
  for (const s of [...input.fabSets].sort((a, b) => b.rev - a.rev)) {
    if (s.status === 'SUPERSEDED' || !s.itemBomId || seenFab.has(s.drawingNo)) continue;
    seenFab.add(s.drawingNo);
    fabByBom.set(s.itemBomId, [...(fabByBom.get(s.itemBomId) ?? []), s]);
  }

  // Indent: pieces of each mark per bar pattern.
  const indentBy = new Map<string, IndentSide[]>();
  for (const p of input.indent?.patterns ?? []) {
    const per = new Map<string, number>();
    for (const c of p.cuts) per.set(norm(c.markNo), (per.get(norm(c.markNo)) ?? 0) + 1);
    for (const [m, n] of per) {
      const list = indentBy.get(m) ?? [];
      const same = list.find((x) => x.barLengthMm === p.barLengthMm && x.lineType === p.lineType && x.piecesPerBar === n);
      if (same) {
        same.bars += p.count;
        same.pieces += n * p.count;
      } else list.push({ lineType: p.lineType, barLengthMm: p.barLengthMm, piecesPerBar: n, bars: p.count, pieces: n * p.count });
      indentBy.set(m, list);
    }
  }
  const jobsBy = new Map<string, MappingRow['jobs']>();
  for (const j of input.jobs) {
    const k = norm(j.markNo);
    jobsBy.set(k, [...(jobsBy.get(k) ?? []), { jobNo: j.jobNo, barLengthMm: j.barLengthMm, sourceType: j.sourceType, pieces: j.piecesPlanned }]);
  }

  // Drawing nos. that some line of the order names as its own: never lent to a line that names none (Puja 26-12-2026).
  const named = new Set(input.pieces.map((p) => drawingKey(p.drawingNo)).filter(Boolean));
  const rows: MappingRow[] = input.pieces.map((p) => {
    const mark = norm(p.markNo) || `ROW ${p.rowNo}`;
    const dmark = norm(p.drawingMark) || mark;
    const flags: MapFlag[] = [];

    // ---- approved drawing
    let approved: ApprovedSide | null = null;
    const d = p.drawingNo ? lib.get(drawingKey(p.drawingNo)) : undefined;
    if (d) {
      // Exact mark first; else the mark as printed (R01 = R1, A-1 = A1) when exactly one mark of the drawing matches it.
      const exact = d.lines.filter((l) => norm(l.markNo) === dmark);
      const printed = exact.length ? [] : d.lines.filter((l) => !!markKey(dmark) && markKey(l.markNo) === markKey(dmark));
      const line = pickLine(exact.length ? exact : new Set(printed.map((l) => norm(l.markNo))).size === 1 ? printed : [], p);
      if (line) {
        const files = approvedFiles
          .filter((f) => drawingKey(f.drawingNo) === drawingKey(d.drawingNo))
          .sort((a, b) => cmpRev(a.revision, b.revision) || (a.orderId ? 0 : 1) - (b.orderId ? 0 : 1));
        let file = files.find((f) => f.marks.includes(dmark)) ?? files.find((f) => f.marks.length === 0) ?? null;
        // Own sheet missing, drawing approved via an item (letter 2333 / 375): validate against the item sheet, and say
        // the own sheet is still awaited (Puja 09-12-2026) – same rule as the Approved Drawing Library.
        let via: string | null = null;
        if (!file && d.approvedVia) {
          const vf = approvedFiles
            .filter((f) => drawingKey(f.drawingNo) === drawingKey(d.approvedVia))
            .sort((a, b) => cmpRev(a.revision, b.revision) || (a.orderId ? 0 : 1) - (b.orderId ? 0 : 1))[0];
          if (vf) {
            file = vf;
            via = d.approvedVia;
          }
        }
        approved = {
          drawingId: d.id,
          drawingNo: d.drawingNo,
          revision: d.revision,
          mark: dmark,
          section: line.section,
          sectionKey: line.sectionKey,
          lengthMm: line.lengthMm,
          qtyPerSet: line.qtyPerSet,
          file: file ? { id: file.id, revision: file.revision, sheet: file.sheet, fileName: file.fileName } : null,
          via,
          utility: d.utility ?? null,
        };
        flags.push(...compare('approved', `drawing ${d.drawingNo}`, p, line, input.substitutions));
        if (!file) flags.push({ code: 'FILE_MISSING', blocking: false, text: `Approved drawing ${d.drawingNo} file not uploaded` });
        else if (via) flags.push({ code: 'OWN_SHEET_AWAITED', blocking: false, text: `Validated via item ${via} – own sheet ${d.drawingNo} awaited` });
        else if (cmpRev(file.revision, d.revision) < 0)
          flags.push({ code: 'REVISED', blocking: true, text: `Drawing ${d.drawingNo} revised to Rev ${file.revision} (library BOM is Rev ${d.revision}): re-check the BOM line` });
      }
    }

    // In the library without a line list yet (a row made from the client's sheet / letter, Puja 10-12-2026): the mark
    // is linked to the drawing and its sheet, not checked against it (same as an order-level approved drawing).
    if (!approved && d && d.lines.length === 0) {
      const file =
        approvedFiles
          .filter((f) => drawingKey(f.drawingNo) === drawingKey(d.drawingNo))
          .sort((a, b) => cmpRev(a.revision, b.revision) || (a.orderId ? 0 : 1) - (b.orderId ? 0 : 1))
          .find((f) => f.marks.length === 0 || f.marks.includes(dmark)) ?? null;
      approved = { drawingId: d.id, drawingNo: d.drawingNo, revision: d.revision, mark: dmark, section: null, sectionKey: null, lengthMm: null, qtyPerSet: null, file: file ? { id: file.id, revision: file.revision, sheet: file.sheet, fileName: file.fileName } : null };
      flags.push({ code: 'ORDER_LEVEL', blocking: false, text: `Approved drawing ${d.drawingNo} has no line list yet: mark ${dmark} not checked against it` });
      if (!file) flags.push({ code: 'FILE_MISSING', blocking: false, text: `Approved drawing ${d.drawingNo} file not uploaded` });
    }

    // Sheet / page -> mark (backlog 1.6, Puja 09-12-2026): the mark is not on the library line list, but an approved sheet
    // of the drawing lists it (marks / page map of the file) – linked to that sheet, not checked against the line list.
    if (!approved && d && d.lines.length > 0) {
      const onSheet = (f: DrawingFileRef) => [...f.marks, ...(f.pageMarks ?? [])].some((m) => m === dmark || (!!markKey(dmark) && markKey(m) === markKey(dmark)));
      const file =
        approvedFiles
          .filter((f) => drawingKey(f.drawingNo) === drawingKey(d.drawingNo) && onSheet(f))
          .sort((a, b) => cmpRev(a.revision, b.revision) || (a.orderId ? 0 : 1) - (b.orderId ? 0 : 1))[0] ?? null;
      if (file) {
        approved = { drawingId: d.id, drawingNo: d.drawingNo, revision: d.revision, mark: dmark, section: null, sectionKey: null, lengthMm: null, qtyPerSet: null, file: { id: file.id, revision: file.revision, sheet: file.sheet, fileName: file.fileName }, utility: d.utility ?? null };
        flags.push({ code: 'ORDER_LEVEL', blocking: false, text: `Mark ${dmark} is on the approved sheet of ${d.drawingNo}${file.sheet ? ` (sheet ${file.sheet})` : ''}, not on its library line list: not checked against it` });
      }
    }

    // Not in the library, but the approved sheet of that very drawing no. is uploaded on this order (Bengal LT ABC clamps,
    // Puja 26-12-2026): that sheet is the approved drawing of the line, never another PO document in its place.
    if (!approved && !d && p.drawingNo) {
      const file =
        approvedFiles
          .filter((f) => f.orderId === input.orderId && drawingKey(f.drawingNo) === drawingKey(p.drawingNo))
          .sort((a, b) => cmpRev(a.revision, b.revision))
          .find((f) => f.marks.length === 0 || f.marks.includes(dmark)) ?? null;
      if (file) {
        approved = { drawingId: 0, drawingNo: file.drawingNo, revision: file.revision, mark: dmark, section: null, sectionKey: null, lengthMm: null, qtyPerSet: null, file: { id: file.id, revision: file.revision, sheet: file.sheet, fileName: file.fileName } };
        flags.push({ code: 'ORDER_LEVEL', blocking: false, text: `Approved drawing ${file.drawingNo} (${file.fileName}): mark ${dmark} not checked against a line list` });
      }
    }

    // Not in the library: the approved drawing that came with the PO (order level, no marks on file),
    // PDFs first. Linked, but the mark is not checked against it (30-11-2026).
    if (!approved && !d) {
      const orderLevel = approvedFiles
        .filter((f) => f.orderId === input.orderId && f.marks.length === 0 && !named.has(drawingKey(f.drawingNo)))
        .sort((a, b) => (/\.pdf$/i.test(a.fileName) ? 0 : 1) - (/\.pdf$/i.test(b.fileName) ? 0 : 1) || cmpRev(a.revision, b.revision));
      const file = orderLevel[0];
      if (file) {
        approved = { drawingId: 0, drawingNo: file.drawingNo, revision: file.revision, mark: dmark, section: null, sectionKey: null, lengthMm: null, qtyPerSet: null, file: { id: file.id, revision: file.revision, sheet: file.sheet, fileName: file.fileName } };
        flags.push({ code: 'ORDER_LEVEL', blocking: false, text: `Approved drawing from the PO documents (${file.fileName}): mark ${dmark} not checked against it` });
      }
    }

    // ---- production (part) drawing: generated from the item BOM, else an uploaded part drawing
    let production: ProductionSide | null = null;
    const fab = (p.itemBomId ? (fabByBom.get(p.itemBomId) ?? []) : []).find((s) => s.marks.includes(dmark));
    const featKey = p.itemBomId ? `bom:${p.itemBomId}|${dmark}` : '';
    const feats = input.features.get(featKey) ?? (approved ? input.features.get(`${approved.drawingId}|${dmark}`) : undefined) ?? null;
    if (fab) {
      const row = fab.cutting ? pickLine(fab.cutting.filter((c) => norm(c.markNo) === dmark), p) : null;
      production = {
        source: 'GENERATED',
        drawingNo: fab.drawingNo,
        rev: String(fab.rev),
        status: fab.status,
        sheet: null,
        setId: fab.id,
        fileId: null,
        hasFile: fab.hasPdf,
        sectionKey: row?.sectionKey ?? null,
        section: row?.section ?? null,
        lengthMm: row?.lengthMm ?? null,
        qtyPerSet: row?.qtyPerSet ?? null,
        features: feats,
      };
    } else {
      const basis = drawingKey(approved?.drawingNo ?? p.drawingNo);
      const cands = prodFiles.filter((x) => x.marks.some((m) => m === dmark || m === mark) && (!basis || drawingKey(x.basisDrawingNo) === basis || drawingKey(x.drawingNo) === basis || x.orderId === input.orderId));
      // Rule 216 (Puja 10-12-2026): the mark's own sheet (page / one part / one mark) wins; a combined / multi-mark drawing
      // is a reference only – kept as the production side only while no own sheet exists (flagged combined).
      const combinedFile = (x: DrawingFileRef) => isCombinedFor(sheetFileFacts({ marks: x.marks, meta: { pageMarks: x.pageMarks ?? undefined, partModel: x.onePart ? true : undefined }, source: x.source ?? null, drawingNo: x.drawingNo }), x.marks.includes(dmark) ? dmark : mark);
      // First match as before among the own sheets (BOM-line validations keep their drawing refs).
      const own = cands.find((x) => !combinedFile(x));
      const comb = cands.find((x) => combinedFile(x));
      const f = own ?? comb;
      if (f)
        production = {
          source: 'UPLOADED',
          drawingNo: f.drawingNo,
          rev: f.revision,
          status: f.status,
          sheet: f.sheet,
          setId: null,
          fileId: f.id,
          hasFile: true,
          sectionKey: null,
          section: null,
          lengthMm: null,
          qtyPerSet: null,
          features: feats,
          ...(own ? (comb ? { reference: { fileId: comb.id, drawingNo: comb.drawingNo, rev: comb.revision } } : {}) : { combined: true }),
        };
    }
    if (production && (production.lengthMm !== null || production.sectionKey !== null)) flags.push(...compare('production', `part drawing ${production.drawingNo}`, p, production, input.substitutions));

    if (!approved || !production) {
      const miss = [!approved ? 'approved drawing' : null, !production ? 'production drawing' : null].filter(Boolean).join(' and no ');
      flags.unshift({ code: 'MAPPING_MISSING', blocking: true, text: `Drawing mapping missing: no ${miss}${!approved && p.drawingNo && !d ? ` (${p.drawingNo} not in the library)` : !approved && d ? ` (mark ${dmark} not on ${d.drawingNo})` : ''}` });
    }

    const drawingRefs = [approved ? `${approved.drawingNo} r${approved.file?.revision ?? approved.revision}` : '-', production ? `${production.drawingNo} r${production.rev}` : '-'].join(' | ');
    const validation = input.validations.get(p.id) ?? null;
    return {
      pieceId: p.id,
      rowNo: p.rowNo,
      itemKey: p.itemKey,
      itemLabel: p.itemLabel,
      itemBomId: p.itemBomId,
      markNo: mark,
      description: p.description,
      section: p.section,
      sectionKey: p.sectionKey,
      lengthMm: p.lengthMm,
      qtyPerSet: p.qtyPerSet,
      sets: p.sets,
      totalQty: p.totalQty,
      totalWtKg: p.totalWtKg,
      approved,
      approvedNo: approved?.drawingNo ?? p.drawingNo,
      approvedMiss: approved ? null : !p.drawingNo ? 'NO_DRAWING_NO' : !d ? 'NOT_IN_LIBRARY' : 'MARK_NOT_ON_SHEET',
      boughtOut: !!p.boughtOut,
      drawingMark: dmark,
      production,
      indent: indentBy.get(mark) ?? [],
      jobs: jobsBy.get(mark) ?? [],
      flags,
      blocking: flags.some((f) => f.blocking),
      validation,
      validationState: validationState(validation, p, drawingRefs),
      drawingRefs,
    };
  });

  // ---- drawing stage per item
  const byItem = new Map<string, MappingRow[]>();
  for (const r of rows) byItem.set(r.itemKey, [...(byItem.get(r.itemKey) ?? []), r]);
  const items: ItemStage[] = [...byItem.entries()].map(([itemKey, list]) => {
    const pieceIds = new Set(list.map((r) => r.pieceId));
    const boms = new Set(input.pieces.filter((p) => pieceIds.has(p.id) && p.itemBomId).map((p) => p.itemBomId!));
    const nos = new Set(list.map((r) => drawingKey(r.approvedNo)).filter(Boolean));
    const itemDrawing =
      [...boms].some((b) => (fabByBom.get(b) ?? []).length > 0) || prodFiles.some((f) => f.marks.length === 0 && (nos.has(drawingKey(f.basisDrawingNo)) || nos.has(drawingKey(f.drawingNo))));
    const approvedLinked = list.filter((r) => r.approved?.file).length;
    // Rule 216: a combined drawing does not count as the mark's part drawing.
  const partDrawings = list.filter((r) => r.production && !r.production.combined).length;
    const validated = list.filter((r) => r.validationState === 'ACCEPTED' || r.validationState === 'CORRECTED').length;
    const reached = [approvedLinked === list.length, itemDrawing, partDrawings === list.length, validated === list.length];
    let stage = 0;
    while (stage < reached.length && reached[stage]) stage++;
    return { itemKey, itemLabel: list[0].itemLabel, lines: list.length, approvedLinked, partDrawings, validated, itemDrawing, flagged: list.filter((r) => r.blocking).length, stage };
  });

  const totals = {
    lines: rows.length,
    blocking: rows.filter((r) => r.blocking).length,
    missing: rows.filter((r) => r.flags.some((f) => f.code === 'MAPPING_MISSING')).length,
    mismatched: rows.filter((r) => r.flags.some((f) => f.code.endsWith('_MISMATCH'))).length,
    validated: rows.filter((r) => r.validationState === 'ACCEPTED' || r.validationState === 'CORRECTED').length,
    pending: rows.filter((r) => r.validationState === 'PENDING' || r.validationState === 'RECHECK').length,
  };
  return { rows, items, totals };
}

// ------------------------------------------------------------------ indent validation / gate

export type IndentValidation = 'VALIDATED' | 'UNVALIDATED' | 'REGENERATE' | 'NOT_REQUIRED';

/**
 * A draft indent is "Unvalidated" until production has confirmed every BOM line behind it (accepted,
 * or corrected with remark) and the confirmations still stand. A correction made after the draft
 * was generated means the draft is out of date: generate it again.
 */
export function indentValidation(
  indent: { status: string; createdAt: string },
  rows: Pick<MappingRow, 'validationState' | 'validation'>[],
): { state: IndentValidation; done: number; total: number } {
  const total = rows.length;
  const done = rows.filter((r) => r.validationState === 'ACCEPTED' || r.validationState === 'CORRECTED').length;
  if (indent.status !== 'DRAFT') return { state: 'NOT_REQUIRED', done, total };
  if (rows.some((r) => r.validationState === 'CORRECTED' && r.validation && r.validation.at > indent.createdAt)) return { state: 'REGENERATE', done, total };
  return { state: total > 0 && done === total ? 'VALIDATED' : 'UNVALIDATED', done, total };
}

/** Why the indent may not be issued (empty = may issue). `override` = Admin remark for the drawing gate. */
/** Rule 265: the drawing gate on the indent issue is off. */
export const DRAWING_GATE = { on: false };

export function issueBlockers(rows: MappingRow[], validation: { state: IndentValidation; done: number; total: number }, override: boolean): string[] {
  const out: string[] = [];
  // Rule 265 (Puja 18-12-2026: "कभी भी इंडेंट को होल्ड नहीं करना"): a drawing flag never holds the indent – the line is
  // listed on the issue (edit_logs) and the client is mailed for the drawing (drawing follow-ups). Kept for callers
  // that ask for the old gate explicitly (drawingGate: true).
  const blocked = DRAWING_GATE.on ? rows.filter((r) => r.blocking) : [];
  if (blocked.length && !override) {
    const missing = blocked.filter((r) => r.flags.some((f) => f.code === 'MAPPING_MISSING'));
    const other = blocked.length - missing.length;
    out.push(
      `${blocked.length} BOM line(s) flagged${missing.length ? ` – ${missing.length} "Drawing mapping missing"` : ''}${other ? ` – ${other} mismatch / revised` : ''} (e.g. ${blocked
        .slice(0, 5)
        .map((r) => r.markNo)
        .join(', ')}).`,
    );
  }
  if (validation.state === 'REGENERATE') out.push('Production corrected BOM lines after this draft was made: generate the indent again.');
  else if (validation.state === 'UNVALIDATED') out.push(`Unvalidated: production has confirmed ${validation.done} of ${validation.total} BOM lines.`);
  return out;
}

/**
 * Puja 25-12-2026: the RM indent is ISSUED only after the client's drawing approval (a draft may exist before). Blockers:
 * BOM lines with no approved drawing linked (MAPPING_MISSING with "approved drawing") or a revised drawing, and the
 * order's drawings / ADs sent to the client still awaiting approval (approval_register Sent / Rejected). `on` =
 * exec_settings INDENT_AFTER_DRAWING_APPROVAL; an Admin override remark issues anyway (logged by the caller).
 */
export function approvalBlockers(rows: MappingRow[], pendingDocs: string[], on: boolean, override: boolean): string[] {
  if (!on || override) return [];
  const out: string[] = [];
  const noApproved = rows.filter((r) => r.flags.some((f) => (f.code === 'MAPPING_MISSING' && /approved drawing/.test(f.text)) || f.code === 'REVISED'));
  if (noApproved.length)
    out.push(`Drawing approval awaited for ${noApproved.length} BOM line(s) (e.g. ${[...new Set(noApproved.map((r) => r.markNo))].slice(0, 5).join(', ')}) – the drawing set is with the client for approval; the indent is issued once it is approved.`);
  if (pendingDocs.length) out.push(`Drawings sent for approval, not approved yet: ${pendingDocs.slice(0, 5).join(', ')}${pendingDocs.length > 5 ? ` +${pendingDocs.length - 5}` : ''}.`);
  return out;
}

/** Drawing / AD rows of the approval register still waiting for the client (Sent / Rejected). */
export const APPROVAL_PENDING_STATUSES = ['Sent', 'Rejected'] as const;

// ------------------------------------------------------------------ file names

/**
 * Drawing no. / revision / sheet read from an uploaded file name, e.g.
 * "EPC-PD-2023-HT-015 Rev 1 Sh 2.pdf" -> HT-015, rev 1, sheet 2. `known` = drawing numbers of the
 * order / library; the longest one contained in the name wins.
 */
export function parseDrawingFileName(fileName: string, known: string[]): { drawingNo: string | null; revision: string | null; sheet: string | null } {
  const base = fileName.replace(/\.[a-z0-9]+$/i, '');
  const key = drawingKey(base);
  const hit = [...known].filter((k) => drawingKey(k).length >= 4 && key.includes(drawingKey(k))).sort((a, b) => drawingKey(b).length - drawingKey(a).length)[0] ?? null;
  const up = base.toUpperCase();
  const rev = up.match(/(?:^|[^A-Z])R(?:EV(?:ISION)?)?[\s._-]*([0-9]{1,2}|[A-Z])(?![A-Z0-9])/);
  const sheet = up.match(/(?:^|[^A-Z])(?:SH(?:EET|T)?)[\s._-]*([0-9]{1,3})(?![0-9])/);
  return { drawingNo: hit, revision: rev ? rev[1] : null, sheet: sheet ? String(Number(sheet[1])) : null };
}

/** Marks typed / read for a file: "R01, r02 ; C1" -> ["R01","R02","C1"]. */
export function parseMarks(v: unknown): string[] {
  return [...new Set(String(v ?? '').split(/[,;\n]+/).map((m) => norm(m)).filter(Boolean))];
}
