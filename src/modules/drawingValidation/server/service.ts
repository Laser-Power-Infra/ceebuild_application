import { isAdminRole } from '@/lib/auth/session';
import { hasAnyRole } from '@/lib/auth/session';
import 'server-only';
import { featureOps, type PartFeature } from '@/lib/drawingmap/partLayout';
import { stageInfoFor, withStageInfo } from '@/modules/production/server/markRoutes';
import { Prisma } from '@prisma/client';
import { PDFDocument } from 'pdf-lib';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { archiveFile, s3Configured } from '@/lib/s3';
import { clientLabel, projectRef } from '@/lib/orders/clientRef';
import { CLIENT_LABEL_SQL } from '@/modules/orders/server/query';
import { drawingKey, norm, type MappingRow } from '@/lib/drawingmap/mapping';
import { approvalRefText, isApprovedForProduction } from '@/lib/drawingmap/approvedRef';
import { TO_CONFIRM_KIND, toConfirmForMark, type ToConfirmFile } from '@/lib/drawingmap/toConfirm';
import { capturedNote, fileFeaturesToAdd, sheetFeaturesByMark } from '@/lib/drawingmap/holesCapture';
import { SAME_PART_KINDS, samePartFeatures, type SamePartRow } from '@/lib/drawingmap/samePart';
import type { FabFeature } from '@/lib/fabdrawing/geometry';
import { isCombinedFor, referenceLabel, sheetFileFacts } from '@/lib/drawingmap/sheetKind';
import { buildPartModels, renderGeneratedDrawingPdf, type DrawingContext, type DrawingRef, type PartDrawingModel } from '@/lib/fabdrawing/partAssembly';
import type { DraftBom, DraftBomLine } from '@/lib/drawingCapture/types';
import { applyChanges, featureOperations, fieldDiff, sameGeometry, type Bend, type ChangeSet, type DiffRow, type DrawingData, type Hole } from '@/lib/drawingValidation/data';
import { classifyRoute, ruleChecks, type ApprovedFix, type RuleCheck } from '@/lib/drawingValidation/route';
import { gateApplies, gateRow, markGate, MARK_STATUS_LABEL, nextRevisionLetter, OPEN_ROUTE_B, type MarkGate } from '@/lib/drawingValidation/gate';
import { NOT_MAPPED_TEXT, byOrderText, notMappedReason, ownSheetCounts, type NotMappedReason } from '@/lib/drawingmap/notMapped';
import { SHEET_MISMATCH_FLAGS, sheetGroups, sheetMarksToValidate, toValidateSummary, type SheetGroup, type ToValidateSummary } from '@/lib/drawingValidation/sheet';
import { applyFactoryStamps, factoryStamp, type FactoryStamp } from '@/lib/drawingValidation/stamp';
import { packHoldOf, packMetaOf } from '@/lib/fabdrawing/drawingPack';
import {
  changeSetFromAi,
  CONSOLIDATE_SCHEMA,
  consolidatePrompt,
  INTERPRET_SCHEMA,
  interpretPrompt,
  MAP_REPLY_SCHEMA,
  mapReplyPrompt,
  plainQueryLetter,
  querySubject,
  replySuggestions,
  type QueryItem,
  type ReplySuggestion,
} from '@/lib/drawingValidation/prompts';
import { loadMapping } from '@/modules/drawingmap/server/load';
import { withReadMemo } from '@/modules/drawingmap/server/readMemo';
import { saveDrawingFile } from '@/modules/drawingmap/server/files';
import { approvedRefs } from '@/modules/drawingmap/server/approvedRefs';
import { queueItemDecision, submitForApproval } from '@/modules/controls/server/approvalQueue';
import { guardedAiCall } from './ai';
import type { DvGaRow, DvMarkRow, DvOrderOption, DvOrderView, DvQueryView, DvRequestView, DvValidationView } from '../types';

// Drawing validation (spec section 2 "Generated GA / part drawings are internal production drawings",
// 02-12-2026 r2). Satya validates each generated part / GA drawing side by side with the client-approved
// sheet; no production card for a mark until it is validated (Admin override per mark, logged).
// Route A: Satya's modification comment -> rule checks (approved drawing / BOM / cutting plan; AI only reads
// a free-text comment, once, cached) -> before / after proposal -> Satya confirms -> next revision letter,
// old one Superseded. Anything fixed by the approved drawing is refused in Route A and moves to Route B.
// Route B: open queries consolidated into one letter (AI, cached) -> Puja approves (approval queue) -> draft
// on the order mail thread (auto-send OFF) -> mark "Clarification awaited", blocked -> client reply mapped
// (AI suggestion, a person confirms) -> new revision. Every step is in edit_logs.

type Db = Prisma.TransactionClient | typeof prisma;
const SOURCE = 'drawing_query';
const REF_TABLE = 'drawing_client_queries';
const COMPANY = 'Ceebuild Company Pvt. Ltd.';
const json = (v: unknown) => v as Prisma.InputJsonValue;
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

async function log(db: Db, user: AuthUser | { id: number; name: string } | null, table: string, id: number, field: string, oldValue: unknown, newValue: unknown) {
  const s = (v: unknown) => (v === null || v === undefined ? null : (typeof v === 'string' ? v : JSON.stringify(v) ?? '').slice(0, 8000));
  await db.editLog.create({ data: { tableName: table, recordId: id, fieldName: field, oldValue: s(oldValue), newValue: s(newValue), ...(user && 'role' in user ? auditUser(user as AuthUser) : { userId: user?.id ?? null, userName: user?.name ?? 'system' }) } });
}

// ------------------------------------------------------------------ settings

export interface DvSettings {
  gateFrom: string;
  lengthTolMm: number;
  autoSend: boolean;
  aiInterpret: boolean;
}

export async function loadDvSettings(db: Db = prisma): Promise<DvSettings> {
  const rows = await db.drawingValidationSetting.findMany();
  const m = new Map(rows.map((r) => [r.key, r.value.trim()]));
  const tol = Number(m.get('LENGTH_TOL_MM'));
  return {
    gateFrom: m.get('GATE_FROM_DATE') || '2026-12-03',
    lengthTolMm: Number.isFinite(tol) && tol >= 0 ? tol : 0,
    autoSend: m.get('QUERY_AUTO_SEND') === 'true',
    aiInterpret: m.get('AI_INTERPRET') !== 'false',
  };
}

// ------------------------------------------------------------------ current drawings

export interface CurrentDrawing {
  ref: string;
  kind: 'DF' | 'GD';
  id: number;
  drawingNo: string;
  revision: string;
  /** Page of the mark in a multi-mark file (0-based), null = whole file / unknown. */
  page: number | null;
  createdAt: Date;
  model: PartDrawingModel | null;
  /**
   * An uploaded (not generated) sheet holding several marks with no page per mark: someone's whole sheet. It is the
   * mark's production drawing only when no single-part drawing exists (Puja 05-12-2026: one part no. = one drawing;
   * a sheet of many parts is never cropped – it stays linked as it is).
   */
  multiPart?: boolean;
  /**
   * A combined / multi-mark production drawing for this mark (rule 216, Puja 10-12-2026: LCC "CB/CEE-000523/PD r0" with
   * 109 marks, no page per mark): a REFERENCE only, never the mark's part drawing – the generators make the mark's
   * per-mark sheet. Kept here (date ranking unchanged) only while no per-mark sheet is newer, so its validation stands.
   */
  combined?: boolean;
  /** The combined drawing that also lists the mark (shown "Reference: combined drawing <no.>"), when the current one is the mark's own sheet. */
  reference?: { ref: string; id: number; drawingNo: string; revision: string } | null;
  /** Rule 247: released drawing-pack sheet with TO CONFIRM points – the mark stays "On hold – drawing" (reason). */
  hold?: string | null;
}

const pageMarksOf = (meta: unknown): string[] | null => {
  const pm = (meta as { pageMarks?: unknown } | null)?.pageMarks;
  return Array.isArray(pm) ? pm.map((x) => norm(String(x))) : null;
};

/**
 * Current production (part) drawing of each order + mark: the newest CURRENT drawing file or generated part drawing;
 * a single-part drawing (generated, or a file with a page per mark / one mark) wins over an uploaded multi-part sheet.
 */
export async function currentPartDrawings(orderIds: number[], db: Db = prisma, opts: { light?: boolean } = {}): Promise<Map<string, CurrentDrawing>> {
  const out = new Map<string, CurrentDrawing>();
  if (!orderIds.length) return out;
  // light = refs only (model null): the generated drawing model is not read (rule 210 grandfather, drawingmap approvedLink.ts).
  const genWhere = { orderId: { in: orderIds }, kind: 'PART', status: { not: 'SUPERSEDED' } };
  const [files, gens] = await Promise.all([
    db.drawingFile.findMany({ where: { orderId: { in: orderIds }, kind: 'PRODUCTION', status: 'CURRENT' }, orderBy: { id: 'desc' }, select: { id: true, orderId: true, marks: true, drawingNo: true, revision: true, createdAt: true, meta: true, source: true } }),
    opts.light
      ? db.generatedDrawing.findMany({ where: genWhere, orderBy: { id: 'desc' }, select: { id: true, orderId: true, markNo: true, drawingNo: true, rev: true, createdAt: true } }).then((rs) => rs.map((g) => ({ ...g, data: null as Prisma.JsonValue | null })))
      : db.generatedDrawing.findMany({ where: genWhere, orderBy: { id: 'desc' }, select: { id: true, orderId: true, markNo: true, drawingNo: true, rev: true, createdAt: true, data: true } }),
  ]);
  const put = (k: string, d: CurrentDrawing) => {
    const cur = out.get(k);
    const rank = (x: CurrentDrawing) => (x.multiPart ? 0 : 1);
    if (!cur || rank(d) > rank(cur) || (rank(d) === rank(cur) && d.createdAt > cur.createdAt)) out.set(k, d);
  };
  // Newest combined drawing per mark (the reference shown beside the mark's own sheet).
  const combinedOf = new Map<string, NonNullable<CurrentDrawing['reference']>>();
  for (const f of files) {
    const pm = pageMarksOf(f.meta);
    const facts = sheetFileFacts({ marks: f.marks, meta: f.meta, source: f.source, drawingNo: f.drawingNo });
    const fileMarks = facts.marks;
    for (const m of fileMarks) {
      const k = `${f.orderId}|${m}`;
      const combined = isCombinedFor(facts, m);
      if (combined && !combinedOf.has(k)) combinedOf.set(k, { ref: `DF:${f.id}`, id: f.id, drawingNo: f.drawingNo, revision: f.revision });
      if (out.has(k) && out.get(k)!.kind === 'DF' && !out.get(k)!.multiPart && !out.get(k)!.combined) continue; // newest file first
      const idx = pm ? pm.indexOf(m) : -1;
      const multiPart = f.source !== 'GENERATED' && idx < 0 && fileMarks.length > 1;
      put(k, { ref: `DF:${f.id}`, kind: 'DF', id: f.id, drawingNo: f.drawingNo, revision: f.revision, page: idx >= 0 ? idx : null, createdAt: f.createdAt, model: null, multiPart, combined, hold: packHoldOf(f.meta) });
    }
  }
  for (const g of gens) {
    if (!g.markNo) continue;
    const k = `${g.orderId}|${norm(g.markNo)}`;
    put(k, { ref: `GD:${g.id}`, kind: 'GD', id: g.id, drawingNo: g.drawingNo, revision: String(g.rev), page: null, createdAt: g.createdAt, model: (g.data ?? null) as unknown as PartDrawingModel | null });
  }
  // Rule 216: the mark's own sheet shows the combined drawing it was on as "Reference: combined drawing <no.>".
  for (const [k, d] of out) if (!d.combined && combinedOf.has(k)) out.set(k, { ...d, reference: combinedOf.get(k)! });
  return out;
}

const drawingUrl = (d: { kind: 'DF' | 'GD'; id: number; page: number | null }) => (d.kind === 'DF' ? `/api/drawings/open?id=${d.id}${d.page !== null ? `&page=${d.page + 1}` : ''}` : `/api/generated-drawings/${d.id}`); // single page per part (Puja 05-12-2026)

/**
 * Rule 216: the combined drawing of a mark as "Reference: combined drawing <no.>" – the current drawing itself when the
 * mark has only the combined one (its per-mark sheet is still to make), else the combined drawing beside its own sheet.
 */
const referenceOf = (cur: CurrentDrawing | null | undefined): { label: string; url: string } | null =>
  !cur ? null : cur.combined ? { label: `${referenceLabel(cur)} – per-mark sheet not made yet`, url: `/api/drawings/open?id=${cur.id}` } : cur.reference ? { label: referenceLabel(cur.reference), url: `/api/drawings/open?id=${cur.reference.id}` } : null;

// ------------------------------------------------------------------ gate (daily plan)

/**
 * Production gate of order + mark pairs: validated current drawing, no open client query, else an Admin
 * override. Orders created before GATE_FROM_DATE are not held.
 */
export async function markGates(pairs: { orderId: number; markNo: string }[], db: Db = prisma): Promise<Map<string, MarkGate>> {
  const out = new Map<string, MarkGate>();
  const keys = [...new Set(pairs.map((p) => `${p.orderId}|${norm(p.markNo)}`))];
  if (!keys.length) return out;
  const orderIds = [...new Set(pairs.map((p) => p.orderId))];
  if (db === prisma) for (const oid of orderIds) {
    // Speed 24-12-2026: the order's mark contexts read once for both auto steps; read again only when the first step
    // wrote a validation (the contexts carry the validated data).
    const ctx = await markContexts(oid).catch(() => undefined);
    const done = await autoApproveFromPrior(oid, ctx).catch((e) => (console.error('[drawing validation] auto-approve', oid, e), null));
    await autoValidateForPuja(oid, done && !done.length ? ctx : undefined).catch((e) => console.error('[drawing validation] Puja auto-validate', oid, e));
  }
  const [settings, orders, current, vals, reqs, overrides] = await Promise.all([
    loadDvSettings(db),
    db.order.findMany({ where: { id: { in: orderIds } }, select: { id: true, createdAt: true } }),
    currentPartDrawings(orderIds, db),
    db.drawingValidation.findMany({ where: { orderId: { in: orderIds }, unitKind: 'PART', deletedAt: null }, orderBy: { id: 'desc' }, select: { orderId: true, markNo: true, status: true, drawingRef: true } }),
    db.drawingChangeRequest.findMany({ where: { orderId: { in: orderIds }, route: 'B', status: { in: [...OPEN_ROUTE_B] }, deletedAt: null }, select: { orderId: true, markNo: true, status: true } }),
    db.drawingGateOverride.findMany({ where: { orderId: { in: orderIds }, deletedAt: null }, select: { orderId: true, markNo: true } }),
  ]);
  const applies = new Map(orders.map((o) => [o.id, gateApplies(o.createdAt, settings.gateFrom)]));
  // 24-12-2026: the row of the mark's CURRENT drawing decides (gateRow), as on the validation screen – the mark's newest
  // row of any drawing read "validate again" for a drawing Puja had validated.
  const valsOf = new Map<string, { status: string; drawingRef: string }[]>();
  for (const v of vals) {
    const k = `${v.orderId}|${norm(v.markNo)}`;
    valsOf.set(k, [...(valsOf.get(k) ?? []), { status: v.status, drawingRef: v.drawingRef }]);
  }
  const ov = new Set(overrides.map((o) => `${o.orderId}|${norm(o.markNo)}`));
  for (const k of keys) {
    const [oid, mark] = [Number(k.split('|')[0]), k.slice(k.indexOf('|') + 1)];
    out.set(
      k,
      markGate(
        { applies: applies.get(oid) ?? true, currentRef: current.get(k)?.ref ?? null, validation: gateRow(valsOf.get(k) ?? [], current.get(k)?.ref ?? null), openQueries: reqs.filter((r) => `${r.orderId}|${norm(r.markNo)}` === k), override: ov.has(k), hold: current.get(k)?.hold ?? null },
        mark,
      ),
    );
  }
  return out;
}

// ------------------------------------------------------------------ mark data

type Feature = { drawingId: number | null; itemBomId: number | null; markNo: string; kind: string; positions: string | null; diaMm: Prisma.Decimal | null; offsetMm: Prisma.Decimal | null; count: number | null; bendAngle: Prisma.Decimal | null; source: string; face?: string | null; weldType?: string | null; weldSize?: Prisma.Decimal | null; weldLength?: Prisma.Decimal | null; weldPitch?: Prisma.Decimal | null; note?: string | null; toConfirm?: boolean };

const nums = (s: string | null) =>
  String(s ?? '')
    .split(/[,;\s]+/)
    .map(Number)
    .filter((n) => Number.isFinite(n) && n >= 0);

function holesFrom(fs: Feature[]): Hole[] | null {
  const hs = fs.filter((f) => f.kind === 'HOLE');
  if (!hs.length) return null;
  return hs.flatMap((f) => nums(f.positions).map((p) => ({ diaMm: f.diaMm?.toNumber() ?? 0, positionMm: p, gaugeMm: f.offsetMm?.toNumber() ?? null, source: f.source, note: f.note ?? null }))).filter((h) => h.diaMm > 0);
}
function bendsFrom(fs: Feature[]): Bend[] | null {
  const bs = fs.filter((f) => f.kind === 'BEND');
  if (!bs.length) return null;
  return bs.flatMap((f) => nums(f.positions).map((p) => ({ positionMm: p, angleDeg: f.bendAngle?.toNumber() ?? 90 })));
}
/**
 * Slots / notches / welds of a mark for the production drawing (Puja 05-12-2026). Slot: dia = width, weld length =
 * slot length when given; notch: dia = depth, weld length = width. One entry per position (weld without a position =
 * along the joint). [] = captured, none.
 */
export function partFeaturesFrom(fs: Feature[]): PartFeature[] {
  const d = (v: Prisma.Decimal | null | undefined) => (v == null ? null : v.toNumber());
  const out: PartFeature[] = [];
  for (const f of fs) {
    if (f.kind !== 'SLOT' && f.kind !== 'NOTCH' && f.kind !== 'WELD' && f.kind !== 'FISHTAIL') continue;
    const ps = nums(f.positions);
    const base = { kind: f.kind as PartFeature['kind'], gaugeMm: d(f.offsetMm), face: f.face ?? null, note: f.note ?? null, toConfirm: !!f.toConfirm, source: f.source };
    // Fish-tail (ASSAM_DRG_1412): weld length = slit length, bend angle = how far each leg is bent out.
    const one = f.kind === 'WELD'
      ? { ...base, sizeMm: d(f.weldSize), lengthMm: d(f.weldLength), weldType: f.weldType ?? 'FILLET', weldPitchMm: d(f.weldPitch) }
      : f.kind === 'FISHTAIL'
        ? { ...base, lengthMm: d(f.weldLength), angleDeg: d(f.bendAngle) }
        : { ...base, sizeMm: d(f.diaMm), lengthMm: d(f.weldLength) };
    if (ps.length) for (const p of ps) out.push({ ...one, positionMm: p });
    else out.push({ ...one, positionMm: null });
  }
  return out;
}
/** A feature captured from an approved file (meta.sheetFeatures) as a feature row (source DRAWING, "approved sheet (captured)"). */
function fileFeatureRow(f: FabFeature): Feature {
  const d = (v: number | null | undefined) => (v == null || !Number.isFinite(Number(v)) ? null : new Prisma.Decimal(v));
  return {
    drawingId: null,
    itemBomId: null,
    markNo: f.markNo,
    kind: f.kind,
    positions: (f.positionsMm ?? []).length ? f.positionsMm.join(', ') : null,
    diaMm: d(f.diaMm),
    offsetMm: d(f.offsetMm),
    count: f.count ?? null,
    bendAngle: d(f.bendAngle),
    source: 'DRAWING',
    face: f.face ?? null,
    weldType: f.weldType ?? null,
    weldSize: d(f.weldSize),
    weldLength: d(f.weldLength),
    weldPitch: d(f.weldPitch),
    note: capturedNote(f.note, f.toConfirm),
    toConfirm: !!f.toConfirm,
  };
}
const countOf = (fs: Feature[], kind: string) => {
  const x = fs.filter((f) => f.kind === kind);
  return x.length ? x.reduce((a, f) => a + (f.count ?? (nums(f.positions).length || 1)), 0) : null;
};

export interface MarkContext {
  /** Slots / notches / welds of the mark (production drawing). */
  features: PartFeature[];
  row: MappingRow | null;
  current: CurrentDrawing | null;
  data: DrawingData;
  /** Captured geometry, never the validated data (per-mark sheets: the source after the validated data). */
  captured: DrawingData;
  /** HOLES_CAPTURE_1012: what the client's approved sheet shows (features of source DRAWING only). */
  sheet: { holes: Hole[] | null; bends: Bend[] | null; features: PartFeature[] };
  approved: ApprovedFix | null;
  approvedUrl: string | null;
  approvedRevision: string | null;
}

export async function markContexts(orderId: number): Promise<{ marks: Map<string, MarkContext>; mapping: Awaited<ReturnType<typeof loadMapping>> }> {
  const mapping = await loadMapping(orderId, { sync: false });
  const current = await currentPartDrawings([orderId]);
  const lastVals = await prisma.drawingValidation.findMany({ where: { orderId, unitKind: 'PART', deletedAt: null }, orderBy: { id: 'desc' } });
  const drawingIds = [...new Set(mapping.rows.map((r) => r.approved?.drawingId).filter((x): x is number => !!x))];
  const bomIds = [...new Set(mapping.rows.map((r) => r.itemBomId).filter((x): x is number => !!x))];
  const feats: Feature[] = drawingIds.length || bomIds.length ? await prisma.drawingFeature.findMany({ where: { OR: [...(drawingIds.length ? [{ drawingId: { in: drawingIds } }] : []), ...(bomIds.length ? [{ itemBomId: { in: bomIds } }] : [])] }, select: { drawingId: true, itemBomId: true, markNo: true, kind: true, positions: true, diaMm: true, offsetMm: true, count: true, bendAngle: true, source: true, face: true, weldType: true, weldSize: true, weldLength: true, weldPitch: true, note: true, toConfirm: true } }) : [];
  // Rule 249: features kept on the order (drawing read without a library row, drawing_features.order_id).
  const hasOrderCol = ((await prisma.$queryRawUnsafe<{ n: number }[]>("SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'drawing_features' AND column_name = 'order_id'"))[0]?.n ?? 0) > 0;
  const orderFeatIds = hasOrderCol ? (await prisma.$queryRawUnsafe<{ id: number }[]>('SELECT id FROM drawing_features WHERE order_id = $1', orderId)).map((r) => r.id) : [];
  const orderFeats: Feature[] = orderFeatIds.length ? await prisma.drawingFeature.findMany({ where: { id: { in: orderFeatIds } }, select: { drawingId: true, itemBomId: true, markNo: true, kind: true, positions: true, diaMm: true, offsetMm: true, count: true, bendAngle: true, source: true, face: true, weldType: true, weldSize: true, weldLength: true, weldPitch: true, note: true, toConfirm: true } }) : [];
  // HOLES_CAPTURE_1012: features read from the order's approved files without a library row (meta.sheetFeatures).
  const fileFeats = sheetFeaturesByMark(await prisma.drawingFile.findMany({ where: { orderId, status: 'CURRENT', kind: { in: ['APPROVED', TO_CONFIRM_KIND] } }, select: { id: true, meta: true } }));
  const marks = new Map<string, MarkContext>();
  const rowsByMark = new Map<string, MappingRow>();
  for (const r of mapping.rows) {
    const m = norm(r.markNo);
    if (m && !rowsByMark.has(m)) rowsByMark.set(m, r);
  }
  const samePartRowOf = (r: MappingRow): SamePartRow => ({ drawingId: r.approved?.drawingId ?? null, drawingNo: r.approved?.drawingNo ?? null, dmark: norm(r.approved?.mark ?? r.markNo), sectionKey: r.sectionKey ?? null, lengthMm: r.lengthMm ?? null });
  const samePartRows = mapping.rows.filter((r) => !!r.approved?.drawingId).map(samePartRowOf);
  const allMarks = new Set<string>([...rowsByMark.keys(), ...[...current.keys()].map((k) => k.slice(k.indexOf('|') + 1))]);
  for (const m of allMarks) {
    const row = rowsByMark.get(m) ?? null;
    const cur = current.get(`${orderId}|${m}`) ?? null;
    const dmark = norm(row?.approved?.mark ?? m);
    const apprFeats = row?.approved?.drawingId ? feats.filter((f) => f.drawingId === row.approved!.drawingId && norm(f.markNo) === dmark && f.source === 'DRAWING') : [];
    // Rule 249: a mark used for two pieces of one drawing keeps its features as "<mark>-<length>" (that key first); then
    // the plain mark; library / item-BOM rows first, else the order's own (drawing read without a library row).
    const lkey = row?.lengthMm ? `${dmark}-${row.lengthMm}` : null;
    const pick = (key: string) => feats.filter((f) => norm(f.markNo) === key && ((row?.approved?.drawingId && f.drawingId === row.approved.drawingId) || (row?.itemBomId && f.itemBomId === row.itemBomId)));
    const pickOrder = (key: string) => orderFeats.filter((f) => norm(f.markNo) === key);
    let ownFeats = (lkey ? pick(lkey) : []).length ? pick(lkey!) : pick(dmark);
    if (!ownFeats.length) ownFeats = (lkey ? pickOrder(lkey) : []).length ? pickOrder(lkey!) : pickOrder(dmark).length ? pickOrder(dmark) : pickOrder(m);
    // Holes entered on the order (rule 268, "Add holes") count even when the library row has other features only.
    else if (!ownFeats.some((f) => f.kind === 'HOLE' || f.kind === 'SLOT')) {
      const typed = [...(lkey ? pickOrder(lkey) : []), ...pickOrder(dmark), ...(dmark !== m ? pickOrder(m) : [])].filter((f) => f.kind === 'HOLE' || f.kind === 'SLOT');
      if (typed.length) ownFeats = [...ownFeats, ...typed];
    }
    // Approved-file features fill only the kinds the mark has no row of (a library / typed value is never overwritten).
    const fromFile = fileFeaturesToAdd(ownFeats, fileFeats.get(m) ?? fileFeats.get(dmark) ?? []);
    if (fromFile.length) ownFeats = [...ownFeats, ...fromFile.map(fileFeatureRow)];
    // Puja 19-12-2026 (Lanarsy): no hole / slot / bend of its own = the same part (mark + section + cut length) read on
    // another approved drawing of this order – REFERENCE, to confirm, source in the note (src/lib/drawingmap/samePart.ts).
    if (row && !ownFeats.some((f) => SAME_PART_KINDS.has(f.kind) && (f.source === 'DRAWING' || f.source === 'REFERENCE'))) {
      const sp = samePartFeatures(samePartRowOf(row), samePartRows, feats);
      if (sp.features.length) ownFeats = [...ownFeats, ...sp.features];
    }
    // Read from a drawing: the approved sheet (DRAWING) or an earlier / part drawing (REFERENCE, always to confirm).
    const drawn = ownFeats.filter((f) => f.source === 'DRAWING' || f.source === 'REFERENCE');
    const val = lastVals.find((v) => norm(v.markNo) === m && cur && v.drawingRef === cur.ref && v.data);
    // Captured geometry (capture model of the mark / BOM line + its drawing features – approved-sheet features T2 incl.),
    // independent of any validation (per-mark sheets, rule 216).
    const captured: DrawingData = { section: cur?.model?.section ?? row?.section ?? null, lengthMm: cur?.model?.lengthMm ?? row?.lengthMm ?? null, holes: holesFrom(ownFeats), bends: bendsFrom(ownFeats) };
    const data: DrawingData = val?.data ? (val.data as unknown as DrawingData) : captured;
    const approvedNo = row?.approved?.drawingNo ?? row?.approvedNo ?? null;
    const approved: ApprovedFix | null = row?.approved
      ? { drawingNo: row.approved.drawingNo, section: row.approved.section, lengthMm: row.approved.lengthMm, holeCount: countOf(apprFeats, 'HOLE'), bendCount: countOf(apprFeats, 'BEND') }
      : approvedNo
        ? { drawingNo: approvedNo, section: null, lengthMm: null, holeCount: null, bendCount: null }
        : null;
    const approvedUrl = row?.approved?.file ? `/api/drawings/open?id=${row.approved.file.id}` : approvedNo ? `/api/drawings/open?kind=APPROVED&no=${encodeURIComponent(approvedNo)}&order=${orderId}` : null;
    const sheet = { holes: holesFrom(drawn), bends: bendsFrom(drawn), features: partFeaturesFrom(drawn) };
    marks.set(m, { features: partFeaturesFrom(ownFeats), row, current: cur, data, captured, sheet, approved, approvedUrl, approvedRevision: row?.approved?.file?.revision ?? row?.approved?.revision ?? null });
  }
  return { marks, mapping };
}

// ------------------------------------------------------------------ views

const valView = (v: { id: number; status: string; drawingRef: string; revision: string | null; validatedByName: string | null; validatedAt: Date | null; remarks: string | null } | null | undefined): DvValidationView | null =>
  v ? { id: v.id, status: v.status, drawingRef: v.drawingRef, revision: v.revision, by: v.validatedByName, at: iso(v.validatedAt), remarks: v.remarks } : null;

/** Orders with generated / production drawings, with pending and clarification-awaited counts. */
export async function dvOrders(): Promise<DvOrderOption[]> {
  const rows = await prisma.$queryRaw<{ id: number; po: string; client: string | null }[]>(Prisma.sql`
    SELECT o.id, o.po_number AS po, ${CLIENT_LABEL_SQL} AS client FROM orders o
    WHERE o.cancel_status IS NULL AND (
      EXISTS (SELECT 1 FROM drawing_files f WHERE f.order_id = o.id AND f.kind IN ('PRODUCTION', 'FOR_APPROVAL') AND f.status = 'CURRENT')
      OR EXISTS (SELECT 1 FROM generated_drawings g WHERE g.order_id = o.id AND g.kind = 'PART' AND g.status <> 'SUPERSEDED'))
    ORDER BY o.id DESC LIMIT 300`);
  const ids = rows.map((r) => r.id);
  const [vals, reqs] = await Promise.all([
    ids.length ? prisma.drawingValidation.groupBy({ by: ['orderId'], where: { orderId: { in: ids }, status: { in: ['PENDING', 'CHANGE_REQUESTED'] }, deletedAt: null }, _count: { _all: true } }) : [],
    ids.length ? prisma.drawingChangeRequest.groupBy({ by: ['orderId'], where: { orderId: { in: ids }, status: 'CLARIFICATION_AWAITED', deletedAt: null }, _count: { _all: true } }) : [],
  ]);
  return rows.map((r) => ({ id: r.id, poNumber: r.po, client: r.client, pending: vals.find((v) => v.orderId === r.id)?._count._all ?? 0, awaiting: reqs.find((v) => v.orderId === r.id)?._count._all ?? 0 }));
}

function requestView(r: { id: number; route: string; status: string; comment: string; interpretedBy: string; diff: unknown; routeReasons: unknown; checks: unknown; createdByName: string | null; createdAt: Date; decidedByName: string | null; newRevision: string | null; queryId: number | null }): DvRequestView {
  const reasons = (r.routeReasons as { reasons?: string[]; understood?: string } | null) ?? {};
  return {
    id: r.id,
    route: r.route === 'B' ? 'B' : 'A',
    status: r.status,
    comment: r.comment,
    interpretedBy: r.interpretedBy,
    understood: reasons.understood ?? null,
    diff: (r.diff as DiffRow[]) ?? [],
    reasons: reasons.reasons ?? [],
    checks: (r.checks as RuleCheck[]) ?? [],
    createdBy: r.createdByName,
    createdAt: r.createdAt.toISOString(),
    decidedBy: r.decidedByName,
    newRevision: r.newRevision,
    queryId: r.queryId,
  };
}

/** Everything the validation page shows for one order. Applies queue decisions on open queries first. */
export async function orderValidationView(orderId: number): Promise<DvOrderView> {
  await syncQueryDecisions(orderId).catch((e) => console.error('[drawing validation] sync', e));
  await autoApproveFromPrior(orderId).catch((e) => console.error('[drawing validation] auto-approve', e));
  await autoValidateForPuja(orderId).catch((e) => console.error('[drawing validation] Puja auto-validate', e));
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true, poNumber: true, client: true, state: true, project: true, endClient: true, scheme: true, poDate: true, createdAt: true } });
  if (!order) throw new UserError('Order not found.');
  const [settings, setup, { marks }, vals, reqs, overrides, gaFiles, queries] = await Promise.all([
    loadDvSettings(),
    prisma.orderSetup.findUnique({ where: { orderId }, select: { drawingsNeedClientApproval: true } }),
    markContexts(orderId),
    prisma.drawingValidation.findMany({ where: { orderId, deletedAt: null }, orderBy: { id: 'desc' } }),
    prisma.drawingChangeRequest.findMany({ where: { orderId, deletedAt: null }, orderBy: { id: 'desc' } }),
    prisma.drawingGateOverride.findMany({ where: { orderId, deletedAt: null }, orderBy: { id: 'desc' } }),
    prisma.drawingFile.findMany({ where: { orderId, kind: 'FOR_APPROVAL', status: 'CURRENT' }, orderBy: { id: 'desc' } }),
    prisma.drawingClientQuery.findMany({ where: { orderId, deletedAt: null }, orderBy: { id: 'desc' } }),
  ]);
  const g = await markGates([...marks.keys()].map((m) => ({ orderId, markNo: m })));
  const markRows: DvMarkRow[] = [...marks.entries()]
    .map(([m, c]) => {
      const gate = g.get(`${orderId}|${m}`)!;
      const v = vals.find((x) => x.unitKind === 'PART' && norm(x.markNo) === m);
      const ov = overrides.find((o) => norm(o.markNo) === m);
      return {
        mark: m,
        item: c.row?.itemLabel ?? null,
        description: c.row?.description ?? c.current?.model?.member ?? null,
        state: gate.state,
        stateLabel: MARK_STATUS_LABEL[gate.state] + (gate.overridden ? ' (Admin override)' : ''),
        drawing: c.current ? { ref: c.current.ref, drawingNo: c.current.drawingNo, revision: c.current.revision, url: drawingUrl(c.current), ...(c.current.combined ? { combined: true } : {}) } : null,
        reference: referenceOf(c.current),
        approved: { drawingNo: c.approved?.drawingNo ?? null, revision: c.approvedRevision, url: c.approvedUrl },
        approvedFix: c.approved,
        data: c.data,
        validation: valView(v),
        requests: reqs.filter((r) => norm(r.markNo) === m).map(requestView),
        override: ov ? { by: ov.byName, at: ov.createdAt.toISOString(), reason: ov.reason } : null,
      };
    })
    .sort((a, b) => a.mark.localeCompare(b.mark, undefined, { numeric: true }));
  const gas: DvGaRow[] = gaFiles.map((f) => {
    const meta = (f.meta ?? {}) as { marks?: string[]; label?: string };
    const gm = (meta.marks ?? []).map(norm);
    const urls = new Map<string, string>();
    for (const m of gm) {
      const c = marks.get(m);
      if (c?.approvedUrl && c.approved?.drawingNo && !urls.has(c.approved.drawingNo)) urls.set(c.approved.drawingNo, c.approvedUrl);
    }
    return {
      itemKey: f.itemKey ?? `file:${f.id}`,
      label: meta.label ?? f.drawingNo,
      drawingNo: f.drawingNo,
      revision: f.revision,
      url: `/api/drawings/open?id=${f.id}`,
      ref: `DF:${f.id}`,
      marks: gm,
      clientApproved: f.approvalStatus === 'APPROVED',
      validation: valView(vals.find((x) => x.unitKind === 'GA' && x.drawingRef === `DF:${f.id}`)),
      approvedUrls: [...urls.entries()].map(([drawingNo, url]) => ({ drawingNo, url })),
    };
  });
  const threads = await prisma.orderMailThread.findMany({ where: { orderId }, select: { id: true, threadId: true, subject: true } });
  const queryRows: DvQueryView[] = queries.map((q) => {
    const t = threads.find((x) => x.id === q.mailThreadId);
    const sug = (q.replyMapping as { suggestions?: ReplySuggestion[] } | null)?.suggestions ?? null;
    return {
      id: q.id,
      status: q.status,
      subject: q.subject,
      body: q.body,
      aiUsed: q.aiUsed,
      requestIds: q.requestIds,
      marks: [...new Set(reqs.filter((r) => q.requestIds.includes(r.id)).map((r) => r.markNo))],
      approvedBy: q.approvedByName,
      approvalRemark: q.approvalRemark,
      thread: t ? { subject: t.subject, link: `https://mail.google.com/mail/u/0/#all/${t.threadId}` } : null,
      sendResult: q.sendResult,
      replyText: q.replyText,
      suggestions: sug ? sug.map((s) => ({ ...s, mark: reqs.find((r) => r.id === s.requestId)?.markNo ?? '?' })) : null,
      createdAt: q.createdAt.toISOString(),
    };
  });
  return {
    order: { id: order.id, poNumber: order.poNumber, client: clientLabel(order) || order.client, project: projectRef(order), needsClientApproval: setup?.drawingsNeedClientApproval ?? null, gateApplies: gateApplies(order.createdAt, settings.gateFrom) },
    marks: markRows,
    gas,
    queries: queryRows,
    settings,
  };
}

// ------------------------------------------------------------------ validate

/**
 * Auto-approval (user 04-12-2026): a part drawing once validated for an approved drawing is not sent for validation
 * again. A mark whose current part drawing is not validated yet is set VALIDATED ("Auto") when an earlier VALIDATED
 * part validation – any order, any revision – has the same approved drawing (drawing no. compared without spaces /
 * punctuation) and the same geometry (sameGeometry). Not for marks with an open change request / client query.
 * Idempotent; every auto-approval is logged with the validation it relies on. Returns the marks approved.
 */
export async function autoApproveFromPrior(orderId: number, pre?: Awaited<ReturnType<typeof markContexts>>): Promise<string[]> {
  // Speed 24-12-2026: the caller may pass the mark contexts it already read (same read, nothing written in between).
  const { marks } = pre ?? (await markContexts(orderId));
  const cands = [...marks.entries()].filter(([, c]) => c.current && c.approved?.drawingNo);
  if (!cands.length) return [];
  const [own, open, prior] = await Promise.all([
    prisma.drawingValidation.findMany({ where: { orderId, unitKind: 'PART', deletedAt: null }, orderBy: { id: 'desc' }, select: { markNo: true, drawingRef: true, status: true } }),
    prisma.drawingChangeRequest.findMany({ where: { orderId, deletedAt: null, status: { in: ['PROPOSED', ...OPEN_ROUTE_B] } }, select: { markNo: true } }),
    prisma.drawingValidation.findMany({ where: { unitKind: 'PART', status: 'VALIDATED', deletedAt: null, approvedDrawingNo: { not: null }, data: { not: Prisma.DbNull } }, orderBy: { id: 'asc' }, select: { id: true, orderId: true, markNo: true, approvedDrawingNo: true, data: true, validatedByName: true, validatedAt: true, remarks: true } }),
  ]);
  const blocked = new Set(open.map((o) => norm(o.markNo)));
  // Only human validations are the basis (an auto-approval never vouches for another).
  const basis = prior.filter((p) => !String(p.remarks ?? '').startsWith('Auto-approved'));
  const done: string[] = [];
  for (const [m, c] of cands) {
    const cur = c.current!;
    if (blocked.has(m)) continue;
    const last = own.find((v) => norm(v.markNo) === m && v.drawingRef === cur.ref);
    if (last && (last.status === 'VALIDATED' || last.status === 'CHANGE_REQUESTED')) continue;
    const key = drawingKey(c.approved!.drawingNo);
    const hit = basis.find((p) => drawingKey(p.approvedDrawingNo) === key && sameGeometry(p.data as unknown as DrawingData, c.data));
    if (!hit) continue;
    const now = new Date();
    const remarks = `Auto-approved: same approved drawing ${c.approved!.drawingNo} and same geometry as validated by ${hit.validatedByName ?? '?'}${hit.validatedAt ? ` on ${hit.validatedAt.toISOString().slice(0, 10)}` : ''} (order #${hit.orderId}, mark ${hit.markNo}, validation #${hit.id}).`;
    await prisma.$transaction(async (tx) => {
      const row = await tx.drawingValidation.create({
        data: { orderId, unitKind: 'PART', markNo: m, drawingRef: cur.ref, drawingNo: cur.drawingNo, revision: cur.revision, approvedDrawingNo: c.approved!.drawingNo, approvedFileId: c.row?.approved?.file?.id ?? null, status: 'VALIDATED', data: json(c.data), remarks, validatedById: null, validatedByName: 'Auto (validated before)', validatedAt: now, createdByName: 'Auto (validated before)' },
      });
      await tx.editLog.create({ data: { tableName: 'drawing_validations', recordId: row.id, fieldName: 'status', oldValue: last?.status ?? 'NONE', newValue: `VALIDATED (auto) – ${remarks}`, userName: 'Auto (validated before)' } });
    });
    done.push(m);
  }
  return done;
}

/**
 * Puja 18-12-2026 ("Satya ko rule se hata do, sab ko mere behalf par validate kar do, ek bar check karke"): every pending
 * part drawing of the order is checked once by the rules (src/lib/drawingValidation/pujaAuto.ts); all pass = VALIDATED in
 * Puja's name (no Satya step, edit_logs); any fail = left to validate, reason returned. Runs with the auto-approval.
 */
export async function autoValidateForPuja(orderId: number, pre?: Awaited<ReturnType<typeof markContexts>>): Promise<{ validated: string[]; held: { mark: string; why: string[] }[] }> {
  const { pujaAutoCheck, PUJA_AUTO_BY, PUJA_AUTO_REMARK } = await import('@/lib/drawingValidation/pujaAuto');
  const { marks } = pre ?? (await markContexts(orderId));
  const out = { validated: [] as string[], held: [] as { mark: string; why: string[] }[] };
  const cands = [...marks.entries()].filter(([, c]) => c.current);
  if (!cands.length) return out;
  const [own, open] = await Promise.all([
    prisma.drawingValidation.findMany({ where: { orderId, unitKind: 'PART', deletedAt: null }, orderBy: { id: 'desc' }, select: { id: true, markNo: true, drawingRef: true, status: true } }),
    prisma.drawingChangeRequest.findMany({ where: { orderId, deletedAt: null, status: { in: ['PROPOSED', ...OPEN_ROUTE_B] } }, select: { markNo: true } }),
  ]);
  const blocked = new Set(open.map((o) => norm(o.markNo)));
  for (const [m, c] of cands) {
    const cur = c.current!;
    const last = own.find((v) => norm(v.markNo) === m && v.drawingRef === cur.ref);
    if (last && (last.status === 'VALIDATED' || last.status === 'CHANGE_REQUESTED')) continue;
    const why = pujaAutoCheck({
      hasDrawing: true,
      openRequest: blocked.has(m),
      approvedNo: c.approved?.drawingNo ?? null,
      bomSection: c.row?.section ?? null,
      bomLengthMm: c.row?.lengthMm ?? null,
      approvedSection: c.approved?.section ?? null,
      approvedLengthMm: c.approved?.lengthMm ?? null,
      approvedHoles: c.approved?.holeCount ?? null,
      data: c.data,
      toConfirm: c.features.some((f) => !!f.toConfirm),
    });
    if (why.length) {
      out.held.push({ mark: m, why });
      continue;
    }
    const now = new Date();
    await prisma.$transaction(async (tx) => {
      const data = { status: 'VALIDATED', remarks: PUJA_AUTO_REMARK, validatedById: null, validatedByName: PUJA_AUTO_BY, validatedAt: now, data: json(c.data), updatedAt: now };
      const row = last
        ? await tx.drawingValidation.update({ where: { id: last.id }, data })
        : await tx.drawingValidation.create({ data: { ...data, orderId, unitKind: 'PART', markNo: m, drawingRef: cur.ref, drawingNo: cur.drawingNo, revision: cur.revision, approvedDrawingNo: c.approved?.drawingNo ?? null, approvedFileId: c.row?.approved?.file?.id ?? null, createdByName: PUJA_AUTO_BY } });
      await tx.editLog.create({ data: { tableName: 'drawing_validations', recordId: row.id, fieldName: 'status', oldValue: last?.status ?? 'NONE', newValue: `VALIDATED – ${PUJA_AUTO_BY}: ${cur.drawingNo} rev ${cur.revision}, section / length / holes as BOM and approved ${c.approved?.drawingNo ?? ''}`.slice(0, 4000), userName: PUJA_AUTO_BY } });
    });
    out.validated.push(m);
  }
  return out;
}

export async function validateDrawing(input: { orderId: number; unitKind: 'PART' | 'GA'; key: string; remarks?: unknown }, user: AuthUser) {
  const remarks = String(input.remarks ?? '').trim().slice(0, 1000) || null;
  const now = new Date();
  if (input.unitKind === 'GA') {
    const fileId = Number(input.key.replace(/^DF:/, ''));
    const f = await prisma.drawingFile.findUnique({ where: { id: fileId } });
    if (!f || f.orderId !== input.orderId || f.kind !== 'FOR_APPROVAL') throw new UserError('GA drawing not found on this order.');
    if (f.status !== 'CURRENT') throw new UserError(`${f.drawingNo} ${f.revision} is superseded: validate the current revision.`);
    return prisma.$transaction(async (tx) => {
      const row = await tx.drawingValidation.create({
        data: { orderId: input.orderId, unitKind: 'GA', itemKey: f.itemKey, drawingRef: `DF:${f.id}`, drawingNo: f.drawingNo, revision: f.revision, status: 'VALIDATED', remarks, validatedById: user.id, validatedByName: user.name, validatedAt: now, createdByName: user.name },
      });
      await log(tx, user, 'drawing_validations', row.id, 'VALIDATED (GA)', null, { drawingNo: f.drawingNo, revision: f.revision, remarks });
      return { mark: null as string | null, drawingNo: f.drawingNo, revision: f.revision, by: user.name, at: now.toISOString() };
    });
  }
  const mark = norm(input.key);
  const { marks } = await markContexts(input.orderId);
  const c = marks.get(mark);
  if (!c?.current) throw new UserError(`Mark ${mark}: no generated part drawing yet – generate the part drawings first.`);
  const open = await prisma.drawingChangeRequest.findFirst({ where: { orderId: input.orderId, markNo: mark, deletedAt: null, status: { in: ['PROPOSED', ...OPEN_ROUTE_B] } } });
  if (open) throw new UserError(`Mark ${mark}: change request #${open.id} is open (${open.status.toLowerCase().replace(/_/g, ' ')}) – confirm, reject or resolve it first.`);
  const cur = c.current;
  return prisma.$transaction(async (tx) => {
    const prev = await tx.drawingValidation.findFirst({ where: { orderId: input.orderId, unitKind: 'PART', markNo: mark, drawingRef: cur.ref, deletedAt: null }, orderBy: { id: 'desc' } });
    if (prev?.status === 'VALIDATED') throw new UserError(`Mark ${mark} ${cur.drawingNo} Rev ${cur.revision} is already validated by ${prev.validatedByName}.`);
    const data = { status: 'VALIDATED', remarks, validatedById: user.id, validatedByName: user.name, validatedAt: now, data: json(c.data), updatedAt: now };
    const row = prev
      ? await tx.drawingValidation.update({ where: { id: prev.id }, data })
      : await tx.drawingValidation.create({ data: { ...data, orderId: input.orderId, unitKind: 'PART', markNo: mark, drawingRef: cur.ref, drawingNo: cur.drawingNo, revision: cur.revision, approvedDrawingNo: c.approved?.drawingNo ?? null, approvedFileId: c.row?.approved?.file?.id ?? null, createdByName: user.name } });
    await log(tx, user, 'drawing_validations', row.id, 'VALIDATED', prev?.status ?? 'NONE', { mark, drawingNo: cur.drawingNo, revision: cur.revision, approved: c.approved?.drawingNo ?? null, remarks });
    return { mark: mark as string | null, drawingNo: cur.drawingNo, revision: cur.revision, by: user.name, at: now.toISOString() };
  });
}

/** Take a validation back (before a production card is made from it). */
export async function undoValidation(validationId: number, reason: unknown, user: AuthUser) {
  const why = String(reason ?? '').trim();
  if (why.length < 3) throw new UserError('Give the reason.');
  return prisma.$transaction(async (tx) => {
    const v = await tx.drawingValidation.findUnique({ where: { id: validationId } });
    if (!v || v.deletedAt || v.status !== 'VALIDATED') throw new UserError('Validation not found.');
    await tx.drawingValidation.update({ where: { id: v.id }, data: { status: 'PENDING', validatedAt: null, validatedById: null, validatedByName: null, remarks: `Taken back: ${why}`.slice(0, 1000), updatedAt: new Date() } });
    await log(tx, user, 'drawing_validations', v.id, 'status', `VALIDATED by ${v.validatedByName}`, `PENDING (taken back: ${why})`);
    return { id: v.id };
  });
}

// ------------------------------------------------------------------ Route A / B: change request

async function cuttingState(orderId: number, mark: string) {
  const [cut, cards] = await Promise.all([
    prisma.$queryRaw<{ pcs: number }[]>(Prisma.sql`SELECT coalesce(sum(pieces), 0)::int AS pcs FROM production_entries WHERE order_id = ${orderId} AND operation IN ('CROPPING', 'SHEARING') AND upper(btrim(mark_no)) = ${mark}`),
    prisma.$queryRaw<{ card_no: string }[]>(Prisma.sql`SELECT DISTINCT l.card_no FROM production_card_line l JOIN production_card c ON c.card_id = l.card_id JOIN daily_plan p ON p.plan_id = c.plan_id
      WHERE l.order_id = ${orderId} AND upper(btrim(l.mark_no)) = ${mark} AND l.status = 'OPEN' AND p.status IN ('DRAFT', 'RELEASED')`),
  ]);
  return { cutPcs: cut[0]?.pcs ?? 0, openCards: cards.map((c) => c.card_no) };
}

/**
 * Satya's modification on a part drawing. Structured fields (form) are used as given; a free-text comment
 * without fields is read by AI (one call, cached). The route is decided by the rules only.
 */
export async function requestChange(input: { orderId: number; mark: string; comment: unknown; changes?: ChangeSet | null }, user: AuthUser) {
  const comment = String(input.comment ?? '').trim().slice(0, 2000);
  if (comment.length < 3) throw new UserError('Write the modification comment.');
  const mark = norm(input.mark);
  const settings = await loadDvSettings();
  const { marks } = await markContexts(input.orderId);
  const c = marks.get(mark);
  if (!c?.current) throw new UserError(`Mark ${mark}: no generated part drawing yet.`);
  const busy = await prisma.drawingChangeRequest.findFirst({ where: { orderId: input.orderId, markNo: mark, deletedAt: null, status: { in: ['PROPOSED', ...OPEN_ROUTE_B] } } });
  if (busy) throw new UserError(`Mark ${mark}: change request #${busy.id} is still open (${busy.status.toLowerCase().replace(/_/g, ' ')}).`);
  let changes: ChangeSet = input.changes ?? {};
  let interpretedBy: 'FORM' | 'AI' = 'FORM';
  let understood: string | null = null;
  let aiCacheId: number | null = null;
  if (!Object.keys(changes).length) {
    const ai = await guardedAiCall<unknown>({ purpose: 'INTERPRET', input: { mark, data: c.data, comment }, prompt: interpretPrompt(mark, c.data, comment), schema: INTERPRET_SCHEMA, enabled: settings.aiInterpret });
    if (!ai) throw new UserError('The comment could not be read automatically (AI off / unavailable): enter the changed values in the fields (section, length, holes, bends).');
    const r = changeSetFromAi(c.data, ai.data);
    changes = r.changes;
    understood = r.understood || null;
    interpretedBy = 'AI';
    aiCacheId = ai.cacheId;
  }
  const after = applyChanges(c.data, changes);
  const diff = fieldDiff(c.data, after);
  if (!diff.length) throw new UserError(`Nothing changes on mark ${mark}${understood ? ` (understood: ${understood})` : ''}. Enter the new values in the fields.`);
  const route = classifyRoute(c.data, after, c.approved, settings.lengthTolMm);
  const checks = ruleChecks({ before: c.data, after, approved: c.approved, lengthTolMm: settings.lengthTolMm, bom: c.row ? { section: c.row.section, lengthMm: c.row.lengthMm } : null, cutting: await cuttingState(input.orderId, mark) });
  return prisma.$transaction(async (tx) => {
    const val = await tx.drawingValidation.findFirst({ where: { orderId: input.orderId, unitKind: 'PART', markNo: mark, drawingRef: c.current!.ref, deletedAt: null }, orderBy: { id: 'desc' } });
    const v = val
      ? await tx.drawingValidation.update({ where: { id: val.id }, data: { status: route.route === 'B' ? 'CLARIFICATION_AWAITED' : 'CHANGE_REQUESTED', validatedAt: null, validatedById: null, validatedByName: null, updatedAt: new Date() } })
      : await tx.drawingValidation.create({ data: { orderId: input.orderId, unitKind: 'PART', markNo: mark, drawingRef: c.current!.ref, drawingNo: c.current!.drawingNo, revision: c.current!.revision, approvedDrawingNo: c.approved?.drawingNo ?? null, approvedFileId: c.row?.approved?.file?.id ?? null, status: route.route === 'B' ? 'CLARIFICATION_AWAITED' : 'CHANGE_REQUESTED', data: json(c.data), createdByName: user.name } });
    const req = await tx.drawingChangeRequest.create({
      data: {
        orderId: input.orderId,
        markNo: mark,
        validationId: v.id,
        comment,
        route: route.route,
        routeReasons: json({ reasons: route.reasons, understood }),
        interpretedBy,
        aiCacheId,
        beforeData: json(c.data),
        afterData: json(after),
        diff: json(diff),
        checks: json(checks),
        status: route.route === 'B' ? 'ROUTE_B_OPEN' : 'PROPOSED',
        createdById: user.id,
        createdByName: user.name,
      },
    });
    await log(tx, user, 'drawing_change_requests', req.id, 'ALL_FIELDS', 'NONE (New Record)', { mark, route: route.route, reasons: route.reasons, interpretedBy, diff, comment });
    return { id: req.id, route: route.route, reasons: route.reasons, diff, checks, understood };
  });
}

/** Route A: Satya confirms the proposal -> next revision (letter), the old one superseded. */
export async function confirmRouteA(requestId: number, user: AuthUser) {
  const r = await prisma.drawingChangeRequest.findUnique({ where: { id: requestId } });
  if (!r || r.deletedAt) throw new UserError('Change request not found.');
  if (r.route !== 'A' || r.status !== 'PROPOSED') throw new UserError(`Request #${r.id} is ${r.route === 'B' ? 'a client query (Route B)' : r.status.toLowerCase()}: it cannot be confirmed here.`);
  const settings = await loadDvSettings();
  const { marks } = await markContexts(r.orderId);
  const c = marks.get(r.markNo);
  if (!c?.current) throw new UserError(`Mark ${r.markNo}: the drawing is no longer on file.`);
  const before = r.beforeData as unknown as DrawingData;
  const after = r.afterData as unknown as DrawingData;
  // Re-check with today's approved data: a value fixed by the approved drawing is never changed in Route A.
  const again = classifyRoute(before, after, c.approved, settings.lengthTolMm);
  if (again.route === 'B') {
    await prisma.$transaction(async (tx) => {
      await tx.drawingChangeRequest.update({ where: { id: r.id }, data: { route: 'B', status: 'ROUTE_B_OPEN', routeReasons: json({ ...((r.routeReasons as object) ?? {}), reasons: again.reasons }), updatedAt: new Date() } });
      if (r.validationId) await tx.drawingValidation.update({ where: { id: r.validationId }, data: { status: 'CLARIFICATION_AWAITED', updatedAt: new Date() } });
      await log(tx, user, 'drawing_change_requests', r.id, 'route', 'A', `B (refused in Route A: ${again.reasons.join('; ')})`);
    });
    throw new UserError(`Refused in Route A – moved to Route B (client query): ${again.reasons.join('; ')}`);
  }
  const rev = await issueRevision(r.orderId, r.markNo, c, after, `Rev by Satya's modification #${r.id}: ${r.comment}`.slice(0, 300), user);
  await prisma.$transaction(async (tx) => {
    await tx.drawingChangeRequest.update({ where: { id: r.id }, data: { status: 'CONFIRMED', decidedByName: user.name, decidedAt: new Date(), newDrawingFileId: rev.fileId, newRevision: rev.revision, updatedAt: new Date() } });
    await log(tx, user, 'drawing_change_requests', r.id, 'status', 'PROPOSED', `CONFIRMED – ${rev.drawingNo} Rev ${rev.revision} (file #${rev.fileId})`);
  });
  return rev;
}

export async function rejectRequest(requestId: number, reason: unknown, user: AuthUser) {
  const why = String(reason ?? '').trim();
  if (why.length < 3) throw new UserError('Give the reason.');
  return prisma.$transaction(async (tx) => {
    const r = await tx.drawingChangeRequest.findUnique({ where: { id: requestId } });
    if (!r || r.deletedAt) throw new UserError('Change request not found.');
    if (!['PROPOSED', 'ROUTE_B_OPEN'].includes(r.status)) throw new UserError(`Request #${r.id} is ${r.status.toLowerCase().replace(/_/g, ' ')}: it cannot be withdrawn now.`);
    await tx.drawingChangeRequest.update({ where: { id: r.id }, data: { status: 'CANCELLED', decidedByName: user.name, decidedAt: new Date(), updatedAt: new Date() } });
    if (r.validationId) await tx.drawingValidation.update({ where: { id: r.validationId }, data: { status: 'PENDING', updatedAt: new Date() } });
    await log(tx, user, 'drawing_change_requests', r.id, 'status', r.status, `CANCELLED: ${why}`);
    return { id: r.id };
  });
}

// ------------------------------------------------------------------ new revision

const ORDER_SELECT = { id: true, poNumber: true, docketNo: true, client: true, state: true, project: true, endClient: true, scheme: true, poDate: true, galvSpec: true } as const;

/**
 * Part drawing model of one order mark from its mapping row and drawing data (section, length, holes, bends):
 * used by a new revision (Route A / client reply) and to re-draw a stored generated part drawing that has no
 * stored model (files made before 05-12-2026) with the one-part-per-page layout.
 */
async function markPartModel(orderId: number, mark: string, c: MarkContext, data: DrawingData, ref: DrawingRef, preparedBy: string, basisNote: string | null): Promise<{ model: PartDrawingModel; parentNo: string | null }> {
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: ORDER_SELECT });
  if (!order) throw new UserError('Order not found.');
  const base = `CB/${order.docketNo ?? `ORD-${order.id}`}/PD`;
  const parentNo = c.row?.approved?.drawingNo ?? c.row?.approvedNo ?? c.approved?.drawingNo ?? null;
  const refs = await approvedRefs([parentNo], orderId);
  const pr = parentNo ? refs.get(drawingKey(parentNo)) : undefined;
  const ctx: DrawingContext = {
    company: COMPANY,
    poNumber: order.poNumber,
    client: clientLabel(order) || order.client,
    projectRef: projectRef(order),
    state: order.state ?? null,
    parent: pr ? { drawingNo: pr.drawingNo, revision: pr.revision, approvalRef: approvalRefText(pr), available: isApprovedForProduction(pr), sheet: pr.state === 'AVAILABLE' } : { drawingNo: parentNo, revision: null, approvalRef: null, available: false, sheet: false },
    finish: order.galvSpec || 'Hot-dip galvanised',
    date: new Date().toISOString().slice(0, 10),
    preparedBy,
  };
  const row = c.row;
  const prevModel = c.current?.model ?? null;
  const qty = row?.totalQty ?? prevModel?.totalQty ?? 0;
  const line: DraftBomLine = {
    mark: row?.approved?.mark ?? row?.markNo ?? prevModel?.mark ?? mark,
    member: row?.description ?? prevModel?.member ?? mark,
    item: row?.itemLabel ?? prevModel?.item ?? '',
    section: data.section ?? '',
    kgPerM: null,
    lengthMm: data.lengthMm,
    qtyPerSet: row?.qtyPerSet ?? prevModel?.qtyPerSet ?? 0,
    unitWtKg: row?.totalWtKg && qty ? Math.round((row.totalWtKg / qty) * 1000) / 1000 : null,
    wtPerSetKg: null,
    totalQty: qty,
    totalWtKg: null,
    category: 'STRUCTURE',
    group: row?.itemLabel ?? prevModel?.item ?? '',
    basis: `${row ? `Order BOM line ${row.rowNo}` : prevModel?.basis ?? 'Order BOM'}${parentNo ? ` · approved drawing ${parentNo}` : ''}${basisNote ? ` · ${basisNote}` : ''}`,
    confidence: 1,
    flags: data.holes === null ? [`Holes / notches / bends: take from the approved drawing${parentNo ? ` ${parentNo}` : ''} (not captured yet) – production to confirm`] : [],
  };
  const sets = row?.sets ?? prevModel?.sets ?? (line.qtyPerSet ? Math.round((qty / line.qtyPerSet) * 1000) / 1000 : 1);
  const bom: DraftBom = { template: 'AI_TAKEOFF', sets, lines: [line], wtPerSetKg: 0, totalWtKg: 0, openPoints: [] };
  const [model] = buildPartModels(bom, base, () => ref, ctx);
  if (!model) throw new UserError('The part drawing could not be built.');
  model.assemblyDrawingNo = prevModel?.assemblyDrawingNo ?? 'none (order BOM, no item drawing yet)';
  model.operations = [...model.operations, ...featureOperations(data)];
  model.toConfirm = model.toConfirm.filter((t) => !(data.holes && /hole/i.test(t)) && !(data.bends && /bend/i.test(t)));
  model.holes = data.holes;
  model.bends = data.bends;
  // Process stages on the sheet (Puja 07-12-2026): the mark's route + kerf.
  withStageInfo(model, await stageInfoFor(orderId), mark, line.mark);
  return { model, parentNo };
}

async function issueRevision(orderId: number, mark: string, c: MarkContext, after: DrawingData, note: string, user: AuthUser) {
  if (!s3Configured) throw new UserError('File storage (S3) is not configured on the server.');
  const cur = c.current!;
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: ORDER_SELECT });
  if (!order) throw new UserError('Order not found.');
  const base = `CB/${order.docketNo ?? `ORD-${order.id}`}/PD`;
  const drawingNo = `${base}/P-${mark.replace(/\s+/g, '')}`;
  // Letter after the highest revision of this mark's drawing (0 / batch sheet -> A).
  const own = await prisma.drawingFile.findMany({ where: { orderId, kind: 'PRODUCTION', drawingNo }, select: { revision: true } });
  const letters = [cur.revision, ...own.map((o) => o.revision)].filter((x) => /^[A-Z]+$/i.test(x)).map((x) => x.toUpperCase()).sort((a, b) => a.length - b.length || a.localeCompare(b));
  const revision = nextRevisionLetter(letters.length ? letters[letters.length - 1] : cur.revision);
  const { model, parentNo } = await markPartModel(orderId, mark, c, after, { drawingNo, rev: revision, status: 'DRAFT' }, user.name, `Rev ${revision}: ${note}`);
  const one = await PDFDocument.load(await renderGeneratedDrawingPdf(model));
  const bytes = Buffer.from(await one.save());
  const fileName = `${drawingNo.replace(/\//g, '_')}_Rev${revision}.pdf`;
  const key = await archiveFile(`drawing-files/order-${orderId}`, fileName, bytes, 'application/pdf');
  if (!key) throw new UserError('File storage is not configured on the server.');
  const saved = await saveDrawingFile(
    { kind: 'PRODUCTION', orderId, approvedDrawingId: null, drawingNo, basisDrawingNo: parentNo, revision, sheet: null, marks: [mark], fileName, s3Key: key, mimeType: 'application/pdf', sizeBytes: bytes.length, source: 'GENERATED', orderDocumentId: null },
    user,
  );
  await prisma.$transaction(async (tx) => {
    await tx.drawingFile.update({ where: { id: saved.id }, data: { meta: json({ pageMarks: [mark], pageModels: [model], revisionNote: note, supersedes: cur.ref }) } });
    // The mark's previous drawing is superseded for this mark (a batch sheet stays current for its other marks).
    if (cur.kind === 'GD') {
      await tx.generatedDrawing.update({ where: { id: cur.id }, data: { status: 'SUPERSEDED', supersededAt: new Date() } });
      await log(tx, user, 'generated_drawings', cur.id, 'status', 'CURRENT', `SUPERSEDED by ${drawingNo} Rev ${revision} (file #${saved.id})`);
    }
    const olds = await tx.drawingValidation.findMany({ where: { orderId, unitKind: 'PART', markNo: mark, deletedAt: null, status: { not: 'SUPERSEDED' } } });
    for (const o of olds) {
      await tx.drawingValidation.update({ where: { id: o.id }, data: { status: 'SUPERSEDED', updatedAt: new Date() } });
      await log(tx, user, 'drawing_validations', o.id, 'status', o.status, `SUPERSEDED by ${drawingNo} Rev ${revision}`);
    }
    const nv = await tx.drawingValidation.create({ data: { orderId, unitKind: 'PART', markNo: mark, drawingRef: `DF:${saved.id}`, drawingNo, revision, approvedDrawingNo: parentNo, approvedFileId: c.row?.approved?.file?.id ?? null, status: 'PENDING', data: json(after), createdByName: user.name } });
    await log(tx, user, 'drawing_validations', nv.id, 'ALL_FIELDS', 'NONE (New Record)', { mark, drawingNo, revision, supersedes: `${cur.drawingNo} Rev ${cur.revision} (${cur.ref})`, note });
  });
  return { fileId: saved.id, drawingNo, revision, mark };
}

// ------------------------------------------------------------------ Route B: query letter

/** Consolidate every open Route B request of the order (not yet in a letter) into one draft letter. */
export async function draftClientQuery(orderId: number, user: AuthUser) {
  const settings = await loadDvSettings();
  const reqs = await prisma.drawingChangeRequest.findMany({ where: { orderId, route: 'B', status: 'ROUTE_B_OPEN', deletedAt: null }, orderBy: { id: 'asc' } });
  if (!reqs.length) throw new UserError('No open client query (Route B) on this order.');
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { poNumber: true, client: true, state: true, project: true, endClient: true, scheme: true, poDate: true, docketNo: true } });
  if (!order) throw new UserError('Order not found.');
  const vals = await prisma.drawingValidation.findMany({ where: { id: { in: reqs.map((r) => r.validationId).filter((x): x is number => !!x) } }, select: { id: true, approvedDrawingNo: true } });
  const header = { poNumber: order.poNumber, client: clientLabel(order) || order.client, project: projectRef(order), docketNo: order.docketNo };
  const items: QueryItem[] = reqs.map((r) => ({ requestId: r.id, mark: r.markNo, approvedDrawingNo: vals.find((v) => v.id === r.validationId)?.approvedDrawingNo ?? null, comment: r.comment, diff: (r.diff as unknown as DiffRow[]) ?? [], reasons: ((r.routeReasons as { reasons?: string[] } | null)?.reasons ?? []) }));
  let body = plainQueryLetter(header, items);
  let aiUsed = false;
  if (items.length > 1) {
    const ai = await guardedAiCall<{ body?: string }>({ purpose: 'CONSOLIDATE', input: { header, items }, prompt: consolidatePrompt(header, items), schema: CONSOLIDATE_SCHEMA, enabled: settings.aiInterpret });
    if (ai?.data?.body && ai.data.body.trim().length > 40) {
      body = ai.data.body.trim().slice(0, 8000);
      aiUsed = true;
    }
  }
  return prisma.$transaction(async (tx) => {
    const q = await tx.drawingClientQuery.create({ data: { orderId, requestIds: reqs.map((r) => r.id), subject: querySubject(header), body, aiUsed, status: 'DRAFT', createdByName: user.name } });
    await tx.drawingChangeRequest.updateMany({ where: { id: { in: reqs.map((r) => r.id) } }, data: { status: 'IN_QUERY', queryId: q.id, updatedAt: new Date() } });
    await log(tx, user, 'drawing_client_queries', q.id, 'ALL_FIELDS', 'NONE (New Record)', { requests: reqs.map((r) => r.id), aiUsed, subject: q.subject });
    return { id: q.id, requests: reqs.length, aiUsed };
  });
}

export async function editQuery(queryId: number, input: { subject?: unknown; body?: unknown }, user: AuthUser) {
  const q = await prisma.drawingClientQuery.findUnique({ where: { id: queryId } });
  if (!q || q.deletedAt) throw new UserError('Query not found.');
  if (!['DRAFT', 'REJECTED'].includes(q.status)) throw new UserError(`The letter is ${q.status.toLowerCase().replace(/_/g, ' ')}: it cannot be edited.`);
  const subject = String(input.subject ?? q.subject).trim().slice(0, 300) || q.subject;
  const body = String(input.body ?? q.body).trim().slice(0, 8000) || q.body;
  await prisma.$transaction(async (tx) => {
    await tx.drawingClientQuery.update({ where: { id: q.id }, data: { subject, body, updatedAt: new Date() } });
    await log(tx, user, 'drawing_client_queries', q.id, 'body', q.body, body);
  });
  return { id: q.id };
}

/** Send the letter to Puja's approval queue (controls module). */
export async function submitQuery(queryId: number, user: AuthUser) {
  const q = await prisma.drawingClientQuery.findUnique({ where: { id: queryId } });
  if (!q || q.deletedAt) throw new UserError('Query not found.');
  if (!['DRAFT', 'REJECTED'].includes(q.status)) throw new UserError(`The letter is already ${q.status.toLowerCase().replace(/_/g, ' ')}.`);
  const order = await prisma.order.findUnique({ where: { id: q.orderId }, select: { poNumber: true, client: true } });
  const item = await submitForApproval(
    {
      source: SOURCE,
      approvalType: 'DRAWING_QUERY',
      title: `Drawing clarification to client – PO ${order?.poNumber ?? q.orderId} (${q.requestIds.length} point(s))`,
      detail: q.body.slice(0, 2000),
      refTable: REF_TABLE,
      refId: q.id,
      orderId: q.orderId,
      party: order?.client ?? null,
      href: `/factory/drawing-validation?order=${q.orderId}`,
    },
    user,
  );
  await prisma.$transaction(async (tx) => {
    await tx.drawingClientQuery.update({ where: { id: q.id }, data: { status: 'PENDING_APPROVAL', approvalItemId: item.id, approvalRemark: null, updatedAt: new Date() } });
    await log(tx, user, 'drawing_client_queries', q.id, 'status', q.status, `PENDING_APPROVAL (approval queue item #${item.id})`);
  });
  return { id: q.id, approvalItemId: item.id };
}

/**
 * Puja's decision from the approval queue. Approved = the letter is put as a DRAFT on the order's mail
 * thread (auto-send OFF: logged "would send", never mailed) and the marks become "Clarification awaited";
 * rejected = back to draft with her remark. Idempotent.
 */
export async function applyQueryDecision(queryId: number, approve: boolean, remark: string | null, by: { id: number; name: string } | null) {
  const settings = await loadDvSettings();
  return prisma.$transaction(async (tx) => {
    const q = await tx.drawingClientQuery.findUnique({ where: { id: queryId } });
    if (!q || q.status !== 'PENDING_APPROVAL') return null;
    if (!approve) {
      await tx.drawingClientQuery.update({ where: { id: q.id }, data: { status: 'REJECTED', approvalRemark: remark, updatedAt: new Date() } });
      await log(tx, by, 'drawing_client_queries', q.id, 'status', 'PENDING_APPROVAL', `REJECTED by ${by?.name ?? 'approver'}${remark ? `: ${remark}` : ''}`);
      return 'Letter sent back to draft.';
    }
    const threads = await tx.orderMailThread.findMany({ where: { orderId: q.orderId, removed: false }, orderBy: [{ lastDate: 'desc' }] });
    const thread = threads.find((t) => t.category === 'Drawings') ?? threads.find((t) => t.category === 'PO/Order') ?? threads[0] ?? null;
    // Auto-send is OFF by default (and no outbound mail is sent from here in any case): draft only.
    const sendResult = thread ? (settings.autoSend ? 'WOULD_SEND (auto-send on – mail not wired, draft only)' : 'WOULD_SEND (auto-send off – draft on the thread)') : 'NO_THREAD (no mail thread mapped to the order – send the letter by hand)';
    await tx.drawingClientQuery.update({ where: { id: q.id }, data: { status: 'DRAFT_ON_THREAD', approvedByName: by?.name ?? null, approvedAt: new Date(), approvalRemark: remark, mailThreadId: thread?.id ?? null, sendResult, updatedAt: new Date() } });
    await tx.drawingChangeRequest.updateMany({ where: { id: { in: q.requestIds }, status: 'IN_QUERY' }, data: { status: 'CLARIFICATION_AWAITED', updatedAt: new Date() } });
    await log(tx, by, 'drawing_client_queries', q.id, 'status', 'PENDING_APPROVAL', `DRAFT_ON_THREAD – approved by ${by?.name ?? 'approver'}; ${sendResult}${thread ? `; thread ${thread.threadId}` : ''}`);
    return `Letter approved – ${sendResult}.`;
  });
}

/** Apply queue decisions taken on the approval queue / WhatsApp link (read back, idempotent). */
export async function syncQueryDecisions(orderId: number | null = null) {
  const open = await prisma.drawingClientQuery.findMany({ where: { status: 'PENDING_APPROVAL', deletedAt: null, ...(orderId ? { orderId } : {}) }, select: { id: true } });
  for (const q of open) {
    const d = await queueItemDecision(SOURCE, REF_TABLE, q.id);
    if (!d || d.status === 'PENDING') continue;
    await applyQueryDecision(q.id, d.status === 'APPROVED', d.remark, d.by ? { id: 0, name: d.by } : null);
  }
}

/** The client's reply (pasted): AI suggests which query it answers and how (a person confirms each). */
export async function recordClientReply(queryId: number, replyRaw: unknown, user: AuthUser) {
  const reply = String(replyRaw ?? '').trim().slice(0, 20000);
  if (reply.length < 5) throw new UserError('Paste the client\'s reply.');
  const q = await prisma.drawingClientQuery.findUnique({ where: { id: queryId } });
  if (!q || q.deletedAt) throw new UserError('Query not found.');
  if (!['DRAFT_ON_THREAD', 'SENT', 'REPLIED'].includes(q.status)) throw new UserError(`The letter is ${q.status.toLowerCase().replace(/_/g, ' ')}: the reply can be entered after Puja approves it.`);
  const settings = await loadDvSettings();
  const reqs = await prisma.drawingChangeRequest.findMany({ where: { id: { in: q.requestIds } } });
  const items = reqs.map((r) => ({ requestId: r.id, mark: r.markNo, before: r.beforeData as unknown as DrawingData, proposed: r.afterData as unknown as DrawingData, comment: r.comment }));
  const ai = await guardedAiCall<unknown>({ purpose: 'MAP_REPLY', input: { items, reply }, prompt: mapReplyPrompt(items, reply), schema: MAP_REPLY_SCHEMA, enabled: settings.aiInterpret });
  const suggestions = replySuggestions(items, ai?.data ?? null);
  await prisma.$transaction(async (tx) => {
    await tx.drawingClientQuery.update({ where: { id: q.id }, data: { status: 'REPLIED', replyText: reply, replyAt: new Date(), replyMapping: json({ suggestions, ai: !!ai }), updatedAt: new Date() } });
    await log(tx, user, 'drawing_client_queries', q.id, 'reply_text', q.replyText, { reply: reply.slice(0, 2000), aiMapped: !!ai, suggestions: suggestions.map((s) => ({ id: s.requestId, decision: s.decision })) });
  });
  return { id: q.id, aiMapped: !!ai, suggestions };
}

/**
 * A person confirms the client's answer for one request: ACCEPTED / MODIFIED = the next revision with the
 * agreed values (the client may change approved-drawing values); REJECTED = the drawing stays, validate it
 * again. The request is resolved; the letter is resolved when all its points are.
 */
export async function resolveFromReply(input: { requestId: number; decision: unknown; changes?: ChangeSet | null; note?: unknown }, user: AuthUser) {
  const decision = String(input.decision ?? '').toUpperCase();
  if (!['ACCEPTED', 'MODIFIED', 'REJECTED'].includes(decision)) throw new UserError('Choose: accepted, modified (with values) or rejected.');
  const r = await prisma.drawingChangeRequest.findUnique({ where: { id: input.requestId } });
  if (!r || r.deletedAt) throw new UserError('Request not found.');
  if (r.route !== 'B' || r.status !== 'CLARIFICATION_AWAITED') throw new UserError(`Request #${r.id} is not awaiting the client (${r.status.toLowerCase().replace(/_/g, ' ')}).`);
  const q = r.queryId ? await prisma.drawingClientQuery.findUnique({ where: { id: r.queryId } }) : null;
  if (!q?.replyText) throw new UserError('Enter the client\'s reply on the letter first.');
  const before = r.beforeData as unknown as DrawingData;
  const after = decision === 'ACCEPTED' ? (r.afterData as unknown as DrawingData) : decision === 'MODIFIED' ? applyChanges(before, input.changes ?? {}) : before;
  if (decision === 'MODIFIED' && !fieldDiff(before, after).length) throw new UserError('Enter the values the client gave.');
  const note = String(input.note ?? '').trim().slice(0, 300);
  let rev: Awaited<ReturnType<typeof issueRevision>> | null = null;
  if (decision !== 'REJECTED') {
    const { marks } = await markContexts(r.orderId);
    const c = marks.get(r.markNo);
    if (!c?.current) throw new UserError(`Mark ${r.markNo}: the drawing is no longer on file.`);
    rev = await issueRevision(r.orderId, r.markNo, c, after, `as per client reply to letter #${q.id}${note ? ` – ${note}` : ''}`, user);
  }
  await prisma.$transaction(async (tx) => {
    await tx.drawingChangeRequest.update({ where: { id: r.id }, data: { status: 'RESOLVED', clientAnswer: `${decision}${note ? `: ${note}` : ''}`, afterData: json(after), diff: json(fieldDiff(before, after)), decidedByName: user.name, decidedAt: new Date(), newDrawingFileId: rev?.fileId ?? null, newRevision: rev?.revision ?? null, updatedAt: new Date() } });
    if (decision === 'REJECTED' && r.validationId) await tx.drawingValidation.update({ where: { id: r.validationId }, data: { status: 'PENDING', updatedAt: new Date() } });
    await log(tx, user, 'drawing_change_requests', r.id, 'status', 'CLARIFICATION_AWAITED', `RESOLVED – client ${decision.toLowerCase()}${rev ? `; ${rev.drawingNo} Rev ${rev.revision}` : '; drawing unchanged, validate again'}`);
    const left = await tx.drawingChangeRequest.count({ where: { queryId: q.id, status: { not: 'RESOLVED' }, deletedAt: null } });
    if (!left) {
      await tx.drawingClientQuery.update({ where: { id: q.id }, data: { status: 'RESOLVED', updatedAt: new Date() } });
      await log(tx, user, 'drawing_client_queries', q.id, 'status', q.status, 'RESOLVED (every point answered)');
    }
  });
  return { requestId: r.id, decision, revision: rev?.revision ?? null, drawingNo: rev?.drawingNo ?? null };
}

// ------------------------------------------------------------------ Admin override

export async function setGateOverride(input: { orderId: number; mark: string; reason: unknown; remove?: boolean }, user: AuthUser) {
  if (!isAdminRole(user.role)) throw new UserError('Only an Admin can override the drawing validation gate.');
  const mark = norm(input.mark);
  const reason = String(input.reason ?? '').trim().slice(0, 500);
  if (reason.length < 5) throw new UserError('Give the override reason.');
  return prisma.$transaction(async (tx) => {
    const cur = await tx.drawingGateOverride.findFirst({ where: { orderId: input.orderId, markNo: mark, deletedAt: null } });
    if (input.remove) {
      if (!cur) throw new UserError('No override on this mark.');
      await tx.drawingGateOverride.update({ where: { id: cur.id }, data: { deletedAt: new Date() } });
      await log(tx, user, 'drawing_gate_overrides', cur.id, 'deleted_at', `override by ${cur.byName}: ${cur.reason}`, `REMOVED: ${reason}`);
      return { mark, removed: true };
    }
    if (cur) throw new UserError(`Mark ${mark} is already overridden by ${cur.byName}.`);
    const o = await tx.drawingGateOverride.create({ data: { orderId: input.orderId, markNo: mark, reason, byId: user.id, byName: user.name } });
    await log(tx, user, 'drawing_gate_overrides', o.id, 'DRAWING VALIDATION OVERRIDE', 'NONE (New Record)', { orderId: input.orderId, mark, reason });
    return { mark, removed: false };
  });
}

// ------------------------------------------------------------------ stamped PDFs

async function validationsFor(orderId: number, refs: string[]) {
  const rows = await prisma.drawingValidation.findMany({ where: { orderId, drawingRef: { in: refs }, deletedAt: null }, orderBy: { id: 'desc' } });
  return rows;
}

const vInfo = (v: { status: string; validatedByName: string | null; validatedAt: Date | null; remarks: string | null } | undefined) => (v ? { status: v.status, by: v.validatedByName, at: v.validatedAt, remarks: v.remarks } : null);

/** Factory stamp on a generated drawing file (part batch / per-mark revision / GA). Other files unchanged. */
export async function stampDrawingFile(fileId: number, bytes: Uint8Array): Promise<Uint8Array> {
  const f = await prisma.drawingFile.findUnique({ where: { id: fileId }, select: { id: true, kind: true, source: true, orderId: true, marks: true, meta: true, approvalStatus: true, status: true, drawingNo: true } });
  // Rule 217: parts-list assembly sheets / annexure AD-00 carry their status (DRAFT until validated, superseded).
  if (f && f.kind === 'ASSEMBLY' && f.orderId && f.source === 'GENERATED') return (await import('@/modules/assembly/server/annex')).stampAdFile(f, bytes);
  // Rule 247: drawing-pack files (PD / SA / GA packs, per-mark sheets) carry their pack status in the status box.
  if (f && packMetaOf(f.meta)) {
    const { packStatusStamp } = await import('@/modules/drawingmap/server/drawingPack');
    return (await import('@/lib/fabdrawing/packRender')).stampPackStatus(bytes, packStatusStamp(f));
  }
  if (!f || !f.orderId || f.source !== 'GENERATED' || !['PRODUCTION', 'FOR_APPROVAL'].includes(f.kind)) return bytes;
  const ref = `DF:${f.id}`;
  const vals = await validationsFor(f.orderId, [ref]);
  if (f.kind === 'FOR_APPROVAL') {
    const setup = await prisma.orderSetup.findUnique({ where: { orderId: f.orderId }, select: { drawingsNeedClientApproval: true } });
    const v = vals.find((x) => x.unitKind === 'GA');
    const st = f.status === 'SUPERSEDED' ? factoryStamp({ kind: 'GA', needsClientApproval: null, clientApproved: false, validation: { status: 'SUPERSEDED', by: null, at: null, remarks: null } }) : factoryStamp({ kind: 'GA', needsClientApproval: setup?.drawingsNeedClientApproval ?? null, clientApproved: f.approvalStatus === 'APPROVED', validation: vInfo(v) });
    return applyFactoryStamps(bytes, () => st);
  }
  const marks = String(f.marks ?? '').split(',').map(norm).filter(Boolean);
  const pm = pageMarksOf(f.meta);
  const byMark = new Map<string, FactoryStamp>();
  for (const m of marks) byMark.set(m, factoryStamp({ kind: 'PART', needsClientApproval: null, clientApproved: true, validation: vInfo(vals.find((x) => x.unitKind === 'PART' && norm(x.markNo) === m)) }));
  if (pm) return applyFactoryStamps(bytes, (i) => (pm[i] ? (byMark.get(pm[i]) ?? factoryStamp({ kind: 'PART', needsClientApproval: null, clientApproved: true, validation: null })) : null));
  // No page map (older batch file): approved only when every mark on it is validated.
  const all = [...byMark.values()];
  const st = all.length && all.every((s) => s.kind === 'APPROVED') ? all[0] : factoryStamp({ kind: 'PART', needsClientApproval: null, clientApproved: true, validation: null });
  return applyFactoryStamps(bytes, () => st);
}

// ------------------------------------------------------------------ one part = one page (Puja 05-12-2026)

/** Current drawings of an order for the combined-drawing redirect, kept 20 s (a card PDF asks once per mark). */
const OWN_TTL_MS = 20_000;
const ownCache = new Map<number, { at: number; v: Promise<Map<string, CurrentDrawing>> }>();
function ownSheetsOf(orderId: number): Promise<Map<string, CurrentDrawing>> {
  const hit = ownCache.get(orderId);
  if (hit && Date.now() - hit.at < OWN_TTL_MS) return hit.v;
  const v = currentPartDrawings([orderId], prisma, { light: true });
  ownCache.set(orderId, { at: Date.now(), v });
  v.catch(() => ownCache.delete(orderId));
  if (ownCache.size > 50) for (const [k, x] of ownCache) if (Date.now() - x.at >= OWN_TTL_MS) ownCache.delete(k);
  return v;
}

/** Stored model of a generated part drawing page (meta.pageModels by page, or meta.partModel for a one-part file). */
function storedPartModel(meta: unknown, page: number): PartDrawingModel | null {
  const m = meta as { pageModels?: unknown; partModel?: unknown } | null;
  const x = (Array.isArray(m?.pageModels) ? m.pageModels[page] : undefined) ?? m?.partModel ?? null;
  return x && typeof x === 'object' && (x as { kind?: unknown }).kind === 'PART' ? (structuredClone(x) as PartDrawingModel) : null;
}

/** Drawing data (section, length, holes, bends) of every mark of an order: validated data of the current drawing, else captured features. */
export async function markGeometry(orderId: number): Promise<Map<string, DrawingData>> {
  const { marks } = await markContexts(orderId);
  return new Map([...marks].map(([m, c]) => [m, c.data]));
}
/** Slots / notches / welds per mark of the order (production drawings). */
export async function markFeatures(orderId: number): Promise<Map<string, PartFeature[]>> {
  const { marks } = await markContexts(orderId);
  return new Map([...marks].map(([m, c]) => [m, c.features]));
}
/**
 * Per mark: captured geometry (holes / bends from the drawing features – approved-sheet features first-hand, never the
 * validated data), slots / notches / welds and the mapping row (per-mark sheets, rule 216).
 */
export async function markCaptured(orderId: number): Promise<Map<string, { captured: DrawingData; features: PartFeature[]; row: MappingRow | null; sheet: MarkContext['sheet'] }>> {
  const { marks } = await markContexts(orderId);
  return new Map([...marks].map(([m, c]) => [m, { captured: c.captured, features: c.features, row: c.row, sheet: c.sheet }]));
}

/**
 * One page of a GENERATED production (part) drawing file, re-drawn with the current part-drawing layout
 * (src/lib/drawingmap/partLayout.ts: the part's dimensional view on ~70 % of the page) and stamped with the
 * mark's factory validation. Page from `pageNo` (0-based) or `mark`. The stored model is used when the file has
 * one (files from 05-12-2026); an older file is re-drawn from the mark's current drawing data only while it is
 * the mark's current drawing (else null and the stored page is served unchanged). null = not a generated part
 * drawing (uploaded sheets are never re-drawn or cropped). outside: a copy that goes outside (job-work party) –
 * no client / project name on it.
 */
export async function generatedPartPagePdf(fileId: number, pageNo: number | null, markIn: string | null, opts: { outside?: boolean; noRedirect?: boolean } = {}): Promise<Uint8Array | null> {
  const f = await prisma.drawingFile.findUnique({ where: { id: fileId }, select: { id: true, kind: true, source: true, orderId: true, marks: true, meta: true, drawingNo: true, revision: true, status: true, s3Key: true } });
  // Rule 216 (Puja 10-12-2026): a combined / multi-mark drawing is a reference only. A link to it for a mark (production
  // card, job card, stage entry: ?id=<combined>&mark=<mark>) opens the mark's own per-mark sheet once it exists.
  if (f && f.kind === 'PRODUCTION' && f.orderId && markIn && !opts.noRedirect && isCombinedFor(sheetFileFacts(f), markIn)) {
    const own = (await ownSheetsOf(f.orderId)).get(`${f.orderId}|${norm(markIn)}`);
    if (own && !own.combined && own.kind === 'DF' && own.id !== f.id) return generatedPartPagePdf(own.id, own.page, markIn, { ...opts, noRedirect: true });
  }
  if (!f || f.kind !== 'PRODUCTION' || f.source !== 'GENERATED' || !f.orderId) return null;
  // Rule 247: a drawing-pack sheet (A4, DRAWING_PACK_1112) is served as stored – never re-drawn in the A3 layout – with
  // its status (Draft – for approval / Released / Superseded / Rejected) and the factory validation in the status box.
  if (packMetaOf(f.meta)) {
    const v = f.status === 'CURRENT' ? (await validationsFor(f.orderId, [`DF:${f.id}`])).find((x) => x.unitKind === 'PART') : undefined;
    const st = f.status === 'CURRENT' ? factoryStamp({ kind: 'PART', needsClientApproval: null, clientApproved: true, validation: vInfo(v) }) : null;
    const { packSheetPdf } = await import('@/modules/drawingmap/server/drawingPack');
    return packSheetPdf(f, pageNo, markIn, st ? st.lines.slice(0, 2).join(' – ') : null, !!opts.outside);
  }
  const pm = pageMarksOf(f.meta);
  const marks = [...new Set(String(f.marks ?? '').split(',').map(norm).filter(Boolean))];
  const hasPartModel = !!(f.meta as { partModel?: unknown } | null)?.partModel;
  // A file with no page map is one part (per-mark revision, part code drawing) – unless it is an old multi-page batch.
  const onePart = !pm && (hasPartModel || f.drawingNo.startsWith('CB/PC/') || marks.length === 1);
  if (!pm && !onePart) return null; // old multi-page batch without a page map: served as stored
  // The caller's mark may be the BOM mark while the page map holds the approved-drawing mark: page wins then.
  const want = markIn ? norm(markIn) : null;
  let page = want && pm ? pm.indexOf(want) : -1;
  if (page < 0 && pageNo !== null) page = pageNo;
  if (page < 0 && !pm) page = 0;
  if (page < 0 && pm?.length === 1) page = 0;
  if (page < 0 && want && pm && marks.includes(want)) {
    // BOM mark of a batch file whose page map holds the approved-drawing mark of that BOM line.
    const approvedMark = (await markContexts(f.orderId)).marks.get(want)?.row?.approved?.mark;
    if (approvedMark) page = pm.indexOf(norm(approvedMark));
  }
  if (page < 0 || (pm ? page >= pm.length : page > 0)) return null;
  const pageMark = pm ? pm[page] : want && marks.includes(want) ? want : (marks[0] ?? null);
  if (!pageMark) return null;
  const mark = want && (!pm || pm[page] === want || marks.includes(want)) ? want : pageMark;
  const ref = `DF:${f.id}`;
  let model = storedPartModel(f.meta, page);
  let c: MarkContext | null = null;
  if (!model || model.holes === undefined || model.features === undefined) {
    const ctxs = (await markContexts(f.orderId)).marks;
    c = ctxs.get(mark) ?? ctxs.get(pageMark) ?? null;
  }
  const isCurrent = c?.current?.ref === ref;
  if (!model) {
    if (!c || !isCurrent) return null;
    const drawingNo = f.drawingNo.includes('/P-') || f.drawingNo.startsWith('CB/PC/') ? f.drawingNo : `${f.drawingNo}/P-${mark.replace(/\s+/g, '')}`;
    model = (await markPartModel(f.orderId, mark, c, c.data, { drawingNo, rev: f.revision, status: f.drawingNo.startsWith('CB/PC/') ? 'RELEASED' : 'DRAFT' }, 'system', null)).model;
  } else if (model.holes === undefined && c && isCurrent) {
    // Stored before holes were drawn: the mark's current (validated / captured) holes and bends.
    model.holes = c.data.holes;
    model.bends = c.data.bends;
  }
  // Production drawing (Puja 05-12-2026): slots / notches / welds of the mark, re-read on every open.
  if (model.features === undefined && c) {
    model.features = c.features;
    if (c.features.length) model.operations = [...model.operations, ...featureOps(c.features)];
  }
  if (f.status !== 'CURRENT') model.ref = { ...model.ref, status: 'SUPERSEDED' };
  if (opts.outside) model.ctx = { ...model.ctx, client: null, projectRef: null };
  // Stored before the process stages (Puja 07-12-2026): the mark's route / kerf at render time (stored meta unchanged).
  if (model.route == null || model.kerfMm == null) withStageInfo(model, await stageInfoFor(f.orderId), mark, pageMark, model.mark);
  const bytes = await renderGeneratedDrawingPdf(model);
  const vs = (await validationsFor(f.orderId, [ref])).filter((x) => x.unitKind === 'PART');
  const v = vs.find((x) => norm(x.markNo) === mark) ?? vs.find((x) => norm(x.markNo) === pageMark);
  const st = factoryStamp({ kind: 'PART', needsClientApproval: null, clientApproved: true, validation: f.status !== 'CURRENT' ? { status: 'SUPERSEDED', by: null, at: null, remarks: null } : vInfo(v), holesMissing: model.holes == null });
  return applyFactoryStamps(bytes, () => st);
}

/** Factory stamp on a drawing-capture generated part drawing (generated_drawings). */
export async function stampGeneratedDrawing(id: number, bytes: Uint8Array): Promise<Uint8Array> {
  const d = await prisma.generatedDrawing.findUnique({ where: { id }, select: { id: true, orderId: true, kind: true, markNo: true, status: true } });
  if (!d?.orderId || d.kind !== 'PART' || !d.markNo) return bytes;
  const v = (await validationsFor(d.orderId, [`GD:${d.id}`])).find((x) => x.unitKind === 'PART');
  const st = factoryStamp({ kind: 'PART', needsClientApproval: null, clientApproved: true, validation: d.status === 'SUPERSEDED' ? { status: 'SUPERSEDED', by: null, at: null, remarks: null } : vInfo(v) });
  return applyFactoryStamps(bytes, () => st);
}

// ------------------------------------------------------------------ part drawing approval (order tab, user 04-12-2026)

export type PartApprovalStatus = 'TO_APPROVE' | 'APPROVED' | 'COMMENTS' | 'NOT_MAPPED' | 'BOUGHT_OUT';

export interface PartApprovalRow {
  mark: string;
  pieceIds: number[];
  partCode: string | null;
  member: string | null;
  qty: number | null;
  /** combined = only a combined / multi-mark drawing (rule 216: reference only, per-mark sheet to make). */
  partDrawing: { label: string; url: string; combined?: boolean } | null;
  /** "Reference: combined drawing <no.>" (rule 216). */
  reference?: { label: string; url: string } | null;
  approvedDrawing: { label: string; url: string } | null;
  /** Client files attached "to confirm" (unclear drawing no. / revision) for this mark or order-level (Puja 10-12-2026). */
  approvedToConfirm?: ToConfirmFile[];
  status: PartApprovalStatus;
  statusText: string;
  approvedBy: string | null;
  approvedAt: string | null;
  comment: string | null;
  /** Current geometry of the part drawing (pre-fills the Modify proposal). */
  data: DrawingData | null;
  /** COMMENTS row that is a client query (Route B) rather than our next revision (Route A). */
  query: boolean;
  /** Client-approved sheet of the mark (sheet-wise validation, Puja 06-12-2026); null = not mapped. */
  sheetKey: string | null;
  sheetLabel: string | null;
  /** Why the mark does not match its approved sheet (drawing-map flags); empty = matches. */
  mismatch: string[];
  /**
   * Approved via (item) (backlog 1.5): validated against the item sheet, the drawing's own sheet still awaited – counted
   * as "own <utility> sheet awaited" so it is chased; never holds production.
   */
  ownSheet?: { drawingNo: string; via: string; utility: string | null } | null;
  /** Why the mark is not mapped (backlog 1.6); null = mapped. BOUGHT_OUT = no drawing needed. */
  notMapped?: { reason: NotMappedReason; text: string } | null;
}
export interface PartApprovalGroup {
  itemKey: string;
  itemLabel: string;
  qty: number | null;
  parts: number;
  approved: number;
  rows: PartApprovalRow[];
}

/**
 * Approver of part drawings (user 04-12-2026): Admin (Puja) and the factory user Satya only – a Production user with
 * the "Drawing editor" tick (Drawing Library → technical users). Other factory users (Kalyan, Avijit) view only.
 */
export async function canApproveParts(user: { id: number; role: string }): Promise<boolean> {
  if (isAdminRole(user.role)) return true;
  if (!hasAnyRole(user.role, ['Production'])) return false; // combined roles too (Tanmoy: User+Production+Costing)
  const u = await prisma.user.findUnique({ where: { id: user.id }, select: { drawingEditor: true } });
  return !!u?.drawingEditor;
}
async function assertApprover(user: AuthUser) {
  if (!(await canApproveParts(user))) throw new UserError('Only Puja (Admin) and Tanmay can approve part drawings – you can view.');
}

/**
 * Item-wise part drawings of an order with their approval state: one row per mark (its BOM lines together), the
 * part drawing and the client approved / pre-approved drawing sheet of THAT item (approved drawing → BOM item →
 * part code). A part with no mapped approved sheet is "Not mapped" (never blank).
 */
export async function partApprovalView(orderId: number, user: AuthUser): Promise<{ groups: PartApprovalGroup[]; counts: Record<PartApprovalStatus, number>; canApprove: boolean; hasItemBom: boolean }> {
  // Speed 24-12-2026: the mark contexts (≈ 25 round trips) read once for the two auto steps and the view – read again
  // only after an auto step wrote a validation (or failed part-way), as the contexts carry the validated data.
  const ctx0 = await markContexts(orderId).catch(() => undefined);
  const done = await autoApproveFromPrior(orderId, ctx0).catch((e) => (console.error('[part approval] auto-approve', e), null));
  const clean = !!done && !done.length;
  const puja = await autoValidateForPuja(orderId, clean ? ctx0 : undefined).catch((e) => (console.error('[part approval] Puja auto-validate', e), null));
  const { marks, mapping } = ctx0 && clean && puja && !puja.validated.length ? ctx0 : await markContexts(orderId);
  const [vals, reqs] = await Promise.all([
    prisma.drawingValidation.findMany({ where: { orderId, unitKind: 'PART', deletedAt: null }, orderBy: { id: 'desc' } }),
    prisma.drawingChangeRequest.findMany({ where: { orderId, deletedAt: null, status: { in: ['PROPOSED', ...OPEN_ROUTE_B] } }, orderBy: { id: 'desc' } }),
  ]);
  const byMark = new Map<string, typeof mapping.rows>();
  for (const r of mapping.rows) {
    const m = norm(r.markNo);
    if (m) byMark.set(m, [...(byMark.get(m) ?? []), r]);
  }
  const groups = new Map<string, PartApprovalGroup>();
  const counts: Record<PartApprovalStatus, number> = { TO_APPROVE: 0, APPROVED: 0, COMMENTS: 0, NOT_MAPPED: 0, BOUGHT_OUT: 0 };
  for (const [m, rows] of byMark) {
    const r0 = rows[0];
    const c = marks.get(m);
    const cur = c?.current ?? null;
    const v = cur ? vals.find((x) => norm(x.markNo) === m && x.drawingRef === cur.ref) : null;
    const req = reqs.find((x) => norm(x.markNo) === m);
    const apprFile = r0.approved?.file ?? null;
    // Approved via (item) (Puja 09-12-2026): the item sheet stands in for the drawing's own sheet, which is still awaited.
    const viaItem = r0.approved?.via ?? null;
    const approvedDrawing = apprFile ? { label: viaItem ? `${viaItem} r${apprFile.revision} (client's approved item sheet for ${r0.approved!.drawingNo}) · mark ${r0.approved!.mark}` : `${r0.approved!.drawingNo} r${apprFile.revision}${apprFile.sheet ? ` · sheet ${apprFile.sheet}` : ''} · mark ${r0.approved!.mark}`, url: `/api/drawings/open?id=${apprFile.id}` } : null;
    // Puja 16-12-2026: the client's approval with the item sheet is on file (SBPDCL letter 2333, told to Lanarsy on 09-12 as the
    // inspection basis) = approved, no own sheet is awaited. Only an item approval without its sheet is still chased.
    const ownSheet = viaItem && !apprFile ? { drawingNo: r0.approved!.drawingNo, via: viaItem, utility: r0.approved!.utility ?? null } : null;
    // Backlog 1.6: bought-outs need no drawing; a not-mapped mark says why (no drawing no. / not in the library / mark not
    // on the sheet / sheet not on file / part drawing not generated).
    const boughtOut = rows.every((x) => x.boughtOut);
    const reason = notMappedReason({ boughtOut, approvedMiss: r0.approvedMiss, sheetOnFile: !!apprFile, partDrawing: !!cur });
    const reasonText = (k: NotMappedReason) =>
      k === 'NOT_IN_LIBRARY'
        ? `drawing ${r0.approvedNo} not in the library`
        : k === 'MARK_NOT_ON_SHEET'
          ? `mark ${r0.markNo} not found on ${r0.approvedNo}`
          : k === 'SHEET_NOT_ON_FILE' && r0.approvedNo
            ? `approved sheet of ${r0.approvedNo} not on file`
            : NOT_MAPPED_TEXT[k];
    let status: PartApprovalStatus;
    let statusText: string;
    if (boughtOut) {
      status = 'BOUGHT_OUT';
      statusText = 'Bought-out – no drawing needed';
    } else if (!approvedDrawing) {
      status = 'NOT_MAPPED';
      statusText = `Not mapped – ${reasonText(reason ?? 'SHEET_NOT_ON_FILE')} (flagged to Puja)`;
    } else if (v?.status === 'VALIDATED') {
      status = 'APPROVED';
      const when = v.validatedAt ? v.validatedAt.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
      statusText = ownSheet ? `Validated via item ${ownSheet.via} – own sheet ${ownSheet.drawingNo} awaited · ${v.validatedByName ?? '–'}, ${when}` : `Approved by ${v.validatedByName ?? '–'}, ${when}`;
    } else if (req || v?.status === 'CHANGE_REQUESTED' || v?.status === 'CLARIFICATION_AWAITED') {
      status = 'COMMENTS';
      statusText = req?.route === 'B' || v?.status === 'CLARIFICATION_AWAITED' ? 'Asked client – waiting (via Puja)' : 'Comments pending – back for revision';
    } else {
      status = 'TO_APPROVE';
      statusText = !cur ? 'Part drawing not generated yet' : ownSheet ? `To validate via item ${ownSheet.via} – own sheet ${ownSheet.drawingNo} awaited` : 'To approve';
    }
    counts[status]++;
    const row: PartApprovalRow = {
      mark: r0.markNo,
      pieceIds: rows.map((r) => r.pieceId),
      partCode: rows.find((r) => r.partCode)?.partCode ?? null,
      member: r0.description,
      qty: rows.reduce((t, r) => t + (r.totalQty ?? 0), 0) || null,
      partDrawing: cur ? { label: `${cur.drawingNo} r${cur.revision}`, url: drawingUrl(cur), ...(cur.combined ? { combined: true } : {}) } : null,
      reference: referenceOf(cur),
      approvedDrawing,
      // Client files attached to this mark / the order "to confirm" (Puja 10-12-2026) – shown amber, never approved.
      approvedToConfirm: toConfirmForMark(mapping.toConfirm ?? [], r0.markNo),
      status,
      statusText,
      approvedBy: v?.status === 'VALIDATED' ? v.validatedByName : null,
      approvedAt: v?.status === 'VALIDATED' && v.validatedAt ? v.validatedAt.toISOString() : null,
      comment: req?.comment ?? (v?.status === 'CHANGE_REQUESTED' ? v.remarks : null) ?? null,
      data: c?.data ?? null,
      query: status === 'COMMENTS' && (req?.route === 'B' || v?.status === 'CLARIFICATION_AWAITED'),
      sheetKey: apprFile ? `F${apprFile.id}` : null,
      sheetLabel: apprFile ? `${r0.approved!.drawingNo} r${apprFile.revision}${apprFile.sheet ? ` · sheet ${apprFile.sheet}` : ''}` : null,
      mismatch: [...new Set(rows.flatMap((x) => x.flags.filter((f) => (SHEET_MISMATCH_FLAGS as readonly string[]).includes(f.code)).map((f) => `${x.markNo}: ${f.text}`)))],
      ownSheet,
      notMapped: reason ? { reason, text: reasonText(reason) } : null,
    };
    const g = groups.get(r0.itemKey) ?? { itemKey: r0.itemKey, itemLabel: r0.itemLabel, qty: r0.sets ?? null, parts: 0, approved: 0, rows: [] };
    g.parts++;
    if (status === 'APPROVED') g.approved++;
    g.rows.push(row);
    groups.set(r0.itemKey, g);
  }
  for (const g of groups.values()) g.rows.sort((a, b) => a.mark.localeCompare(b.mark, undefined, { numeric: true }));
  return { groups: [...groups.values()], counts, canApprove: await canApproveParts(user), hasItemBom: mapping.rows.some((r) => r.itemBomId) };
}

/** Approve part drawings (one mark, or every open part of an item): validated = released to production cards. */
export async function approveParts(orderId: number, marksIn: string[], user: AuthUser): Promise<string> {
  await assertApprover(user);
  const marks = [...new Set(marksIn.map(norm).filter(Boolean))];
  if (!marks.length) throw new UserError('Choose the part(s) to approve.');
  const done: string[] = [];
  const skipped: string[] = [];
  for (const m of marks) {
    try {
      await validateDrawing({ orderId, unitKind: 'PART', key: m }, user);
      done.push(m);
    } catch (e) {
      skipped.push(`${m}: ${(e as Error).message}`);
    }
  }
  // The part list (indent) check of the same lines is accepted too where nothing blocks it.
  if (done.length) {
    try {
      const { loadMapping: lm } = await import('@/modules/drawingmap/server/load');
      const { acceptLines } = await import('@/modules/drawingmap/server/validation');
      const map = await lm(orderId, { sync: false });
      const ids = map.rows.filter((r) => done.includes(norm(r.markNo)) && !r.blocking && r.validationState !== 'ACCEPTED' && r.validationState !== 'CORRECTED').map((r) => r.pieceId);
      if (ids.length) await acceptLines(orderId, ids, user);
    } catch (e) {
      skipped.push(`part list: ${(e as Error).message}`);
    }
  }
  summaryCache = null;
  return `${done.length} part(s) approved by ${user.name}.${skipped.length ? ` Not approved: ${skipped.slice(0, 5).join('; ')}` : ''}`;
}

/** Comment on a part drawing: back for revision ("Comments pending"); the text is always kept. */
export async function commentPart(orderId: number, markIn: string, commentIn: unknown, user: AuthUser): Promise<string> {
  await assertApprover(user);
  const mark = norm(markIn);
  const comment = String(commentIn ?? '').trim().slice(0, 2000);
  if (comment.length < 3) throw new UserError('Write the comment.');
  try {
    const r = await requestChange({ orderId, mark, comment }, user);
    return r.route === 'B' ? `Mark ${mark}: the comment needs the client – a query goes to Puja first.` : `Mark ${mark}: comment saved – drawing goes back for revision.`;
  } catch (e) {
    // The AI could not turn the comment into a change (or is off): keep the text, status "Comments pending".
    const { marks } = await markContexts(orderId);
    const c = marks.get(mark);
    if (!c?.current) throw e;
    await prisma.$transaction(async (tx) => {
      const prev = await tx.drawingValidation.findFirst({ where: { orderId, unitKind: 'PART', markNo: mark, drawingRef: c.current!.ref, deletedAt: null }, orderBy: { id: 'desc' } });
      const row = prev
        ? await tx.drawingValidation.update({ where: { id: prev.id }, data: { status: 'CHANGE_REQUESTED', remarks: comment, validatedAt: null, validatedById: null, validatedByName: null, updatedAt: new Date() } })
        : await tx.drawingValidation.create({ data: { orderId, unitKind: 'PART', markNo: mark, drawingRef: c.current!.ref, drawingNo: c.current!.drawingNo, revision: c.current!.revision, approvedDrawingNo: c.approved?.drawingNo ?? null, approvedFileId: c.row?.approved?.file?.id ?? null, status: 'CHANGE_REQUESTED', remarks: comment, data: json(c.data), createdByName: user.name } });
      await log(tx, user, 'drawing_validations', row.id, 'COMMENT', prev?.status ?? 'NONE', { mark, comment });
    });
    return `Mark ${mark}: comment saved – drawing goes back for revision.`;
  }
}

/** Ask the client about a part: a query letter that waits for Admin approval (approval queue) before it is sent. */
export async function askClientPart(orderId: number, markIn: string, questionIn: unknown, user: AuthUser): Promise<string> {
  await assertApprover(user);
  const mark = norm(markIn);
  const question = String(questionIn ?? '').trim().slice(0, 2000);
  if (question.length < 5) throw new UserError('Write the question for the client.');
  const { marks } = await markContexts(orderId);
  const c = marks.get(mark);
  if (!c?.current) throw new UserError(`Mark ${mark}: no part drawing yet.`);
  const busy = await prisma.drawingChangeRequest.findFirst({ where: { orderId, markNo: mark, deletedAt: null, status: { in: ['PROPOSED', ...OPEN_ROUTE_B] } } });
  if (busy) throw new UserError(`Mark ${mark}: request #${busy.id} is still open.`);
  await prisma.$transaction(async (tx) => {
    const prev = await tx.drawingValidation.findFirst({ where: { orderId, unitKind: 'PART', markNo: mark, drawingRef: c.current!.ref, deletedAt: null }, orderBy: { id: 'desc' } });
    const v = prev
      ? await tx.drawingValidation.update({ where: { id: prev.id }, data: { status: 'CLARIFICATION_AWAITED', validatedAt: null, validatedById: null, validatedByName: null, updatedAt: new Date() } })
      : await tx.drawingValidation.create({ data: { orderId, unitKind: 'PART', markNo: mark, drawingRef: c.current!.ref, drawingNo: c.current!.drawingNo, revision: c.current!.revision, approvedDrawingNo: c.approved?.drawingNo ?? null, approvedFileId: c.row?.approved?.file?.id ?? null, status: 'CLARIFICATION_AWAITED', data: json(c.data), createdByName: user.name } });
    const req = await tx.drawingChangeRequest.create({ data: { orderId, markNo: mark, validationId: v.id, comment: question, route: 'B', routeReasons: json({ reasons: ['Asked client from the order part approval'], understood: null }), interpretedBy: 'FORM', beforeData: json(c.data), afterData: json(c.data), diff: json([]), status: 'ROUTE_B_OPEN', createdById: user.id, createdByName: user.name } });
    await log(tx, user, 'drawing_change_requests', req.id, 'ALL_FIELDS', 'NONE (New Record)', { mark, route: 'B', question });
  });
  const q = await draftClientQuery(orderId, user);
  await submitQuery(q.id, user);
  return `Mark ${mark}: client query drafted and sent to Puja for approval – nothing goes to the client before that.`;
}

/**
 * Modify (user 04-12-2026): a proposal to edit the auto-generated part drawing – new section / length / holes / bends
 * with a reason. Goes through the change request: within the approved drawing = new revision after confirmation
 * (Route A); anything that departs from the client's approved drawing = client query via Puja (Route B).
 */
export async function modifyPart(orderId: number, markIn: string, changes: ChangeSet, reasonIn: unknown, user: AuthUser): Promise<string> {
  await assertApprover(user);
  const mark = norm(markIn);
  const reason = String(reasonIn ?? '').trim();
  if (reason.length < 3) throw new UserError('Give the reason for the modification.');
  if (!Object.keys(changes).length) throw new UserError('Enter the new value(s): section, length, holes or bends.');
  const r = await requestChange({ orderId, mark, comment: reason, changes }, user);
  return r.route === 'B'
    ? `Mark ${mark}: modification departs from the approved drawing – client query, Puja approves first.`
    : `Mark ${mark}: modification proposed (${r.diff.length} change(s)) – confirm it to make the new revision.`;
}

// ------------------------------------------------------------------ item part drawings (combined PDF / side-by-side / AI check)

export interface ItemPartDrawing {
  mark: string;
  partCode: string | null;
  member: string | null;
  qty: number | null;
  current: { kind: 'DF' | 'GD'; id: number; page: number | null; drawingNo: string; revision: string } | null;
  data: DrawingData | null;
}

/** The part drawings of one item (BOM item / structure) of an order, with the item's approved drawing sheet. */
export async function itemPartDrawings(orderId: number, itemKey: string): Promise<{ itemLabel: string; parts: ItemPartDrawing[]; approved: { fileId: number; label: string } | null }> {
  const { marks, mapping } = await markContexts(orderId);
  const rows = mapping.rows.filter((r) => r.itemKey === itemKey);
  if (!rows.length) throw new UserError('Item not found on this order.');
  const byMark = new Map<string, typeof rows>();
  for (const r of rows) {
    const m = norm(r.markNo);
    if (m) byMark.set(m, [...(byMark.get(m) ?? []), r]);
  }
  const parts: ItemPartDrawing[] = [...byMark.entries()]
    .map(([m, rs]) => {
      const c = marks.get(m);
      const cur = c?.current ?? null;
      return {
        mark: rs[0].markNo,
        partCode: rs.find((r) => r.partCode)?.partCode ?? null,
        member: rs[0].description,
        qty: rs.reduce((t, r) => t + (r.totalQty ?? 0), 0) || null,
        current: cur ? { kind: cur.kind, id: cur.id, page: cur.page, drawingNo: cur.drawingNo, revision: cur.revision } : null,
        data: c?.data ?? null,
      };
    })
    .sort((a, b) => a.mark.localeCompare(b.mark, undefined, { numeric: true }));
  const withFile = rows.find((r) => r.approved?.file);
  const f = withFile?.approved?.file ?? null;
  return { itemLabel: rows[0].itemLabel, parts, approved: f ? { fileId: f.id, label: `${withFile!.approved!.drawingNo} r${f.revision}${f.sheet ? ` · sheet ${f.sheet}` : ''}` } : null };
}

// ------------------------------------------------------------------ drawing validation list (all open orders, user 04-12-2026)

export type DvListTab = 'TO_VALIDATE' | 'VALIDATED' | 'COMMENTS' | 'QUERY' | 'NOT_MAPPED' | 'BOUGHT_OUT';
export interface DvListGroup {
  orderId: number;
  poNumber: string;
  client: string | null;
  due: string | null;
  itemKey: string;
  itemLabel: string;
  qty: number | null;
  parts: number;
  validated: number;
  rows: (PartApprovalRow & { tab: DvListTab })[];
}

/**
 * Drawing validation page, opened directly (user 04-12-2026): every open order with a BOM, item-wise, each part in one
 * tab – To validate | Validated | Comments pending (Route A) | Client query (Route B) | Not mapped (no approved sheet, or
 * part drawing not generated yet). Same data and rules as the order's part approval (partApprovalView).
 */
export async function dvValidationList(user: AuthUser, orderId: number | null): Promise<{ groups: DvListGroup[]; counts: Record<DvListTab, number>; canValidate: boolean; isAdmin: boolean; orders: { id: number; poNumber: string; client: string | null }[]; sheets: DvSheetOrder[]; summary: ToValidateSummary; notMappedByOrder: { order: string; marks: number; text: string }[] }> {
  // Speed 24-12-2026: the drawing library is read once for all orders of the list (readMemo), not once per order.
  return withReadMemo(() => dvValidationListInner(user, orderId));
}
async function dvValidationListInner(user: AuthUser, orderId: number | null): Promise<{ groups: DvListGroup[]; counts: Record<DvListTab, number>; canValidate: boolean; isAdmin: boolean; orders: { id: number; poNumber: string; client: string | null }[]; sheets: DvSheetOrder[]; summary: ToValidateSummary; notMappedByOrder: { order: string; marks: number; text: string }[] }> {
  const orders = await prisma.$queryRaw<{ id: number; po: string; client: string | null; due: Date | null; utility: string | null; state: string | null }[]>(Prisma.sql`
    SELECT o.id, o.po_number AS po, ${CLIENT_LABEL_SQL} AS client, o.delivery_due AS due,
           d.utility, coalesce(nullif(o.state, ''), d.delivery_state, d.state) AS state
    FROM orders o LEFT JOIN "docket-party-name" d ON d.id = o.docket_id
    WHERE o.cancel_status IS NULL AND EXISTS (SELECT 1 FROM bom_uploads u WHERE u.order_id = o.id)
    ORDER BY o.delivery_due NULLS LAST, o.id`);
  const counts: Record<DvListTab, number> = { TO_VALIDATE: 0, VALIDATED: 0, COMMENTS: 0, QUERY: 0, NOT_MAPPED: 0, BOUGHT_OUT: 0 };
  const groups: DvListGroup[] = [];
  // Approved Drawings master with a current sheet: the fallback match by client / utility + state + item type.
  const masters = await prisma.$queryRaw<{ drawingNo: string; revision: string; utility: string; state: string | null; itemType: string; fileId: number; sheet: string | null }[]>(Prisma.sql`
    SELECT a.drawing_no AS "drawingNo", a.revision, a.utility, a.state, a.item_type AS "itemType", f.id AS "fileId", f.sheet
    FROM approved_drawings a JOIN drawing_files f ON f.approved_drawing_id = a.id AND f.kind = 'APPROVED' AND f.status = 'CURRENT'
    WHERE a.status = 'APPROVED'`).catch(() => []);
  const words = (s: string | null) => new Set(String(s ?? '').toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length > 1));
  const masterFor = (utility: string | null, state: string | null, item: string) => {
    const iw = words(item);
    let best: { m: (typeof masters)[number]; score: number } | null = null;
    for (const m of masters) {
      if (!utility || m.utility.trim().toUpperCase() !== utility.trim().toUpperCase()) continue;
      if (m.state && state && m.state.trim().toUpperCase() !== state.trim().toUpperCase()) continue;
      const mw = words(m.itemType);
      const common = [...iw].filter((w) => mw.has(w)).length;
      const score = common / Math.max(1, Math.min(iw.size, mw.size));
      if (score >= 0.6 && (!best || score > best.score)) best = { m, score };
    }
    return best?.m ?? null;
  };
  let canValidate = false;
  // Speed 24-12-2026: the orders' views are read 8 side by side (one by one = ~20 Neon round trips per order, ~85 s);
  // they are then used in the same order as before.
  const picked = orders.filter((o) => !orderId || o.id === orderId);
  const views = new Map<number, Awaited<ReturnType<typeof partApprovalView>> | null>();
  let nextIdx = 0;
  await Promise.all(Array.from({ length: Math.min(8, picked.length) }, async () => {
    while (nextIdx < picked.length) {
      const o = picked[nextIdx++];
      views.set(o.id, await partApprovalView(o.id, user).catch((e) => {
        console.error('[drawing validation list]', o.id, e);
        return null;
      }));
    }
  }));
  for (const o of orders) {
    if (orderId && o.id !== orderId) continue;
    const v = views.get(o.id) ?? null;
    if (!v) continue;
    canValidate = v.canApprove;
    for (const g of v.groups) {
      const fb = g.rows.some((r) => !r.approvedDrawing) ? masterFor(o.utility, o.state, g.itemLabel) : null;
      const rows = g.rows.map((r0) => {
        const r = !r0.approvedDrawing && fb ? { ...r0, approvedDrawing: { label: `${fb.drawingNo} r${fb.revision}${fb.sheet ? ` · sheet ${fb.sheet}` : ''} (master: ${fb.itemType})`, url: `/api/drawings/open?id=${fb.fileId}` }, sheetKey: `F${fb.fileId}`, sheetLabel: `${fb.drawingNo} r${fb.revision}${fb.sheet ? ` · sheet ${fb.sheet}` : ''}`, status: r0.status === 'NOT_MAPPED' ? ('TO_APPROVE' as const) : r0.status } : r0;
        // Bought-outs (BO-x bolts, JB-x boxes) need no drawing: their own tab, never in the not-mapped count (backlog 1.6).
        const tab: DvListTab = r.status === 'BOUGHT_OUT' ? 'BOUGHT_OUT' : !r.partDrawing || r.status === 'NOT_MAPPED' ? 'NOT_MAPPED' : r.status === 'APPROVED' ? 'VALIDATED' : r.status === 'COMMENTS' ? (r.query ? 'QUERY' : 'COMMENTS') : 'TO_VALIDATE';
        counts[tab]++;
        // A master sheet found by the fallback leaves only the part drawing to make.
        const notMapped = tab === 'NOT_MAPPED' ? (r0.approvedDrawing || !fb ? r0.notMapped : { reason: 'PART_DRAWING' as const, text: NOT_MAPPED_TEXT.PART_DRAWING }) : tab === 'BOUGHT_OUT' ? r0.notMapped : null;
        // Own sheet awaited: the library row's utility, else the order's (SBPDCL on Lanarsy PO 112).
        const ownSheet = r.ownSheet ? { ...r.ownSheet, utility: r.ownSheet.utility || o.utility || null } : null;
        return { ...r, tab, notMapped, ownSheet };
      });
      groups.push({ orderId: o.id, poNumber: o.po, client: o.client, due: o.due ? o.due.toISOString().slice(0, 10) : null, itemKey: g.itemKey, itemLabel: g.itemLabel, qty: g.qty, parts: g.parts, validated: g.approved, rows });
    }
  }
  if (!orderId && !groups.length) canValidate = await canApproveParts(user);
  const sheets = sheetsOf(groups);
  // Fix 24: not-mapped marks join the one count line, due = the order's delivery date.
  const notMapped = groups.map((g) => ({ orderId: g.orderId, due: g.due, marks: g.rows.filter((r) => r.tab === 'NOT_MAPPED').length }));
  // Own client sheet still awaited (validated via the item sheet) – kept as its own count per utility ("own SBPDCL sheet
  // awaited: N") so HT-014, HT-028 … are chased; these marks validate against the item sheet and never hold production.
  const ownSheetBy = ownSheetCounts(groups.flatMap((g) => g.rows));
  const summary = { ...toValidateSummary(sheets, notMapped), ownSheetAwaited: ownSheetBy.reduce((t, x) => t + x.marks, 0), ownSheetBy };
  summaryCache = orderId ? summaryCache : { at: Date.now(), value: summary };
  // Backlog 1.6: the not-mapped marks by order and reason (the list to tag manually after the auto-map rules).
  const notMappedByOrder = byOrderText(groups.flatMap((g) => g.rows.filter((r) => r.tab === 'NOT_MAPPED' && r.notMapped).map((r) => ({ order: g.poNumber, reason: r.notMapped!.reason }))));
  return { groups, counts, canValidate, isAdmin: isAdminRole(user.role), orders: orders.map((o) => ({ id: o.id, poNumber: o.po, client: o.client })), sheets, summary, notMappedByOrder };
}

/** Sheet-wise view of the list (Puja 06-12-2026): per order, its approved sheets with marks to validate. */
export interface DvSheetOrder { orderId: number; poNumber: string; client: string | null; due: string | null; groups: SheetGroup[] }
function sheetsOf(groups: DvListGroup[]): DvSheetOrder[] {
  const by = new Map<number, { o: DvListGroup; rows: DvListGroup['rows'] }>();
  for (const g of groups) {
    const x = by.get(g.orderId) ?? { o: g, rows: [] };
    x.rows.push(...g.rows.filter((r) => r.tab !== 'BOUGHT_OUT' && (r.tab !== 'NOT_MAPPED' || r.approvedDrawing)));
    by.set(g.orderId, x);
  }
  return [...by.values()]
    .map(({ o, rows }) => ({
      orderId: o.orderId, poNumber: o.poNumber, client: o.client, due: o.due,
      groups: sheetGroups(rows.map((r) => ({ mark: r.mark, open: r.tab === 'TO_VALIDATE', sheetKey: r.sheetKey, sheetLabel: r.sheetLabel, sheetUrl: r.approvedDrawing?.url ?? null, hasPartDrawing: !!r.partDrawing, mismatch: r.mismatch }))),
    }))
    .filter((o) => o.groups.length)
    .sort((a, b) => String(a.due ?? '9999').localeCompare(String(b.due ?? '9999')));
}

// "Drawings to validate" count for the top of Factory / QC: the full list is heavy (every open order), so the last
// figure is kept for SUMMARY_TTL_MS; a validation clears it.
const SUMMARY_TTL_MS = 10 * 60_000;
let summaryCache: { at: number; value: ToValidateSummary } | null = null;
export async function drawingsToValidate(user: AuthUser): Promise<ToValidateSummary> {
  if (summaryCache && Date.now() - summaryCache.at < SUMMARY_TTL_MS) return summaryCache.value;
  return (await dvValidationList(user, null)).summary;
}

/**
 * Validate a whole approved sheet in one click (Puja 06-12-2026): every open mark of the order on that sheet that
 * matches it (part drawing generated, no section / length / qty / mapping / revision flag) is validated; the others
 * stay as exceptions with their reasons.
 */
export async function validateSheet(orderId: number, sheetKey: string, user: AuthUser, ticked: string[] = []): Promise<string> {
  // Satya's capability (parts.validate / canApproveParts): Admin and Satya only.
  await assertApprover(user);
  const v = await dvValidationList(user, orderId);
  const g = v.sheets.find((o) => o.orderId === orderId)?.groups.find((x) => x.key === sheetKey);
  if (!g) throw new UserError('Nothing to validate on this sheet.');
  if (!g.matching.length) throw new UserError(`No mark of ${g.label} matches the sheet yet – ${g.exceptions.length} exception(s) to clear first.`);
  // Fix 24 (Puja 06-12-2026): "Validate whole sheet" – all matching parts except the ones ticked as exceptions.
  const pick = sheetMarksToValidate(g, ticked);
  if (!pick.validate.length) throw new UserError('Every matching mark is ticked as an exception – nothing to validate on this sheet.');
  const msg = await approveParts(orderId, pick.validate, user);
  await prisma.editLog.create({
    data: { tableName: 'drawing_validations', recordId: orderId, fieldName: 'validate_whole_sheet', oldValue: g.label.slice(0, 200), newValue: JSON.stringify({ sheet: g.label, validated: pick.validate, tickedOut: pick.leftOut, notMatching: pick.exceptions }).slice(0, 4000), ...auditUser(user) },
  }).catch((e) => console.error('[validate sheet] log', e));
  summaryCache = null;
  const out = [...pick.leftOut.map((m) => `${m} (ticked)`), ...pick.exceptions];
  return `${g.label}: ${msg}${out.length ? ` Left as exceptions: ${out.join(', ')}.` : ''}`;
}
