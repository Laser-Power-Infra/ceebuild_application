import 'server-only';
import { PDFDocument } from 'pdf-lib';
import { planKerfMm } from '@/modules/production/server/markRoutes';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { archiveFile, s3Configured } from '@/lib/s3';
import { norm } from '@/lib/drawingmap/mapping';
import { splitMark, type JobStep } from '@/lib/planning/jobSteps';
import {
  allocateByDelivery,
  codeGeometry,
  codeProgress,
  detachReason,
  gradeFromText,
  INCOMPLETE,
  nextPartCode,
  partGeometry,
  refId,
  suggestGroups,
  type CodeLine,
  type GeomFeatureRow,
  type PartRef,
} from '@/lib/planning/partCodes';
import { renderGeneratedDrawingPdf, type PartDrawingModel } from '@/lib/fabdrawing/partAssembly';
import { clientLabel, projectRef } from '@/lib/orders/clientRef';
import { loadMapping } from '@/modules/drawingmap/server/load';
import { saveDrawingFile } from '@/modules/drawingmap/server/files';
import type { HeldBackView, PartCodeMarkView, PartCodeView, SuggestionRunResult } from '../types';

// Common part codes (Puja 30-11, item 24). The app compares the geometry of every mark of every open
// order (section, grade, cut length, holes, notches / end cuts, bends, weld prep, from drawing_features)
// and SUGGESTS one part code per identical geometry. Production (Satya) confirms, rejects or splits.
// Cutting / punching / drilling / bending are then planned and shown by part code (mark / PO split
// under it); marking / stamping onwards stays by mark and PO, in delivery-date priority.

type Tx = Prisma.TransactionClient;
const ACTIVE = ['SUGGESTED', 'CONFIRMED'];
const dec = (d: Prisma.Decimal | null | undefined) => (d === null || d === undefined ? null : d.toNumber());
const day = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

function log(tx: Tx, user: AuthUser | null, tableName: string, recordId: number, fieldName: string, oldValue: unknown, newValue: unknown) {
  const s = (v: unknown) => (v === null || v === undefined ? null : typeof v === 'string' ? v : JSON.stringify(v));
  return tx.editLog.create({ data: { tableName, recordId, fieldName, oldValue: s(oldValue), newValue: s(newValue), ...(user ? auditUser(user) : { userName: 'system' }) } });
}

export interface CollectedPart {
  ref: PartRef;
  orderId: number;
  poNumber: string;
  pieceId: number;
  markNo: string;
  lengthMm: number | null;
  section: string | null;
  sectionKey: string | null;
  grade: string | null;
  description: string | null;
  totalQty: number;
  drawingNo: string | null;
  drawingRev: string | null;
  revisedFlag: boolean;
  features: GeomFeatureRow[] | null;
}

/** Default steel grade: the material standard of the drawing standards master (e.g. IS 2062 E250A). */
async function defaultGrade() {
  const s = await prisma.drawingStandard.findFirst({ where: { kind: 'MATERIAL', key: 'STEEL', active: true }, select: { textValue: true } });
  return gradeFromText(s?.textValue);
}

/** Every mark (order + mark + cut length) of the open orders with its geometry. */
export async function collectParts(): Promise<{ orders: number; parts: CollectedPart[] }> {
  const orders = await prisma.order.findMany({ where: { cancelStatus: null, bomUploads: { some: {} } }, select: { id: true, poNumber: true }, orderBy: { id: 'asc' } });
  const [sections, dflt] = await Promise.all([prisma.sectionMaster.findMany({ select: { sectionKey: true, grade: true } }), defaultGrade()]);
  const gradeOf = new Map(sections.map((s) => [s.sectionKey, s.grade]));
  const parts: CollectedPart[] = [];
  for (const o of orders) {
    const m = await loadMapping(o.id, { sync: false });
    const rows = m.rows.filter((r) => r.markNo && r.sectionKey);
    const drawingIds = [...new Set(rows.map((r) => r.approved?.drawingId).filter((x): x is number => !!x))];
    const bomIds = [...new Set(rows.map((r) => r.itemBomId).filter((x): x is number => !!x))];
    const feats =
      drawingIds.length || bomIds.length
        ? await prisma.drawingFeature.findMany({ where: { OR: [{ drawingId: { in: drawingIds } }, { itemBomId: { in: bomIds } }] }, orderBy: { id: 'asc' } })
        : [];
    const byKey = new Map<string, GeomFeatureRow[]>();
    for (const f of feats) {
      const row: GeomFeatureRow = {
        kind: f.kind,
        positions: f.positions,
        diaMm: dec(f.diaMm),
        offsetMm: dec(f.offsetMm),
        face: f.face,
        count: f.count,
        bendAngle: dec(f.bendAngle),
        bendRadius: dec(f.bendRadius),
        weldType: f.weldType,
        weldSize: dec(f.weldSize),
        weldLength: dec(f.weldLength),
        weldPitch: dec(f.weldPitch),
        note: f.note,
        toConfirm: f.toConfirm,
      };
      for (const k of [f.drawingId ? `d:${f.drawingId}|${norm(f.markNo)}` : null, f.itemBomId ? `b:${f.itemBomId}|${norm(f.markNo)}` : null]) if (k) byKey.set(k, [...(byKey.get(k) ?? []), row]);
    }
    for (const r of rows) {
      const mark = norm(r.approved?.mark) || splitMark(r.markNo, r.lengthMm).mark;
      // Features of the approved drawing mark first, else of the docket item BOM mark.
      const features = (r.approved ? byKey.get(`d:${r.approved.drawingId}|${mark}`) : undefined) ?? (r.itemBomId ? byKey.get(`b:${r.itemBomId}|${mark}`) : undefined) ?? null;
      const grade = gradeOf.get(r.sectionKey!) ?? dflt;
      const geometry = partGeometry({ sectionKey: r.sectionKey, grade, lengthMm: r.lengthMm, features });
      const id = refId(o.id, r.markNo, r.lengthMm);
      parts.push({
        ref: { id, orderId: o.id, markNo: r.markNo, lengthMm: r.lengthMm, geometry },
        orderId: o.id,
        poNumber: o.poNumber,
        pieceId: r.pieceId,
        markNo: r.markNo,
        lengthMm: r.lengthMm,
        section: r.section,
        sectionKey: r.sectionKey,
        grade,
        description: r.description,
        totalQty: r.totalQty ?? 0,
        drawingNo: r.approved?.drawingNo ?? r.approvedNo,
        drawingRev: r.approved?.revision ?? null,
        revisedFlag: r.flags.some((f) => f.code === 'REVISED'),
        features,
      });
    }
  }
  return { orders: orders.length, parts };
}

async function newCode(tx: Tx, p: CollectedPart, note: string | null, user: AuthUser | null) {
  const codes = await tx.partCode.findMany({ select: { code: true } });
  const code = nextPartCode(codes.map((c) => c.code));
  const row = await tx.partCode.create({
    data: {
      code,
      geometryKey: p.ref.geometry.key,
      sectionKey: p.sectionKey ?? '',
      section: p.section,
      grade: p.grade,
      lengthMm: p.lengthMm ?? 0,
      features: p.ref.geometry.features as unknown as Prisma.InputJsonValue,
      status: 'SUGGESTED',
      note,
      createdByName: user?.name ?? 'system',
    },
  });
  await log(tx, user, 'part_codes', row.id, 'ALL_FIELDS', 'NONE (New Record)', { code, status: 'SUGGESTED', geometryKey: row.geometryKey, note });
  return row;
}

async function addLink(tx: Tx, codeId: number, code: string, p: CollectedPart, reason: string | null, user: AuthUser | null) {
  const l = await tx.partCodeMark.create({
    data: { partCodeId: codeId, orderId: p.orderId, bomPieceId: p.pieceId, markNo: norm(p.markNo), lengthMm: p.lengthMm ?? 0, drawingNo: p.drawingNo, drawingRev: p.drawingRev, status: 'SUGGESTED', reason },
  });
  await log(tx, user, 'part_code_marks', l.id, 'ALL_FIELDS', 'NONE (New Record)', { code, po: p.poNumber, mark: p.markNo, lengthMm: p.lengthMm, drawing: p.drawingNo, rev: p.drawingRev, status: 'SUGGESTED', reason });
  return l;
}

/**
 * Suggest part codes across all open orders. Also detaches marks whose drawing was revised (to a new
 * code) and adds newly identical marks to existing codes as suggestions. Nothing is confirmed here.
 */
export async function runSuggestions(user: AuthUser | null, opts: { dryRun?: boolean } = {}): Promise<SuggestionRunResult> {
  const dryRun = !!opts.dryRun;
  const { orders, parts } = await collectParts();
  const byRef = new Map<string, CollectedPart>();
  for (const p of parts) if (!byRef.has(p.ref.id)) byRef.set(p.ref.id, p);
  const uniq = [...byRef.values()];

  const links = await prisma.partCodeMark.findMany({ include: { partCode: { select: { id: true, code: true, geometryKey: true, status: true } } } });
  const active = links.filter((l) => ACTIVE.includes(l.status) && l.partCode.status !== 'SPLIT');
  const rejected = new Set(links.filter((l) => l.status === 'REJECTED').map((l) => `${l.partCode.geometryKey}#${refId(l.orderId, l.markNo, l.lengthMm)}`));
  const excluded = (key: string, id: string) => rejected.has(`${key}#${id}`);

  // 1. Drawing revised / geometry changed: the mark leaves its code (the others stay).
  const detach: { link: (typeof active)[number]; part: CollectedPart; reason: string }[] = [];
  for (const l of active) {
    const p = byRef.get(refId(l.orderId, l.markNo, l.lengthMm));
    if (!p) continue;
    const reason = detachReason(
      { drawingNo: l.drawingNo, drawingRev: l.drawingRev, geometryKey: l.partCode.geometryKey },
      { drawingNo: p.drawingNo, drawingRev: p.drawingRev, revisedFlag: p.revisedFlag, geometryKey: p.ref.geometry.complete ? p.ref.geometry.key : null },
    );
    if (reason) detach.push({ link: l, part: p, reason });
  }
  const detachedIds = new Set(detach.map((d) => d.link.id));
  const assigned = new Set(active.filter((l) => !detachedIds.has(l.id)).map((l) => refId(l.orderId, l.markNo, l.lengthMm)));

  // 2. Free complete marks identical to an existing code: suggested to that code.
  const codes = await prisma.partCode.findMany({ where: { status: { in: ACTIVE } }, select: { id: true, code: true, geometryKey: true } });
  const codeByKey = new Map(codes.map((c) => [c.geometryKey, c]));
  const free = uniq.filter((p) => !assigned.has(p.ref.id));
  const toExisting = free.filter((p) => p.ref.geometry.complete && codeByKey.has(p.ref.geometry.key) && !excluded(p.ref.geometry.key, p.ref.id));
  const rest = free.filter((p) => !toExisting.includes(p));

  // 3. New groups (2+ identical complete marks); incomplete ones held back.
  const { suggested, heldBack } = suggestGroups(
    rest.map((p) => p.ref),
    excluded,
  );
  const grouped = new Set(suggested.flatMap((s) => s.refs.map((r) => r.id)));
  // Detached marks not joining another group move to a code of their own.
  const moved = detach.filter((d) => !grouped.has(d.part.ref.id) && !toExisting.includes(d.part));

  const out: SuggestionRunResult = {
    dryRun,
    orders,
    marks: uniq.length,
    marksComplete: uniq.filter((p) => p.ref.geometry.complete).length,
    marksWithoutFeatures: uniq.filter((p) => p.ref.geometry.gaps.includes(INCOMPLETE)).length,
    newCodes: suggested.length,
    newCodeMarks: suggested.reduce((a, s) => a + s.refs.length, 0),
    addedToExisting: toExisting.length,
    heldBackGroups: heldBack.length,
    heldBackMarks: heldBack.reduce((a, h) => a + h.refs.length, 0),
    detached: detach.length,
    movedToNewCode: moved.length,
    heldBack: heldBack.map((h): HeldBackView => {
      const [section, grade, len] = h.baseKey.split('|');
      return {
        baseKey: h.baseKey,
        section,
        grade,
        lengthMm: Number(len),
        incomplete: h.incomplete,
        marks: h.refs.map((r) => ({ orderId: r.orderId, poNumber: byRef.get(r.id)?.poNumber ?? '', markNo: r.markNo, complete: r.geometry.complete, gaps: r.geometry.gaps })),
      };
    }),
    suggested: suggested.map((s) => ({ code: null, key: s.key, marks: s.refs.map((r) => ({ poNumber: byRef.get(r.id)?.poNumber ?? '', markNo: r.markNo })) })),
  };
  if (dryRun) return out;

  await prisma.$transaction(
    async (tx) => {
      for (const d of detach) {
        await tx.partCodeMark.update({ where: { id: d.link.id }, data: { status: 'DETACHED', reason: d.reason, endedAt: new Date(), endedByName: user?.name ?? 'system' } });
        await log(tx, user, 'part_code_marks', d.link.id, 'status', d.link.status, `DETACHED from ${d.link.partCode.code}: ${d.reason}`);
        const left = await tx.partCodeMark.count({ where: { partCodeId: d.link.partCodeId, status: { in: ACTIVE } } });
        if (left === 0) {
          await tx.partCode.update({ where: { id: d.link.partCodeId }, data: { status: 'SPLIT', splitAt: new Date(), splitByName: user?.name ?? 'system', splitReason: 'All marks detached (drawing revised)' } });
          await log(tx, user, 'part_codes', d.link.partCodeId, 'status', d.link.partCode.status, 'SPLIT (all marks detached after drawing revision)');
        }
      }
      for (const p of toExisting) {
        const c = codeByKey.get(p.ref.geometry.key)!;
        await addLink(tx, c.id, c.code, p, 'Identical geometry found on a new mark', user);
      }
      for (let i = 0; i < suggested.length; i++) {
        const s = suggested[i];
        const first = byRef.get(s.refs[0].id)!;
        const row = await newCode(tx, first, null, user);
        out.suggested[i].code = row.code;
        for (const r of s.refs) await addLink(tx, row.id, row.code, byRef.get(r.id)!, null, user);
      }
      for (const d of moved) {
        const row = await newCode(tx, d.part, `Moved from ${d.link.partCode.code}: ${d.reason}`, user);
        await addLink(tx, row.id, row.code, d.part, `Moved from ${d.link.partCode.code}: ${d.reason}`, user);
      }
    },
    { timeout: 120_000, maxWait: 10_000 },
  );
  return out;
}

// ------------------------------------------------------------------------- confirm / reject / split

/** Satya confirms a suggested code (all its suggested marks); the one part drawing is generated. */
export async function confirmCode(id: number, user: AuthUser) {
  const code = await prisma.partCode.findUnique({ where: { id }, include: { marks: true } });
  if (!code) throw new UserError('Part code not found.');
  if (code.status === 'SPLIT') throw new UserError(`${code.code} was split; run the suggestion again.`);
  const sug = code.marks.filter((m) => m.status === 'SUGGESTED');
  const activeCount = code.marks.filter((m) => ACTIVE.includes(m.status)).length;
  if (!sug.length) throw new UserError('Nothing to confirm on this code.');
  if (activeCount < 2 && !code.note?.startsWith('Moved from')) throw new UserError('A part code needs at least two marks.');
  await prisma.$transaction(async (tx) => {
    const now = new Date();
    for (const m of sug) {
      await tx.partCodeMark.update({ where: { id: m.id }, data: { status: 'CONFIRMED', confirmedAt: now, confirmedByName: user.name } });
      await log(tx, user, 'part_code_marks', m.id, 'status', 'SUGGESTED', `CONFIRMED (${code.code})`);
    }
    if (code.status !== 'CONFIRMED') {
      await tx.partCode.update({ where: { id }, data: { status: 'CONFIRMED', confirmedAt: now, confirmedById: user.id, confirmedByName: user.name } });
      await log(tx, user, 'part_codes', id, 'status', code.status, 'CONFIRMED');
    }
  });
  let drawing: string | null = null;
  try {
    drawing = (await generateCodeDrawing(id, user)).note;
  } catch (e) {
    drawing = `Part drawing not generated: ${e instanceof Error ? e.message : String(e)}`;
  }
  return { id, confirmed: sug.length, drawing };
}

/** Reject a suggestion, or split a confirmed code back to its marks (reason required, logged). */
export async function splitCode(id: number, reason: string, user: AuthUser) {
  const r = reason.trim().slice(0, 500);
  if (!r) throw new UserError('Give the reason.');
  const code = await prisma.partCode.findUnique({ where: { id }, include: { marks: true } });
  if (!code) throw new UserError('Part code not found.');
  if (code.status === 'SPLIT') throw new UserError('Already split.');
  await prisma.$transaction(async (tx) => {
    const now = new Date();
    for (const m of code.marks.filter((x) => ACTIVE.includes(x.status))) {
      await tx.partCodeMark.update({ where: { id: m.id }, data: { status: 'REJECTED', reason: r, endedAt: now, endedByName: user.name } });
      await log(tx, user, 'part_code_marks', m.id, 'status', m.status, `REJECTED (${code.code} ${code.status === 'CONFIRMED' ? 'split' : 'rejected'}): ${r}`);
    }
    await tx.partCode.update({ where: { id }, data: { status: 'SPLIT', splitAt: now, splitByName: user.name, splitReason: r } });
    await log(tx, user, 'part_codes', id, 'status', code.status, `SPLIT: ${r}`);
  });
  return { id };
}

/** Take one mark out of a code (split back to its own mark); a code left with one suggested mark is dropped. */
export async function removeMark(linkId: number, reason: string, user: AuthUser) {
  const r = reason.trim().slice(0, 500);
  if (!r) throw new UserError('Give the reason.');
  const link = await prisma.partCodeMark.findUnique({ where: { id: linkId }, include: { partCode: { include: { marks: true } } } });
  if (!link || !ACTIVE.includes(link.status)) throw new UserError('Mark not on this part code.');
  const code = link.partCode;
  await prisma.$transaction(async (tx) => {
    const now = new Date();
    await tx.partCodeMark.update({ where: { id: linkId }, data: { status: 'REJECTED', reason: r, endedAt: now, endedByName: user.name } });
    await log(tx, user, 'part_code_marks', linkId, 'status', link.status, `REJECTED (taken out of ${code.code}): ${r}`);
    const left = code.marks.filter((m) => m.id !== linkId && ACTIVE.includes(m.status));
    if (left.length === 0 || (left.length === 1 && code.status === 'SUGGESTED')) {
      for (const m of left) {
        await tx.partCodeMark.update({ where: { id: m.id }, data: { status: 'REJECTED', reason: `Only mark left on ${code.code}`, endedAt: now, endedByName: user.name } });
        await log(tx, user, 'part_code_marks', m.id, 'status', m.status, `REJECTED (only mark left on ${code.code})`);
      }
      await tx.partCode.update({ where: { id: code.id }, data: { status: 'SPLIT', splitAt: now, splitByName: user.name, splitReason: r } });
      await log(tx, user, 'part_codes', code.id, 'status', code.status, `SPLIT: ${r}`);
    }
  });
  return { id: linkId };
}

// ------------------------------------------------------------------------- the one part drawing

const KIND_TEXT: Record<string, string> = { HOLE: 'Holes', SLOT: 'Slots', NOTCH: 'Notch / end cut', CHAMFER: 'Chamfer', BEND: 'Bend', WELD: 'Weld prep' };

/** Readable operation text from a canonical feature ("d=18;g=28;f=LEG A;x=50/475;p=425"). */
export function featureText(f: { kind: string; text: string }) {
  const kv = Object.fromEntries(f.text.split(';').map((s) => [s.slice(0, s.indexOf('=')), s.slice(s.indexOf('=') + 1)]));
  const at = kv.x ? ` at ${kv.x.split('/').join(', ')} mm from end A` : '';
  switch (f.kind) {
    case 'HOLE':
    case 'SLOT':
      return `${KIND_TEXT[f.kind]} ${kv.d && kv.d !== '?' ? `Ø${kv.d} ` : ''}× ${kv.x ? kv.x.split('/').length : '?'}${at}${kv.p ? `, pitch ${kv.p.split('/').join(', ')}` : ''}, gauge / edge ${kv.g} mm${kv.f && kv.f !== '-' ? ` (${kv.f})` : ''}`;
    case 'BEND':
      return `Bend ${kv.a}°${kv.r && kv.r !== '-' ? ` R${kv.r}` : ''}${at}`;
    case 'WELD':
      return `Weld prep ${kv.t}${kv.s !== '-' ? ` ${kv.s} mm` : ''}${kv.l !== '-' ? ` × ${kv.l} mm` : ''}${at}`;
    default:
      return `${KIND_TEXT[f.kind] ?? f.kind}${at}${kv.t ? ` ${kv.t}` : ''}`;
  }
}

/**
 * One part drawing per confirmed code, listing the marks / POs that use it. Stored once in S3 and
 * linked to every order using it as a PRODUCTION drawing file for its marks.
 */
export async function generateCodeDrawing(id: number, user: AuthUser | null) {
  if (!s3Configured) throw new UserError('File storage (S3) is not configured on the server.');
  const code = await prisma.partCode.findUnique({ where: { id }, include: { marks: { where: { status: 'CONFIRMED' } } } });
  if (!code || code.status !== 'CONFIRMED') throw new UserError('Only a confirmed part code gets its part drawing.');
  const orders = await prisma.order.findMany({
    where: { id: { in: [...new Set(code.marks.map((m) => m.orderId))] } },
    select: { id: true, poNumber: true, client: true, state: true, project: true, endClient: true, scheme: true, poDate: true },
  });
  const po = new Map(orders.map((o) => [o.id, o]));
  const qty = await prisma.bomPiece.findMany({ where: { id: { in: code.marks.map((m) => m.bomPieceId).filter((x): x is number => !!x) } }, select: { id: true, totalQty: true, description: true } });
  const total = qty.reduce((a, q) => a + (dec(q.totalQty) ?? 0), 0);
  const used = code.marks.map((m) => `${m.markNo} (PO ${po.get(m.orderId)?.poNumber ?? m.orderId})`);
  const drawingNo = `CB/PC/${code.code}`;
  const rev = await prisma.drawingFile.count({ where: { kind: 'PRODUCTION', source: 'GENERATED', drawingNo } });
  const feats = (code.features as unknown as { kind: string; text: string }[]) ?? [];
  const model: PartDrawingModel = {
    kind: 'PART',
    ref: { drawingNo, rev, status: 'RELEASED' },
    ctx: {
      company: 'Ceebuild Company Pvt. Ltd.',
      poNumber: orders.map((o) => o.poNumber).join(' + '),
      client: [...new Set(orders.map((o) => clientLabel(o) || o.client).filter(Boolean))].join(' + ') || null,
      projectRef: [...new Set(orders.map((o) => projectRef(o)).filter(Boolean))].join(' + ') || null,
      state: [...new Set(orders.map((o) => o.state).filter(Boolean))].join(' + ') || null,
      parent: { drawingNo: [...new Set(code.marks.map((m) => m.drawingNo).filter(Boolean))].join(', ') || null, revision: null, approvalRef: null },
      // Finish stays on the mark (part code = geometry only).
      finish: 'As per each mark / PO (part code covers geometry only)',
      date: new Date().toISOString().slice(0, 10),
      preparedBy: user?.name ?? 'system',
    },
    mark: code.code,
    member: qty[0]?.description ?? `Common part ${code.code}`,
    item: `Common part – used by ${used.join(', ')}`,
    section: code.section ?? code.sectionKey,
    lengthMm: code.lengthMm,
    qtyPerSet: 0,
    sets: 1,
    totalQty: total,
    unitWtKg: null,
    operations: [`Cut ${code.section ?? code.sectionKey} to ${code.lengthMm} mm`, ...feats.filter((f) => f.kind !== 'CUT_ONLY').map(featureText)],
    basis: `Part code ${code.code} (grade ${code.grade ?? '–'}), confirmed by ${code.confirmedByName ?? '–'}. Marks: ${used.join('; ')}. Stamp each piece with its own mark no.`,
    toConfirm: [],
    assemblyDrawingNo: 'per mark / item (see each PO)',
    // The one dimensioned view of the code (Puja 05-12-2026: one part no. = one drawing, ~70 % of the page).
    partCode: code.code,
    // Process stages (Puja 07-12-2026): marks of several orders may have different routes – stages from the geometry.
    kerfMm: await planKerfMm(),
    ...(code.geometryKey.endsWith('|CUT_ONLY') ? { holes: [], bends: [] } : codeGeometry(feats)),
  };
  const out = await PDFDocument.load(await renderGeneratedDrawingPdf(model));
  const bytes = Buffer.from(await out.save());
  const fileName = `${drawingNo.replace(/\//g, '_')}_Rev${rev}_part_drawing.pdf`;
  const key = await archiveFile('drawing-files/part-codes', fileName, bytes, 'application/pdf');
  if (!key) throw new UserError('File storage is not configured on the server.');
  let firstId: number | null = null;
  for (const o of orders) {
    const marks = [...new Set(code.marks.filter((m) => m.orderId === o.id).map((m) => norm(m.markNo)))];
    const saved = await saveDrawingFile(
      { kind: 'PRODUCTION', orderId: o.id, approvedDrawingId: null, drawingNo, basisDrawingNo: null, revision: String(rev), sheet: null, marks, fileName, s3Key: key, mimeType: 'application/pdf', sizeBytes: bytes.length, source: 'GENERATED', orderDocumentId: null },
      user,
    );
    await prisma.drawingFile.update({ where: { id: saved.id }, data: { meta: JSON.parse(JSON.stringify({ partModel: model })) } });
    firstId ??= saved.id;
  }
  await prisma.$transaction(async (tx) => {
    await tx.partCode.update({ where: { id }, data: { drawingFileId: firstId, drawingNo } });
    await log(tx, user, 'part_codes', id, 'drawing', code.drawingNo, `${drawingNo} rev ${rev} (file #${firstId}, linked to ${orders.length} order(s))`);
  });
  return { fileId: firstId, note: `Part drawing ${drawingNo} rev ${rev} generated and linked to ${orders.length} order(s).` };
}

// ------------------------------------------------------------------------- views: part code and mark level

/** Active part code of marks (order + mark + length) for display on plans, cards and the mapping. */
export async function activeCodesFor(orderIds: number[]): Promise<Map<string, { code: string; status: string; id: number }>> {
  const out = new Map<string, { code: string; status: string; id: number }>();
  if (!orderIds.length) return out;
  const links = await prisma.partCodeMark.findMany({ where: { orderId: { in: orderIds }, status: { in: ACTIVE }, partCode: { status: { in: ACTIVE } } }, include: { partCode: { select: { id: true, code: true } } } });
  for (const l of links) out.set(refId(l.orderId, l.markNo, l.lengthMm), { code: l.partCode.code, status: l.status, id: l.partCode.id });
  return out;
}

/** Part codes with marks; done / pending at part-code (shop floor) and mark (order) level. */
export async function listPartCodes(opts: { includeSplit?: boolean } = {}): Promise<PartCodeView[]> {
  const codes = await prisma.partCode.findMany({ where: opts.includeSplit ? {} : { status: { in: ACTIVE } }, include: { marks: { orderBy: { id: 'asc' } } }, orderBy: { id: 'asc' } });
  if (!codes.length) return [];
  const orderIds = [...new Set(codes.flatMap((c) => c.marks.map((m) => m.orderId)))];
  const [orders, lines, galv, pieces] = await Promise.all([
    prisma.order.findMany({ where: { id: { in: orderIds } }, select: { id: true, poNumber: true, client: true, state: true, project: true, endClient: true, scheme: true, deliveryDue: true, poDate: true } }),
    prisma.productionJobLine.findMany({ where: { job: { orderId: { in: orderIds } } }, include: { job: { select: { orderId: true } }, bookings: { select: { piecesCut: true, stepsDone: true } } } }),
    prisma.galvChallanLine.findMany({ where: { challan: { orderId: { in: orderIds } } }, select: { markNo: true, pieces: true, challan: { select: { orderId: true, direction: true } } } }),
    prisma.bomPiece.findMany({ where: { id: { in: codes.flatMap((c) => c.marks.map((m) => m.bomPieceId)).filter((x): x is number => !!x) } }, select: { id: true, totalQty: true } }),
  ]);
  const od = new Map(orders.map((o) => [o.id, o]));
  const need = new Map(pieces.map((p) => [p.id, Math.round(dec(p.totalQty) ?? 0)]));
  const linesBy = new Map<string, CodeLine[]>();
  for (const l of lines) {
    const k = refId(l.job.orderId, l.markNo, l.lengthMm);
    const done: Record<string, number> = {};
    let cut = 0;
    for (const b of l.bookings) {
      cut += b.piecesCut;
      for (const [s, v] of Object.entries((b.stepsDone as Record<string, number>) ?? {})) done[s] = (done[s] ?? 0) + Number(v || 0);
    }
    const steps = ((l.steps as unknown as JobStep[]) ?? []).map((s) => ({ key: s.key, perPiece: s.perPiece }));
    linesBy.set(k, [...(linesBy.get(k) ?? []), { refId: k, piecesPlanned: l.piecesPlanned, piecesCut: cut, steps, done }]);
  }
  const galvBy = new Map<string, { out: number; in: number }>();
  for (const g of galv) {
    const k = `${g.challan.orderId}|${norm(g.markNo)}`;
    const c = galvBy.get(k) ?? { out: 0, in: 0 };
    if (g.challan.direction === 'IN') c.in += g.pieces;
    else c.out += g.pieces;
    galvBy.set(k, c);
  }
  return codes.map((c) => {
    const act = c.marks.filter((m) => ACTIVE.includes(m.status));
    const codeLines = act.flatMap((m) => linesBy.get(refId(m.orderId, m.markNo, m.lengthMm)) ?? []);
    const shop = codeProgress(codeLines);
    const demands = act.map((m) => {
      const k = refId(m.orderId, m.markNo, m.lengthMm);
      const planned = (linesBy.get(k) ?? []).reduce((a, l) => a + l.piecesPlanned, 0);
      return { refId: k, need: planned || (m.bomPieceId ? (need.get(m.bomPieceId) ?? 0) : 0), deliveryDue: day(od.get(m.orderId)?.deliveryDue), poDate: day(od.get(m.orderId)?.poDate) };
    });
    // Marking / stamping: the code's shop-floor pool goes to marks / POs by delivery date.
    const alloc = allocateByDelivery(shop.ready, demands);
    const marks: PartCodeMarkView[] = c.marks.map((m) => {
      const k = refId(m.orderId, m.markNo, m.lengthMm);
      const ml = linesBy.get(k) ?? [];
      const own = codeProgress(ml);
      const stamped = ml.reduce((a, l) => a + Math.min(l.done.MARKING ?? 0, l.piecesPlanned), 0);
      const o = od.get(m.orderId);
      const g = galvBy.get(`${m.orderId}|${norm(m.markNo)}`) ?? { out: 0, in: 0 };
      const dm = demands.find((d) => d.refId === k);
      const needN = dm?.need ?? (m.bomPieceId ? (need.get(m.bomPieceId) ?? 0) : 0);
      return {
        linkId: m.id,
        orderId: m.orderId,
        poNumber: o?.poNumber ?? String(m.orderId),
        client: o ? clientLabel(o) : null,
        deliveryDue: day(o?.deliveryDue),
        markNo: m.markNo,
        lengthMm: m.lengthMm,
        drawingNo: m.drawingNo,
        drawingRev: m.drawingRev,
        status: m.status as PartCodeMarkView['status'],
        reason: m.reason,
        need: needN,
        planned: own.planned,
        cut: own.cut,
        shopDone: own.ready,
        allocated: ACTIVE.includes(m.status) ? (alloc.get(k) ?? 0) : 0,
        stamped,
        galvSent: g.out,
        galvReceived: g.in,
        pending: Math.max(0, needN - stamped),
      };
    });
    return {
      id: c.id,
      code: c.code,
      status: c.status as PartCodeView['status'],
      section: c.section,
      sectionKey: c.sectionKey,
      grade: c.grade,
      lengthMm: c.lengthMm,
      features: ((c.features as unknown as { kind: string; text: string }[]) ?? []).map((f) => ({ kind: f.kind, text: featureText(f) })),
      note: c.note,
      drawingFileId: c.drawingFileId,
      drawingNo: c.drawingNo,
      confirmedBy: c.confirmedByName,
      confirmedAt: c.confirmedAt?.toISOString() ?? null,
      splitBy: c.splitByName,
      splitAt: c.splitAt?.toISOString() ?? null,
      splitReason: c.splitReason,
      orders: new Set(act.map((m) => m.orderId)).size,
      shop: { planned: shop.planned, cut: shop.cut, ready: shop.ready, pending: shop.pending, steps: shop.steps.map((s) => ({ key: s.key, planned: s.planned, done: s.done })) },
      marks,
    };
  });
}
