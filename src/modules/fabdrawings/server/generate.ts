import 'server-only';
import { PDFDocument } from 'pdf-lib';
import { renderGeneratedDrawingPdf } from '@/lib/fabdrawing/partAssembly';
import { memberPartModel } from '@/lib/fabdrawing/memberPart';
import { planKerfMm } from '@/modules/production/server/markRoutes';
import { createHash } from 'node:crypto';
import { prisma } from '@/lib/prisma';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { UserError } from '@/lib/actionResult';
import { classifyFab } from '@/lib/costing/fab';
import { sectionKey } from '@/lib/bom/parse';
import { buildFabModel, codeOf, itemCodeOf, type FabBom, type FabModel } from '@/lib/fabdrawing/model';
import { renderFabPdf, sheetPlan } from '@/lib/fabdrawing/render';
import { ceebuildLogoPng } from '@/lib/ceebuildLogo';
import { approvedRefs } from '@/modules/drawingmap/server/approvedRefs';
import { drawingKey } from '@/lib/drawingmap/mapping';
import { approvalRefText, isApprovedForProduction } from '@/lib/drawingmap/approvedRef';
import { activeStandards } from './standards';
import { featuresForBom } from './features';
import { putObject, s3Configured } from '@/lib/s3';

const COMPANY = 'Ceebuild Company Pvt. Ltd.';

/** DD-MM-YYYY in India time. */
function todayIst(d = new Date()) {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric' }).formatToParts(d);
  const get = (t: string) => p.find((x) => x.type === t)?.value ?? '';
  return `${get('day')}-${get('month')}-${get('year')}`;
}

/** sha256 of the cutting list (what production cuts): mark, section, length, qty/set, total. */
export function cuttingHash(model: FabModel) {
  const rows = model.cutting.flatMap((g) => g.rows.map((r) => [g.name, r.markNo, r.section, r.lengthMm, r.qtyPerSet, r.totalQty]));
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex');
}

/**
 * Generate the fabrication drawing PDF of a confirmed item BOM. The latest DRAFT revision of the
 * same drawing no. is overwritten; after an ISSUED / CONFIRMED one a new Rev is made.
 * Hole positions etc. are not entered yet (drawing_features, later phase): the PDF lists them as
 * "to be confirmed by production".
 */
/** The drawing model of an item BOM (BOM + standards + geometry entered), with its drawing no. */
export async function modelForBom(bomId: number, opts: { itemCode?: unknown; rev?: number; preparedBy: string; status?: string; allowDraft?: boolean }) {
  const bom = await prisma.itemBom.findUnique({
    where: { id: bomId },
    include: { lines: { orderBy: { rowNo: 'asc' } }, groups: { orderBy: { seq: 'asc' } }, drawing: true },
  });
  if (!bom) throw new UserError('BOM not found.');
  // A proposal drawing of an automatic (rule-made) BOM may be drawn from the DRAFT BOM (Puja 07-12-2026: the offer carries
  // our drawing); production drawings stay confirmed-BOM only.
  if (bom.status !== 'CONFIRMED' && !opts.allowDraft) throw new UserError('Confirm the BOM first: fabrication drawings are made from a confirmed BOM only.');
  const item = await prisma.itemTable.findUnique({ where: { id: bom.itemId } });
  const docket = bom.docketId ? await prisma.dockerPartyName.findUnique({ where: { id: bom.docketId } }) : null;

  const structureType = bom.structureType ?? item?.ourItemName ?? null;
  const clientCode = codeOf(docket?.utility || docket?.partyName?.split(/\s+/)[0], 'CLIENT');
  const itemCode = String(opts.itemCode ?? '').trim() ? codeOf(String(opts.itemCode).toUpperCase(), 'STR').slice(0, 6) : itemCodeOf(structureType);
  const drawingNoBase = `CB/${clientCode}/${itemCode}`;

  const groupName = (id: number | null) => bom.groups.find((g) => g.id === id)?.name ?? null;
  const fabBom: FabBom = {
    structureType,
    drawingRef: bom.drawingRef,
    galvanised: bom.galvanised,
    painted: bom.painted,
    fabType: bom.fabType,
    groups: bom.groups.map((g) => ({ id: g.id, name: g.name, drawingNo: g.drawingNo, sets: g.sets === null ? null : g.sets.toNumber() })),
    lines: bom.lines.map((l) => ({
      groupId: l.groupId,
      rowNo: l.rowNo,
      markNo: l.markNo,
      description: l.description,
      section: l.section,
      lengthMm: l.lengthMm,
      qtyPerSet: l.qtyPerSet === null ? null : l.qtyPerSet.toNumber(),
      category: l.category,
      scope: l.scope,
      fabCat:
        l.fabCat ??
        (l.category === 'STRUCTURE'
          ? classifyFab({ sectionKey: l.sectionKey, section: l.section, description: l.description, lengthMm: l.lengthMm, structureType: (bom.groups.length > 1 ? groupName(l.groupId) : null) ?? structureType })
          : null),
    })),
  };
  const standards = await activeStandards();
  const basis = [bom.drawing ? `${bom.drawing.drawingNo} Rev ${bom.drawing.revision}${bom.drawing.approvalLetterNo ? ` (${bom.drawing.approvalLetterNo})` : ''}` : bom.drawingRef, `item BOM #${bom.id}`]
    .filter(Boolean)
    .join('; ');
  // Approved drawing stamped in the title block (drawing no., rev, approval letter), else red "not available".
  const approvedNo = bom.drawing?.drawingNo ?? bom.drawingRef ?? null;
  const ref = approvedNo ? (await approvedRefs([approvedNo])).get(drawingKey(approvedNo)) : undefined;
  const approved = ref
    ? { drawingNo: ref.drawingNo, revision: ref.revision, approvalRef: approvalRefText(ref), available: isApprovedForProduction(ref), sheet: ref.state === 'AVAILABLE' }
    : { drawingNo: approvedNo, revision: null, approvalRef: null, available: false, sheet: false };
  const project = [docket?.utility, docket?.partyName, item?.itemNameParty ?? structureType].filter(Boolean).join(' – ') || (structureType ?? 'Fabrication');
  const { features, reusedFrom } = await featuresForBom(bom.id);
  const model = buildFabModel({
    bom: fabBom,
    standards,
    geometry: features,
    header: { company: COMPANY, project, clientCode, itemCode, rev: opts.rev ?? 0, date: todayIst(), basis, approved, preparedBy: opts.preparedBy, checkedBy: null, approvedBy: null, status: opts.status ?? 'DRAFT' },
  });
  return { bom, model, standards, features, reusedFrom, clientCode, itemCode, drawingNoBase, basis };
}

/** Cutting-list hash of the BOM as it is now (to see whether a drawing set is out of date). */
export async function currentCuttingHash(bomId: number, itemCode: string) {
  const { model } = await modelForBom(bomId, { itemCode, preparedBy: '' });
  return cuttingHash(model);
}

export async function generateFabDrawings(bomId: number, opts: { itemCode?: unknown; changeNote?: unknown; allowDraft?: boolean; status?: string }, user: AuthUser) {
  const first = await modelForBom(bomId, { itemCode: opts.itemCode, preparedBy: user.name, allowDraft: opts.allowDraft, status: opts.status });
  const { bom, standards, features, reusedFrom, clientCode, itemCode, drawingNoBase, basis } = first;
  const latest = await prisma.fabDrawingSet.findFirst({ where: { drawingNo: drawingNoBase }, orderBy: { rev: 'desc' } });
  const reuse = latest && latest.status === 'DRAFT' ? latest : null;
  const rev = reuse ? reuse.rev : latest ? latest.rev + 1 : 0;
  const changeNote = String(opts.changeNote ?? '').trim().slice(0, 500) || null;
  if (rev > 0 && !reuse && !changeNote) throw new UserError(`Rev ${rev - 1} of ${drawingNoBase} is ${latest!.status.toLowerCase()}: give a change note for Rev ${rev}.`);
  const model = { ...first.model, header: { ...first.model.header, rev } };
  // One drawing type (Puja 05-12-2026): sheet 1 (notes, decisions, to confirm) + one PRODUCTION DRAWING per mark (the
  // same page as the order's part drawings: holes, slots, notches, bends, welds, marking) + the cutting list.
  const fab = await PDFDocument.load(await renderFabPdf(model, ceebuildLogoPng(), { memberSheets: false }));
  const out = await PDFDocument.create();
  const [cover, ...cutting] = await out.copyPages(fab, fab.getPageIndices());
  out.addPage(cover);
  const finish = bom.galvanised ? 'Hot-dip galvanised' : bom.painted ? 'Painted' : 'MS / black';
  // Process stages on each part sheet (Puja 07-12-2026): item stage, no order route yet – stages from the geometry.
  const kerfMm = await planKerfMm();
  for (const m of model.members) {
    const one = await PDFDocument.load(await renderGeneratedDrawingPdf({ ...memberPartModel(model, m, features, { finish, rev, status: model.header.status }), kerfMm }));
    for (const p of await out.copyPages(one, one.getPageIndices())) out.addPage(p);
  }
  for (const p of cutting) out.addPage(p);
  out.setTitle(`${model.drawingNoBase} Rev ${rev} – production drawings`);
  const bytes = await out.save();
  const pageCount = out.getPageCount();
  const hash = cuttingHash(model);
  const snapshot = { standards, geometry: features, geometryReusedFromBom: reusedFrom, decisions: model.decisions, toConfirm: model.toConfirm, marks: [...new Set(model.cutting.flatMap((g) => g.rows.map((r) => r.markNo.toUpperCase())))],
    // Per-mark cut rows: the item mapping compares them with the order BOM (MD review 28-11).
    cutting: model.cutting.flatMap((g) => g.rows.map((r) => ({ markNo: r.markNo.toUpperCase(), sectionKey: sectionKey(r.section), section: r.section, lengthMm: r.lengthMm, qtyPerSet: r.qtyPerSet }))) } as object;

  const data = {
    itemBomId: bom.id,
    itemId: bom.itemId,
    docketId: bom.docketId,
    clientCode,
    itemCode,
    basisRef: basis.slice(0, 500),
    pageCount,
    cuttingHash: hash,
    snapshot,
    preparedByName: user.name,
  };
  const set = await prisma.$transaction(async (tx) => {
    const s = reuse
      ? await tx.fabDrawingSet.update({ where: { id: reuse.id }, data: { ...data, ...(changeNote ? { changeNote } : {}) } })
      : await tx.fabDrawingSet.create({ data: { ...data, drawingNo: drawingNoBase, rev, status: 'DRAFT', changeNote, createdById: user.id, createdByName: user.name } });
    await tx.editLog.create({
      data: {
        tableName: 'fab_drawing_sets',
        recordId: s.id,
        fieldName: reuse ? 'REGENERATED' : 'ALL_FIELDS',
        oldValue: reuse ? reuse.cuttingHash : 'NONE (New Record)',
        newValue: JSON.stringify({ drawingNo: drawingNoBase, rev, bomId: bom.id, pages: pageCount, cuttingHash: hash }),
        ...auditUser(user),
      },
    });
    return s;
  });

  const fileName = `${drawingNoBase.replace(/\//g, '_')}_Rev${rev}_${todayIst()}.pdf`;
  // Kept so the issued / confirmed revision can be opened again (Issue + confirm, part 2).
  if (s3Configured) {
    const key = `fab-drawings/${bom.id}/${fileName}`;
    try {
      await putObject(key, Buffer.from(bytes), 'application/pdf');
      await prisma.fabDrawingSet.update({ where: { id: set.id }, data: { s3Key: key } });
    } catch {
      // The download still works; the set just has no stored copy.
    }
  }
  return { setId: set.id, drawingNo: drawingNoBase, rev, pageCount, toConfirm: model.toConfirm.length, fileName, base64: Buffer.from(bytes).toString('base64') };
}
