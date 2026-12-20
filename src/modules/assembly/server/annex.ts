// Assembly drawing annexure for every order with a BOM (rule 217, Puja 10-12-2026: "Every order will have assembly
// drawing annex."). Server side:
//  - annexOverview: what the order's annexure is / would be (dry run of ASSEMBLY_ANNEX_1012) – assemblies, drawn vs
//    parts-list, revision per sheet, AD-00 weight check, problems; read only;
//  - syncAssemblyAnnex: apply = generateAssemblyDrawings (drawn ADs only where missing; parts-list sheets + AD-00 re-made
//    only when their content changed) + Satya's single "Validate assembly drawings of <PO>" task;
//  - annexAutoSync: the same from the automatic part drawings (daily / triggers / BOM confirmed) once the annexure is
//    switched on (the job applied once) – a re-run writes nothing;
//  - validateAssemblyDrawing: Satya validates an AD revision (drawing_validations unit AD); the last one closes the task;
//  - stampAdFile: status printed on a parts-list sheet / AD-00 when opened (DRAFT / validated / client / superseded);
//  - buildAnnexPdf: ONE PDF "Assembly & part drawing annexure – <PO>": cover, AD-00, every AD (latest revisions), and
//    optionally every per-mark part drawing in mark order (the per-mark renderer is only called, never changed).
// No AI call anywhere on this path.
import 'server-only';
import { FACTORY_OWNER_NAME, OFFICE_OWNER_NAME } from '@/lib/people/owners';
import { PDFDocument } from 'pdf-lib';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { getObject, s3Configured } from '@/lib/s3';
import { norm } from '@/lib/drawingmap/mapping';
import { AD_INDEX, BOUGHT_OUT_PREFIXES, EXCLUDE, adDrawingNo, comparePartNo, nextAdRevision } from '@/lib/assembly/core';
import {
  AD_TASK_SOURCE,
  AD_UNIT_KIND,
  adAction,
  adTaskDetails,
  adTaskPlan,
  adTypeOf,
  adsToValidate,
  annexFileName,
  annexReady,
  annexStamp,
  annexTitle,
  compareAdKeys,
  groupAnnex,
  indexCheck,
  indexHash,
  isAnnexSheet,
  isDrawnAd,
  partsListHash,
  partsListModel,
  type AdAction,
  type AdTaskAction,
  type AdValidationState,
  type AnnexIndexRow,
  type AnnexProblem,
} from '@/lib/assembly/annex';
import { renderAnnexCoverPdf, stampAnnexStatus } from '@/lib/assembly/annexRender';
import { isBoughtOutLine } from '@/lib/drawingmap/partDrawingsJob';
import { approvedAdDocNos } from '@/modules/approvals/server/register';
import { adValidations, annexHeaderFor, annexLinesFor, generateAssemblyDrawings, type AdMeta } from './service';

const ASSEMBLY = 'ASSEMBLY';
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const keyOf = (itemKey: string | null | undefined) => String(itemKey ?? '').replace(/^AD:/, '');
const sortKeys = compareAdKeys;

// ------------------------------------------------------------------ overview (dry run)

export type GroupAction = AdAction | 'DRAWN_KEEP' | 'DRAWN_NEW';

export interface AnnexGroupView {
  key: string;
  kind: 'PREFIX' | 'ITEM';
  label: string;
  drawn: boolean;
  drawingNo: string;
  lines: number;
  boughtOut: number;
  weightKg: number;
  heldKg: number;
  perSetKg: number | null;
  sets: number | null;
  current: { id: number; revision: string; type: string; validated: boolean } | null;
  action: GroupAction;
  /** Revision after the apply (unchanged = the current one). */
  revisionAfter: string;
  view: string;
  approvedMissing: boolean;
  partsWithoutDrawing: number;
}

export interface AnnexOverview {
  orderId: number;
  po: string;
  docket: string | null;
  hasBom: boolean;
  groups: AnnexGroupView[];
  index: { current: string | null; revisionAfter: string; action: 'UNCHANGED' | 'NEW' | 'REVISION'; totalKg: number; bomKg: number; diffKg: number; ok: boolean };
  problems: AnnexProblem[];
  /** Annex sheets (parts-list + AD-00) of the current revisions not validated by the factory. */
  toValidate: AdValidationState[];
  ready: { ready: boolean; why: string };
}

/** What the order's annexure is and what an apply would make (read only, no AI). */
export async function annexOverview(orderId: number, opts: { force?: boolean } = {}): Promise<AnnexOverview> {
  const h = await annexHeaderFor(orderId);
  const po = h.poNumber ?? `order #${orderId}`;
  const upload = await prisma.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { id: true } });
  const [files, regions, regs] = await Promise.all([
    prisma.drawingFile.findMany({ where: { orderId, kind: ASSEMBLY }, orderBy: { id: 'desc' } }),
    prisma.assemblyRegion.findMany({ where: { orderId }, select: { prefix: true } }),
    prisma.approvalRegister.findMany({ where: { orderId, docType: 'AD' }, select: { docNo: true, rev: true } }),
  ]);
  const current = files.filter((f) => f.status === 'CURRENT');
  const vals = await adValidations(orderId, current.map((f) => f.id));
  const revsOf = (itemKey: string, drawingNo: string) => [...files.filter((f) => f.itemKey === itemKey).map((f) => f.revision), ...regs.filter((r) => r.docNo === drawingNo).map((r) => r.rev)];
  const empty = { orderId, po, docket: h.docketNo, hasBom: !!upload, groups: [], index: { current: null, revisionAfter: '–', action: 'NEW' as const, totalKg: 0, bomKg: 0, diffKg: 0, ok: false }, problems: [], toValidate: [], ready: { ready: false, why: 'no BOM' } };
  if (!upload) return empty;
  const lines = await annexLinesFor(orderId);
  if (!lines.length) return { ...empty, ready: { ready: false, why: 'BOM without lines' } };
  const tagged = [...new Set(regions.map((r) => r.prefix))].filter((p) => p !== EXCLUDE && !(BOUGHT_OUT_PREFIXES as readonly string[]).includes(p));
  const grouping = groupAnnex(lines, { drawn: tagged });
  const problems: AnnexProblem[] = [...grouping.problems];
  const groups: AnnexGroupView[] = [];
  const rows: AnnexIndexRow[] = [];
  const keys = new Set(grouping.groups.map((g) => g.key));
  // Views tagged for a prefix without BOM lines: the drawn AD (no lines) as today.
  const extraDrawn = tagged.filter((p) => !keys.has(p));
  for (const g of [...grouping.groups, ...extraDrawn.map((p) => ({ key: p, kind: 'PREFIX' as const, label: '', drawn: true, lines: [] }))]) {
    const drawingNo = adDrawingNo(h.docketNo, g.key);
    const itemKey = `AD:${g.key}`;
    const cur = current.find((f) => f.itemKey === itemKey) ?? null;
    const model = partsListModel(g, { ...h, drawingNo, revision: '', date: '', preparedBy: '', revNote: null }, grouping.how);
    const curView = cur ? { id: cur.id, revision: cur.revision, type: adTypeOf(cur.meta, cur.itemKey), validated: vals.has(`DF:${cur.id}`) } : null;
    let action: GroupAction;
    if (g.drawn) action = cur && isDrawnAd(cur.meta, cur.itemKey) ? 'DRAWN_KEEP' : 'DRAWN_NEW';
    else action = adAction(false, cur, partsListHash(model), opts.force);
    const revisionAfter = action === 'UNCHANGED' || action === 'DRAWN_KEEP' ? cur!.revision : nextAdRevision(revsOf(itemKey, drawingNo));
    const viewText = g.drawn ? 'Drawn – views tagged on the approved sheets' : model.views.map((v) => v.text).join(' | ');
    const approvedMissing = !g.drawn && model.views.some((v) => v.red);
    if (approvedMissing) for (const v of model.views.filter((x) => x.red)) problems.push({ kind: 'APPROVED_MISSING', group: g.key, mark: null, text: `${drawingNo}: ${v.text}` });
    const curMeta = (cur?.meta ?? {}) as AdMeta;
    const weightKg = action === 'DRAWN_KEEP' && curMeta.weightKg != null ? curMeta.weightKg : model.orderKg;
    groups.push({
      key: g.key,
      kind: g.kind,
      label: g.label,
      drawn: g.drawn,
      drawingNo,
      lines: g.lines.length,
      boughtOut: model.boughtOut.length,
      weightKg,
      heldKg: model.heldKg,
      perSetKg: model.perSetKg,
      sets: model.sets,
      current: curView,
      action,
      revisionAfter,
      view: viewText,
      approvedMissing,
      partsWithoutDrawing: g.lines.filter((l) => !l.boughtOut && (!l.partDrawing || l.partDrawing.combined)).length,
    });
    rows.push({
      key: g.key,
      type: g.drawn ? 'DRAWN' : 'PARTS_LIST',
      drawingNo,
      revision: revisionAfter,
      title: g.drawn ? `${g.key} – item-wise assembly drawing` : model.title.replace(/^ASSEMBLY |^ITEM /, '') + (g.label ? ` (${g.label})` : ''),
      sheets: action === 'DRAWN_KEEP' || action === 'UNCHANGED' ? (curMeta.sheets ?? 1) : 1,
      parts: g.lines.length,
      weightKg,
      heldKg: model.heldKg,
      disclaimers: g.drawn ? (curMeta.disclaimers?.length ?? 0) : [...model.parts, ...model.boughtOut].filter((r) => r.held).length,
    });
  }
  groups.sort((a, b) => sortKeys(a.key, b.key));
  rows.sort((a, b) => sortKeys(a.key, b.key));
  const bomKg = r3(lines.reduce((s, l) => s + (l.totalWtKg ?? 0), 0));
  const w = indexCheck(rows, bomKg);
  const unassigned = grouping.excluded.map((l) => ({ partNo: l.partNo ?? l.markNo ?? `row ${l.rowNo}`, description: l.description, weightKg: l.totalWtKg ?? 0 }));
  const idxItemKey = `AD:${AD_INDEX}`;
  const idxNo = adDrawingNo(h.docketNo, AD_INDEX);
  const curIdx = current.find((f) => f.itemKey === idxItemKey) ?? null;
  // Sheets counted the way generate counts them (re-made sheets are recounted there: same model = same count).
  const sameRows = rows.map((r) => ({ ...r }));
  const idxHashNow = indexHash({ ...h, rows: sameRows, bomKg: w.bomKg, unassigned });
  const idxAction: 'UNCHANGED' | 'NEW' | 'REVISION' = !curIdx ? 'NEW' : !opts.force && ((curIdx.meta ?? {}) as AdMeta).hash === idxHashNow ? 'UNCHANGED' : 'REVISION';
  if (!w.ok) problems.push({ kind: 'WEIGHT_MISMATCH', group: AD_INDEX, mark: null, text: `${idxNo}: assembly drawings ${w.total} kg vs BOM ${w.bomKg} kg (difference ${w.diff} kg)${grouping.excluded.length ? ` – ${grouping.excluded.length} line(s) set to EXCLUDE` : ''}${groups.some((g) => g.action === 'DRAWN_KEEP') ? ' – a drawn AD may be older than the BOM: regenerate it on the order\'s Assembly drawings panel' : ''}` });
  // Validation state after the apply: re-made sheets start DRAFT.
  const toValidate: AdValidationState[] = groups
    .filter((g) => !g.drawn)
    .map((g) => ({ key: g.key, drawingNo: g.drawingNo, revision: g.revisionAfter, validated: g.action === 'UNCHANGED' && !!g.current?.validated }));
  toValidate.push({ key: AD_INDEX, drawingNo: idxNo, revision: idxAction === 'UNCHANGED' ? curIdx!.revision : nextAdRevision(revsOf(idxItemKey, idxNo)), validated: idxAction === 'UNCHANGED' && !!curIdx && vals.has(`DF:${curIdx.id}`) });
  return {
    orderId,
    po,
    docket: h.docketNo,
    hasBom: true,
    groups,
    index: { current: curIdx?.revision ?? null, revisionAfter: toValidate[toValidate.length - 1].revision, action: idxAction, totalKg: w.total, bomKg: w.bomKg, diffKg: w.diff, ok: w.ok },
    problems,
    toValidate: adsToValidate(toValidate),
    ready: annexReady({ groups: groups.length, withAd: groups.length, index: true, weightOk: w.ok }),
  };
}

// ------------------------------------------------------------------ task for Satya

/** Annex sheets (parts-list + AD-00) of the order's current revisions with their factory validation. */
async function currentAnnexSheets(orderId: number): Promise<AdValidationState[]> {
  const files = await prisma.drawingFile.findMany({ where: { orderId, kind: ASSEMBLY, status: 'CURRENT' }, select: { id: true, itemKey: true, drawingNo: true, revision: true, meta: true } });
  const annex = files.filter((f) => isAnnexSheet(f.meta));
  const vals = await adValidations(orderId, annex.map((f) => f.id));
  return annex.map((f) => ({ key: keyOf(f.itemKey), drawingNo: f.drawingNo, revision: f.revision, validated: vals.has(`DF:${f.id}`) }));
}

/** The single open "Validate assembly drawings of <PO>" task: created / refreshed when sheets wait, never a second one. */
export async function ensureAdTask(orderId: number, user: { id: number | null; name: string }, apply = true): Promise<{ action: AdTaskAction; taskId: number | null; title: string; toValidate: AdValidationState[] }> {
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { poNumber: true, docketNo: true } });
  const po = order?.poNumber ?? `order #${orderId}`;
  const toValidate = adsToValidate(await currentAnnexSheets(orderId));
  const open = await prisma.adminTask.findFirst({ where: { status: 'OPEN', source: AD_TASK_SOURCE, refTable: 'orders', refId: orderId }, orderBy: { id: 'asc' }, select: { id: true, title: true, details: true } });
  const details = adTaskDetails(po, order?.docketNo ?? null, toValidate);
  const plan = adTaskPlan({ po, toValidate, open, details });
  if (!apply || plan.action === 'NONE') return { action: plan.action, taskId: open?.id ?? null, title: plan.title, toValidate };
  if (plan.action === 'CREATE') {
    const { bomOwnerUser } = await import('@/modules/satya/server/bomValidatedRematch');
    const owner = await bomOwnerUser();
    const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
    const task = await prisma.adminTask.create({
      data: { title: plan.title, details, assignedToUserId: owner?.id ?? null, assignedToName: owner?.name ?? FACTORY_OWNER_NAME, dueDate: new Date(`${today}T00:00:00Z`), source: AD_TASK_SOURCE, refTable: 'orders', refId: orderId, createdByName: user.name },
    });
    await prisma.editLog.create({ data: { tableName: 'admin_tasks', recordId: task.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ title: plan.title, assignedTo: owner?.name ?? FACTORY_OWNER_NAME, order: po, sheets: toValidate.map((a) => `${a.drawingNo} ${a.revision}`) }).slice(0, 4000), userId: user.id, userName: user.name } });
    return { action: 'CREATE', taskId: task.id, title: plan.title, toValidate };
  }
  await prisma.adminTask.update({ where: { id: open!.id }, data: { title: plan.title, details } });
  await prisma.editLog.create({ data: { tableName: 'admin_tasks', recordId: open!.id, fieldName: 'details', oldValue: open!.details, newValue: details, userId: user.id, userName: user.name } });
  return { action: 'REFRESH', taskId: open!.id, title: plan.title, toValidate };
}

// ------------------------------------------------------------------ apply

export interface AnnexSyncResult {
  overview: AnnexOverview;
  made: { key: string; drawingNo: string; revision: string; type: string }[];
  index: { drawingNo: string; revision: string; ok: boolean; skipped?: string } | null;
  task: { action: AdTaskAction; taskId: number | null; title: string } | null;
}

/** Dry run = the overview; apply = make the sheets (only what changed) and the task (see the header). */
export async function syncAssemblyAnnex(orderId: number, user: AuthUser | null, opts: { apply: boolean; force?: boolean; task?: boolean }): Promise<AnnexSyncResult> {
  if (!opts.apply) {
    const overview = await annexOverview(orderId, { force: opts.force });
    const t = opts.task ? await ensureAdTask(orderId, { id: null, name: 'dry run' }, false) : null;
    return { overview, made: [], index: null, task: t ? { action: overview.toValidate.length ? (t.taskId ? 'REFRESH' : 'CREATE') : 'NONE', taskId: t.taskId, title: t.title } : null };
  }
  if (!s3Configured) throw new UserError('File storage (S3) is not configured on the server.');
  const g = await generateAssemblyDrawings(orderId, user, { force: opts.force, drawn: 'missing' });
  const made = g.drawings.filter((d) => !d.skipped).map((d) => ({ key: d.prefix, drawingNo: d.drawingNo, revision: d.revision, type: d.type ?? 'DRAWN' }));
  if (g.index && !g.index.skipped) made.push({ key: AD_INDEX, drawingNo: g.index.drawingNo, revision: g.index.revision, type: 'INDEX' });
  const task = opts.task ? await ensureAdTask(orderId, { id: user?.id ?? null, name: user?.name ?? 'system' }) : null;
  const overview = await annexOverview(orderId);
  return { overview, made, index: g.index, task: task ? { action: task.action, taskId: task.taskId, title: task.title } : null };
}

/** The annexure is switched on once the job made an annexure AD-00 for any order (before that the auto path makes none). */
export async function annexSwitchedOn(): Promise<boolean> {
  const f = await prisma.drawingFile.findFirst({ where: { kind: ASSEMBLY, itemKey: `AD:${AD_INDEX}`, meta: { path: ['adType'], equals: 'INDEX' } }, select: { id: true } });
  return !!f;
}

/**
 * Automatic path (daily / triggers / BOM confirmed, src/modules/drawingmap/server/autoPartDrawings.ts): re-makes the
 * order's parts-list sheets and AD-00 as a new revision when the BOM / part drawings changed, and keeps Satya's task.
 * Nothing before the annexure is switched on; a repeat run writes nothing. Never throws.
 */
export async function annexAutoSync(orderId: number, user: AuthUser): Promise<{ made: number; task: AdTaskAction | null; note: string | null } | null> {
  try {
    if (!s3Configured || !(await annexSwitchedOn())) return null;
    const hasBom = await prisma.bomPiece.findFirst({ where: { orderId }, select: { id: true } });
    if (!hasBom) return null;
    const g = await generateAssemblyDrawings(orderId, user, { drawn: 'missing' });
    const made = g.drawings.filter((d) => !d.skipped && d.type === 'PARTS_LIST').length + (g.index && !g.index.skipped ? 1 : 0);
    const t = await ensureAdTask(orderId, { id: null, name: user.name });
    return { made, task: t.action, note: made ? `assembly annexure: ${made} sheet(s) re-made` : null };
  } catch (e) {
    return { made: 0, task: null, note: `assembly annexure not updated: ${(e as Error).message}` };
  }
}

// ------------------------------------------------------------------ factory validation

/** Satya validates one assembly drawing revision (current only); the last open one closes the order's AD task. */
export async function validateAssemblyDrawing(fileId: number, remarksIn: unknown, user: AuthUser) {
  const remarks = String(remarksIn ?? '').trim().slice(0, 1000) || null;
  const f = await prisma.drawingFile.findUnique({ where: { id: fileId } });
  if (!f || f.kind !== ASSEMBLY || !f.orderId) throw new UserError('Assembly drawing not found.');
  if (f.status !== 'CURRENT') throw new UserError(`${f.drawingNo} ${f.revision} is superseded: validate the current revision.`);
  const prev = await prisma.drawingValidation.findFirst({ where: { orderId: f.orderId, unitKind: AD_UNIT_KIND, drawingRef: `DF:${f.id}`, status: 'VALIDATED', deletedAt: null } });
  if (prev) throw new UserError(`${f.drawingNo} ${f.revision} is already validated by ${prev.validatedByName}.`);
  const now = new Date();
  const row = await prisma.$transaction(async (tx) => {
    const v = await tx.drawingValidation.create({
      data: { orderId: f.orderId!, unitKind: AD_UNIT_KIND, itemKey: f.itemKey, drawingRef: `DF:${f.id}`, drawingNo: f.drawingNo, revision: f.revision, status: 'VALIDATED', remarks, validatedById: user.id, validatedByName: user.name, validatedAt: now, createdByName: user.name },
    });
    await tx.editLog.create({ data: { tableName: 'drawing_validations', recordId: v.id, fieldName: 'VALIDATED (assembly drawing)', oldValue: 'NONE', newValue: JSON.stringify({ drawingNo: f.drawingNo, revision: f.revision, type: adTypeOf(f.meta, f.itemKey), remarks }), ...auditUser(user) } });
    return v;
  });
  let taskClosed = false;
  const left = (await currentAnnexSheets(f.orderId)).filter((a) => !a.validated);
  if (!left.length) {
    const open = await prisma.adminTask.findMany({ where: { status: 'OPEN', source: AD_TASK_SOURCE, refTable: 'orders', refId: f.orderId }, select: { id: true } });
    for (const t of open) {
      await prisma.adminTask.update({ where: { id: t.id }, data: { status: 'CLOSED', closedAt: now, closedByName: user.name } });
      await prisma.editLog.create({ data: { tableName: 'admin_tasks', recordId: t.id, fieldName: 'status', oldValue: 'OPEN', newValue: 'CLOSED – every assembly drawing validated', ...auditUser(user) } });
      taskClosed = true;
    }
  }
  return { id: row.id, drawingNo: f.drawingNo, revision: f.revision, by: user.name, at: now.toISOString(), taskClosed, left: left.length };
}

// ------------------------------------------------------------------ status stamp at print

/** Status of a parts-list sheet / AD-00 printed on open (drawings/open) and in the annexure; other ADs as stored. */
export async function stampAdFile(f: { id: number; orderId: number | null; kind: string; meta: unknown; status: string; drawingNo: string }, bytes: Uint8Array): Promise<Uint8Array> {
  if (f.kind !== ASSEMBLY || !f.orderId || !isAnnexSheet(f.meta)) return bytes;
  const [vals, setup, approved] = await Promise.all([
    adValidations(f.orderId, [f.id]),
    prisma.orderSetup.findUnique({ where: { orderId: f.orderId }, select: { drawingsNeedClientApproval: true } }),
    approvedAdDocNos(f.orderId),
  ]);
  const v = vals.get(`DF:${f.id}`);
  const st = annexStamp({ superseded: f.status !== 'CURRENT', validation: v ? { status: 'VALIDATED', by: v.by, at: v.at } : null, forApproval: setup?.drawingsNeedClientApproval !== false, clientApproved: approved.has(f.drawingNo) });
  return stampAnnexStatus(bytes, st);
}

// ------------------------------------------------------------------ the annexure PDF

const dmy = (d: Date) => {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric' }).formatToParts(d);
  const g = (k: string) => p.find((x) => x.type === k)?.value ?? '';
  return `${g('day')}-${g('month')}-${g('year')}`;
};

async function singlePage(pdf: Uint8Array, pageNo: number): Promise<Uint8Array> {
  const src = await PDFDocument.load(pdf, { ignoreEncryption: true });
  if (pageNo < 1 || pageNo > src.getPageCount()) return pdf;
  const out = await PDFDocument.create();
  const [page] = await out.copyPages(src, [pageNo - 1]);
  out.addPage(page);
  return out.save();
}

/**
 * ONE downloadable PDF: cover (contents), AD-00, every assembly drawing (current revisions, status stamped) and, with
 * `parts`, every per-mark part drawing in mark order (stamped with the mark's factory validation). Marks with no own
 * per-mark sheet are listed on the cover, never drawn here.
 */
export async function buildAnnexPdf(orderId: number, opts: { parts?: boolean } = {}): Promise<{ bytes: Uint8Array; fileName: string; title: string }> {
  if (!s3Configured) throw new UserError('File storage (S3) is not configured on the server.');
  const h = await annexHeaderFor(orderId);
  const title = annexTitle(h.poNumber);
  const files = (await prisma.drawingFile.findMany({ where: { orderId, kind: ASSEMBLY, status: 'CURRENT' } })).sort((a, b) => sortKeys(keyOf(a.itemKey), keyOf(b.itemKey)));
  if (!files.length) throw new UserError('No assembly drawing yet – generate the assembly drawings (order › Drawings & mapping) or run ASSEMBLY_ANNEX_1012.');
  const vals = await adValidations(orderId, files.map((f) => f.id));
  const approved = await approvedAdDocNos(orderId);
  const parts: Uint8Array[] = [];
  const adPdfs: Uint8Array[] = [];
  const ads: { drawingNo: string; revision: string; title: string; type: string; status: string }[] = [];
  for (const f of files) {
    const obj = await getObject(f.s3Key).catch(() => null);
    const t = adTypeOf(f.meta, f.itemKey);
    const m = (f.meta ?? {}) as AdMeta;
    const v = vals.get(`DF:${f.id}`);
    const st = annexStamp({ superseded: false, validation: v ? { status: 'VALIDATED', by: v.by, at: v.at } : null, forApproval: h.forApproval, clientApproved: approved.has(f.drawingNo) });
    ads.push({
      drawingNo: f.drawingNo,
      revision: f.revision,
      title: t === 'INDEX' ? 'Index of the annexure (AD-00)' : `${keyOf(f.itemKey)}${m.group?.label ? ` – ${m.group.label}` : ''}`,
      type: t === 'DRAWN' ? 'Drawn (approved-sheet views)' : t === 'INDEX' ? 'Index' : 'Parts-list sheet',
      status: !obj ? 'FILE MISSING in the file store' : t === 'DRAWN' ? (approved.has(f.drawingNo) ? 'Approved by client' : 'Drawn – see approval register') : st.text,
    });
    if (!obj) continue;
    adPdfs.push(isAnnexSheet(f.meta) ? await stampAdFile(f, obj.body) : obj.body);
  }
  const notIncluded: { mark: string; why: string }[] = [];
  if (opts.parts) {
    const { partDrawingFilesFor } = await import('@/modules/drawingmap/server/approvedRefs');
    const { generatedPartPagePdf, stampDrawingFile } = await import('@/modules/drawingValidation/server/service');
    const upload = await prisma.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { id: true } });
    const pieces = upload ? await prisma.bomPiece.findMany({ where: { uploadId: upload.id, scopeRemoved: false, clientSupply: false }, select: { markNo: true, section: true, totalWtKg: true, raw: true } }) : [];
    // Fabricated marks only (bought-outs have no part drawing), in mark order.
    const marks = [
      ...new Set(
        pieces
          .filter((p) => !isBoughtOutLine({ markNo: p.markNo, section: p.section, totalWtKg: p.totalWtKg === null ? null : Number(p.totalWtKg), category: String((p.raw as Record<string, unknown> | null)?.Category ?? ''), fabOverride: p.raw }))
          .map((p) => norm(p.markNo))
          .filter(Boolean),
      ),
    ].sort((a, b) => comparePartNo(a, b));
    const pf = await partDrawingFilesFor([orderId]);
    const seen = new Set<string>();
    for (const mk of marks) {
      const f = pf.get(`${orderId}|${mk}`);
      if (!f) {
        notIncluded.push({ mark: mk, why: 'no part drawing yet' });
        continue;
      }
      if (f.combined) {
        notIncluded.push({ mark: mk, why: `only the combined drawing ${f.drawingNo} r${f.revision} (reference) – per-mark sheet not made` });
        continue;
      }
      const k = `${f.id}#${f.page ?? 0}`;
      if (seen.has(k)) continue;
      seen.add(k);
      try {
        let pdf = await generatedPartPagePdf(f.id, f.page ? f.page - 1 : null, mk).catch(() => null);
        if (!pdf) {
          const row = await prisma.drawingFile.findUnique({ where: { id: f.id }, select: { s3Key: true, fileName: true, mimeType: true } });
          const isPdf = row && (/pdf/i.test(row.mimeType ?? '') || /\.pdf$/i.test(row.fileName));
          const obj = row && isPdf ? await getObject(row.s3Key).catch(() => null) : null;
          if (!obj) {
            notIncluded.push({ mark: mk, why: isPdf ? `${f.drawingNo}: file missing in the file store` : `${f.drawingNo}: not a PDF – open it from the app` });
            continue;
          }
          pdf = await stampDrawingFile(f.id, obj.body).catch(() => obj.body);
          if (f.page) pdf = await singlePage(pdf, f.page);
        }
        parts.push(pdf);
      } catch (e) {
        notIncluded.push({ mark: mk, why: `${f.drawingNo}: ${(e as Error).message}`.slice(0, 160) });
      }
    }
  }
  const cover = await renderAnnexCoverPdf({ ...h, title, date: dmy(new Date()), ads, partDrawings: parts.length, withParts: !!opts.parts, notIncluded });
  const out = await PDFDocument.create();
  out.setTitle(title);
  out.setCreator('Ceebuild dashboard – assembly drawing annexure (rule 217)');
  for (const b of [cover, ...adPdfs, ...parts]) {
    const src = await PDFDocument.load(b, { ignoreEncryption: true });
    const pages = await out.copyPages(src, src.getPageIndices());
    for (const p of pages) out.addPage(p);
  }
  return { bytes: await out.save({ useObjectStreams: true }), fileName: annexFileName(h.poNumber), title };
}

/** Latest annexure facts for the order page links (current ADs, sheets waiting for validation). */
export async function annexLinkState(orderId: number): Promise<{ ads: number; toValidate: number; href: string; partsHref: string; title: string }> {
  const [order, files] = await Promise.all([
    prisma.order.findUnique({ where: { id: orderId }, select: { poNumber: true } }),
    prisma.drawingFile.findMany({ where: { orderId, kind: ASSEMBLY, status: 'CURRENT' }, select: { id: true, itemKey: true, drawingNo: true, revision: true, meta: true } }),
  ]);
  const annex = files.filter((f) => isAnnexSheet(f.meta));
  const vals = await adValidations(orderId, annex.map((f) => f.id));
  return {
    ads: files.length,
    toValidate: annex.filter((f) => !vals.has(`DF:${f.id}`)).length,
    href: `/api/assembly/annex?order=${orderId}`,
    partsHref: `/api/assembly/annex?order=${orderId}&parts=1`,
    title: annexTitle(order?.poNumber),
  };
}
