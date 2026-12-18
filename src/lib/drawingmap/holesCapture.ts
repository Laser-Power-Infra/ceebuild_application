// HOLES_CAPTURE_1012 (Puja 10-12-2026) – pure rules. The per-mark part drawings (rule 216) of LCC PO 42008150 and the
// copies OZ26826-003 → "PO AWAITED – ADV-33SETS" printed "Holes not captured – see approved drawing" for every mark:
// the validated data had no holes, and the feature capture of rule 214 (one cached AI read per approved sheet) only
// read sheets with an Approved Drawing Library row – LCC's client file "CIP Approved MSDSS Supporting Structures
// Drawings.pdf" is an order-level file "confirmed by validation" with no library row.
//  1. Capture: the order's approved files without a library row (confirmed by validation / linked to the marks) are
//     read too – one AI read per file hash (drawing_ai_extracts "sheetfeatfile1:<hash>", only marks not asked
//     before), never invented, unsure = to confirm, nothing overwritten. The features are kept on the client file
//     (drawing_files.meta.sheetFeatures, per mark, source DRAWING; drawing_features needs a library row / item BOM).
//  2. Re-make: a per-mark sheet whose data has no holes while the approved sheet (captured) shows holes / slots / bends
//     is re-made as a NEW revision with them (source "approved sheet (captured)"); it waits for Satya's validation (no
//     same-data carry-over – the holes are new), the old revision is superseded and kept.
// Server: src/modules/fabdrawings/server/sheetFeatures.ts (capture), src/modules/drawingmap/server/holesRemake.ts
// (re-make), Maintenance job src/modules/maintenance/server/jobHolesCapture1012.ts. Tests: tests/holesCapture.test.ts.
import { featureOperations, type Bend, type DrawingData, type Hole } from '@/lib/drawingValidation/data';
import type { FabFeature } from '@/lib/fabdrawing/geometry';
import type { SheetAnswer, SheetMarkAnswer, SheetPlanMark } from '@/lib/fabdrawing/sheetFeatures';
import type { DrawingRef, PartDrawingModel } from '@/lib/fabdrawing/partAssembly';
import { featureOps, type PartFeature } from './partLayout';

export const HOLES_CAPTURE_JOB = 'HOLES_CAPTURE_1012';
/** Source shown on the sheet for holes / features read from the client's approved sheet. */
export const CAPTURED_LABEL = 'approved sheet (captured)';
/** AI cache of one approved file (by its content hash): every mark asked so far and the answers. */
export const SHEET_FILE_FEAT_KEY = (fileHash: string) => `sheetfeatfile1:${fileHash}`;

const up = (s: string | null | undefined) => String(s ?? '').trim().toUpperCase();
const has = <T>(x: T[] | null | undefined): x is T[] => Array.isArray(x) && x.length > 0;

// ------------------------------------------------------------------ capture: cache + store on the client file

/** Cached reading of one file: the marks asked (upper case) and the answers. */
export interface FileFeatureCache {
  asked: string[];
  marks: SheetMarkAnswer[];
}

export function fileCacheOf(capture: unknown): FileFeatureCache {
  const c = (capture ?? null) as { asked?: unknown; marks?: unknown } | null;
  return { asked: Array.isArray(c?.asked) ? [...new Set((c!.asked as unknown[]).map((x) => up(String(x))).filter(Boolean))] : [], marks: Array.isArray(c?.marks) ? (c!.marks as SheetMarkAnswer[]).filter((m) => m && typeof m.markNo === 'string') : [] };
}

/** Marks still to ask the AI for this file (never a mark asked before – one read per file and mark). */
export function marksToAsk(cache: FileFeatureCache, todo: string[]): string[] {
  const asked = new Set(cache.asked);
  return [...new Set(todo.map(up).filter(Boolean))].filter((m) => !asked.has(m));
}

/** New answers added to the cache; an answer already cached for a mark is kept (never replaced). */
export function mergeFileCache(cache: FileFeatureCache, answer: SheetAnswer | null | undefined, asked: string[]): FileFeatureCache {
  const askedNow = new Set(asked.map(up));
  const seen = new Set(cache.marks.map((m) => up(m.markNo)));
  const add = (answer?.marks ?? []).filter((m) => m?.markNo && askedNow.has(up(m.markNo)) && !seen.has(up(m.markNo)));
  return { asked: [...new Set([...cache.asked, ...askedNow])], marks: [...cache.marks, ...add] };
}

/** Per mark on the client file (drawing_files.meta.sheetFeatures.marks). */
export interface SheetFeatureEntry {
  /** Features read from the sheet (source DRAWING); [] = the sheet shows none for the mark. */
  features: FabFeature[];
  /** Why nothing was saved / what the sheet does not show; null = features found. */
  missing: string | null;
  /** Read from a file still "to confirm" for the mark: every feature is to confirm. */
  unsure: boolean;
  at: string;
  by: string;
}

export interface SheetFeatureMeta {
  marks: Record<string, SheetFeatureEntry>;
}

export function sheetFeatureMetaOf(meta: unknown): SheetFeatureMeta {
  const s = (meta as { sheetFeatures?: { marks?: unknown } } | null)?.sheetFeatures;
  const marks = s && typeof s.marks === 'object' && s.marks ? (s.marks as Record<string, SheetFeatureEntry>) : {};
  return { marks: { ...marks } };
}

/** Marks (upper case, once) not captured yet – a mark with features already (any file, library row) is never read again. */
export function captureTodo(marks: string[], have: Iterable<string>): string[] {
  const h = new Set([...have].map(up));
  return [...new Set(marks.map(up).filter(Boolean))].filter((m) => !h.has(m));
}

export interface MetaMerge {
  meta: SheetFeatureMeta;
  /** Marks newly recorded. */
  added: string[];
  /** Marks already on the file – kept as they are (nothing overwritten). */
  kept: string[];
  /** Added marks with holes / slots / notches / bends / welds. */
  found: string[];
  /** Added marks where the sheet shows nothing (still none). */
  none: string[];
  /** Added marks with a feature to confirm (unsure value or a file still to confirm). */
  toConfirm: string[];
}

/**
 * The plan of one reading (sheetAnswerToFeatures) recorded on the file: a mark already recorded is never replaced;
 * every feature is source DRAWING; a file still to confirm for the mark makes every feature "to confirm".
 */
export function mergeSheetFeatureMeta(existing: SheetFeatureMeta, plan: SheetPlanMark[], stamp: { at: string; by: string; unsure: boolean }): MetaMerge {
  const out: MetaMerge = { meta: { marks: { ...existing.marks } }, added: [], kept: [], found: [], none: [], toConfirm: [] };
  for (const p of plan) {
    const mk = up(p.markNo);
    if (!mk) continue;
    if (out.meta.marks[mk]) {
      out.kept.push(mk);
      continue;
    }
    const features = p.features.map((f) => ({ ...f, markNo: mk, source: 'DRAWING' as const, toConfirm: !!f.toConfirm || stamp.unsure }));
    const missing = features.length ? null : (p.missing ?? (p.errors.length ? `not saved: ${p.errors.join('; ')}` : 'no feature dimensioned on the sheet')).slice(0, 200);
    out.meta.marks[mk] = { features, missing, unsure: stamp.unsure, at: stamp.at, by: stamp.by };
    out.added.push(mk);
    if (features.length) out.found.push(mk);
    else out.none.push(mk);
    if (features.some((f) => f.toConfirm)) out.toConfirm.push(mk);
  }
  return out;
}

/** Features captured per mark over the order's approved files (lowest file id first; a mark's first file with features wins). */
export function sheetFeaturesByMark(files: { id: number; meta: unknown }[]): Map<string, FabFeature[]> {
  const out = new Map<string, FabFeature[]>();
  for (const f of [...files].sort((a, b) => a.id - b.id))
    for (const [mk, e] of Object.entries(sheetFeatureMetaOf(f.meta).marks)) if (e?.features?.length && !out.has(up(mk))) out.set(up(mk), e.features);
  return out;
}

/** Marks recorded on any of the files (features or "still none"): not read again. */
export function recordedMarks(files: { meta: unknown }[]): Set<string> {
  const s = new Set<string>();
  for (const f of files) for (const mk of Object.keys(sheetFeatureMetaOf(f.meta).marks)) s.add(up(mk));
  return s;
}

/** A hole / bend without a position cannot be drawn (count only): it stays in the record, never on the sheet. */
export const drawable = (f: Pick<FabFeature, 'kind' | 'positionsMm'>) => !((f.kind === 'HOLE' || f.kind === 'BEND') && !(f.positionsMm ?? []).length);

/**
 * Feature merge on a mark: the file's features of a kind are used only when the mark has no feature row of that kind
 * (library row / item BOM, any source) – a typed or library value is never overwritten or doubled.
 */
export function fileFeaturesToAdd(own: { kind: string }[], file: FabFeature[]): FabFeature[] {
  const kinds = new Set(own.map((f) => f.kind));
  return file.filter((f) => !kinds.has(f.kind) && drawable(f));
}

/** Holes / bends / slots-notches-welds of captured features (positions from end A); none = null (not captured). */
export function capturedGeometry(fs: FabFeature[]): { holes: Hole[] | null; bends: Bend[] | null; features: PartFeature[] } {
  const holes = fs
    .filter((f) => f.kind === 'HOLE' && (f.diaMm ?? 0) > 0)
    .flatMap((f) => (f.positionsMm ?? []).map((p) => ({ diaMm: Number(f.diaMm), positionMm: p, gaugeMm: f.offsetMm ?? null, source: 'DRAWING', note: capturedNote(f.note, f.toConfirm) })));
  const bends = fs.filter((f) => f.kind === 'BEND').flatMap((f) => (f.positionsMm ?? []).map((p) => ({ positionMm: p, angleDeg: f.bendAngle ?? 90 })));
  const features: PartFeature[] = [];
  for (const f of fs) {
    if (f.kind !== 'SLOT' && f.kind !== 'NOTCH' && f.kind !== 'WELD') continue;
    const base = { kind: f.kind as PartFeature['kind'], gaugeMm: f.offsetMm ?? null, face: f.face ?? null, note: capturedNote(f.note, f.toConfirm), toConfirm: !!f.toConfirm, source: 'DRAWING' };
    const one = f.kind === 'WELD' ? { ...base, sizeMm: f.weldSize ?? null, lengthMm: f.weldLength ?? null, weldType: f.weldType ?? 'FILLET', weldPitchMm: f.weldPitch ?? null } : { ...base, sizeMm: f.diaMm ?? null, lengthMm: f.weldLength ?? null };
    const ps = f.positionsMm ?? [];
    if (ps.length) for (const p of ps) features.push({ ...one, positionMm: p });
    else features.push({ ...one, positionMm: null });
  }
  return { holes: holes.length ? holes : null, bends: bends.length ? bends : null, features };
}

/** Note of a captured value: "approved sheet (captured)" (the sheet prints it as the source), "– to confirm" when unsure. */
export function capturedNote(note: string | null | undefined, toConfirm?: boolean | null): string {
  const rest = String(note ?? '')
    .replace(/read from the approved sheet \(AI\) – check/gi, '')
    .replace(/approved sheet \(captured\)/gi, '')
    .replace(/^[\s·–-]+|[\s·–-]+$/g, '');
  return [CAPTURED_LABEL, rest, toConfirm ? 'to confirm' : ''].filter(Boolean).join(' · ').slice(0, 300);
}

// ------------------------------------------------------------------ re-make decision

/** The mark's data with the captured holes / bends where it has none (never over a value). */
export function withCapturedHoles(base: DrawingData, cap: { holes: Hole[] | null; bends: Bend[] | null } | null | undefined): { data: DrawingData; holes: boolean; bends: boolean } {
  const holes = !has(base.holes) && has(cap?.holes);
  const bends = !has(base.bends) && has(cap?.bends);
  return { data: { ...base, holes: holes ? cap!.holes : base.holes, bends: bends ? cap!.bends : base.bends }, holes, bends };
}

export interface HolesRemakeFacts {
  mark: string;
  /** The mark's current drawing when it is a generated sheet with a stored model; perMark = one mark on the file. */
  sheet: { ref: string; drawingNo: string; revision: string; perMark: boolean; data: DrawingData; features: number } | null;
  /** Newest validation of the mark on the current sheet (any status); null = none. */
  validation: { status: string; data: DrawingData | null } | null;
  /** Captured approved-sheet features of the mark (source DRAWING only); from = where they were read. */
  captured: { holes: Hole[] | null; bends: Bend[] | null; features: PartFeature[]; from: string } | null;
  openRequests: number;
  /**
   * Correction from the approved drawing (LANARSY_L50_HOLES_1812, Puja 18-12-2026): the captured holes / bends / slots
   * REPLACE the sheet's own (wrong or missing) ones – used only for values checked by hand against the approved sheet.
   */
  replace?: boolean;
}

export type HolesAction = 'REMAKE' | 'KEEP' | 'SKIP';

export interface HolesDecision {
  action: HolesAction;
  reason: string;
  /** REMAKE: the new revision's data (validated / sheet data + the captured holes / bends). */
  data: DrawingData | null;
  /** REMAKE: slots / notches / welds of the new revision (null = the sheet's own). */
  features: PartFeature[] | null;
  added: { holes: number; bends: number; features: number };
}

const NONE = { holes: 0, bends: 0, features: 0 };

/**
 * New revision or not. The sheet's data = the newest validation of the current sheet (validated data first), else
 * the stored sheet. No holes / bends there while the approved sheet (captured) has them → REMAKE (waits for
 * validation; the holes are new); slots / notches / welds only when the sheet has none. Never anything not captured.
 */
export function holesRemakeDecision(f: HolesRemakeFacts): HolesDecision {
  const out = (action: HolesAction, reason: string): HolesDecision => ({ action, reason, data: null, features: null, added: NONE });
  const s = f.sheet;
  if (!s) return out('SKIP', 'no per-mark sheet (combined drawing only, or an uploaded sheet) – PER_MARK_DRAWINGS_1012 makes it');
  // Rule 249 (Puja 13-12-2026): a page of a multi-mark batch is remade too – as the mark's own per-mark sheet (the batch
  // file stays for its other marks).
  if (f.openRequests > 0) return out('SKIP', 'change request / client query open on the mark – resolve it first');
  const base = f.validation?.data ?? s.data;
  const c = f.captured;
  if (!c || (!has(c.holes) && !has(c.bends) && !c.features.length)) return out('KEEP', has(base.holes) ? 'holes already on the sheet' : 'still none – no holes captured from the approved sheet (see approved drawing)');
  const m = f.replace ? { data: { ...base, holes: c.holes ?? [], bends: c.bends ?? base.bends }, holes: has(c.holes), bends: has(c.bends) } : withCapturedHoles(base, c);
  const feats = f.replace ? c.features.length > 0 : s.features === 0 && c.features.length > 0;
  if (!m.holes && !m.bends && !feats) return out('KEEP', has(base.holes) ? 'holes already on the sheet (validated / drawn) – nothing overwritten' : 'still none – the approved sheet (captured) shows no holes for this mark');
  const added = { holes: m.holes ? c.holes!.length : 0, bends: m.bends ? c.bends!.length : 0, features: feats ? c.features.length : 0 };
  const what = [added.holes ? `${added.holes} hole(s)` : '', added.bends ? `${added.bends} bend(s)` : '', added.features ? `${added.features} slot / notch / weld(s)` : ''].filter(Boolean).join(', ');
  return {
    action: 'REMAKE',
    reason: `holes captured – validate: ${what} from the ${c.from}; new revision of ${s.drawingNo} r${s.revision} waits for validation (no same-data carry-over)`,
    data: m.data,
    features: feats ? c.features : null,
    added,
  };
}

/**
 * The new revision's model: the stored sheet with the decided holes / bends / features, operations re-derived from
 * them, the "holes not captured" items dropped, the new ref / date and the source in the basis.
 */
export function remadeModel(stored: PartDrawingModel, i: { data: DrawingData; features: PartFeature[] | null; ref: DrawingRef; date: string; preparedBy: string; from: string }): PartDrawingModel {
  const m = structuredClone(stored);
  const oldGeom: DrawingData = { section: m.section ?? null, lengthMm: m.lengthMm ?? null, holes: m.holes ?? null, bends: m.bends ?? null };
  const drop = new Set([...featureOperations(oldGeom), ...featureOps(m.features ?? [])]);
  const feats = i.features ?? m.features ?? [];
  m.holes = i.data.holes;
  m.bends = i.data.bends;
  m.features = feats;
  m.operations = [...(m.operations ?? []).filter((o) => !drop.has(o)), ...featureOps(feats), ...featureOperations(i.data)];
  const unsure = (i.data.holes ?? []).some((h) => /to confirm/i.test(String(h.note ?? ''))) || feats.some((x) => x.toConfirm);
  m.toConfirm = [
    ...new Set([
      ...(m.toConfirm ?? []).filter((t) => !(has(i.data.holes) && /hole/i.test(t)) && !(has(i.data.bends) && /bend/i.test(t))),
      ...(unsure ? ['Some holes / features read from the approved sheet (captured) are marked to confirm – check them against the approved drawing'] : []),
    ]),
  ];
  m.ref = i.ref;
  m.ctx = { ...m.ctx, date: i.date, preparedBy: i.preparedBy };
  m.basis = `${String(m.basis ?? '').replace(/ · holes \/ bends from the .*$/, '')} · holes / bends from the ${i.from} – ${HOLES_CAPTURE_JOB}`;
  return m;
}

// ------------------------------------------------------------------ texts / input

const list = (m: string[]) => `${m.slice(0, 40).join(', ')}${m.length > 40 ? ` … (+${m.length - 40})` : ''}`;

/** Line added to Satya's single "Validate part drawings of <PO>" task. */
export function holesTaskText(marks: string[]): string {
  return `Holes captured – validate (${HOLES_CAPTURE_JOB}, Puja 10-12-2026): ${marks.length} mark(s) – the per-mark sheet re-made as a new revision with the holes / bends of the approved sheet (captured), the old revision superseded – ${list(marks)}. Validate each against the approved sheet (Factory › Section release › Part drawings).`;
}

export function holesTaskTitle(po: string, n: number): string {
  return `Validate part drawings of ${po}: ${n} mark${n === 1 ? '' : 's'} – holes captured, validate`.slice(0, 200);
}

/** Remark of the new revision's (pending) validation row. */
export function holesRemark(i: { prev: string; from: string; added: HolesDecision['added'] }): string {
  const what = [i.added.holes ? `${i.added.holes} hole(s)` : '', i.added.bends ? `${i.added.bends} bend(s)` : '', i.added.features ? `${i.added.features} slot / notch / weld(s)` : ''].filter(Boolean).join(', ');
  return `Holes captured – validate: re-made from ${i.prev} with ${what} read from the ${i.from} (${HOLES_CAPTURE_JOB}, Puja 10-12-2026). The holes are new – waits for factory validation (no same-data carry-over).`.slice(0, 1000);
}

/** Box: po=<PO no.>|<PO no.> (any spelling); empty = every live order whose per-mark sheets show "holes not captured". */
export function parseHolesInput(input: Record<string, unknown> | null | undefined): { pos: string[] } {
  const raw = input?.po ?? input?.pos ?? input?.PO ?? null;
  const pos = (Array.isArray(raw) ? raw.map(String) : raw == null ? [] : String(raw).split('|')).map((s) => s.trim()).filter(Boolean);
  return { pos };
}

/** "3 × Ø18, 2 × Ø22" / "not captured" / "none". */
export function holesSummary(h: Hole[] | null | undefined): string {
  if (h === null || h === undefined) return 'not captured';
  if (!h.length) return 'none';
  const by = new Map<number, number>();
  for (const x of h) by.set(x.diaMm, (by.get(x.diaMm) ?? 0) + 1);
  return [...by].map(([d, n]) => `${n} × Ø${d}`).join(', ');
}
