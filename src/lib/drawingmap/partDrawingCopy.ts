// PART_DRG_COPY_1012 (Puja 10-12-2026: "Copy from OZ26826-003, ensure it's the updated one.") – pure rules of the
// Maintenance job src/modules/maintenance/server/jobPartDrawingCopy.ts. Tests: tests/partDrawingCopy.test.ts.
//
// The part drawings of one order (from) are copied to another order of the same design (to), mark by mark:
//  - "the updated one" = ONLY the source mark's CURRENT part drawing (latest, not superseded) when its newest factory
//    validation is VALIDATED on that drawing (the production gate's own rule), no change request / client query is
//    open on it, and its validated data (section, cut length) agrees with the source's latest BOM line; anything else
//    is "source not final" and never copied;
//  - a target mark is copied only when the same mark is on the source's latest BOM with the same section key, the
//    same cut length (exact) and – when both lines carry one – the same drawing no.; a target mark with its own
//    current validated drawing is never overwritten;
//  - the copy is re-drawn for the target order (its PO / client / project in the title block, its own drawing no.),
//    never a PDF that names the source PO (modelNamesPo).
import { sectionKey } from '@/lib/bom/parse';
import { buildPartModels, type DrawingContext, type DrawingRef, type PartDrawingModel } from '@/lib/fabdrawing/partAssembly';
import { featureOperations, type DrawingData } from '@/lib/drawingValidation/data';
import { featureOps, type PartFeature } from '@/lib/drawingmap/partLayout';
import { nextRevisionLetter } from '@/lib/drawingValidation/gate';
import { poNoKey } from '@/lib/orders/poNumber';

export const PART_DRG_COPY_JOB = 'PART_DRG_COPY_1012';
export const COPY_DEFAULT_FROM = 'OZ26826-003';
export const COPY_DEFAULT_TO = 'PO AWAITED – ADV-33SETS';

const norm = (s: string | null | undefined) => String(s ?? '').trim().toUpperCase();

// ------------------------------------------------------------------ input

/** Box: from=<PO>; to=<PO> (any spelling – matched by poNoKey). Empty = OZ26826-003 → PO AWAITED – ADV-33SETS. */
export function parseCopyInput(input: Record<string, unknown> | null | undefined): { from: string; to: string } {
  const s = (v: unknown) => (v == null ? '' : String(v).trim());
  const from = s(input?.from ?? input?.From ?? input?.FROM) || COPY_DEFAULT_FROM;
  const to = s(input?.to ?? input?.To ?? input?.TO) || COPY_DEFAULT_TO;
  return { from, to };
}

// ------------------------------------------------------------------ BOM side of a mark

/** One mark of an order's latest BOM: every line of the mark folded (a mark with two lengths cannot be one drawing). */
export interface MarkSide {
  mark: string;
  section: string | null;
  /** Section key of the line (stored key, else keyed from the section text). */
  sectionKey: string | null;
  lengthMm: number | null;
  /** Drawing no. of the line (approved drawing / BOM Drawing column), null = none. */
  drawingNo: string | null;
  /** Distinct lengths / section keys over all lines of the mark. */
  lengths: number[];
  sectionKeys: string[];
}

export const secKey = (stored: string | null | undefined, section: string | null | undefined): string | null => sectionKey(stored || section || null) ?? null;
/** Drawing nos. compared without spaces / punctuation. */
export const drgKey = (s: string | null | undefined) => norm(s).replace(/[^A-Z0-9]/g, '');

export function markSide(mark: string, lines: { section: string | null; sectionKey: string | null; lengthMm: number | null; drawingNo: string | null }[]): MarkSide {
  const first = lines[0];
  const lengths = [...new Set(lines.map((l) => l.lengthMm).filter((x): x is number => x != null && x > 0))];
  const keys = [...new Set(lines.map((l) => secKey(l.sectionKey, l.section)).filter((x): x is string => !!x))];
  return {
    mark: norm(mark),
    section: first?.section ?? null,
    sectionKey: first ? secKey(first.sectionKey, first.section) : null,
    lengthMm: first?.lengthMm ?? null,
    drawingNo: lines.map((l) => l.drawingNo).find((d) => !!d && !!d.trim()) ?? null,
    lengths,
    sectionKeys: keys,
  };
}

// ------------------------------------------------------------------ source: final or not

export interface ValidationFact {
  drawingRef: string;
  status: string;
  by: string | null;
  at: string | null;
  data: DrawingData | null;
}

export interface SourceFacts {
  /** Current part drawing of the source mark (currentPartDrawings), null = none. */
  current: { ref: string; drawingNo: string; revision: string; createdAt: string | null } | null;
  /** Factory validations of the mark, NEWEST FIRST (not deleted), any drawing. */
  validations: ValidationFact[];
  /** Geometry of the current drawing's stored model (what the sheet shows), null = no stored model. */
  modelData: DrawingData | null;
  /** Change requests / client queries open on the source mark. */
  openRequests: number;
  /** The source mark on its latest BOM. */
  bom: { sectionKey: string | null; lengthMm: number | null };
  /** Date of the target order's latest BOM (YYYY-MM-DD…), for the "superseded after" note. */
  targetBomDate: string | null;
}

export interface SourceVerdict {
  final: boolean;
  /** Why not final (or "validated – <by> <date>"). */
  reason: string;
  /** Geometry to copy: the validated data, else the current sheet's stored model. */
  data: DrawingData | null;
  dataFrom: 'VALIDATION' | 'MODEL' | null;
  by: string | null;
  at: string | null;
}

const STATUS_TEXT: Record<string, string> = {
  PENDING: 'pending factory validation',
  CHANGE_REQUESTED: 'change requested (Route A)',
  CLARIFICATION_AWAITED: 'clarification awaited from the client',
  SUPERSEDED: 'validation superseded',
};

const day = (s: string | null | undefined) => (s ? String(s).slice(0, 10) : null);

/**
 * "The updated one": the source mark's current drawing, validated as the production gate reads it (the NEWEST
 * validation row of the mark is on the current drawing and VALIDATED), nothing open on it, and its validated length /
 * section = the source's latest BOM line (a drawing still at an older BOM revision – e.g. M1 1150 of Rev 1 – is not).
 */
export function sourceVerdict(f: SourceFacts): SourceVerdict {
  const no = (reason: string): SourceVerdict => ({ final: false, reason, data: null, dataFrom: null, by: null, at: null });
  const cur = f.current;
  if (!cur) return no('no part drawing on the source mark');
  const label = `${cur.drawingNo} rev ${cur.revision}`;
  if (f.openRequests > 0) return no(`${label}: change request / client query open on the source mark`);
  const last = f.validations[0] ?? null;
  const onCur = f.validations.find((v) => v.drawingRef === cur.ref) ?? null;
  if (!last || last.drawingRef !== cur.ref || last.status !== 'VALIDATED') {
    if (onCur && onCur.status !== 'VALIDATED') return no(`current drawing ${label} not validated (${STATUS_TEXT[onCur.status] ?? onCur.status.toLowerCase()})`);
    const older = f.validations.find((v) => v.status === 'VALIDATED' && v.drawingRef !== cur.ref);
    if (older) {
      const when = day(cur.createdAt);
      const after = when && f.targetBomDate && when > day(f.targetBomDate)! ? ` – after the target BOM date ${day(f.targetBomDate)}` : '';
      return no(`current drawing ${label} not validated: the validated drawing (${older.drawingRef}, by ${older.by ?? '?'}) was superseded${when ? ` on ${when}` : ''}${after}`);
    }
    return no(`current drawing ${label} not validated`);
  }
  const data = last.data ?? f.modelData;
  if (!data) return no(`${label} validated but holds no drawing data (uploaded sheet) – it cannot be re-drawn for the target`);
  if (data.lengthMm != null && f.bom.lengthMm != null && Number(data.lengthMm) !== Number(f.bom.lengthMm))
    return no(`${label}: validated cut length ${data.lengthMm} ≠ source BOM length ${f.bom.lengthMm} – drawing not updated to the latest BOM`);
  const dk = secKey(null, data.section);
  if (dk && f.bom.sectionKey && dk !== f.bom.sectionKey) return no(`${label}: validated section ${data.section} ≠ source BOM section ${f.bom.sectionKey} – drawing not updated to the latest BOM`);
  return { final: true, reason: `validated – ${last.by ?? '?'}${last.at ? ` ${day(last.at)}` : ''}`, data, dataFrom: last.data ? 'VALIDATION' : 'MODEL', by: last.by, at: last.at };
}

/**
 * Stored model of a generated part drawing page (drawing_files.meta: pageModels by page, or partModel for a one-part
 * file; a one-page map is page 0), as the drawing open route re-draws it. null = no stored model (uploaded sheet).
 */
export function storedPartModel(meta: unknown, page: number | null): PartDrawingModel | null {
  const m = meta as { pageModels?: unknown; partModel?: unknown } | null;
  const pms = Array.isArray(m?.pageModels) ? (m!.pageModels as unknown[]) : null;
  const idx = page ?? (pms?.length === 1 ? 0 : -1);
  const x = (pms && idx >= 0 ? pms[idx] : undefined) ?? m?.partModel ?? null;
  return x && typeof x === 'object' && (x as { kind?: unknown }).kind === 'PART' ? (structuredClone(x) as PartDrawingModel) : null;
}

/** Geometry the stored sheet shows (holes / bends undefined on older models = not captured). */
export function modelGeometry(m: PartDrawingModel | null): DrawingData | null {
  if (!m) return null;
  return { section: m.section ?? null, lengthMm: m.lengthMm ?? null, holes: m.holes ?? null, bends: m.bends ?? null };
}

// ------------------------------------------------------------------ target mark: copy or not

export type CopyAction = 'COPY' | 'OWN_VALIDATED' | 'NOT_COPIED' | 'SOURCE_NOT_FINAL' | 'NO_SOURCE';

export interface TargetDrawingFact {
  ref: string;
  drawingNo: string;
  revision: string;
  /** Newest validation of the mark is on this drawing and VALIDATED. */
  validated: boolean;
  /** Not the target's own drawing: a sheet linked from another order, or a stored title block naming another PO. */
  foreignPo: string | null;
  /** A combined / multi-mark drawing (rule 216): a reference only, never the mark's own drawing – a copy may replace it. */
  combined?: boolean;
}

export interface MatchFacts {
  target: MarkSide;
  source: MarkSide | null;
  verdict: SourceVerdict | null;
  targetCurrent: TargetDrawingFact | null;
  targetOpenRequests: number;
  /** Assembly-drawing gate of the target line (partDrawingGate), null = free. */
  gate: string | null;
}

export function matchMark(f: MatchFacts): { action: CopyAction; reason: string } {
  const t = f.target;
  const tc = f.targetCurrent;
  // Rule 216: a combined drawing (validated or not) is never the mark's own drawing – it is not protected here.
  if (tc && tc.validated && !tc.foreignPo && !tc.combined) return { action: 'OWN_VALIDATED', reason: `own validated drawing ${tc.drawingNo} rev ${tc.revision} – never overwritten` };
  const s = f.source;
  if (!s) return { action: 'NO_SOURCE', reason: 'no source – generate / capture holes' };
  if (f.targetOpenRequests > 0) return { action: 'NOT_COPIED', reason: 'change request / client query open on the target mark – resolve it first' };
  if (t.lengths.length > 1 || s.lengths.length > 1) return { action: 'NOT_COPIED', reason: `mark has several cut lengths (source ${s.lengths.join(' / ') || '–'}, target ${t.lengths.join(' / ') || '–'}) – one drawing cannot cover them` };
  if (t.sectionKeys.length > 1 || s.sectionKeys.length > 1) return { action: 'NOT_COPIED', reason: `mark has several sections (source ${s.sectionKeys.join(' / ')}, target ${t.sectionKeys.join(' / ')})` };
  if (!s.sectionKey || !t.sectionKey || s.sectionKey !== t.sectionKey) return { action: 'NOT_COPIED', reason: `section differs: source ${s.sectionKey ?? '–'} / target ${t.sectionKey ?? '–'}` };
  if (s.lengthMm == null || t.lengthMm == null || Number(s.lengthMm) !== Number(t.lengthMm)) return { action: 'NOT_COPIED', reason: `length differs: source ${s.lengthMm ?? '–'} / target ${t.lengthMm ?? '–'}` };
  if (s.drawingNo && t.drawingNo && drgKey(s.drawingNo) !== drgKey(t.drawingNo)) return { action: 'NOT_COPIED', reason: `drawing no. differs: source ${s.drawingNo} / target ${t.drawingNo}` };
  if (!f.verdict?.final) return { action: 'SOURCE_NOT_FINAL', reason: f.verdict?.reason ?? 'source drawing not checked' };
  if (f.gate) return { action: 'NOT_COPIED', reason: f.gate };
  const sup = tc?.combined
    ? `; the combined drawing ${tc.drawingNo} rev ${tc.revision} stays as the reference${tc.validated ? ' (validated – history kept)' : ''}`
    : tc ? (tc.foreignPo ? `; replaces ${tc.drawingNo} rev ${tc.revision} (sheet of PO ${tc.foreignPo}${tc.validated ? ', validated' : ''} – kept, superseded)` : `; supersedes the draft ${tc.drawingNo} rev ${tc.revision} (kept, superseded)`) : '';
  return { action: 'COPY', reason: `same mark, section ${t.sectionKey}, length ${t.lengthMm}${s.drawingNo || t.drawingNo ? `, drawing ${s.drawingNo ?? t.drawingNo}` : ''}${sup}` };
}

// ------------------------------------------------------------------ the copy

export interface CopyLine {
  mark: string;
  member: string | null;
  item: string | null;
  section: string;
  lengthMm: number | null;
  qtyPerSet: number;
  sets: number;
  totalQty: number;
  unitWtKg: number | null;
  rowNo: number | null;
}

/**
 * The target's part drawing model: built for the TARGET BOM line and title block (ctx = target order) with the
 * source's validated geometry (section, length, holes, bends) and its slots / notches / welds. Items "to confirm"
 * about holes / bends drop when the copied data has them (as the generator does).
 */
export function copyPartModel(i: { line: CopyLine; data: DrawingData; features: PartFeature[]; ctx: DrawingContext; ref: DrawingRef; parentNo: string | null; needsForming?: boolean | null; sourceToConfirm?: string[] | null }): PartDrawingModel {
  const l = i.line;
  const [model] = buildPartModels(
    {
      template: 'AI_TAKEOFF',
      sets: i.line.sets || 1,
      wtPerSetKg: 0,
      totalWtKg: 0,
      openPoints: [],
      lines: [
        {
          mark: l.mark,
          member: l.member ?? l.mark,
          item: l.item ?? '',
          section: i.data.section ?? l.section,
          kgPerM: null,
          lengthMm: i.data.lengthMm ?? l.lengthMm,
          qtyPerSet: l.qtyPerSet,
          unitWtKg: l.unitWtKg,
          wtPerSetKg: null,
          totalQty: l.totalQty,
          totalWtKg: null,
          category: 'STRUCTURE',
          group: l.item ?? '',
          basis: `${l.rowNo != null ? `Order BOM line ${l.rowNo}` : 'Order BOM'}${i.parentNo ? ` · approved drawing ${i.parentNo}` : ''}`,
          confidence: 1,
          flags: (i.sourceToConfirm ?? []).filter(Boolean),
        },
      ],
    },
    '',
    () => i.ref,
    i.ctx,
  );
  model.assemblyDrawingNo = 'none (order BOM, no item drawing yet)';
  model.bom = { section: l.section || null, lengthMm: l.lengthMm };
  model.holes = i.data.holes;
  model.bends = i.data.bends;
  model.features = i.features;
  if (i.features.length) model.operations = [...model.operations, ...featureOps(i.features)];
  model.operations = [...model.operations, ...featureOperations(i.data)];
  model.toConfirm = [...new Set(model.toConfirm)].filter((t) => !(i.data.holes && /hole/i.test(t)) && !(i.data.bends && /bend/i.test(t)));
  if (i.needsForming != null) model.needsForming = i.needsForming;
  return model;
}

/**
 * Title-block PO check: every text of the model that names `po` (PO key, label / spacing ignored). [] = clean. The
 * copy is filed only when it names the source PO nowhere and its title block carries the target PO.
 */
export function modelNamesPo(model: unknown, po: string): string[] {
  const k = poNoKey(po);
  if (!k) return [];
  const hits: string[] = [];
  const walk = (v: unknown, path: string) => {
    if (typeof v === 'string') {
      if (v.toUpperCase().replace(/[^A-Z0-9]/g, '').includes(k)) hits.push(path);
    } else if (Array.isArray(v)) v.forEach((x, n) => walk(x, `${path}[${n}]`));
    else if (v && typeof v === 'object') for (const [kk, x] of Object.entries(v)) walk(x, path ? `${path}.${kk}` : kk);
  };
  walk(model, '');
  return hits;
}

export function titleBlockCheck(model: PartDrawingModel, targetPo: string, sourcePo: string): { ok: boolean; problem: string | null } {
  if (poNoKey(model.ctx.poNumber) !== poNoKey(targetPo)) return { ok: false, problem: `title block PO is ${model.ctx.poNumber}, not ${targetPo}` };
  // The source PO may be a part of the target's (never in practice) – then only the title block is checked.
  if (poNoKey(targetPo).includes(poNoKey(sourcePo))) return { ok: true, problem: null };
  const hits = modelNamesPo(model, sourcePo);
  return hits.length ? { ok: false, problem: `the sheet still names ${sourcePo} (${hits.slice(0, 4).join(', ')})` } : { ok: true, problem: null };
}

/** Revision of the copy's drawing no. on the target: 0 when new, else after the highest (number + 1 / next letter). */
export function nextCopyRevision(existing: string[]): string {
  const revs = existing.map((r) => String(r ?? '').trim().toUpperCase()).filter(Boolean);
  if (!revs.length) return '0';
  const letters = revs.filter((r) => /^[A-Z]+$/.test(r)).sort((a, b) => a.length - b.length || a.localeCompare(b));
  if (letters.length) return nextRevisionLetter(letters[letters.length - 1]);
  const nums = revs.map(Number).filter((n) => Number.isFinite(n));
  return nums.length ? String(Math.max(...nums) + 1) : nextRevisionLetter(null);
}

/** Drawing no. of the copy: the target order's own part drawing no. of the mark. */
export const copyDrawingNo = (docketNo: string | null, orderId: number, mark: string) => `CB/${docketNo ?? `ORD-${orderId}`}/PD/P-${norm(mark).replace(/\s+/g, '')}`;

/** Validation text of the copy (clearly a copy, naming what it was validated as on the source). */
export function copyRemark(i: { sourcePo: string; drawingNo: string; revision: string; by: string | null; at: string | null }): string {
  return `Validated via ${i.sourcePo} ${i.drawingNo} rev ${i.revision} (copy) – by ${i.by ?? '?'}${i.at ? ` ${day(i.at)}` : ''}. Copied by ${PART_DRG_COPY_JOB} (Puja 10-12-2026) – Satya to confirm the copy.`;
}

/** Line added to Satya's "Validate part drawings of <PO>" task. */
export function confirmCopiesText(i: { sourcePo: string; marks: string[] }): string {
  const m = i.marks;
  return `Confirm copies (${PART_DRG_COPY_JOB}, Puja 10-12-2026): ${m.length} part drawing(s) copied from ${i.sourcePo} where they were validated – ${m.slice(0, 40).join(', ')}${m.length > 40 ? ` … (+${m.length - 40})` : ''}. Check each copy against the approved sheet (Factory › Section release › Part drawings).`;
}

/** A target drawing file is marked SUPERSEDED only when every mark on it got a copy (a batch sheet stays for the others). */
export function fileFullyReplaced(fileMarks: string[], copied: Set<string>): boolean {
  const ms = [...new Set(fileMarks.map(norm).filter(Boolean))];
  return ms.length > 0 && ms.every((m) => copied.has(m));
}
