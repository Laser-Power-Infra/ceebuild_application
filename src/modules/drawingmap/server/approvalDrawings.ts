import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { gaPrintOptions } from '@/lib/drawingValidation/stamp';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { archiveFile, s3Configured } from '@/lib/s3';
import { fileLink } from '@/lib/drawingmap/links';
import { readOnArrival } from '@/modules/drawingCapture/server/autoReadHook';
import { detectFinish, isFinish, finishOfBom, type Finish } from '@/lib/finish';
import { standardKgm } from '@/lib/costing/calc';
import { clientLabel, isLaserClient, normaliseClientName, projectRef } from '@/lib/orders/clientRef';
import { generalNotes, mergeStandards, type DrawingStandard } from '@/lib/fabdrawing/standards';
import {
  APPROVAL_STATUSES,
  AWAITING_APPROVAL_DAYS,
  approvalGroupKey,
  arrangementOf,
  finishText,
  gaDrawingNo,
  gaItemCode,
  gaTotals,
  markFamily,
  nextRevision,
  renderApprovalDrawingPdf,
  uniqueCode,
  type ApprovalStatus,
  type GaCategory,
  type GaModel,
  type GaPart,
} from '@/lib/fabdrawing/approvalDrawing';
import type { AssemblyDrawingModel } from '@/lib/fabdrawing/partAssembly';
import { loadMapping } from './load';
import { saveDrawingFile } from './files';
import { logSent, safely, setStatusBySource } from '@/modules/approvals/server/register';

// Drawings for approval (Minmoy 30-11-2026): the GA drawing WE prepare from our BOM and submit to the
// client for approval (drawing_files kind FOR_APPROVAL, revisions R0, R1 ...). The client's approved
// drawing stays their signed document: on approval its signed copy is uploaded as an APPROVED file,
// which links to the BOM lines as before. Status: DRAFT -> SUBMITTED -> APPROVED | COMMENTS (-> next rev).

export const FOR_APPROVAL = 'FOR_APPROVAL';
const COMPANY = 'Ceebuild Company Pvt. Ltd.';
const dmy = (d: Date) => `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${d.getFullYear()}`;
const dec = (d: Prisma.Decimal | null | undefined) => (d === null || d === undefined ? null : d.toNumber());
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const t = (v: unknown, max = 300) => String(v ?? '').trim().slice(0, max) || null;

/** One item / structure a drawing for approval is made for. */
export interface ApprovalSource {
  itemKey: string;
  label: string;
  clientDrawingRef: string | null;
  itemBomId: number | null;
  family: string | null;
  finish: Finish | null;
  parts: GaPart[];
  basis: string;
}

async function kgmMap(): Promise<Record<string, number>> {
  const rows = await prisma.sectionMaster.findMany({ select: { sectionKey: true, kgPerM: true } });
  return Object.fromEntries(rows.map((r) => [r.sectionKey, r.kgPerM.toNumber()]));
}
/** Standard weight of one piece: section master (IS 808) / flat formula x length, else the BOM unit weight. */
function unitWt(sectionKey: string | null, lengthMm: number | null, bomUnitWt: number | null, kgm: Record<string, number>): number | null {
  const k = (sectionKey ? kgm[sectionKey] : undefined) ?? standardKgm(sectionKey);
  if (k && lengthMm) return r3((k * lengthMm) / 1000);
  return bomUnitWt;
}

async function standards(): Promise<DrawingStandard[]> {
  const rows = await prisma.drawingStandard.findMany({ where: { active: true } });
  return mergeStandards(rows.map((r) => ({ kind: r.kind as DrawingStandard['kind'], key: r.key, numValue: dec(r.numValue), textValue: r.textValue, unit: r.unit, note: r.note })));
}

/** Finish of the order when no item BOM says it: the PO items' finish (one), else the galvanising spec wording. */
async function orderFinish(orderId: number, galvSpec: string | null): Promise<Finish | null> {
  const lines = await prisma.orderLine.findMany({ where: { orderId }, select: { sourceItemId: true, itemName: true } });
  const ids = lines.map((l) => l.sourceItemId).filter((x): x is number => !!x);
  const items = ids.length ? await prisma.itemTable.findMany({ where: { id: { in: ids } }, select: { finish: true } }) : [];
  const fin = [...new Set(items.map((i) => i.finish).filter(isFinish))];
  if (fin.length === 1) return fin[0];
  const po = await prisma.orderPoLine.findMany({ where: { orderId }, select: { description: true } });
  const fromPo = [...new Set(po.map((l) => detectFinish(l.description)).filter((x): x is Finish => !!x))];
  if (fromPo.length === 1) return fromPo[0];
  return detectFinish(galvSpec);
}

/** Items / structures of the order's BOM (latest upload), one drawing each. */
export async function orderApprovalSources(orderId: number): Promise<ApprovalSource[]> {
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true, galvSpec: true } });
  if (!order) throw new UserError('Order not found.');
  const m = await loadMapping(orderId, { sync: false });
  if (!m.rows.length) return [];
  const pieces = await prisma.bomPiece.findMany({ where: { id: { in: m.rows.map((r) => r.pieceId) } }, select: { id: true, unitWtKg: true, upload: { select: { id: true, fileName: true, source: true } } } });
  const pieceById = new Map(pieces.map((p) => [p.id, p]));
  const kgm = await kgmMap();
  const boms = await prisma.itemBom.findMany({ where: { id: { in: [...new Set(m.rows.map((r) => r.itemBomId).filter((x): x is number => !!x))] } }, select: { id: true, galvanised: true, painted: true, drawingRef: true } });
  const bomById = new Map(boms.map((b) => [b.id, b]));
  const fallbackFinish = await orderFinish(orderId, order.galvSpec);
  const groups = new Map<string, { rows: typeof m.rows; label: string }>();
  for (const r of m.rows) {
    const key = approvalGroupKey(r.itemKey, r.markNo);
    const g = groups.get(key) ?? { rows: [], label: r.itemLabel };
    g.rows.push(r);
    groups.set(key, g);
  }
  const out: ApprovalSource[] = [];
  for (const [itemKey, g] of groups) {
    const first = g.rows[0];
    const bomId = itemKey.startsWith('bom:') ? Number(itemKey.slice(4).split('|')[0]) || null : null;
    const bom = bomId ? bomById.get(bomId) : undefined;
    const family = itemKey.startsWith('dwg:NONE|fam:') ? markFamily(first.markNo) : null;
    const drawingRef = itemKey.startsWith('dwg:') && !family ? (first.approved?.drawingNo ?? first.approvedNo ?? null) : null;
    let label = g.label;
    if (family) {
      const counts = new Map<string, number>();
      for (const r of g.rows) counts.set(String(r.description ?? '').trim(), (counts.get(String(r.description ?? '').trim()) ?? 0) + 1);
      const desc = counts.size === 1 ? [...counts.keys()][0] : null;
      label = `Marks ${family}-* (${g.rows.length} mark${g.rows.length === 1 ? '' : 's'}${desc ? `: ${desc}` : ''})`;
    }
    const parts: GaPart[] = g.rows.map((r) => {
      const p = pieceById.get(r.pieceId);
      const total = r.totalQty;
      const qps = r.qtyPerSet ?? (total !== null ? 1 : null);
      const sets = r.sets ?? (r.qtyPerSet && total !== null ? r3(total / r.qtyPerSet) : r.qtyPerSet === null ? total : null);
      return {
        mark: r.markNo,
        member: r.description ?? r.markNo,
        section: r.section,
        lengthMm: r.lengthMm,
        qtyPerSet: qps,
        sets,
        totalQty: total,
        unitWtKg: unitWt(r.sectionKey, r.lengthMm, dec(p?.unitWtKg) ?? (r.totalWtKg && total ? r3(r.totalWtKg / total) : null), kgm),
        category: 'STRUCTURE',
      };
    });
    const up = pieceById.get(first.pieceId)?.upload;
    out.push({
      itemKey,
      label,
      clientDrawingRef: drawingRef ?? bom?.drawingRef ?? null,
      itemBomId: bomId,
      family,
      finish: bom ? finishOfBom(bom) : fallbackFinish,
      parts,
      basis: `order BOM${up ? ` upload #${up.id}${up.source ? ` (${up.source.toLowerCase()})` : ''}` : ''}, ${g.rows.length} line(s)`,
    });
  }
  return out;
}

/** Structures of a docket item's latest item BOM (offer stage), one drawing each. */
export async function itemApprovalSources(itemId: number): Promise<ApprovalSource[]> {
  const bom = await prisma.itemBom.findFirst({
    where: { itemId },
    orderBy: { id: 'desc' },
    include: { lines: { orderBy: { rowNo: 'asc' } }, groups: { orderBy: { seq: 'asc' } }, drawing: { select: { drawingNo: true, revision: true } } },
  });
  if (!bom) return [];
  const item = await prisma.itemTable.findUnique({ where: { id: itemId }, select: { finish: true, ourItemName: true, itemNameParty: true } });
  const kgm = await kgmMap();
  const finish = bom.galvanised || bom.painted ? finishOfBom(bom) : isFinish(item?.finish) ? item.finish : null;
  const groups = bom.groups.length ? bom.groups : [null];
  return groups.map((g) => {
    const lines = bom.lines.filter((l) => (g ? l.groupId === g.id || (bom.groups.length === 1 && l.groupId === null) : true) && l.scope !== 'NOT_IN_SCOPE');
    const sets = g?.sets ? g.sets.toNumber() : null;
    const name = g?.name ?? bom.structureType ?? item?.ourItemName ?? `Item BOM #${bom.id}`;
    const parts: GaPart[] = lines.map((l) => {
      const qps = dec(l.qtyPerSet);
      const category = (['STRUCTURE', 'NUTS_BOLTS', 'BOUGHT_OUT'].includes(l.category) ? l.category : 'STRUCTURE') as GaCategory;
      return {
        mark: l.markNo ?? (category === 'STRUCTURE' ? `L${l.rowNo}` : '–'),
        member: l.description ?? '',
        section: category === 'STRUCTURE' ? l.section : null,
        lengthMm: l.lengthMm,
        qtyPerSet: qps,
        sets,
        totalQty: qps !== null && sets !== null ? r3(qps * sets) : null,
        unitWtKg: category === 'STRUCTURE' ? unitWt(l.sectionKey, l.lengthMm, dec(l.unitWtKg), kgm) : dec(l.unitWtKg),
        category,
      };
    });
    return {
      itemKey: `bom:${bom.id}|${g?.name ?? ''}`,
      label: [item?.ourItemName || item?.itemNameParty || bom.structureType, g?.name].filter(Boolean).join(' · ') || name,
      clientDrawingRef: g?.drawingNo ?? (bom.drawing ? `${bom.drawing.drawingNo}${bom.drawing.revision ? ` Rev ${bom.drawing.revision}` : ''}` : bom.drawingRef),
      itemBomId: bom.id,
      family: null,
      finish,
      parts,
      basis: `item BOM #${bom.id} (${bom.status.toLowerCase()})`,
    };
  });
}

/** DTR fencing overall dims from a drawing capture of the item / order (template DTR_FENCING), if any. */
async function dtrOverall(scope: { orderId: number | null; itemId: number | null }): Promise<AssemblyDrawingModel['overall'] | null> {
  const cap = await prisma.drawingCapture.findFirst({
    where: { template: 'DTR_FENCING', status: { not: 'SUPERSEDED' }, OR: [...(scope.orderId ? [{ orderId: scope.orderId }] : []), ...(scope.itemId ? [{ itemId: scope.itemId }] : [])] },
    orderBy: { id: 'desc' },
    select: { params: true },
  });
  const p = (cap?.params ?? null) as Record<string, { value?: number | null }> | null;
  if (!p) return null;
  const v = (k: string) => (typeof p[k]?.value === 'number' ? (p[k].value as number) : null);
  return { lengthMm: v('PLAN_LENGTH'), widthMm: v('PLAN_WIDTH'), heightMm: v('FENCE_HEIGHT'), gateMm: v('GATE_WIDTH'), wallMm: v('WALL_ABOVE_GL'), embedMm: v('EMBED_BELOW_GL') };
}

type Scope = { orderId: number; itemId: null } | { orderId: null; itemId: number };

async function scopeHeader(scope: Scope) {
  if (scope.orderId) {
    const o = await prisma.order.findUnique({ where: { id: scope.orderId }, select: { poNumber: true, docketNo: true, client: true, state: true, project: true, endClient: true, scheme: true, poDate: true, docket: { select: { docketNoQtnNo: true } } } });
    if (!o) throw new UserError('Order not found.');
    return {
      poNumber: o.poNumber,
      docketNo: o.docketNo ?? o.docket.docketNoQtnNo,
      client: clientLabel(o) || normaliseClientName(o.client),
      projectRef: projectRef(o) ?? (isLaserClient(o.client) ? 'project ref. missing' : null),
      state: o.state?.trim() || 'State missing',
    };
  }
  const item = await prisma.itemTable.findUnique({ where: { id: scope.itemId! }, select: { docketNoQtnNo: true } });
  if (!item) throw new UserError('Docket item not found.');
  const d = item.docketNoQtnNo ? await prisma.dockerPartyName.findUnique({ where: { docketNoQtnNo: item.docketNoQtnNo }, select: { partyName: true, state: true, deliveryState: true, utility: true } }) : null;
  return { poNumber: null, docketNo: item.docketNoQtnNo, client: normaliseClientName(d?.partyName), projectRef: d?.utility ?? null, state: d?.deliveryState || d?.state || 'State missing' };
}

function scopeWhere(scope: Scope): Prisma.DrawingFileWhereInput {
  return scope.orderId ? { kind: FOR_APPROVAL, orderId: scope.orderId } : { kind: FOR_APPROVAL, orderId: null, itemId: scope.itemId };
}

/**
 * Generate (or regenerate: next revision, superseding the current one) the drawing for approval of one
 * item / structure. `remarks` = the client's comments the new revision answers.
 */
export async function generateApprovalDrawing(scope: Scope, itemKey: string, user: AuthUser | null, opts: { remarks?: string | null; sources?: ApprovalSource[]; preview?: boolean } = {}): Promise<{ id: number; drawingNo: string; revision: string; label: string; superseded: number; preview?: Buffer; fileName?: string }> {
  if (!s3Configured) throw new UserError('File storage (S3) is not configured on the server.');
  const sources = opts.sources ?? (scope.orderId ? await orderApprovalSources(scope.orderId) : await itemApprovalSources(scope.itemId!));
  const src = sources.find((s) => s.itemKey === itemKey);
  if (!src) throw new UserError('That item is no longer in the BOM.');
  if (!src.parts.some((p) => p.category === 'STRUCTURE')) throw new UserError('The item has no steel lines to draw.');
  const header = await scopeHeader(scope);
  const existing = await prisma.drawingFile.findMany({ where: { ...scopeWhere(scope), itemKey }, orderBy: { id: 'desc' } });
  const current = existing.find((f) => f.status === 'CURRENT');
  if (current?.approvalStatus === 'APPROVED') throw new UserError(`${current.drawingNo} ${current.revision} is already approved by the client – a change needs the client's revised approval.`);

  // Drawing no.: kept across revisions; an order continues the number its docket item had at the offer stage.
  let drawingNo = existing[0]?.drawingNo ?? null;
  let revs = existing.map((f) => f.revision);
  if (!drawingNo && scope.orderId && src.itemBomId) {
    const offer = await prisma.drawingFile.findMany({ where: { kind: FOR_APPROVAL, orderId: null, itemKey }, orderBy: { id: 'desc' } });
    if (offer[0]) {
      drawingNo = offer[0].drawingNo;
      revs = offer.map((f) => f.revision);
    }
  }
  if (!drawingNo) {
    const taken = await prisma.drawingFile.findMany({ where: { kind: FOR_APPROVAL, drawingNo: { startsWith: gaDrawingNo(header.docketNo, '') } }, select: { drawingNo: true, orderId: true, itemKey: true } });
    const used = new Set(taken.filter((f) => !(f.itemKey === itemKey && (f.orderId === scope.orderId || f.orderId === null))).map((f) => f.drawingNo.slice(gaDrawingNo(header.docketNo, '').length)));
    drawingNo = gaDrawingNo(header.docketNo, uniqueCode(gaItemCode({ drawingRef: src.clientDrawingRef, name: src.label.split(' · ').pop(), family: src.family }), used));
  }
  const revision = nextRevision(revs);
  const stds = await standards();
  const paint = stds.find((s) => s.kind === 'FINISH' && s.key === 'PAINT')?.textValue ?? null;
  const arrangementName = `${src.label} ${src.clientDrawingRef ?? ''}`;
  // Order setting "Our drawings need client approval" (spec section 2): No = internal production drawing.
  const print = gaPrintOptions(scope.orderId ? (await prisma.orderSetup.findUnique({ where: { orderId: scope.orderId }, select: { drawingsNeedClientApproval: true } }))?.drawingsNeedClientApproval : null);
  const model: GaModel = {
    drawingNo,
    revision,
    date: dmy(new Date()),
    title: `GENERAL ARRANGEMENT – ${src.label}`,
    company: COMPANY,
    client: header.client,
    projectRef: header.projectRef,
    state: header.state,
    poNumber: header.poNumber,
    docketNo: header.docketNo,
    clientDrawingRef: src.clientDrawingRef,
    basis: src.basis,
    preparedBy: user?.name ?? 'system (auto)',
    checkedBy: null,
    approvedBy: null,
    finish: finishText(src.finish, paint),
    notes: [
      ...generalNotes(stds),
      'All dimensions in mm. Cut lengths and quantities are as the parts list (Ceebuild BOM).',
      'Hole sizes / positions, bends and notches as the client\'s standard drawing; any change marked by the client on this sheet is taken into the next revision.',
      print.clientApprovalBox ? 'Fabrication starts only after the client\'s written approval of this drawing.' : 'Internal production drawing: fabrication starts only after factory validation against the client-approved drawing.',
    ],
    clientApproval: print.clientApprovalBox,
    arrangement: arrangementOf(arrangementName, src.parts),
    dtrOverall: null,
    parts: src.parts,
    revNote: opts.remarks ? `revised as per client comments – ${opts.remarks}` : current ? `regenerated (supersedes ${current.revision})` : null,
  };
  if (model.arrangement === 'DTR_FENCING') model.dtrOverall = await dtrOverall({ orderId: scope.orderId, itemId: scope.itemId });
  const bytes = Buffer.from(await renderApprovalDrawingPdf(model));
  const fileName = `${drawingNo.replace(/[\\/]/g, '_')}_${revision}_for_approval.pdf`;
  if (opts.preview) return { id: 0, drawingNo, revision, label: src.label, superseded: 0, preview: bytes, fileName };
  const key = await archiveFile(scope.orderId ? `drawing-files/order-${scope.orderId}/for-approval` : `drawing-files/item-${scope.itemId}/for-approval`, fileName, bytes, 'application/pdf');
  if (!key) throw new UserError('File storage is not configured on the server.');
  const totals = gaTotals(src.parts);
  const who = user ? auditUser(user) : { userName: 'system' };
  const saved = await prisma.$transaction(async (tx) => {
    const row = await tx.drawingFile.create({
      data: {
        kind: FOR_APPROVAL,
        orderId: scope.orderId,
        itemId: scope.itemId,
        itemBomId: src.itemBomId,
        itemKey,
        drawingNo,
        basisDrawingNo: src.clientDrawingRef?.slice(0, 150) ?? null,
        revision,
        fileName,
        s3Key: key,
        mimeType: 'application/pdf',
        sizeBytes: bytes.length,
        status: 'CURRENT',
        source: 'GENERATED',
        approvalStatus: 'DRAFT',
        approvalRemarks: opts.remarks ?? null,
        uploadedById: user?.id ?? null,
        uploadedByName: user?.name ?? 'system',
        meta: { marks: [...new Set(src.parts.map((p) => p.mark.slice(p.mark.lastIndexOf('/') + 1).trim().toUpperCase()).filter(Boolean))], clientApproval: print.clientApprovalBox, title: model.title, label: src.label, arrangement: model.arrangement, parts: src.parts.length, perSetKg: totals.perSetKg, orderKg: totals.orderKg, sets: totals.sets, finish: model.finish } as Prisma.InputJsonValue,
      },
    });
    const old = await tx.drawingFile.findMany({ where: { ...scopeWhere(scope), itemKey, status: 'CURRENT', id: { not: row.id } } });
    for (const o of old) {
      await tx.drawingFile.update({ where: { id: o.id }, data: { status: 'SUPERSEDED', supersededById: row.id } });
      await tx.editLog.create({ data: { tableName: 'drawing_files', recordId: o.id, fieldName: 'status', oldValue: `CURRENT (${o.revision}, ${o.approvalStatus ?? 'DRAFT'})`, newValue: `SUPERSEDED by ${revision} (file #${row.id})${opts.remarks ? ` – client comments: ${opts.remarks}` : ''}`, ...who } });
    }
    await tx.editLog.create({
      data: {
        tableName: 'drawing_files',
        recordId: row.id,
        fieldName: 'ALL_FIELDS',
        oldValue: 'NONE (New Record)',
        newValue: JSON.stringify({ kind: FOR_APPROVAL, orderId: scope.orderId, itemId: scope.itemId, itemKey, drawingNo, revision, approvalStatus: 'DRAFT', fileName, parts: src.parts.length, orderKg: totals.orderKg }),
        ...who,
      },
    });
    return { id: row.id, superseded: old.length };
  });
  // Approval register: the superseded revision's entry is Superseded too.
  await safely('GA superseded', async () => {
    const old = await prisma.drawingFile.findMany({ where: { supersededById: saved.id }, select: { id: true } });
    for (const o of old) await setStatusBySource(`drawing_file:${o.id}`, 'Superseded', {}, user);
  });
  return { id: saved.id, drawingNo, revision, label: src.label, superseded: saved.superseded };
}

/** Generate for every item of the order (or the docket item); `onlyMissing` skips items that already have one. */
export async function generateApprovalDrawings(scope: Scope, user: AuthUser | null, opts: { onlyMissing?: boolean } = {}) {
  const sources = scope.orderId ? await orderApprovalSources(scope.orderId) : await itemApprovalSources(scope.itemId!);
  if (!sources.length) throw new UserError(scope.orderId ? 'The order has no BOM yet.' : 'The item has no item BOM yet.');
  const have = new Set((await prisma.drawingFile.findMany({ where: { ...scopeWhere(scope), status: 'CURRENT' }, select: { itemKey: true } })).map((f) => f.itemKey));
  const done: { id: number; drawingNo: string; revision: string; label: string }[] = [];
  const skipped: string[] = [];
  for (const s of sources) {
    if (opts.onlyMissing && have.has(s.itemKey)) continue;
    try {
      done.push(await generateApprovalDrawing(scope, s.itemKey, user, { sources }));
    } catch (e) {
      skipped.push(`${s.label}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { generated: done.length, drawings: done, skipped };
}

// ------------------------------------------------------------------ list

export interface ApprovalDrawingRow {
  id: number;
  itemKey: string;
  label: string;
  drawingNo: string;
  revision: string;
  status: 'CURRENT' | 'SUPERSEDED';
  approvalStatus: ApprovalStatus;
  href: string;
  createdAt: string;
  createdBy: string | null;
  submittedAt: string | null;
  submittedTo: string | null;
  clientApprovalRef: string | null;
  clientApprovalDate: string | null;
  remarks: string | null;
  approvedHref: string | null;
  orderKg: number | null;
  daysWaiting: number | null;
}
export interface ApprovalItemRow {
  itemKey: string;
  label: string;
  clientDrawingRef: string | null;
  lines: number;
  current: ApprovalDrawingRow | null;
  history: ApprovalDrawingRow[];
}

export async function listApprovalDrawings(scope: Scope): Promise<ApprovalItemRow[]> {
  const [sources, files] = await Promise.all([
    (scope.orderId ? orderApprovalSources(scope.orderId) : itemApprovalSources(scope.itemId!)).catch(() => [] as ApprovalSource[]),
    prisma.drawingFile.findMany({ where: scopeWhere(scope), orderBy: { id: 'desc' } }),
  ]);
  const now = Date.now();
  const row = (f: (typeof files)[number]): ApprovalDrawingRow => {
    const meta = (f.meta ?? {}) as { label?: string; orderKg?: number };
    const st = (APPROVAL_STATUSES as readonly string[]).includes(f.approvalStatus ?? '') ? (f.approvalStatus as ApprovalStatus) : 'DRAFT';
    return {
      id: f.id,
      itemKey: f.itemKey ?? '',
      label: meta.label ?? f.drawingNo,
      drawingNo: f.drawingNo,
      revision: f.revision,
      status: f.status === 'SUPERSEDED' ? 'SUPERSEDED' : 'CURRENT',
      approvalStatus: st,
      href: fileLink(f.id),
      createdAt: f.createdAt.toISOString(),
      createdBy: f.uploadedByName,
      submittedAt: f.submittedAt?.toISOString() ?? null,
      submittedTo: f.submittedTo,
      clientApprovalRef: f.clientApprovalRef,
      clientApprovalDate: f.clientApprovalDate?.toISOString().slice(0, 10) ?? null,
      remarks: f.approvalRemarks,
      approvedHref: f.approvedFileId ? fileLink(f.approvedFileId) : null,
      orderKg: typeof meta.orderKg === 'number' ? meta.orderKg : null,
      daysWaiting: st === 'SUBMITTED' && f.submittedAt ? Math.floor((now - f.submittedAt.getTime()) / 86400000) : null,
    };
  };
  const out: ApprovalItemRow[] = sources.map((s) => {
    const mine = files.filter((f) => f.itemKey === s.itemKey).map(row);
    return { itemKey: s.itemKey, label: s.label, clientDrawingRef: s.clientDrawingRef, lines: s.parts.length, current: mine.find((r) => r.status === 'CURRENT') ?? null, history: mine.filter((r) => r.status === 'SUPERSEDED') };
  });
  // Drawings of items no longer in the BOM stay listed.
  const known = new Set(sources.map((s) => s.itemKey));
  const orphanKeys = [...new Set(files.filter((f) => !known.has(f.itemKey ?? '')).map((f) => f.itemKey ?? ''))];
  for (const k of orphanKeys) {
    const mine = files.filter((f) => (f.itemKey ?? '') === k).map(row);
    out.push({ itemKey: k, label: `${mine[0]?.label ?? k} (no longer in the BOM)`, clientDrawingRef: null, lines: 0, current: mine.find((r) => r.status === 'CURRENT') ?? null, history: mine.filter((r) => r.status === 'SUPERSEDED') });
  }
  return out;
}

// ------------------------------------------------------------------ approval status

async function currentFile(id: number) {
  const f = await prisma.drawingFile.findUnique({ where: { id } });
  if (!f || f.kind !== FOR_APPROVAL) throw new UserError('Drawing for approval not found.');
  if (f.status !== 'CURRENT') throw new UserError(`${f.drawingNo} ${f.revision} is superseded – act on the latest revision.`);
  return f;
}

async function logStatus(id: number, oldValue: string, newValue: string, user: AuthUser, tx: Prisma.TransactionClient | typeof prisma = prisma) {
  await tx.editLog.create({ data: { tableName: 'drawing_files', recordId: id, fieldName: 'approval_status', oldValue, newValue, ...auditUser(user) } });
}

function parseDate(v: unknown, label: string): Date {
  const s = String(v ?? '').trim();
  const d = s ? new Date(`${s.slice(0, 10)}T00:00:00Z`) : new Date();
  if (Number.isNaN(d.getTime())) throw new UserError(`${label}: give a valid date.`);
  return d;
}

/** DRAFT / COMMENTS -> SUBMITTED (date, to whom). */
export async function submitApprovalDrawing(id: number, input: Record<string, unknown>, user: AuthUser) {
  const f = await currentFile(id);
  if (f.approvalStatus === 'APPROVED') throw new UserError('Already approved by the client.');
  const to = t(input.submittedTo, 200);
  if (!to) throw new UserError('Submitted to whom? (client / department contact)');
  const at = parseDate(input.submittedAt, 'Submitted on');
  await prisma.$transaction(async (tx) => {
    await tx.drawingFile.update({ where: { id }, data: { approvalStatus: 'SUBMITTED', submittedAt: at, submittedTo: to, submittedByName: user.name } });
    await logStatus(id, f.approvalStatus ?? 'DRAFT', `SUBMITTED ${f.drawingNo} ${f.revision} to ${to} on ${at.toISOString().slice(0, 10)}`, user, tx);
    // Approval register (Puja 01-12-2026): drawing sent from the app is logged automatically.
    if (f.orderId) {
      const meta = (f.meta ?? {}) as { title?: string };
      await logSent({ orderId: f.orderId, docType: 'DRAWING', docNo: f.drawingNo, rev: f.revision, title: meta.title ?? 'Drawing for approval', dateSent: at, sentTo: to, fileLink: fileLink(id), source: 'APP', sourceRef: `drawing_file:${id}` }, user, tx);
    }
  });
  return { id, approvalStatus: 'SUBMITTED' as const };
}

/** SUBMITTED -> COMMENTS (client remarks); the next revision is generated with the remarks. */
export async function recordClientComments(id: number, input: Record<string, unknown>, user: AuthUser, opts: { regenerate?: boolean } = {}) {
  const f = await currentFile(id);
  if (f.approvalStatus === 'APPROVED') throw new UserError('Already approved by the client.');
  const remarks = t(input.remarks, 1000);
  if (!remarks) throw new UserError('Give the client\'s comments.');
  await prisma.$transaction(async (tx) => {
    await tx.drawingFile.update({ where: { id }, data: { approvalStatus: 'COMMENTS', approvalRemarks: remarks, approvalByName: user.name, approvalAt: new Date() } });
    await logStatus(id, f.approvalStatus ?? 'DRAFT', `COMMENTS on ${f.drawingNo} ${f.revision}: ${remarks}`, user, tx);
    await setStatusBySource(`drawing_file:${id}`, 'Sent', { clientComments: remarks }, user, tx);
  });
  if (opts.regenerate === false || !f.itemKey) return { id, approvalStatus: 'COMMENTS' as const, next: null };
  const scope: Scope = f.orderId ? { orderId: f.orderId, itemId: null } : { orderId: null, itemId: f.itemId! };
  const next = await generateApprovalDrawing(scope, f.itemKey, user, { remarks });
  return { id, approvalStatus: 'COMMENTS' as const, next };
}

/**
 * SUBMITTED -> APPROVED: the client's approval ref. / date and the signed copy (FormData file), stored
 * as the APPROVED drawing file of the order (linked to the BOM lines by drawing no. as any approved drawing).
 */
export async function recordClientApproval(form: FormData, user: AuthUser) {
  const id = Number(form.get('id'));
  if (!id) throw new UserError('Drawing not given.');
  const f = await currentFile(id);
  if (f.approvalStatus === 'APPROVED') throw new UserError('Already recorded as approved.');
  if (!f.orderId) throw new UserError('Record the client\'s approval on the order (after the PO): the signed copy is filed as the order\'s approved drawing.');
  const ref = t(form.get('approvalRef'), 200);
  if (!ref) throw new UserError('Give the client\'s approval ref. (letter / mail no.).');
  const at = parseDate(form.get('approvalDate'), 'Approval date');
  const file = form.get('file');
  if (!(file instanceof File) || file.size === 0) throw new UserError('Upload the signed approved copy from the client.');
  if (file.size > 20 * 1024 * 1024) throw new UserError('The file is larger than 20 MB.');
  if (!s3Configured) throw new UserError('File storage is not configured on the server.');
  // Filed under the client's drawing no. when the item follows one (links to its BOM lines), else ours.
  const drawingNo = t(form.get('drawingNo'), 150) ?? f.basisDrawingNo ?? f.drawingNo;
  const key = await archiveFile(`drawing-files/order-${f.orderId}`, file.name, Buffer.from(await file.arrayBuffer()), file.type);
  if (!key) throw new UserError('File storage is not configured on the server.');
  const approved = await saveDrawingFile(
    { kind: 'APPROVED', orderId: f.orderId, approvedDrawingId: null, drawingNo, basisDrawingNo: f.drawingNo, revision: f.revision.replace(/^R/i, ''), sheet: null, marks: [], fileName: file.name, s3Key: key, mimeType: file.type || null, sizeBytes: file.size, source: 'UPLOAD', orderDocumentId: null },
    user,
  );
  await prisma.$transaction(async (tx) => {
    await tx.drawingFile.update({ where: { id }, data: { approvalStatus: 'APPROVED', clientApprovalRef: ref, clientApprovalDate: at, approvedFileId: approved.id, approvalByName: user.name, approvalAt: new Date(), approvalRemarks: t(form.get('remarks'), 1000) ?? f.approvalRemarks } });
    await setStatusBySource(`drawing_file:${id}`, 'Approved', { approvalRef: ref, approvalDate: at }, user, tx);
    await logStatus(id, f.approvalStatus ?? 'DRAFT', `APPROVED by client: ref ${ref} dt ${at.toISOString().slice(0, 10)}; signed copy = approved drawing file #${approved.id} (${drawingNo})`, user, tx);
  });
  // Rule 242: the client's approved copy is read on arrival (✓ Correct BOM = BOM revision check only).
  readOnArrival({ kind: 'DRAWING_FILE', drawingFileId: approved.id, why: `client-approved copy ${file.name} uploaded by ${user.name}` });
  return { id, approvalStatus: 'APPROVED' as const, approvedFileId: approved.id };
}

/** Control Tower: drawings submitted and awaiting the client's approval for more than 7 days. */
export async function awaitingApprovalCount(days = AWAITING_APPROVAL_DAYS): Promise<number> {
  return prisma.drawingFile.count({ where: { kind: FOR_APPROVAL, status: 'CURRENT', approvalStatus: 'SUBMITTED', submittedAt: { lt: new Date(Date.now() - days * 86400000) } } });
}
