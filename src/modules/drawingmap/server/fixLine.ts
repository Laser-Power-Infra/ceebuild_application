import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { UserError } from '@/lib/actionResult';
import { isAdminRole } from '@/lib/auth/session';
import { can } from '@/lib/auth/permissions';
import { archiveFile, s3Configured } from '@/lib/s3';
import { pickRate } from '@/lib/costing/calc';
import { sectionKey as toSectionKey } from '@/lib/bom/parse';
import { drawingKey, norm, type MappingRow } from '@/lib/drawingmap/mapping';
import {
  clearSuggestion,
  indentCover,
  planFix,
  similarLines,
  suggestMarks,
  weightCheck,
  type FixChange,
  type FixInput,
  type FixPiece,
  type IndentCover,
  type MarkSuggestion,
  type SimRow,
  type WeightCheck,
} from '@/lib/drawingmap/fixLine';
import { cutsFromPatterns } from '@/lib/rm/indentCheck';
import { LEN_TOL_PLUS_MM } from '@/lib/planning/mappingFix';
import { planWithComparison, type BarPattern, type PlanPiece } from '@/lib/planning/cutting';
import { applySupplierRule, capSectionsToMaxBar } from '@/lib/planning/indentView';
import { allRates } from '@/modules/costing/server/master';
import { getPlanSettings } from '@/modules/settings/server';
import { loadPlanningInput } from '@/modules/rm/server/common';
import { loadMapping } from './load';
import { autoContext, checkRows } from './autoApprove';

// M14 "Fix line" on Approve indent lines (Puja 06-12-2026). Replaces "Correction": the BOM owner or an Admin fixes a
// flagged line (mark, drawing no., section, cut length, qty per set, sets, kg/m override) with a reason and an
// optional reference document; or settles a BOM vs drawing difference ("BOM is right – update drawing record" /
// "Drawing is right – update BOM"). Every change: edit_logs + bom_line_fixes (+ approved_drawing_line_history).
// A line accepted before goes back to Re-check; the auto checks run again; the draft indent is re-checked (marks
// renamed on the draft, extra bars added for a shortfall). Production sees the panel read-only.

export type FixMode = 'FIX' | 'BOM_RIGHT' | 'DRAWING_RIGHT';
const RECHECK_REF = 'FIXED – re-check';
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const dec = (d: Prisma.Decimal | null) => (d === null ? null : d.toNumber());
const today = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

/** Admin, or the user who uploaded the BOM (with BOM edit rights). Production: view only. */
function fixRight(user: AuthUser, upload: { uploadedById: number | null } | null): string | null {
  if (isAdminRole(user.role)) return null;
  if (!can(user.role, 'bom.edit')) return 'View only – the BOM owner or an Admin fixes lines.';
  if (upload?.uploadedById && upload.uploadedById === user.id) return null;
  return 'Only the BOM owner (who uploaded it) or an Admin can fix lines.';
}

async function lenTolMm(): Promise<number> {
  const r = pickRate(await allRates(), 'BOM_CHECK', 'LEN_TOL_MM', today(), false);
  return r?.value ?? 0;
}

type PlanJson = { patterns?: BarPattern[] } & Record<string, unknown>;
interface Loaded {
  m: Awaited<ReturnType<typeof loadMapping>>;
  upload: { id: number; uploadedById: number | null; uploadedByName: string | null };
  pieces: Map<number, { raw: Record<string, unknown>; kgPerM: number | null; drawingNo: string | null }>;
  indent: { id: number; indentNo: string; status: string; strategy: string; plan: PlanJson } | null;
}

async function loadAll(orderId: number): Promise<Loaded> {
  const m = await loadMapping(orderId, { sync: false });
  if (!m.bomUploadId) throw new UserError('This order has no BOM.');
  const [upload, ps, ind] = await Promise.all([
    prisma.bomUpload.findUnique({ where: { id: m.bomUploadId }, select: { id: true, uploadedById: true, uploadedByName: true } }),
    prisma.bomPiece.findMany({ where: { uploadId: m.bomUploadId }, select: { id: true, raw: true, kgPerM: true } }),
    m.indent ? prisma.rmIndent.findUnique({ where: { id: m.indent.id }, select: { id: true, indentNo: true, status: true, strategy: true, plan: true } }) : null,
  ]);
  if (!upload) throw new UserError('BOM not found.');
  const rows = new Map(m.rows.map((r) => [r.pieceId, r]));
  return {
    m,
    upload,
    pieces: new Map(ps.map((p) => [p.id, { raw: (p.raw ?? {}) as Record<string, unknown>, kgPerM: dec(p.kgPerM), drawingNo: rows.get(p.id)?.approvedNo ?? null }])),
    indent: ind ? { ...ind, plan: (ind.plan ?? {}) as PlanJson } : null,
  };
}

const fixPieceOf = (r: MappingRow, kgPerM: number | null): FixPiece => ({
  pieceId: r.pieceId,
  rowNo: r.rowNo,
  markNo: r.markNo.startsWith('ROW ') ? null : r.markNo,
  drawingNo: r.approvedNo,
  section: r.section,
  sectionKey: r.sectionKey,
  lengthMm: r.lengthMm,
  qtyPerSet: r.qtyPerSet,
  sets: r.sets,
  totalQty: r.totalQty,
  kgPerM,
  totalWtKg: r.totalWtKg,
});

const simOf = (r: MappingRow, kgPerM: number | null): SimRow => ({
  pieceId: r.pieceId,
  markNo: r.markNo,
  drawingNo: r.approvedNo,
  sectionKey: r.sectionKey,
  lengthMm: r.lengthMm,
  qtyPerSet: r.qtyPerSet,
  kgPerM,
  drawing: r.approved ? { sectionKey: r.approved.sectionKey, lengthMm: r.approved.lengthMm, qtyPerSet: r.approved.qtyPerSet } : null,
  open: r.validationState !== 'ACCEPTED' && r.validationState !== 'CORRECTED',
});

function cutsOf(indent: Loaded['indent'], indentMark: string) {
  if (!indent || indent.status === 'CANCELLED') return null;
  return cutsFromPatterns(indent.plan.patterns ?? []).filter((c) => norm(c.markNo) === norm(indentMark));
}

// ------------------------------------------------------------------ context for the panel

export interface FixLineContext {
  orderId: number;
  pieceId: number;
  canFix: boolean;
  whyNot: string | null;
  bomOwner: string | null;
  line: FixPiece & { description: string | null; item: string; flags: string[]; blocking: boolean; state: string };
  drawing: { drawingNo: string; revision: string; mark: string; section: string | null; sectionKey: string | null; lengthMm: number | null; qtyPerSet: number | null; editable: boolean } | null;
  mismatch: string[];
  suggestions: MarkSuggestion[];
  suggested: string | null;
  weight: WeightCheck;
  masterKgm: number | null;
  cover: IndentCover & { indentNo: string | null };
  similar: { BOM_RIGHT: number; DRAWING_RIGHT: number };
  sections: { key: string; label: string; kgPerM: number }[];
  history: { at: string; by: string; kind: string; reason: string; text: string; refDoc: string | null }[];
  drawingHistory: { at: string; by: string; text: string; reason: string }[];
}

export async function fixLineContext(orderId: number, pieceId: number, user: AuthUser): Promise<FixLineContext> {
  const L = await loadAll(orderId);
  const r = L.m.rows.find((x) => x.pieceId === pieceId);
  if (!r) throw new UserError('This line is not on the current BOM of the order: reload.');
  const kgm = L.pieces.get(pieceId)?.kgPerM ?? null;
  const p = fixPieceOf(r, kgm);
  const [sections, tol, actx, fixes, dHist] = await Promise.all([
    prisma.sectionMaster.findMany({ select: { sectionKey: true, label: true, kgPerM: true, kgLocked: true }, orderBy: { sectionKey: 'asc' } }),
    lenTolMm(),
    autoContext().catch(() => null),
    prisma.bomLineFix.findMany({ where: { bomPieceId: pieceId }, orderBy: { id: 'desc' }, take: 20 }).catch(() => []),
    r.approved?.drawingId
      ? prisma.approvedDrawingLineHistory.findMany({ where: { drawingId: r.approved.drawingId }, orderBy: { id: 'desc' }, take: 20 }).catch(() => [])
      : Promise.resolve([]),
  ]);
  const secs = sections.map((s) => ({ sectionKey: s.sectionKey, label: s.label ?? s.sectionKey, kgPerM: s.kgPerM.toNumber(), locked: s.kgLocked }));
  const master = p.sectionKey ? (secs.find((s) => s.sectionKey.toUpperCase() === p.sectionKey!.toUpperCase()) ?? null) : null;
  // Drawing-record lines for the suggestion: the line's drawing, else every drawing used on this BOM.
  const nos = new Set(L.m.rows.map((x) => drawingKey(x.approvedNo)).filter(Boolean));
  const lib = await prisma.approvedDrawing.findMany({
    where: { status: { not: 'SUPERSEDED' } },
    select: { drawingNo: true, lines: { select: { markNo: true, section: true, sectionKey: true, lengthMm: true, qtyPerSet: true } } },
  });
  const want = p.drawingNo ? new Set([drawingKey(p.drawingNo)]) : nos;
  const dLines = lib.filter((d) => want.has(drawingKey(d.drawingNo))).flatMap((d) => d.lines.map((l) => ({ ...l, drawingNo: d.drawingNo, qtyPerSet: dec(l.qtyPerSet) })));
  const used = new Set(L.m.rows.filter((x) => x.pieceId !== pieceId && !x.markNo.startsWith('ROW ')).map((x) => norm(x.markNo)));
  const blankish = !p.markNo || r.flags.some((f) => f.code === 'MAPPING_MISSING');
  const suggestions = blankish ? suggestMarks(p, dLines, used, tol).slice(0, 6) : [];
  const sims = L.m.rows.map((x) => simOf(x, L.pieces.get(x.pieceId)?.kgPerM ?? null));
  const me = sims.find((x) => x.pieceId === pieceId)!;
  const why = fixRight(user, L.upload);
  const auto = actx ? checkRows([r], null, actx).get(pieceId) : null;
  return {
    orderId,
    pieceId,
    canFix: !why,
    whyNot: why,
    bomOwner: L.upload.uploadedByName,
    line: { ...p, description: r.description, item: r.itemLabel, flags: [...r.flags.map((f) => f.text), ...(auto?.reasons ?? []).filter((x) => !/PO on file|client PO/.test(x))], blocking: r.blocking, state: r.validationState },
    drawing: r.approved
      ? { drawingNo: r.approved.drawingNo, revision: r.approved.revision, mark: r.approved.mark, section: r.approved.section, sectionKey: r.approved.sectionKey, lengthMm: r.approved.lengthMm, qtyPerSet: r.approved.qtyPerSet, editable: r.approved.drawingId > 0 }
      : null,
    mismatch: r.flags.filter((f) => ['SECTION_MISMATCH', 'LENGTH_MISMATCH', 'QTY_MISMATCH'].includes(f.code)).map((f) => f.text),
    suggestions,
    suggested: clearSuggestion(suggestions)?.markNo ?? null,
    weight: weightCheck(p, master, secs, actx?.tolPct ?? null),
    masterKgm: master?.kgPerM ?? null,
    cover: { ...indentCover(p.totalQty, cutsOf(L.indent, r.markNo), p, LEN_TOL_PLUS_MM), indentNo: L.indent?.indentNo ?? null },
    similar: { BOM_RIGHT: similarLines(sims, me, 'BOM_RIGHT').length, DRAWING_RIGHT: similarLines(sims, me, 'DRAWING_RIGHT').length },
    sections: secs.map((s) => ({ key: s.sectionKey, label: s.label, kgPerM: s.kgPerM })),
    history: fixes.map((f) => ({
      at: f.createdAt.toISOString(),
      by: f.byName,
      kind: f.kind,
      reason: f.reason,
      text: ((f.after as { changes?: FixChange[] } | null)?.changes ?? []).map((c) => `${c.label} ${c.old ?? '–'} → ${c.new ?? '–'}`).join(', '),
      refDoc: f.refDocName,
    })),
    drawingHistory: dHist.map((h) => ({ at: h.createdAt.toISOString(), by: h.byName, text: `${h.markNo ?? ''} ${h.field} ${h.oldValue ?? '–'} → ${h.newValue ?? '–'}`, reason: h.reason })),
  };
}

// ------------------------------------------------------------------ preview (apply to similar)

function inputOf(src: Record<string, unknown>): FixInput {
  const num = (k: string) => (src[k] === undefined ? undefined : src[k] === '' || src[k] === null ? null : Number(src[k]));
  const str = (k: string) => (src[k] === undefined ? undefined : String(src[k] ?? '').trim() || null);
  const out: FixInput = {};
  for (const k of ['markNo', 'drawingNo', 'sectionKey'] as const) if (src[k] !== undefined) out[k] = str(k);
  for (const k of ['lengthMm', 'qtyPerSet', 'sets', 'kgPerM'] as const) if (src[k] !== undefined) out[k] = num(k);
  if (out.sectionKey) out.sectionKey = toSectionKey(out.sectionKey) ?? out.sectionKey;
  return out;
}

/** The changes for the line and the similar lines the same fix can go to (shown before saving). */
export async function fixLinePreview(orderId: number, pieceId: number, mode: FixMode, raw: Record<string, unknown>) {
  const L = await loadAll(orderId);
  const r = L.m.rows.find((x) => x.pieceId === pieceId);
  if (!r) throw new UserError('This line is not on the current BOM of the order: reload.');
  const p = fixPieceOf(r, L.pieces.get(pieceId)?.kgPerM ?? null);
  const input = mode === 'DRAWING_RIGHT' ? drawingInput(r) : mode === 'BOM_RIGHT' ? {} : inputOf(raw);
  const plan = planFix(p, input);
  const sims = L.m.rows.map((x) => simOf(x, L.pieces.get(x.pieceId)?.kgPerM ?? null));
  const me = sims.find((x) => x.pieceId === pieceId)!;
  const changed = plan.changes.map((c) => c.field).filter((f): f is keyof FixInput => f in input);
  const similar = similarLines(sims, me, mode, changed).map((s) => {
    const row = L.m.rows.find((x) => x.pieceId === s.pieceId)!;
    const sp = planFix(fixPieceOf(row, s.kgPerM), mode === 'DRAWING_RIGHT' ? drawingInput(row) : mode === 'BOM_RIGHT' ? {} : stripMark(input));
    return { pieceId: s.pieceId, markNo: s.markNo, changes: mode === 'BOM_RIGHT' ? drawingChanges(row) : sp.changes };
  });
  return { changes: mode === 'BOM_RIGHT' ? drawingChanges(r) : plan.changes, errors: plan.errors, similar };
}

const stripMark = (i: FixInput): FixInput => {
  const { markNo: _m, drawingNo: _d, ...rest } = i;
  void _m;
  void _d;
  return rest;
};

function drawingInput(r: MappingRow): FixInput {
  const a = r.approved;
  if (!a) throw new UserError('This line is not on a drawing record: nothing to copy from.');
  const out: FixInput = {};
  if (a.sectionKey && a.sectionKey !== r.sectionKey) (out.sectionKey = a.sectionKey), (out.section = a.section ?? a.sectionKey);
  if (a.lengthMm !== null && a.lengthMm !== r.lengthMm) out.lengthMm = a.lengthMm;
  if (a.qtyPerSet !== null && a.qtyPerSet !== r.qtyPerSet) out.qtyPerSet = a.qtyPerSet;
  return out;
}

function drawingChanges(r: MappingRow): FixChange[] {
  const a = r.approved;
  if (!a) return [];
  const out: FixChange[] = [];
  if (r.sectionKey && a.sectionKey && r.sectionKey !== a.sectionKey) out.push({ field: 'sectionKey', label: `Drawing ${a.drawingNo} ${a.mark} section`, old: a.section ?? a.sectionKey, new: r.section ?? r.sectionKey });
  if (r.lengthMm !== null && a.lengthMm !== null && r.lengthMm !== a.lengthMm) out.push({ field: 'lengthMm', label: `Drawing ${a.drawingNo} ${a.mark} length`, old: a.lengthMm, new: r.lengthMm });
  if (r.qtyPerSet !== null && a.qtyPerSet !== null && Math.abs(r.qtyPerSet - a.qtyPerSet) > 1e-6) out.push({ field: 'qtyPerSet', label: `Drawing ${a.drawingNo} ${a.mark} qty/set`, old: a.qtyPerSet, new: r.qtyPerSet });
  return out;
}

// ------------------------------------------------------------------ save

export interface FixLineResult {
  message: string;
  lines: { markNo: string; state: string; cover: string; auto: string }[];
}

/**
 * Saves a fix from the panel (FormData: orderId, pieceId, mode, fields, reason, applyTo = comma piece ids, file).
 */
export async function fixLineSave(form: FormData, user: AuthUser): Promise<FixLineResult> {
  const orderId = Number(form.get('orderId'));
  const pieceId = Number(form.get('pieceId'));
  const mode = String(form.get('mode') ?? 'FIX') as FixMode;
  if (!['FIX', 'BOM_RIGHT', 'DRAWING_RIGHT'].includes(mode)) throw new UserError('Unknown fix.');
  const reason = String(form.get('reason') ?? '').trim().slice(0, 1000);
  if (!reason) throw new UserError('Write the reason (what was wrong, where the right value comes from).');
  const L = await loadAll(orderId);
  const why = fixRight(user, L.upload);
  if (why) throw new UserError(why);
  const issued = await prisma.rmIndent.findFirst({ where: { bomUploadId: L.upload.id, status: 'ISSUED', kind: 'PRIMARY' }, select: { indentNo: true } });
  if (issued) throw new UserError(`Indent ${issued.indentNo} is already issued on this BOM: changes go through a cancellation / new indent.`);
  const r0 = L.m.rows.find((x) => x.pieceId === pieceId);
  if (!r0) throw new UserError('This line is not on the current BOM of the order: reload.');

  // Optional reference document (client mail, marked-up drawing …).
  const file = form.get('refDoc');
  let refDocKey: string | null = null;
  let refDocName: string | null = null;
  if (file instanceof File && file.size > 0) {
    if (file.size > 15 * 1024 * 1024) throw new UserError('Reference document over 15 MB.');
    if (!s3Configured) throw new UserError('File storage is not set up on this server: save without the document and attach it later.');
    refDocKey = await archiveFile(`bom-fixes/${orderId}`, file.name, Buffer.from(await file.arrayBuffer()), file.type);
    refDocName = file.name.slice(0, 200);
  }

  const raw: Record<string, unknown> = {};
  for (const k of ['markNo', 'drawingNo', 'sectionKey', 'lengthMm', 'qtyPerSet', 'sets', 'kgPerM']) if (form.has(k)) raw[k] = form.get(k);
  const input = mode === 'FIX' ? inputOf(raw) : mode === 'DRAWING_RIGHT' ? drawingInput(r0) : {};
  // Sections only from the section master (standard kg/m); a new section brings its standard kg/m unless overridden.
  const secs = new Map((await prisma.sectionMaster.findMany({ select: { sectionKey: true, label: true, kgPerM: true } })).map((s) => [s.sectionKey.toUpperCase(), s]));
  const sims = L.m.rows.map((x) => simOf(x, L.pieces.get(x.pieceId)?.kgPerM ?? null));
  const me = sims.find((x) => x.pieceId === pieceId)!;
  const first = planFix(fixPieceOf(r0, me.kgPerM), input);
  if (first.errors.length) throw new UserError(first.errors.join(' '));
  const changedFields = first.changes.map((c) => c.field).filter((f): f is keyof FixInput => f in input);
  const allowed = new Set(similarLines(sims, me, mode, changedFields).map((s) => s.pieceId));
  const applyTo = String(form.get('applyTo') ?? '')
    .split(',')
    .map(Number)
    .filter((n) => allowed.has(n));
  if (mode === 'FIX' && !first.changes.length) throw new UserError('Nothing changed on the line.');
  if (mode === 'DRAWING_RIGHT' && !first.changes.length) throw new UserError('The BOM line already matches the drawing record.');
  if (mode === 'BOM_RIGHT' && !drawingChanges(r0).length) throw new UserError('The drawing record already matches the BOM line.');
  if (mode === 'BOM_RIGHT' && !r0.approved?.drawingId) throw new UserError('The drawing of this line is only a file (no drawing record lines) – nothing to update.');

  const targets = [pieceId, ...applyTo];
  const rowsBy = new Map(L.m.rows.map((x) => [x.pieceId, x]));
  const notes: string[] = [];
  const renames: { from: string; to: string }[] = [];
  const now = new Date();

  await prisma.$transaction(
    async (tx) => {
      for (const id of targets) {
        const r = rowsBy.get(id)!;
        const kgm = L.pieces.get(id)?.kgPerM ?? null;
        const fromId = id === pieceId ? null : pieceId;
        if (mode === 'BOM_RIGHT') {
          await updateDrawingRecord(tx, r, reason, refDocKey, orderId, user);
          await tx.bomLineFix.create({ data: { orderId, bomPieceId: id, kind: mode, before: { drawing: r.approved } as unknown as Prisma.InputJsonValue, after: { changes: drawingChanges(r) } as unknown as Prisma.InputJsonValue, reason, refDocKey, refDocName, fromPieceId: fromId, byId: user.id, byName: user.name } });
          continue;
        }
        const own = id === pieceId ? input : mode === 'DRAWING_RIGHT' ? drawingInput(r) : stripMark(input);
        const p = fixPieceOf(r, kgm);
        const withKgm = { ...own };
        if (own.sectionKey !== undefined && own.sectionKey) {
          const s = secs.get(own.sectionKey.toUpperCase());
          if (!s) throw new UserError(`Section ${own.sectionKey} is not in the section master – add it with its standard kg/m first.`);
          withKgm.section = s.label ?? s.sectionKey;
          withKgm.sectionKey = s.sectionKey;
          if (own.kgPerM === undefined) withKgm.kgPerM = s.kgPerM.toNumber();
        }
        const plan = planFix(p, withKgm);
        if (plan.errors.length) throw new UserError(`${r.markNo}: ${plan.errors.join(' ')}`);
        if (!plan.changes.length) continue;
        const n = plan.next;
        const rawNow = L.pieces.get(id)?.raw ?? {};
        const data: Prisma.BomPieceUpdateInput = {
          markNo: n.markNo,
          section: n.section,
          sectionKey: n.sectionKey,
          lengthMm: n.lengthMm,
          qtyPerSet: n.qtyPerSet,
          sets: n.sets,
          totalQty: n.totalQty,
          kgPerM: n.kgPerM,
          unitWtKg: n.unitWtKg,
          totalWtKg: n.totalWtKg,
        };
        if (n.drawingNo !== p.drawingNo) data.raw = { ...rawNow, fixDrawingNo: n.drawingNo } as Prisma.InputJsonValue;
        await tx.bomPiece.update({ where: { id }, data });
        await tx.editLog.createMany({
          data: plan.changes.map((c) => ({
            tableName: 'bom_pieces',
            recordId: id,
            fieldName: c.field,
            oldValue: c.old === null ? null : String(c.old),
            newValue: `${c.new ?? ''} (Fix line${mode === 'DRAWING_RIGHT' ? ' – drawing is right' : ''}${fromId ? ` – as ${rowsBy.get(fromId)?.markNo}` : ''}: ${reason}${refDocName ? ` · ref ${refDocName}` : ''})`.slice(0, 2000),
            ...auditUser(user),
          })),
        });
        await tx.bomLineFix.create({ data: { orderId, bomPieceId: id, kind: mode, before: p as unknown as Prisma.InputJsonValue, after: { ...n, changes: plan.changes } as unknown as Prisma.InputJsonValue, reason, refDocKey, refDocName, fromPieceId: fromId, byId: user.id, byName: user.name } });
        if (n.markNo && norm(n.markNo) !== norm(r.markNo)) renames.push({ from: r.markNo, to: norm(n.markNo) });
        // A line accepted before goes back to Re-check (Satya confirms the fixed values).
        const v = await tx.partValidation.findUnique({ where: { bomPieceId: id }, select: { id: true, status: true } });
        if (v) {
          await tx.partValidation.update({ where: { id: v.id }, data: { drawingRefs: RECHECK_REF } });
          await tx.editLog.create({ data: { tableName: 'part_validations', recordId: v.id, fieldName: 'status', oldValue: v.status, newValue: `RECHECK – line fixed ${now.toISOString().slice(0, 10)}: ${reason}`.slice(0, 2000), ...auditUser(user) } });
        }
      }
      // Draft indent: renamed marks follow on the bar patterns (the cut pieces stay the same).
      if (renames.length && L.indent && L.indent.status === 'DRAFT') {
        const map = new Map(renames.map((x) => [norm(x.from), x.to]));
        const patterns = (L.indent.plan.patterns ?? []).map((bp) => ({ ...bp, cuts: (bp.cuts ?? []).map((c) => (map.has(norm(c.markNo)) ? { ...c, markNo: map.get(norm(c.markNo))! } : c)) }));
        await tx.rmIndent.update({ where: { id: L.indent.id }, data: { plan: { ...L.indent.plan, patterns } as unknown as Prisma.InputJsonValue } });
        for (const x of renames) await tx.rmIndentLine.updateMany({ where: { indentId: L.indent.id, forMark: { equals: x.from, mode: 'insensitive' } }, data: { forMark: x.to } });
        await tx.editLog.create({ data: { tableName: 'rm_indents', recordId: L.indent.id, fieldName: 'plan marks (Fix line)', oldValue: renames.map((x) => x.from).join(', '), newValue: renames.map((x) => x.to).join(', '), ...auditUser(user) } });
        notes.push(`${L.indent.indentNo}: ${renames.map((x) => `${x.from} → ${x.to}`).join(', ')} on the bar plan`);
      }
    },
    { timeout: 60_000, maxWait: 10_000 },
  );

  // Indent re-check + auto checks on the saved values.
  const after = await loadAll(orderId);
  const actx = await autoContext().catch(() => null);
  const auto = actx ? checkRows(after.m.rows, null, actx) : new Map();
  const short: PlanPiece[] = [];
  const lines: FixLineResult['lines'] = [];
  for (const id of targets) {
    const r = after.m.rows.find((x) => x.pieceId === id);
    if (!r) continue;
    const before = rowsBy.get(id)!;
    const cover = indentCover(r.totalQty, cutsOf(after.indent, r.markNo), r, LEN_TOL_PLUS_MM);
    const geomChanged = before.sectionKey !== r.sectionKey || before.lengthMm !== r.lengthMm;
    let coverText = cover.text;
    if (cover.state === 'SHORT' && after.indent?.status === 'DRAFT') {
      if (geomChanged) coverText = `${cover.text} ${after.indent.indentNo} was planned with the old section / length – generate the draft indent again.`;
      else if (r.sectionKey && r.lengthMm) short.push({ markNo: norm(r.markNo), sectionKey: r.sectionKey, lengthMm: r.lengthMm, qty: cover.shortPcs });
    }
    const reasons = (auto.get(id)?.reasons ?? []).filter((x: string) => !/client PO/.test(x));
    lines.push({
      markNo: r.markNo,
      state: r.blocking ? `Still flagged: ${r.flags.filter((f) => f.blocking).map((f) => f.text).join('; ')}` : r.validationState === 'RECHECK' ? 'Re-check (accepted before)' : 'Ready to accept',
      cover: coverText,
      auto: reasons.length ? reasons.join(' · ') : 'passes the auto rules',
    });
  }
  if (short.length && after.indent?.status === 'DRAFT') {
    const added = await addShortfall(after.indent.id, orderId, short, reason, user).catch((e: Error) => `extra bars not added – ${e.message}`);
    notes.push(added);
    for (const l of lines) if (short.some((s) => s.markNo === norm(l.markNo))) l.cover += ` → ${added}`;
  }
  if (notes.length) await prisma.bomLineFix.updateMany({ where: { bomPieceId: { in: targets }, createdAt: { gte: now } }, data: { indentNote: notes.join(' · ').slice(0, 1000) } });
  const what = mode === 'BOM_RIGHT' ? 'Drawing record updated' : mode === 'DRAWING_RIGHT' ? 'BOM line set to the drawing' : 'Line fixed';
  return { message: `${what}: ${targets.length} line(s)${notes.length ? ` · ${notes.join(' · ')}` : ''}.`, lines };
}

/** "BOM is right": the drawing record line of the mark takes the BOM values; old values kept in the history. */
async function updateDrawingRecord(tx: Prisma.TransactionClient, r: MappingRow, reason: string, refDocKey: string | null, orderId: number, user: AuthUser) {
  const a = r.approved;
  if (!a || !a.drawingId) throw new UserError(`${r.markNo}: no drawing record line to update.`);
  const cands = await tx.approvedDrawingLine.findMany({ where: { drawingId: a.drawingId } });
  const line = cands.find((l) => norm(l.markNo) === norm(a.mark) && l.lengthMm === a.lengthMm && l.sectionKey === a.sectionKey && (dec(l.qtyPerSet) ?? null) === a.qtyPerSet) ?? cands.find((l) => norm(l.markNo) === norm(a.mark));
  if (!line) throw new UserError(`${r.markNo}: mark ${a.mark} not found on drawing ${a.drawingNo}.`);
  const data: Prisma.ApprovedDrawingLineUpdateInput = {};
  const hist: { field: string; old: string | null; new: string | null }[] = [];
  if (r.sectionKey && line.sectionKey !== r.sectionKey) {
    data.sectionKey = r.sectionKey;
    data.section = r.section ?? r.sectionKey;
    hist.push({ field: 'section', old: line.section ?? line.sectionKey, new: r.section ?? r.sectionKey });
  }
  if (r.lengthMm !== null && line.lengthMm !== r.lengthMm) {
    data.lengthMm = r.lengthMm;
    hist.push({ field: 'length_mm', old: line.lengthMm === null ? null : String(line.lengthMm), new: String(r.lengthMm) });
  }
  if (r.qtyPerSet !== null && dec(line.qtyPerSet) !== r.qtyPerSet) {
    data.qtyPerSet = r.qtyPerSet;
    hist.push({ field: 'qty_per_set', old: line.qtyPerSet === null ? null : String(dec(line.qtyPerSet)), new: String(r.qtyPerSet) });
  }
  if (!hist.length) return;
  await tx.approvedDrawingLine.update({ where: { id: line.id }, data });
  await tx.approvedDrawingLineHistory.createMany({
    data: hist.map((h) => ({ lineId: line.id, drawingId: a.drawingId, drawingNo: a.drawingNo, markNo: line.markNo, field: h.field, oldValue: h.old, newValue: h.new, reason, refDocKey, orderId, bomPieceId: r.pieceId, byName: user.name })),
  });
  await tx.editLog.createMany({
    data: hist.map((h) => ({ tableName: 'approved_drawing_lines', recordId: line.id, fieldName: h.field, oldValue: h.old, newValue: `${h.new} (BOM is right – ${a.drawingNo} ${line.markNo}: ${reason})`.slice(0, 2000), ...auditUser(user) })),
  });
}

/** Shortfall after a fix: extra bars for the missing pieces added to the draft indent (lines + bar plan). */
export async function addShortfall(indentId: number, orderId: number, pieces: PlanPiece[], reason: string, user: AuthUser): Promise<string> {
  return prisma.$transaction(
    async (tx) => {
      const ind = await tx.rmIndent.findUnique({ where: { id: indentId }, select: { id: true, indentNo: true, status: true, strategy: true, plan: true, totalBars: true, totalWtKg: true } });
      if (!ind || ind.status !== 'DRAFT') return 'indent no longer a draft';
      const input = await loadPlanningInput(tx, orderId);
      const keys = new Set(pieces.map((p) => p.sectionKey));
      const sections = Object.fromEntries(Object.entries(input.sections).filter(([k]) => keys.has(k)));
      const ps = await getPlanSettings();
      const rule = { stepMm: ps.supplierStepMm, maxBarMm: ps.supplierMaxBarMm };
      const { plan } = planWithComparison(pieces, capSectionsToMaxBar(sections, input.settings.maxCustomMm, rule), input.settings, ind.strategy === 'STANDARD' ? 'STANDARD' : 'MIXED');
      const ruled = applySupplierRule(plan, rule, sections);
      const note = `Extra – Fix line ${pieces.map((p) => `${p.markNo} +${p.qty}`).join(', ')}`.slice(0, 500);
      await tx.rmIndentLine.createMany({
        data: ruled.lines.map((l) => ({ indentId, sectionKey: l.sectionKey, sectionLabel: l.sectionLabel, barLengthMm: l.barLengthMm, lineType: l.lineType, forMark: l.forMark, piecesPerBar: l.piecesPerBar, bars: l.bars, bufferBars: l.bufferBars, kgPerM: l.kgPerM, wtKg: l.wtKg, orderNote: note })),
      });
      const old = (ind.plan ?? {}) as { patterns?: BarPattern[] } & Record<string, unknown>;
      await tx.rmIndent.update({
        where: { id: indentId },
        data: {
          plan: { ...old, patterns: [...(old.patterns ?? []), ...ruled.patterns] } as unknown as Prisma.InputJsonValue,
          totalBars: ind.totalBars + ruled.totals.bars + ruled.totals.bufferBars,
          totalWtKg: r3(ind.totalWtKg.toNumber() + ruled.totals.wtKg),
        },
      });
      const bars = ruled.lines.reduce((t, l) => t + l.bars + l.bufferBars, 0);
      await tx.editLog.create({ data: { tableName: 'rm_indents', recordId: indentId, fieldName: 'lines (extra – Fix line shortfall)', oldValue: `${ind.totalBars} bars`, newValue: `+${bars} bars, ${r3(ruled.totals.wtKg)} kg: ${note} – ${reason}`.slice(0, 2000), ...auditUser(user) } });
      return `${ind.indentNo}: +${bars} bar(s) / ${Math.round(ruled.totals.wtKg)} kg added as draft extra lines (route on the indent before issue)`;
    },
    { timeout: 60_000, maxWait: 10_000 },
  );
}
