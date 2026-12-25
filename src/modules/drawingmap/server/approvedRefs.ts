import { isAdminRole } from '@/lib/auth/session';
import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { memoRead } from './readMemo';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { drawingKey } from '@/lib/drawingmap/mapping';
import { fileLink } from '@/lib/drawingmap/links';
import { lineApprovedNo, toConfirmForMark, type LinkSource } from '@/lib/drawingmap/approvedLink';
import { NOT_AVAILABLE, approvalRefText, approvedByLetter, isApprovedForProduction, needsFormingDefault, pickApprovedRef, planCutLength, sortForShop, type ApprovedRef } from '@/lib/drawingmap/approvedRef';
import { cardLineRef, withValidationConfirm, type CardLineRefIn } from '@/lib/drawingmap/validatedConfirm';
import { audit, type Tx } from '@/modules/rm/server/common';
import { orderClientLabel } from '@/lib/orders/clientRef';
import { drawingRefLabel, ourDrawingNo } from '@/lib/drawings/drawingRef';
import { splitMark } from '@/lib/planning/jobSteps';
import { isCombinedFor, referenceLabel, sheetFileFacts } from '@/lib/drawingmap/sheetKind';

// Approved drawing behind every part drawing / production card line (Puja 01-12-2026, message 7).
// Link key = Drawing No. of the BOM line, resolved here; nothing is linked by hand per part.

type Db = Tx | typeof prisma;
const ymd = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const upper = (s: string) => s.trim().toUpperCase();

/**
 * Client-approved Drawing No. of a BOM line (Puja 10-12-2026): the approved drawing no. stored on the line, else the
 * Drawing column of the BOM, else the drawing prefix of the mark ("EPC-PD-2023-HT-011/R01"). Our production / part
 * drawing no. (CB/<docket>/PD-n …) is never returned: it is the production reference only (src/lib/drawingmap/approvedLink.ts).
 */
export function pieceDrawingNo(markNo: string | null, raw: unknown, lengthMm: number | null = null): string | null {
  return lineApprovedNo(markNo, raw, lengthMm);
}

/**
 * approved_drawings.approved_via by row id (Puja 08-12-2026). Raw SQL: the column comes with migration
 * 20261213100000_approved_via_item and is not in the generated client; before the migration = none.
 */
let hasApprovedVia = false;
export async function approvedViaMap(db: Db = prisma): Promise<Map<number, string>> {
  // Checked first: a failing query inside a transaction would abort it. Once found, it is not asked again (speed 23-12-2026:
  // one round trip less per call on Neon) – a column, once added, stays.
  if (!hasApprovedVia) {
    const has = await db.$queryRawUnsafe<{ n: number }[]>(`SELECT 1 AS n FROM information_schema.columns WHERE table_name = 'approved_drawings' AND column_name = 'approved_via' LIMIT 1`).catch(() => []);
    if (!has.length) return new Map();
    hasApprovedVia = true;
  }
  const read = async () => {
    const rows = await db.$queryRawUnsafe<{ id: number; approved_via: string }[]>(
      `SELECT id, approved_via FROM approved_drawings WHERE approved_via IS NOT NULL AND approved_via <> ''`,
    ).catch(() => [] as { id: number; approved_via: string }[]);
    return new Map(rows.map((r) => [Number(r.id), r.approved_via]));
  };
  // Speed 24-12-2026: read once per list build (readMemo), not once per order.
  return db === prisma ? memoRead('dm:approvedVia', read) : read();
}

/** Latest approved drawing (master row + sheet) for each drawing no.; keyed by drawingKey. */
const REF_MASTER_SELECT = { id: true, drawingNo: true, revision: true, status: true, utility: true, approvalLetterNo: true, approvalDate: true, fileLink: true } as const;
const REF_FILE_SELECT = { id: true, drawingNo: true, revision: true, status: true, orderId: true } as const;
/** Library reads of approvedRefs for several orders at once (speed 24-12-2026): see approvedRefsShared. */
export type ApprovedRefsShared = Awaited<ReturnType<typeof approvedRefsShared>>;
/**
 * Speed 24-12-2026 (Neon ≈ 85 ms a round trip): the approved masters, approved-via map and the approved sheets of the
 * library + the given orders, read once for many approvedRefs calls (each call keeps only the library's and its own
 * order's sheets – the same rows its own read returns).
 */
export async function approvedRefsShared(orderIds: number[], db: Db = prisma) {
  const ids = [...new Set(orderIds.filter((x) => !!x))];
  const [masters, files, via] = await Promise.all([
    db.approvedDrawing.findMany({ where: { status: { in: ['APPROVED', 'SUPERSEDED'] } }, select: REF_MASTER_SELECT }),
    db.drawingFile.findMany({ where: { kind: 'APPROVED', status: { in: ['CURRENT', 'SUPERSEDED'] }, OR: [{ orderId: null }, ...(ids.length ? [{ orderId: { in: ids } }] : [])] }, select: REF_FILE_SELECT }),
    approvedViaMap(db),
  ]);
  return { masters, files, via };
}

export async function approvedRefs(nos: (string | null | undefined)[], orderId: number | null = null, db: Db = prisma, shared?: () => Promise<ApprovedRefsShared>): Promise<Map<string, ApprovedRef>> {
  const list = [...new Set(nos.filter((n): n is string => !!n && !!n.trim()))];
  const out = new Map<string, ApprovedRef>();
  if (!list.length) return out;
  const keys = new Set(list.map(drawingKey));
  // Drawing nos. differ in spacing / punctuation: compare by key in memory (the master is small).
  const [masters, files, via] = shared
    ? await shared().then((s) => [s.masters, s.files.filter((f) => f.orderId === null || (!!orderId && f.orderId === orderId)), s.via] as const)
    : await Promise.all([
        db.approvedDrawing.findMany({ where: { status: { in: ['APPROVED', 'SUPERSEDED'] } }, select: REF_MASTER_SELECT }),
        // Superseded sheets too: older revisions are listed "Superseded" next to the latest (Puja 10-12-2026).
        db.drawingFile.findMany({ where: { kind: 'APPROVED', status: { in: ['CURRENT', 'SUPERSEDED'] }, OR: [{ orderId: null }, ...(orderId ? [{ orderId }] : [])] }, select: REF_FILE_SELECT }),
        approvedViaMap(db),
      ]);
  // Approved via (item): the item drawings' rows and sheets are needed too.
  for (const m of masters) if (keys.has(drawingKey(m.drawingNo)) && via.get(m.id)) keys.add(drawingKey(via.get(m.id)));
  const ms = masters.filter((m) => keys.has(drawingKey(m.drawingNo))).map((m) => ({ ...m, approvalDate: ymd(m.approvalDate), approvedVia: via.get(m.id) ?? null }));
  const fs = files.filter((f) => keys.has(drawingKey(f.drawingNo)));
  for (const n of list) out.set(drawingKey(n), pickApprovedRef(n, ms, fs, orderId));
  return out;
}

type PartFileRef = { id: number; drawingNo: string; revision: string; sheet: string | null; page: number | null };

/**
 * Current production (part) drawing file per order + mark: the latest CURRENT file that is the mark's own sheet (page /
 * one part / one mark); a combined / multi-mark drawing only when the mark has no own sheet (combined = true, rule 216),
 * else it rides along as `reference` ("Reference: combined drawing <no.>").
 */
export async function partDrawingFilesFor(orderIds: number[], db: Db = prisma) {
  const files = orderIds.length ? await db.drawingFile.findMany({ where: { orderId: { in: orderIds }, kind: 'PRODUCTION', status: 'CURRENT' }, orderBy: { id: 'desc' }, select: { id: true, orderId: true, marks: true, drawingNo: true, revision: true, sheet: true, meta: true, source: true } }) : [];
  const out = new Map<string, PartFileRef & { combined?: boolean; reference?: PartFileRef | null }>();
  const comb = new Map<string, PartFileRef>();
  for (const f of files) {
    // One PDF holding several marks with a page map (meta.pageMarks): the mark opens its own page (Puja 09-12-2026).
    const pm = (f.meta as { pageMarks?: unknown } | null)?.pageMarks;
    const pages = Array.isArray(pm) ? pm.map((x) => upper(String(x))) : null;
    const facts = sheetFileFacts({ marks: f.marks, meta: f.meta, source: f.source, drawingNo: f.drawingNo });
    for (const m of facts.marks) {
      const k = `${f.orderId}|${m}`;
      const idx = pages ? pages.indexOf(m) : -1;
      const ref: PartFileRef = { id: f.id, drawingNo: f.drawingNo, revision: f.revision, sheet: f.sheet ?? null, page: idx >= 0 ? idx + 1 : null };
      if (isCombinedFor(facts, m)) {
        if (!comb.has(k)) comb.set(k, ref);
      } else if (!out.has(k)) out.set(k, ref);
    }
  }
  for (const [k, c] of comb) {
    const own = out.get(k);
    if (own) out.set(k, { ...own, reference: c });
    else out.set(k, { ...c, combined: true });
  }
  return out;
}

/**
 * Rule 216 on production / job cards: "Reference: combined drawing <no.>" for a card line whose part drawing file is a
 * combined / multi-mark drawing (its link opens the mark's own per-mark sheet once made – drawings/open ?mark=). One
 * light read of the files (no page models).
 */
export async function combinedRefLabels(fileIds: (number | null | undefined)[], db: Db = prisma): Promise<(fileId: number | null | undefined, mark: string) => string | null> {
  const ids = [...new Set(fileIds.filter((x): x is number => !!x))];
  const rows = ids.length
    ? await db.$queryRaw<{ id: number; drawing_no: string; revision: string; marks: string | null; source: string | null; page_marks: unknown; one_part: boolean }[]>(
        Prisma.sql`SELECT id, drawing_no, revision, marks, source, meta->'pageMarks' AS page_marks, coalesce(meta ? 'partModel', false) AS one_part FROM drawing_files WHERE id IN (${Prisma.join(ids)})`,
      ).catch(() => [])
    : [];
  const by = new Map(rows.map((r) => [Number(r.id), r]));
  return (fileId, mark) => {
    const r = fileId ? by.get(fileId) : undefined;
    if (!r) return null;
    const facts = sheetFileFacts({ marks: r.marks, meta: { pageMarks: r.page_marks ?? undefined, partModel: r.one_part ? true : undefined }, source: r.source, drawingNo: r.drawing_no });
    return isCombinedFor(facts, mark) ? referenceLabel({ drawingNo: r.drawing_no, revision: r.revision }) : null;
  };
}

// ---------------------------------------------------------------- first-off sample (forming items)

export interface FirstOff {
  needsForming: boolean;
  /** true = set by a user, false = default from section / description. */
  flagSet: boolean;
  verifiedBlankMm: number | null;
  sampleBy: string | null;
  sampleAt: string | null;
}

/** First-off state per "orderId|MARK" for the given marks (default needs-forming from section / description). */
export async function firstOffFor(rows: { orderId: number; markNo: string; sectionKey: string | null; section?: string | null; description: string | null }[], db: Db = prisma) {
  const orderIds = [...new Set(rows.map((r) => r.orderId))];
  const saved = orderIds.length ? await db.markFirstOff.findMany({ where: { orderId: { in: orderIds } } }) : [];
  const by = new Map(saved.map((s) => [`${s.orderId}|${upper(s.markNo)}`, s]));
  const out = new Map<string, FirstOff>();
  for (const r of rows) {
    const k = `${r.orderId}|${upper(r.markNo)}`;
    if (out.has(k)) continue;
    const s = by.get(k);
    out.set(k, {
      needsForming: s?.needsForming ?? needsFormingDefault(r.sectionKey, r.section ?? null, r.description),
      flagSet: s?.needsForming !== null && s?.needsForming !== undefined,
      verifiedBlankMm: s?.verifiedBlankMm ?? null,
      sampleBy: s?.sampleBy ?? null,
      sampleAt: s?.sampleAt?.toISOString() ?? null,
    });
  }
  return out;
}

async function bomPieceOf(orderId: number, markNo: string) {
  const u = await prisma.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { id: true } });
  const p = u ? await prisma.bomPiece.findFirst({ where: { uploadId: u.id, markNo: { equals: markNo.trim(), mode: 'insensitive' } }, select: { markNo: true, lengthMm: true, sectionKey: true, section: true, description: true } }) : null;
  if (!p) throw new UserError(`Mark ${markNo} is not on the order's BOM.`);
  return p;
}

/** Per-mark "needs forming" flag (editable; null default from the section / description). */
export async function setNeedsForming(orderId: number, markNo: string, on: boolean, user: AuthUser) {
  const p = await bomPieceOf(orderId, markNo);
  const mark = p.markNo!.trim();
  return prisma.$transaction(async (tx) => {
    const old = await tx.markFirstOff.findUnique({ where: { orderId_markNo: { orderId, markNo: mark } } });
    const row = await tx.markFirstOff.upsert({ where: { orderId_markNo: { orderId, markNo: mark } }, create: { orderId, markNo: mark, needsForming: on, updatedBy: user.name }, update: { needsForming: on, updatedBy: user.name, updatedAt: new Date() } });
    await audit(tx, user, 'mark_first_off', row.id, 'needs_forming', old?.needsForming ?? 'default', on);
    return { id: row.id };
  });
}

/**
 * First-off sample: Satya made one sample, formed it and measured the blank length. The batch of the
 * mark unlocks and the verified blank length becomes its cut length in the cutting (daily) plan.
 */
/**
 * First-off sample of a forming item (bent / large-radius clamp). Lanarsy 08-12-2026: the factory enters the actual
 * blank length of the one sample; HO approves it before the batch is cut (approval request FIRST_OFF_BLANK – the batch
 * stays locked meanwhile). An Admin (HO) entering it applies it at once. The approved length = the cut length on the
 * production card (planCutLength).
 */
export async function recordFirstOff(orderId: number, markNo: string, blankMm: unknown, remarks: unknown, user: AuthUser): Promise<{ id: number | null; cutLengthMm: number | null; pendingRequestId: number | null }> {
  const mm = Number(blankMm);
  if (!Number.isInteger(mm) || mm < 10 || mm > 20000) throw new UserError('Enter the sample blank length in whole mm.');
  const p = await bomPieceOf(orderId, markNo);
  const mark = p.markNo!.trim();
  const note = String(remarks ?? '').trim().slice(0, 500) || null;
  if (isAdminRole(user.role)) {
    const r = await saveVerifiedBlank(orderId, mark, mm, p.lengthMm, user.name, note, user);
    return { ...r, pendingRequestId: null };
  }
  const { createApprovalRequest } = await import('@/modules/approvalRequests/server');
  const req = (await createApprovalRequest(
    {
      type: 'FIRST_OFF_BLANK',
      orderId,
      reason: `First-off sample of ${mark}: actual blank ${mm} mm (BOM cut length ${p.lengthMm ?? '–'} mm)${note ? ` – ${note}` : ''}. Approve = cut length for the batch.`,
      payload: { markNo: mark, blankMm: mm, bomLengthMm: p.lengthMm, sampleBy: user.name, sampleAt: new Date().toISOString(), remarks: note },
    },
    user,
  )) as { id?: number } | null;
  return { id: null, cutLengthMm: null, pendingRequestId: req?.id ?? null };
}

async function saveVerifiedBlank(orderId: number, mark: string, mm: number, bomLengthMm: number | null, sampleBy: string, note: string | null, user: AuthUser) {
  return prisma.$transaction(async (tx) => {
    const old = await tx.markFirstOff.findUnique({ where: { orderId_markNo: { orderId, markNo: mark } } });
    const data = { verifiedBlankMm: mm, bomLengthMm, sampleBy, sampleAt: new Date(), remarks: note, updatedBy: user.name, updatedAt: new Date() };
    const row = await tx.markFirstOff.upsert({ where: { orderId_markNo: { orderId, markNo: mark } }, create: { orderId, markNo: mark, needsForming: true, ...data }, update: { needsForming: true, ...data } });
    await audit(tx, user, 'mark_first_off', row.id, 'verified_blank_mm', old?.verifiedBlankMm ?? null, { mm, bomLengthMm, sampleBy, approvedBy: user.name, remarks: note });
    return { id: row.id, cutLengthMm: mm };
  });
}

/** HO approved the FIRST_OFF_BLANK request: the sample blank becomes the verified blank (= batch cut length). */
export async function applyFirstOffBlank(orderId: number, p: Record<string, unknown>, remark: string, admin: AuthUser): Promise<string> {
  const mark = String(p.markNo ?? '').trim();
  const mm = Number(p.blankMm);
  if (!mark || !Number.isInteger(mm) || mm <= 0) throw new UserError('The mark / blank length of the request is missing.');
  const piece = await bomPieceOf(orderId, mark);
  const note = [String(p.remarks ?? '').trim(), remark ? `HO: ${remark}` : ''].filter(Boolean).join(' · ').slice(0, 500) || null;
  await saveVerifiedBlank(orderId, piece.markNo!.trim(), mm, piece.lengthMm, String(p.sampleBy ?? admin.name), note, admin);
  return `${mark}: blank ${mm} mm approved – it is the cut length for the batch now.`;
}

// ---------------------------------------------------------------- production / drawing screen

export interface MarkBoardRow {
  pieceId: number;
  markNo: string;
  section: string | null;
  sectionKey: string | null;
  description: string | null;
  lengthMm: number | null;
  totalQty: number | null;
  cutPcs: number;
  drawingNo: string | null;
  approved: ApprovedRef | null;
  approvalRef: string | null;
  /** combined = the mark is only on a combined / multi-mark drawing (rule 216: reference only, per-mark sheet to make). */
  partDrawing: { href: string; drawingNo: string; revision: string; combined?: boolean } | null;
  /** "Reference: combined drawing <no.>" (rule 216). */
  reference?: { href: string; label: string } | null;
  /** Printed drawing no.: client's approved no. with our part drawing no. (+ sheet) in brackets (Puja 09-12-2026); '' = none. */
  drawingRef: string;
  firstOff: FirstOff;
  /** Cut length the cutting plan uses (verified blank length for a verified forming item). */
  planCutMm: number | null;
  /** T2: features captured for the mark (approved drawing + mark): count, to-confirm count, kinds. */
  features: { count: number; toConfirm: number; kinds: string[] };
}

export interface MarkBoard {
  orderId: number;
  poNumber: string;
  client: string | null;
  bomStatus: string | null;
  rows: MarkBoardRow[];
  /** Drawing nos. of the BOM without an approved sheet (state APPROVED_LETTER = approved by the client's letter, sheet to upload). */
  missing: { drawingNo: string; state: string; marks: number }[];
}

/** Part drawing + approved drawing per mark of an order's current BOM; cut angle / channel marks first. */
export async function markBoard(orderId: number): Promise<MarkBoard> {
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true, poNumber: true, client: true, state: true, project: true, endClient: true, scheme: true, poDate: true, docket: { select: { partyName: true } } } });
  if (!order) throw new UserError('Order not found.');
  const u = await prisma.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { id: true, status: true } });
  if (!u) return { orderId, poNumber: order.poNumber, client: orderClientLabel(order), bomStatus: null, rows: [], missing: [] };
  const pieces = await prisma.bomPiece.findMany({ where: { uploadId: u.id }, orderBy: { rowNo: 'asc' }, select: { id: true, markNo: true, section: true, sectionKey: true, description: true, lengthMm: true, totalQty: true, raw: true, assemblyPrefix: true } });
  const ps = pieces.filter((p) => p.markNo?.trim());
  const cut = await prisma.$queryRaw<{ mark: string; pieces: number }[]>(Prisma.sql`SELECT upper(btrim(mark_no)) AS mark, coalesce(sum(pieces), 0)::int AS pieces
    FROM production_entries WHERE operation IN ('CROPPING', 'SHEARING') AND order_id = ${orderId} GROUP BY 1`);
  const cutBy = new Map(cut.map((c) => [c.mark, c.pieces]));
  // Linking rule (Puja 10-12-2026): approved no. on the line > assembly sheet > the order's only approved drawing set.
  const { approvedNosFor, toConfirmState, EMPTY_TO_CONFIRM } = await import('./approvedLink');
  const [links, tcs] = await Promise.all([approvedNosFor(orderId, ps), toConfirmState(orderId).catch(() => EMPTY_TO_CONFIRM)]);
  const nos = ps.map((p) => links.get(p.id)?.drawingNo ?? null);
  const [refs, parts, fo] = await Promise.all([
    approvedRefs(nos, orderId),
    partDrawingFilesFor([orderId]),
    firstOffFor(ps.map((p) => ({ orderId, markNo: p.markNo!, sectionKey: p.sectionKey, section: p.section, description: p.description }))),
  ]);
  // T2 (08-12-2026): features per approved drawing + mark (drawing mark = part after the last "/").
  const libIds = await prisma.approvedDrawing.findMany({ where: { status: { in: ['APPROVED', 'SUPERSEDED'] } }, select: { id: true, drawingNo: true } });
  const wantKeys = new Set(nos.filter(Boolean).map((n) => drawingKey(n)));
  const libOf = new Map<number, string>(libIds.filter((d) => wantKeys.has(drawingKey(d.drawingNo))).map((d) => [d.id, drawingKey(d.drawingNo)]));
  const feats = libOf.size ? await prisma.drawingFeature.findMany({ where: { drawingId: { in: [...libOf.keys()] } }, select: { drawingId: true, markNo: true, kind: true, toConfirm: true } }) : [];
  const featBy = new Map<string, { count: number; toConfirm: number; kinds: string[] }>();
  for (const f of feats) {
    const k = `${libOf.get(f.drawingId!)}|${f.markNo.trim().toUpperCase()}`;
    const c = featBy.get(k) ?? { count: 0, toConfirm: 0, kinds: [] };
    c.count++;
    if (f.toConfirm) c.toConfirm++;
    if (!c.kinds.includes(f.kind)) c.kinds.push(f.kind);
    featBy.set(k, c);
  }
  const rows: MarkBoardRow[] = ps.map((p, i) => {
    const no = nos[i];
    const source: LinkSource | null = links.get(p.id)?.source ?? null;
    // Grandfather (fix 10-12-2026): a mark validated against a file "to confirm" has that file as its approved drawing.
    const ra = no ? (refs.get(drawingKey(no)) ?? null) : null;
    const a0 = withValidationConfirm(ra ? { ...ra, source } : null, tcs.confirms.get(upper(p.markNo!)));
    // Files attached "to confirm" (unclear no. / rev) ride along – shown amber, never counted as the approved drawing.
    const tc = toConfirmForMark(tcs.files, p.markNo);
    const a: ApprovedRef | null = a0
      ? { ...a0, ...(tc.length ? { toConfirm: tc } : {}) }
      : tc.length
        ? { drawingNo: '', revision: null, client: null, letterNo: null, letterDate: null, href: null, fileId: null, state: 'MISSING', toConfirm: tc }
        : null;
    const pd = parts.get(`${orderId}|${upper(p.markNo!)}`);
    const f = fo.get(`${orderId}|${upper(p.markNo!)}`)!;
    return {
      pieceId: p.id,
      markNo: p.markNo!.trim(),
      section: p.section,
      sectionKey: p.sectionKey,
      description: p.description,
      lengthMm: p.lengthMm,
      totalQty: p.totalQty?.toNumber() ?? null,
      cutPcs: cutBy.get(upper(p.markNo!)) ?? 0,
      drawingNo: no,
      approved: a,
      approvalRef: a ? approvalRefText(a) : null,
      drawingRef: drawingRefLabel(a?.drawingNo ?? no, pd ? ourDrawingNo(pd.drawingNo, pd.sheet) : null),
      partDrawing: pd ? { href: pd.page ? `${fileLink(pd.id)}&page=${pd.page}` : fileLink(pd.id), drawingNo: pd.drawingNo, revision: pd.revision, ...(pd.combined ? { combined: true } : {}) } : null,
      // Rule 216: the combined / multi-mark drawing of the mark, a reference only.
      reference: pd?.combined ? { href: fileLink(pd.id), label: `${referenceLabel(pd)} – per-mark sheet not made yet` } : pd?.reference ? { href: fileLink(pd.reference.id), label: referenceLabel(pd.reference) } : null,
      firstOff: f,
      planCutMm: p.lengthMm ? planCutLength(p.lengthMm, f) : null,
      features: featBy.get(`${drawingKey(no)}|${splitMark(p.markNo!, p.lengthMm, no).mark}`) ?? { count: 0, toConfirm: 0, kinds: [] },
    };
  });
  const miss = new Map<string, { drawingNo: string; state: string; marks: number }>();
  for (const r of rows) {
    if (r.approved?.state === 'AVAILABLE') continue;
    const k = drawingKey(r.drawingNo) || '(none)';
    const m = miss.get(k) ?? { drawingNo: r.drawingNo ?? '(no drawing no. on the BOM line)', state: approvedByLetter(r.approved) ? 'APPROVED_LETTER' : (r.approved?.state ?? 'MISSING'), marks: 0 };
    m.marks++;
    miss.set(k, m);
  }
  return { orderId, poNumber: order.poNumber, client: orderClientLabel(order), bomStatus: u.status, rows: sortForShop(rows), missing: [...miss.values()].sort((a, b) => a.drawingNo.localeCompare(b.drawingNo, undefined, { numeric: true })) };
}

/** Orders with a BOM, for the screen's order picker (open orders first). */
export async function boardOrders() {
  const rows = await prisma.$queryRaw<{ id: number; poNumber: string; client: string | null }[]>(Prisma.sql`SELECT o.id, o.po_number AS "poNumber", o.client FROM orders o
    WHERE o.cancel_status IS NULL AND EXISTS (SELECT 1 FROM bom_uploads u WHERE u.order_id = o.id) ORDER BY o.id DESC`);
  return rows;
}

// ---------------------------------------------------------------- production card release gate

/** A production card line as the approved-drawing check reads it (plan = its plan's status / release time). */
export interface CardLineApprovedIn extends CardLineRefIn {
  orderId: number;
  markNo: string;
}

/**
 * Approved drawing of production card lines (release gate, card views, stage entry): the line's drawing no. (latest
 * approved revision: sheet, or approval letter); else – grandfather of rule 210, fix 10-12-2026 – the client file the
 * mark's current part drawing was validated against ("confirmed by validation"), else the file named on a card released
 * before rule 210; else as it is. Returns a lookup per line.
 */
export async function cardLinesApproved(lines: CardLineApprovedIn[], db: Db = prisma): Promise<(l: CardLineApprovedIn) => ApprovedRef | null> {
  const byOrder = new Map<number, (string | null)[]>();
  // 25-12-2026: a card keeps the drawing no. of the day it was made. Linked or corrected on the BOM later = the BOM line's
  // no. counts (LCC, AKS, BD26Y-00023 were asked for drawings already on the order).
  const bomNo = await bomDrawingNos([...new Set(lines.map((l) => l.orderId))], db);
  for (const l of lines) byOrder.set(l.orderId, [...(byOrder.get(l.orderId) ?? []), l.approvedDrawingNo, bomNo.get(`${l.orderId}|${upper(l.markNo)}`) ?? null]);
  const { toConfirmState, toConfirmRowsFor, libraryKeys, EMPTY_TO_CONFIRM } = await import('./approvedLink');
  const refs = new Map<number, Map<string, ApprovedRef>>();
  const states = new Map<number, Awaited<ReturnType<typeof toConfirmState>>>();
  // Speed 24-12-2026: the library reads (approved masters / sheets / approved-via, library drawing nos.) once for all
  // orders – each order read them again (≈ 5 round trips per order); the orders' to-confirm / approved files in one read.
  let sharedP: Promise<ApprovedRefsShared> | null = null;
  const shared = () => (sharedP ??= approvedRefsShared([...byOrder.keys()], db));
  let knownP: Promise<Set<string>> | null = null;
  const known = () => (knownP ??= libraryKeys(db));
  let filesP: ReturnType<typeof toConfirmRowsFor> | null = null;
  const toConfirmFilesOf = () => (filesP ??= toConfirmRowsFor([...byOrder.keys()], db));
  const one = async (oid: number, nos: (string | null)[]) => {
    refs.set(oid, await approvedRefs(nos, oid, db, shared));
    states.set(oid, await toConfirmState(oid, db, known, toConfirmFilesOf).catch(() => EMPTY_TO_CONFIRM));
  };
  // Speed (23-12-2026, Neon ≈ 85 ms a round trip): orders together on the app pool; one by one inside a transaction.
  if (db === prisma) await Promise.all([...byOrder].map(([oid, nos]) => one(oid, nos)));
  else for (const [oid, nos] of byOrder) await one(oid, nos);
  return (l) => {
    const refOf = (no: string | null | undefined) => (no ? (refs.get(l.orderId)?.get(drawingKey(no)) ?? null) : null);
    const own = refOf(l.approvedDrawingNo);
    const bom = isApprovedForProduction(own) ? null : refOf(bomNo.get(`${l.orderId}|${upper(l.markNo)}`));
    const r = isApprovedForProduction(bom) ? bom : (own ?? bom);
    const st = states.get(l.orderId);
    return cardLineRef(l, r, st?.confirms.get(upper(l.markNo)), st?.orderFiles ?? []);
  };
}

/** Approved drawing no. of each mark on the order's latest BOM, by "orderId|MARK". */
async function bomDrawingNos(orderIds: number[], db: Db): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!orderIds.length) return out;
  const { lineApprovedNo } = await import('@/lib/drawingmap/approvedLink');
  const ups = await db.bomUpload.findMany({ where: { orderId: { in: orderIds } }, orderBy: { id: 'desc' }, distinct: ['orderId'], select: { id: true, orderId: true } });
  if (!ups.length) return out;
  const orderOf = new Map(ups.map((u) => [u.id, u.orderId]));
  for (const p of await db.bomPiece.findMany({ where: { uploadId: { in: ups.map((u) => u.id) } }, select: { uploadId: true, markNo: true, raw: true, lengthMm: true } })) {
    const no = lineApprovedNo(p.markNo, p.raw, p.lengthMm);
    if (!p.markNo) continue;
    const k = `${orderOf.get(p.uploadId)}|${upper(p.markNo)}`;
    if (no && !out.has(k)) out.set(k, no);
  }
  return out;
}

/** Card lines whose approved drawing is not available (no sheet / letter / validation against the file), per card id. */
export async function cardDrawingGaps(cardIds: number[], db: Db = prisma): Promise<Map<number, string[]>> {
  const rows = cardIds.length
    ? await db.planCardLine.findMany({ where: { cardId: { in: cardIds } }, select: { cardId: true, cardNo: true, orderId: true, markNo: true, approvedDrawingNo: true, card: { select: { plan: { select: { status: true, releasedAt: true } } } } } })
    : [];
  const lines = rows.map((l) => ({ cardId: l.cardId, cardNo: l.cardNo, orderId: l.orderId, markNo: l.markNo, approvedDrawingNo: l.approvedDrawingNo, plan: l.card.plan }));
  const approvedOf = await cardLinesApproved(lines, db);
  const out = new Map<number, string[]>();
  for (const l of lines) {
    // Sheet uploaded, approved by the client's letter (Puja 07-12-2026), or validated against the client's file (fix 10-12-2026).
    if (isApprovedForProduction(approvedOf(l))) continue;
    out.set(l.cardId, [...(out.get(l.cardId) ?? []), `${l.markNo} (${l.approvedDrawingNo ?? 'no drawing no.'})`]);
  }
  return out;
}

/** Admin (Puja) override: release a card although an item has no approved drawing (who, when, reason logged). */
export async function overrideCardDrawing(cardId: number, reason: unknown, user: AuthUser) {
  if (!isAdminRole(user.role)) throw new UserError('Only an Admin can override the approved-drawing check.');
  const why = String(reason ?? '').trim().slice(0, 500);
  if (why.length < 5) throw new UserError('Give the reason for the override.');
  return prisma.$transaction(async (tx) => {
    const c = await tx.planCard.findUnique({ where: { id: cardId }, include: { plan: { select: { status: true, planNo: true } } } });
    if (!c) throw new UserError('Card not found.');
    if (c.plan.status !== 'DRAFT') throw new UserError(`Plan ${c.plan.planNo} is already ${c.plan.status.toLowerCase()}.`);
    const gaps = (await cardDrawingGaps([cardId], tx)).get(cardId) ?? [];
    const now = new Date();
    await tx.planCard.update({ where: { id: cardId }, data: { drawingOverrideBy: user.name, drawingOverrideAt: now, drawingOverrideReason: why } });
    await audit(tx, user, 'production_card', cardId, 'drawing_override', c.drawingOverrideReason, { reason: why, items: gaps, note: NOT_AVAILABLE });
    return { cardNo: c.cardNo, at: now.toISOString() };
  });
}
