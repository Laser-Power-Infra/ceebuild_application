import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { memoRead } from './readMemo';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { isAdminRole } from '@/lib/auth/session';
import { can } from '@/lib/auth/permissions';
import { cmpRev, drawingKey, norm } from '@/lib/drawingmap/mapping';
import { fileLink } from '@/lib/drawingmap/links';
import { cleanRevision, isFileNameFallback, normRevision } from '@/lib/drawingmap/titleLink';
import { TO_CONFIRM_KIND, clientNo, isOurProductionNo, lineApprovedNo, linkApprovedDrawing, toConfirmForMark, type LinkCtx, type LinkResult, type ToConfirmFile } from '@/lib/drawingmap/approvedLink';
import { kvClash } from '@/lib/drawingmap/voltage';
import type { ApprovedRef } from '@/lib/drawingmap/approvedRef';
import type { ValidationConfirm } from '@/lib/drawingmap/toConfirm';
import { validatedFile, validationConfirms, withValidationConfirm, type ConfirmFileRow, type ValidationRow } from '@/lib/drawingmap/validatedConfirm';
import { EXCLUDE } from '@/lib/assembly/core';

// Client-approved drawing of every BOM line / mark (Puja 10-12-2026) – server side of src/lib/drawingmap/approvedLink.ts:
// the link context of an order (assembly sheets, the order's approved drawing set), the files attached "to confirm"
// and the person's "Confirm drawing no. / rev" (Admin or BOM owner, reason, edit_logs). The library row is made the
// way the Approved Drawing Library makes one (create + older revisions superseded + edit_logs).

type Db = Prisma.TransactionClient | typeof prisma;
/** Who writes: a login (userName "Name (username)") or a maintenance run (userName = the run user, used by Undo). */
export interface Who {
  userId: number | null;
  userName: string;
}
export const whoOf = (u: AuthUser): Who => auditUser(u);

const s = (v: unknown) => (v === null || v === undefined ? null : typeof v === 'string' ? v : JSON.stringify(v));
export function logRow(tx: Db, who: Who, tableName: string, recordId: number, fieldName: string, oldValue: unknown, newValue: unknown) {
  return tx.editLog.create({ data: { tableName, recordId, fieldName, oldValue: s(oldValue)?.slice(0, 4000) ?? null, newValue: (s(newValue) ?? '').slice(0, 5000), userId: who.userId, userName: who.userName } });
}

/** meta.toConfirm of a drawing file attached "to confirm". */
export interface ToConfirmMeta {
  scope: 'MARKS' | 'ORDER';
  marks: string[];
  why: string;
  hint: string | null;
  from?: string | null;
  confirmed?: { by: string; at: string; reason: string; drawingNo: string; revision: string; sheet: string | null } | null;
}
export function toConfirmMeta(meta: unknown): ToConfirmMeta | null {
  const t = (meta && typeof meta === 'object' ? (meta as { toConfirm?: unknown }).toConfirm : null) as ToConfirmMeta | null;
  return t && typeof t === 'object' ? { scope: t.scope === 'MARKS' ? 'MARKS' : 'ORDER', marks: Array.isArray(t.marks) ? t.marks.map((m) => norm(String(m))) : [], why: String(t.why ?? ''), hint: t.hint ?? null, from: t.from ?? null, confirmed: t.confirmed ?? null } : null;
}

/** Library keys (approved drawings master) – a stored file whose drawing no. is one of these is clear. */
export async function libraryKeys(db: Db = prisma): Promise<Set<string>> {
  const read = async () => new Set((await db.approvedDrawing.findMany({ select: { drawingNo: true } })).map((d) => drawingKey(d.drawingNo)));
  // Speed 24-12-2026: read once per list build (readMemo), not once per order.
  return db === prisma ? memoRead('dm:libraryKeys', read) : read();
}

/** Link context of an order: assembly prefix -> approved sheet nos.; the order's clear approved drawing nos. */
export async function orderLinkCtx(orderId: number, db: Db = prisma): Promise<LinkCtx> {
  const [files, regions, known, reg] = await Promise.all([
    db.drawingFile.findMany({ where: { orderId, kind: 'APPROVED', status: 'CURRENT' }, select: { id: true, drawingNo: true, fileName: true } }),
    db.assemblyRegion.findMany({ where: { orderId }, select: { prefix: true, sheet: { select: { drawingFileId: true } } } }).catch(() => []),
    libraryKeys(db),
    db.approvalRegister.findMany({ where: { orderId, docType: { in: ['DRAWING', 'OTHER'] }, status: { in: ['Approved', 'Approved with comments'] } }, select: { docNo: true } }).catch(() => []),
  ]);
  const clear = (f: { drawingNo: string; fileName: string }) => !isFileNameFallback(f, known) && !isOurProductionNo(f.drawingNo) && !!drawingKey(f.drawingNo);
  const byId = new Map(files.map((f) => [f.id, f]));
  // Sheets tagged on files of another order / the library: load them too.
  const missing = [...new Set(regions.map((r) => r.sheet.drawingFileId).filter((id) => !byId.has(id)))];
  if (missing.length) for (const f of await db.drawingFile.findMany({ where: { id: { in: missing }, kind: 'APPROVED' }, select: { id: true, drawingNo: true, fileName: true } })) byId.set(f.id, f);
  const sheetsByPrefix = new Map<string, string[]>();
  for (const r of regions) {
    const p = norm(r.prefix);
    const f = byId.get(r.sheet.drawingFileId);
    if (!p || p === EXCLUDE || !f || !clear(f)) continue;
    sheetsByPrefix.set(p, [...(sheetsByPrefix.get(p) ?? []), f.drawingNo]);
  }
  return { sheetsByPrefix, orderSets: [...files.filter(clear).map((f) => f.drawingNo), ...reg.map((r) => clientNo(r.docNo)).filter((x): x is string => !!x)] };
}

/** Client-approved drawing no. per BOM line (piece id) of an order by the linking rule. */
export async function approvedNosFor(orderId: number, pieces: { id: number; markNo: string | null; raw: unknown; lengthMm: number | null; assemblyPrefix?: string | null }[], db: Db = prisma, ctx?: LinkCtx): Promise<Map<number, LinkResult>> {
  const c = ctx ?? (await orderLinkCtx(orderId, db).catch((e) => {
    console.error('[approved link] context', orderId, e);
    return { sheetsByPrefix: new Map(), orderSets: [] } as LinkCtx;
  }));
  return new Map(pieces.map((p) => [p.id, linkApprovedDrawing(p, c)]));
}

/** Files of an order attached "to confirm" with the grandfather of rule 210 applied (src/lib/drawingmap/validatedConfirm.ts). */
export interface ToConfirmState {
  /** Files still to confirm; confirmedMarks = the marks whose current part drawing was validated against the file. */
  files: ToConfirmFile[];
  /** Upper-case mark -> the to-confirm file its current part drawing was validated against (confirmed for that mark). */
  confirms: Map<string, ValidationConfirm>;
  /** Every CURRENT approved / to-confirm file of the order (approved reference named on a released card). */
  orderFiles: ConfirmFileRow[];
}

export const EMPTY_TO_CONFIRM: ToConfirmState = { files: [], confirms: new Map(), orderFiles: [] };

/**
 * Marks of an order whose CURRENT part drawing is validated against one of the to-confirm files (person's validation, or
 * an auto-approval resting on one of the same order and file). The current part drawings are read only when a VALIDATED
 * row points at such a file.
 */
async function validationConfirmsFor(orderId: number, toConfirm: ConfirmFileRow[], orderFiles: ConfirmFileRow[], db: Db): Promise<Map<string, ValidationConfirm>> {
  if (!toConfirm.length) return new Map();
  const vals: ValidationRow[] = await db.drawingValidation.findMany({
    where: { orderId, unitKind: 'PART', deletedAt: null },
    select: { id: true, markNo: true, drawingRef: true, status: true, approvedDrawingNo: true, approvedFileId: true, validatedById: true, validatedByName: true, validatedAt: true, remarks: true },
  });
  if (!vals.some((v) => v.status === 'VALIDATED' && validatedFile(v, toConfirm))) return new Map();
  const { currentPartDrawings } = await import('@/modules/drawingValidation/server/service');
  const current = await currentPartDrawings([orderId], db, { light: true });
  const currentRef = new Map<string, string>();
  for (const [k, d] of current) currentRef.set(k.slice(k.indexOf('|') + 1), d.ref);
  return validationConfirms(toConfirm, vals, currentRef, orderFiles);
}

/**
 * Files of an order attached "to confirm": rows of kind APPROVED_TO_CONFIRM, and PO-document drawings still stored
 * under their file name (kind APPROVED, no clear drawing no.) – shown amber next to the marks, never counted approved –
 * except for the marks whose current part drawing was validated against the file (grandfather, fix 10-12-2026).
 */
const TO_CONFIRM_FILE_SELECT = { id: true, kind: true, drawingNo: true, revision: true, fileName: true, source: true, meta: true } as const;
type ToConfirmFileDb = Prisma.DrawingFileGetPayload<{ select: typeof TO_CONFIRM_FILE_SELECT }>;
/** Speed 24-12-2026: toConfirmState's file read for several orders in one query (same filter, same id order per order). */
export async function toConfirmRowsFor(orderIds: number[], db: Db = prisma): Promise<Map<number, ToConfirmFileDb[]>> {
  const ids = [...new Set(orderIds)];
  const rows = ids.length ? await db.drawingFile.findMany({ where: { orderId: { in: ids }, status: 'CURRENT', kind: { in: [TO_CONFIRM_KIND, 'APPROVED'] } }, orderBy: { id: 'asc' }, select: { ...TO_CONFIRM_FILE_SELECT, orderId: true } }) : [];
  const out = new Map<number, ToConfirmFileDb[]>(ids.map((id) => [id, []]));
  for (const { orderId, ...r } of rows) if (orderId !== null) out.get(orderId)?.push(r);
  return out;
}

export async function toConfirmState(orderId: number, db: Db = prisma, known_?: () => Promise<Set<string>>, rows_?: () => Promise<Map<number, ToConfirmFileDb[]>>): Promise<ToConfirmState> {
  const rows = (rows_ ? (await rows_()).get(orderId) : undefined) ?? (await db.drawingFile.findMany({ where: { orderId, status: 'CURRENT', kind: { in: [TO_CONFIRM_KIND, 'APPROVED'] } }, orderBy: { id: 'asc' }, select: TO_CONFIRM_FILE_SELECT }));
  const orderFiles: ConfirmFileRow[] = rows.map((r) => ({ id: r.id, kind: r.kind, drawingNo: r.drawingNo, revision: r.revision, fileName: r.fileName }));
  if (!rows.length) return { files: [], confirms: new Map(), orderFiles };
  // Speed 24-12-2026: library drawing nos. may come read once for several orders (cardLinesApproved).
  const known = known_ ? await known_() : await libraryKeys(db);
  const out: ToConfirmFile[] = [];
  for (const r of rows) {
    const m = toConfirmMeta(r.meta);
    if (m?.confirmed) continue;
    if (r.kind === TO_CONFIRM_KIND) {
      out.push({ fileId: r.id, fileName: r.fileName, href: fileLink(r.id), scope: m?.scope ?? 'ORDER', marks: m?.marks ?? [], why: m?.why || 'drawing no. / revision not clear', hint: m?.hint ?? null });
      continue;
    }
    if (r.source !== 'ORDER_DOCUMENT' || !isFileNameFallback(r, known)) continue;
    out.push({ fileId: r.id, fileName: r.fileName, href: fileLink(r.id), scope: m?.scope ?? 'ORDER', marks: m?.marks ?? [], why: m?.why || 'drawing no. not clear from the file name', hint: m?.hint ?? null });
  }
  const ids = new Set(out.map((f) => f.fileId));
  const confirms = await validationConfirmsFor(orderId, orderFiles.filter((f) => ids.has(f.id)), orderFiles, db);
  for (const f of out) {
    const ms = [...confirms].filter(([, c]) => c.fileId === f.fileId).map(([mk]) => mk);
    if (ms.length) f.confirmedMarks = ms.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }
  return { files: out, confirms, orderFiles };
}

/** The order's files still to confirm (confirmedMarks = marks validated against the file – not to confirm for them). */
export async function toConfirmFiles(orderId: number, db: Db = prisma): Promise<ToConfirmFile[]> {
  return (await toConfirmState(orderId, db)).files;
}

export interface MarkApproved {
  markNo: string;
  pieceIds: number[];
  description: string | null;
  drawingNo: string | null;
  source: LinkResult['source'];
  why: string;
  ref: ApprovedRef | null;
  toConfirm: ToConfirmFile[];
  /** The to-confirm file the mark's current part drawing was validated against (grandfather of rule 210), else null. */
  confirmed: ValidationConfirm | null;
}

/**
 * Approved drawing of every mark of an order's latest BOM (linking rule + latest approved revision + files to confirm;
 * a mark validated against a to-confirm file has that file as its approved drawing, fix 10-12-2026): the job card, the
 * drawing follow-ups and the APPROVED_DRG_1012 report read it. Key = upper-case mark.
 */
export async function approvedForOrderMarks(orderId: number, db: Db = prisma): Promise<Map<string, MarkApproved>> {
  const out = new Map<string, MarkApproved>();
  const u = await db.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { id: true } });
  if (!u) return out;
  const ps = (await db.bomPiece.findMany({ where: { uploadId: u.id }, orderBy: { rowNo: 'asc' }, select: { id: true, markNo: true, raw: true, lengthMm: true, assemblyPrefix: true, description: true } })).filter((p) => p.markNo?.trim());
  const links = await approvedNosFor(orderId, ps, db);
  const [{ approvedRefs }, tc] = await Promise.all([import('./approvedRefs'), toConfirmState(orderId, db).catch(() => EMPTY_TO_CONFIRM)]);
  const refs = await approvedRefs([...links.values()].map((l) => l.drawingNo), orderId);
  for (const p of ps) {
    const m = norm(p.markNo);
    const l = links.get(p.id)!;
    const cur = out.get(m);
    if (cur) {
      cur.pieceIds.push(p.id);
      continue;
    }
    const confirmed = tc.confirms.get(m) ?? null;
    const ref = withValidationConfirm(l.drawingNo ? (refs.get(drawingKey(l.drawingNo)) ?? null) : null, confirmed);
    out.set(m, { markNo: p.markNo!.trim(), pieceIds: [p.id], description: p.description, drawingNo: l.drawingNo, source: l.source, why: l.why, ref, toConfirm: toConfirmForMark(tc.files, m), confirmed: ref?.confirmed ? confirmed : null });
  }
  return out;
}

// ---------------------------------------------------------------- library row + marks

export interface LibraryInput {
  drawingNo: string;
  revision: string;
  utility: string;
  state: string | null;
  itemType: string;
  letterNo?: string | null;
  letterDate?: Date | null;
  remarks: string;
}

/**
 * Approved Drawing Library row for drawing no. + revision when missing – as the library makes one (Admin add): status
 * APPROVED, older APPROVED revisions of the same no. superseded (a newer one in the library = this row SUPERSEDED),
 * edit_logs. The library spelling of the no. is kept. A letter no. / date fills an existing row's empty fields only.
 */
export async function ensureLibraryRow(tx: Db, x: LibraryInput, who: Who): Promise<{ id: number; created: boolean; status: string; note: string }> {
  const k = drawingKey(x.drawingNo);
  const same = (await tx.approvedDrawing.findMany({ select: { id: true, drawingNo: true, revision: true, status: true, approvalLetterNo: true, approvalDate: true } })).filter((d) => drawingKey(d.drawingNo) === k);
  const exact = same.find((d) => normRevision(d.revision) === normRevision(x.revision));
  if (exact) {
    const fill: Record<string, unknown> = {};
    if (x.letterNo && !exact.approvalLetterNo) fill.approvalLetterNo = x.letterNo;
    if (x.letterDate && !exact.approvalDate) fill.approvalDate = x.letterDate;
    if (Object.keys(fill).length) {
      await tx.approvedDrawing.update({ where: { id: exact.id }, data: fill });
      await logRow(tx, who, 'approved_drawings', exact.id, 'approval_letter', { letterNo: exact.approvalLetterNo, letterDate: exact.approvalDate }, { ...fill, why: x.remarks });
    }
    return { id: exact.id, created: false, status: exact.status, note: `already in the library (#${exact.id}, ${exact.status})` };
  }
  const newer = same.some((d) => d.status === 'APPROVED' && cmpRev(d.revision, x.revision) < 0);
  const d = await tx.approvedDrawing.create({
    data: {
      utility: x.utility.slice(0, 200),
      state: x.state,
      itemType: x.itemType.slice(0, 200),
      drawingNo: (same[0]?.drawingNo ?? x.drawingNo).slice(0, 100),
      revision: x.revision.slice(0, 20),
      approvalLetterNo: x.letterNo ?? null,
      approvalDate: x.letterDate ?? null,
      status: newer ? 'SUPERSEDED' : 'APPROVED',
      approvedByName: who.userName,
      approvedAt: new Date(),
      remarks: x.remarks.slice(0, 1000),
      createdById: who.userId,
      createdByName: who.userName,
    },
  });
  const older = newer ? [] : same.filter((o) => o.status === 'APPROVED').map((o) => o.id);
  if (older.length) {
    await tx.approvedDrawing.updateMany({ where: { id: { in: older } }, data: { status: 'SUPERSEDED' } });
    for (const id of older) await logRow(tx, who, 'approved_drawings', id, 'status', 'APPROVED', `SUPERSEDED by ${x.drawingNo} rev ${x.revision} (#${d.id})`);
  }
  await logRow(tx, who, 'approved_drawings', d.id, 'ALL_FIELDS', 'NONE (New Record)', { drawingNo: d.drawingNo, revision: d.revision, status: d.status, letterNo: x.letterNo ?? null, superseded: older.length, remarks: x.remarks });
  return { id: d.id, created: true, status: d.status, note: newer ? 'added as SUPERSEDED (a newer revision is in the library)' : `added (#${d.id})${older.length ? `, ${older.length} older revision(s) superseded` : ''}` };
}

async function voltageClash(tx: Db, orderId: number, drawingNo: string): Promise<string | null> {
  const rows = await tx.approvedDrawing.findMany({ where: { drawingNo }, select: { itemType: true, remarks: true } });
  const lines = await tx.orderPoLine.findMany({ where: { orderId }, select: { description: true } }).catch(() => [] as { description: string | null }[]);
  return kvClash(rows.map((r) => `${r.itemType ?? ''} ${r.remarks ?? ''}`).join(' '), lines.map((l) => l.description ?? '').join(' '), drawingNo);
}

/**
 * Link the order's latest BOM lines to an approved drawing no.: raw.approvedDrawingNo (+ source) on the lines of
 * `marks` (null = every line), only where the line has no client drawing no. yet – a different no. on the line is
 * never overwritten (listed in `kept`).
 */
export async function linkMarks(tx: Db, orderId: number, marks: string[] | null, drawingNo: string, source: string, who: Who) {
  const u = await tx.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { id: true } });
  if (!u) return { linked: [] as string[], kept: [] as string[] };
  const want = marks ? new Set(marks.map(norm)) : null;
  // Rule 312 (Puja 25-12-2026 "tum 33 ki dekh rahe ho"): a 33 kV drawing never goes on an 11 kV order and the reverse.
  const clash = await voltageClash(tx, orderId, drawingNo);
  if (clash) return { linked: [] as string[], kept: [clash] };
  const ps = await tx.bomPiece.findMany({ where: { uploadId: u.id }, select: { id: true, markNo: true, raw: true, lengthMm: true } });
  const linked: string[] = [];
  const kept: string[] = [];
  for (const p of ps) {
    const m = norm(p.markNo);
    if (!m || (want && !want.has(m))) continue;
    const cur = lineApprovedNo(p.markNo, p.raw, p.lengthMm);
    if (cur && drawingKey(cur) === drawingKey(drawingNo)) continue;
    if (cur) {
      kept.push(`${m} (${cur})`);
      continue;
    }
    const raw = { ...((p.raw ?? {}) as Record<string, unknown>), approvedDrawingNo: drawingNo, approvedDrawingSource: source, approvedDrawingSetBy: who.userName };
    await tx.bomPiece.update({ where: { id: p.id }, data: { raw: raw as Prisma.InputJsonValue } });
    await logRow(tx, who, 'bom_pieces', p.id, 'raw.approvedDrawingNo', null, { drawingNo, source });
    linked.push(m);
  }
  return { linked: [...new Set(linked)], kept: [...new Set(kept)] };
}

/** Utility / state / item type of the library row made from an order's file. */
export async function libraryHeaderFor(orderId: number, db: Db = prisma) {
  const o = await db.order.findUnique({ where: { id: orderId }, select: { poNumber: true, client: true, endClient: true, state: true, project: true, scheme: true, poDate: true, docket: { select: { partyName: true } } } });
  // Utility = the approving client (end client of a Laser PO, else the party).
  return { poNumber: o?.poNumber ?? `order ${orderId}`, utility: String(o?.endClient || o?.client || o?.docket?.partyName || '–'), state: o?.state ?? null, itemType: `Client approved drawing – PO ${o?.poNumber ?? orderId}` };
}

// ---------------------------------------------------------------- confirm (person's action)

/** Admin, or the BOM owner (uploaded the order's latest BOM, with BOM edit rights). */
export async function canConfirmDrawing(user: AuthUser, orderId: number): Promise<string | null> {
  if (isAdminRole(user.role)) return null;
  if (!can(user.role, 'bom.edit')) return 'Only an Admin or the BOM owner confirms a drawing no. / revision.';
  const u = await prisma.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { uploadedById: true } });
  return u?.uploadedById && u.uploadedById === user.id ? null : 'Only an Admin or the BOM owner (who uploaded the BOM) confirms a drawing no. / revision.';
}

/**
 * "Confirm drawing no. / rev" of a file attached to confirm (Admin or BOM owner, with a reason): the file becomes the
 * approved drawing of that no. + revision (older revisions of the same sheet superseded), the library row is added
 * where missing, and the marks it was attached to are linked. Every step in edit_logs.
 */
export async function confirmApprovedFile(fileId: number, input: Record<string, unknown>, user: AuthUser) {
  const f = await prisma.drawingFile.findUnique({ where: { id: fileId } });
  if (!f?.orderId) throw new UserError('File not found on an order.');
  const tc = (await toConfirmFiles(f.orderId)).find((x) => x.fileId === fileId);
  if (!tc) throw new UserError('This file is not waiting for a drawing no. confirmation.');
  const no = String(input.drawingNo ?? '').replace(/\s+/g, ' ').trim().slice(0, 100);
  if (!no || !drawingKey(no)) throw new UserError('Give the drawing no. as printed on the approved sheet.');
  if (isOurProductionNo(no)) throw new UserError(`${no} is our production / part drawing no. – give the client's approved drawing no.`);
  const rev = cleanRevision(input.revision);
  if (!rev) throw new UserError('Give the revision as printed on the sheet (0 when none is printed).');
  const sheet = String(input.sheet ?? '').trim().slice(0, 20) || null;
  const reason = String(input.reason ?? '').trim().slice(0, 500);
  if (reason.length < 5) throw new UserError('Give the reason (e.g. "checked the title block of the sheet").');
  const right = await canConfirmDrawing(user, f.orderId);
  if (right) throw new UserError(right);
  const who = whoOf(user);
  const head = await libraryHeaderFor(f.orderId);
  const orderId = f.orderId;
  return prisma.$transaction(
    async (tx) => {
      const meta = { ...((f.meta ?? {}) as Record<string, unknown>), toConfirm: { ...(toConfirmMeta(f.meta) ?? { scope: tc.scope, marks: tc.marks, why: tc.why, hint: tc.hint }), confirmed: { by: user.name, at: new Date().toISOString(), reason, drawingNo: no, revision: rev, sheet } } };
      const others = (await tx.drawingFile.findMany({ where: { orderId, kind: 'APPROVED', status: 'CURRENT', id: { not: f.id } }, select: { id: true, drawingNo: true, revision: true, sheet: true } })).filter((o) => drawingKey(o.drawingNo) === drawingKey(no) && norm(o.sheet) === norm(sheet));
      const newer = others.find((o) => cmpRev(o.revision, rev) < 0);
      await tx.drawingFile.update({ where: { id: f.id }, data: { kind: 'APPROVED', drawingNo: no, revision: rev, sheet, status: newer ? 'SUPERSEDED' : 'CURRENT', supersededById: newer?.id ?? null, meta: meta as Prisma.InputJsonValue } });
      await logRow(tx, who, 'drawing_files', f.id, 'drawing_no', { kind: f.kind, drawingNo: f.drawingNo, revision: f.revision, sheet: f.sheet }, { kind: 'APPROVED', drawingNo: no, revision: rev, sheet, reason, rule: 'Confirmed by a person (Admin / BOM owner)', file: f.fileName });
      if (!newer)
        for (const o of others.filter((x) => cmpRev(x.revision, rev) > 0)) {
          await tx.drawingFile.update({ where: { id: o.id }, data: { status: 'SUPERSEDED', supersededById: f.id } });
          await logRow(tx, who, 'drawing_files', o.id, 'status', `CURRENT (Rev ${o.revision})`, `SUPERSEDED by Rev ${rev} (file #${f.id}, confirmed)`);
        }
      const lib = await ensureLibraryRow(tx, { drawingNo: no, revision: rev, utility: head.utility, state: head.state, itemType: head.itemType, remarks: `Confirmed by ${user.name} from ${f.fileName} (PO ${head.poNumber}): ${reason}` }, who);
      const marks = await linkMarks(tx, orderId, tc.scope === 'MARKS' ? tc.marks : null, no, 'CONFIRMED', who);
      return { fileId: f.id, drawingNo: no, revision: rev, library: lib.note, linked: marks.linked, kept: marks.kept, superseded: !!newer };
    },
    { timeout: 60_000 },
  );
}
