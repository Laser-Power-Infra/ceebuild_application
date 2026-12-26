import 'server-only';
import { isDirectDispatch } from '@/modules/orders/server/directDispatch';
import { DIRECT_DISPATCH_MSG } from '@/lib/orders/directDispatch';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { getObject } from '@/lib/s3';
import { outOfScopeRows, SHEET_SCOPE_NOTE, dedupePieces, derivedSets } from '@/lib/bom/sheetScope';
import { sectionKey } from '@/lib/bom/parse';
import { checkPieces, type SectionStd } from '@/lib/bom/checks';
import { afterBomRead } from '@/lib/bom/scopeDb';
import { tagSalePieces } from '@/lib/bom/saleItems';
import { afterOrderBomSaved, loadSaleItemRules } from '@/modules/bom/server/saleItems';
import { resolveSection } from '@/lib/costing/mixedBom';
import type { PoBomPiece, PoExtraction } from '@/lib/po/fields';
import { extractFromSheet } from '@/modules/costing/server/extract';
import { confirmBom, importBom, previewBom } from '@/modules/bom/server/mutations';
import { bomFullyDispatched, dispatchDoneNote, type DispatchCover } from '@/lib/orders/dispatchDone';
import { DRAWING_READ_SOURCE, isDraftBomIndent } from '@/lib/drawingCapture/autoRead';

/** BOM weight of an upload vs what the order has dispatched (app / legacy register / Tally sales linked). */
async function dispatchCover(orderId: number, uploadId: number): Promise<DispatchCover> {
  const [r] = await prisma.$queryRaw<{ bom: number | null; app: number | null; lg: number | null; tally: number | null }[]>(Prisma.sql`
    SELECT
      (SELECT sum(p.total_wt_kg) FROM bom_pieces p WHERE p.upload_id = ${uploadId} AND NOT p.scope_removed AND NOT p.client_supply)::float AS bom,
      (SELECT sum(x.wt_kg) FROM dispatches x WHERE x.order_id = ${orderId})::float AS app,
      (SELECT sum(coalesce(ld.kg_std, ld.kg_legacy)) FROM lg_v_dispatch ld JOIN lg_order lo ON lo.id = ld.eff_lg_order_id WHERE lo.order_id = ${orderId})::float AS lg,
      (SELECT sum(l.share * CASE
          WHEN upper(regexp_replace(coalesce(s.uom, ''), '[^A-Za-z]', '', 'g')) IN ('KG', 'KGS', 'KILOGRAM', 'KILOGRAMS') THEN s.qty
          WHEN upper(regexp_replace(coalesce(s.uom, ''), '[^A-Za-z]', '', 'g')) IN ('MT', 'MTS', 'TON', 'TONS', 'TONNE', 'TONNES') THEN s.qty * 1000 END)
         FROM tl_order_links l JOIN tl_sales s ON s.id = l.tl_row_id
         WHERE l.tl_table = 'tl_sales' AND l.order_id = ${orderId} AND coalesce(s.voucher_type, '') NOT ILIKE '%credit%')::float AS tally`);
  return { bomKg: r?.bom ?? 0, appKg: r?.app ?? 0, legacyKg: r?.lg ?? 0, tallyKg: r?.tally ?? 0 };
}

// M15 step 4: on Confirm the indent job runs BOM -> drawing -> indent by itself and records how far
// it got (orders.job_status / job_note). It never guesses: any gap stops it with the reason, and the
// existing BOM / RM Indent tabs take over from there. "Re-run" on the PO tab runs it again.

export type JobStatus = 'ON_HOLD' | 'BOM_NEEDED' | 'BOM_FLAGS' | 'DRAWING_PENDING' | 'INDENT_DRAFTED' | 'DISPATCHED' | 'FAILED';
export interface JobResult {
  status: JobStatus;
  note: string;
  steps: string[];
}

export const HOLD_LABEL = 'BOM/drawing on hold – awaiting client confirmation';

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const SHEET_RE = /\.(xlsx|xlsm|xls|csv)$/i;

interface PieceIn {
  markNo: string | null;
  description: string | null;
  section: string | null;
  lengthMm: number | null;
  qtyPerSet: number | null;
  sets: number | null;
  totalQty: number | null;
  unitWtKg: number | null;
  structure: string | null;
}

/** A BOM upload made from pieces read by the job (mixed workbook or the PO's own BOM table). Same checks as an xlsx import. */
export async function saveBomPieces(orderId: number, pieces: PieceIn[], meta: { fileName: string; source: string; s3Key: string | null; note: string }, user: AuthUser) {
  const sectionRows = await prisma.sectionMaster.findMany({ select: { sectionKey: true, kgPerM: true, approved: true } });
  const master = new Map<string, SectionStd>(sectionRows.map((s) => [s.sectionKey, { kgPerM: s.kgPerM.toNumber(), approved: s.approved }]));
  const gtp = Object.fromEntries(sectionRows.map((s) => [s.sectionKey, s.kgPerM.toNumber()]));
  let rowNo = 0;
  const built = pieces.map((p) => {
    const unitKgm = p.unitWtKg && p.lengthMm ? p.unitWtKg / (p.lengthMm / 1000) : null;
    const key = resolveSection(sectionKey(p.section), unitKgm, gtp).key;
    const kgm = (key ? master.get(key)?.kgPerM : undefined) ?? (unitKgm ? r3(unitKgm) : null);
    const total = p.totalQty ?? (p.qtyPerSet !== null && p.sets !== null ? r3(p.qtyPerSet * p.sets) : null);
    return {
      rowNo: ++rowNo,
      markNo: p.markNo,
      description: p.description,
      section: p.section,
      sectionKey: key,
      lengthMm: p.lengthMm,
      qtyPerSet: p.qtyPerSet,
      sets: p.sets,
      totalQty: total,
      kgPerM: kgm,
      unitWtKg: kgm && p.lengthMm ? r3((kgm * p.lengthMm) / 1000) : p.unitWtKg,
      totalWtKg: kgm && p.lengthMm && total !== null ? r3((kgm * p.lengthMm * total) / 1000) : null,
      raw: { structure: p.structure, source: meta.source } as Record<string, unknown>,
    };
  });
  // Sale items clubbed in the structure BOM (Puja 09-12-2026): badge in raw, structure weight 0, one mail.
  const sale = tagSalePieces(built, await loadSaleItemRules());
  const rows = sale.pieces.map((r) => ({ ...r, raw: r.raw as Prisma.InputJsonValue }));
  const flags = checkPieces(rows, master);
  const outScope = outOfScopeRows(rows);
  const res = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM orders WHERE id = ${orderId} FOR UPDATE`);
    const upload = await tx.bomUpload.create({
      data: {
        orderId,
        fileName: meta.fileName.slice(0, 255),
        s3Key: meta.s3Key,
        source: meta.source,
        columnMap: { source: meta.source, note: meta.note } as Prisma.InputJsonValue,
        rowCount: rows.length,
        uploadedById: user.id,
        uploadedByName: user.name,
      },
    });
    await tx.bomPiece.createMany({ data: rows.map((r, i) => (outScope.has(i) ? { ...r, raw: { ...(r.raw as Record<string, unknown>), scopeNote: SHEET_SCOPE_NOTE } as Prisma.InputJsonValue, scopeRemoved: true, uploadId: upload.id, orderId } : { ...r, uploadId: upload.id, orderId, ...flags[i] })) });
    // Rule 228: decisions of the previous BOM carried over + scope check against the PO's BOQ (amber, never a block).
    const scope = await afterBomRead(tx, upload.id, user);
    if (scope.carried) await (await import('@/modules/bom/server/mutations')).recheckUpload(tx, upload.id);
    await tx.editLog.create({
      data: { tableName: 'bom_uploads', recordId: upload.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ orderId, source: meta.source, fileName: meta.fileName, rows: rows.length, note: meta.note, scope }), ...auditUser(user) },
    });
    return { uploadId: upload.id, rows: rows.length, flagged: flags.filter((f) => f.issues).length };
  }, { timeout: 60_000 });
  void afterOrderBomSaved(res.uploadId, orderId, sale.lines, user.name);
  // Daily production entries typed by hand before the BOM was loaded ("Manual – to be mapped").
  await (await import('@/modules/production/server/dailyEntry')).mapAfterBomUpload(orderId, user);
  return res;
}

/** Mixed (structure-wise) BOM workbook -> pieces with each structure's set count. Null if not that layout. */
function piecesFromMixedSheet(buffer: Buffer): { pieces: PieceIn[]; note: string } | null {
  let res;
  try {
    res = extractFromSheet(buffer);
  } catch {
    return null;
  }
  if (!res.groups?.length) return null;
  const multi = res.groups.length > 1;
  const pieces: PieceIn[] = [];
  res.groups.forEach((g, gi) => {
    const sets = g.sets ? Math.ceil(g.sets - 1e-9) : null;
    for (const l of g.lines) {
      if (l.category !== 'STRUCTURE') continue;
      pieces.push({
        markNo: l.markNo ? (multi ? `${gi + 1}-${l.markNo}` : l.markNo) : multi ? `${gi + 1}-R${pieces.length + 1}` : null,
        description: l.description,
        section: l.section,
        lengthMm: l.lengthMm,
        qtyPerSet: l.qtyPerSet,
        sets,
        totalQty: l.qtyPerSet !== null && sets !== null ? r3(l.qtyPerSet * sets) : null,
        unitWtKg: l.unitWtKg,
        structure: g.name,
      });
    }
  });
  return pieces.length ? { pieces, note: res.note } : null;
}

const fromPo = (p: PoBomPiece): PieceIn => ({ ...p });

/**
 * BOM step: bring the client BOM in when the order has one attached and it is not loaded yet.
 * Order of preference: attached BOM workbook, BOM table read from the PO documents. (The quotation
 * BOM is already copied in when the order is created.) Returns what it did.
 */
export async function loadBom(orderId: number, user: AuthUser, steps: string[]) {
  const [docs, uploads, order] = await Promise.all([
    prisma.orderDocument.findMany({ where: { orderId, kind: { in: ['BOM', 'DRAWING', 'PO', 'MC', 'OTHER'] } }, orderBy: { id: 'asc' } }),
    prisma.bomUpload.findMany({ where: { orderId }, orderBy: { id: 'asc' }, select: { fileName: true, source: true, status: true } }),
    prisma.order.findUnique({ where: { id: orderId }, select: { poExtract: true } }),
  ]);
  const loaded = new Set(uploads.map((u) => u.fileName));
  // A BOM already marked correct (e.g. a revised BOM uploaded by hand) is never replaced by the PO's own file.
  // Puja 25-12-2026: only the CURRENT (latest) BOM being ✓ Correct stops a reload – an older correct copy (e.g. an
  // earlier-order BOM set aside) must not keep the sheet that came with the PO / MC from being loaded.
  if (uploads.length && uploads[uploads.length - 1].status === 'CORRECT') {
    steps.push('BOM: a BOM is already marked correct, the PO file is not re-loaded.');
    return;
  }
  // Puja 25-12-2026 ("BOM hamesha PO / MC ke saath aata hai"): a spreadsheet that came with the PO / MC mail is the BOM even
  // when it was filed as OTHER / PO / MC (WB PM PK-09: "LT & HT_Final" xlsx was never loaded, sets were then missing).
  const sheet = docs.find((d) => d.kind === 'BOM' && SHEET_RE.test(d.fileName)) ?? docs.find((d) => d.kind !== 'DRAWING' && SHEET_RE.test(d.fileName));
  if (sheet) {
    if (loaded.has(sheet.fileName)) {
      steps.push(`BOM: ${sheet.fileName} already loaded.`);
      return;
    }
    if (!sheet.s3Key) {
      steps.push(`BOM: ${sheet.fileName} was not stored, upload it on the BOM tab.`);
      return;
    }
    const obj = await readOrderDoc(sheet);
    if (!obj) throw new UserError(`BOM file ${sheet.fileName} is missing in storage and in the mail archive (Drive) – upload it on the BOM tab.`);
    const buf = Buffer.from(obj.body);
    const mixed = piecesFromMixedSheet(buf);
    if (mixed) {
      const r = await saveBomPieces(orderId, mixed.pieces, { fileName: sheet.fileName, source: 'PO_BOM_FILE', s3Key: sheet.s3Key, note: mixed.note }, user);
      steps.push(`BOM: ${sheet.fileName} loaded as a structure-wise BOM, ${r.rows} piece rows, ${r.flagged} flagged.`);
      return;
    }
    const preview = previewBom(buf);
    try {
      const r = await importBom(orderId, { name: sheet.fileName, type: sheet.mimeType ?? '', buffer: buf }, { sheet: preview.sheetName, headerRow: preview.headerRow, map: preview.map }, user);
      steps.push(`BOM: ${sheet.fileName} imported (columns auto-mapped), ${r.rows} rows, ${r.flagged} flagged.`);
    } catch (e) {
      steps.push(`BOM: ${sheet.fileName} could not be imported automatically (${(e as Error).message}). Upload it on the BOM tab and map the columns.`);
    }
    return;
  }
  const extract = order?.poExtract as unknown as PoExtraction | null;
  const pieces = extract?.bomPieces ?? [];
  const names = [...new Set(docs.filter((d) => d.kind !== "BOM" && d.kind !== "OTHER").map((d) => d.fileName))].join("; ");
  const fileName = names ? `BOM read from the PO documents (${names})` : "BOM read from the PO documents";
  if (pieces.length && !uploads.some((u) => u.source === 'PO_COPY')) {
    const r = await saveBomPieces(orderId, await withPoSets(orderId, dedupePieces(pieces.map(fromPo)), steps), { fileName, source: 'PO_COPY', s3Key: null, note: 'Piece list read by AI from the PO / drawing. Check it against the drawing.' }, user);
    steps.push(`BOM: ${r.rows} piece rows read from the PO / drawing, ${r.flagged} flagged.`);
    return;
  }
  if (uploads.length) steps.push(`BOM: using the order's current BOM (${uploads.length} version${uploads.length > 1 ? 's' : ''}).`);
}

/**
 * An order document's bytes: the file store first, then the mail archive copy (Drive link / source_ref "drive:<id>") –
 * Puja 25-12-2026: WB PO / MC / BOM sheet showed "not in storage" though the mail had them. A file found only on Drive
 * is stored again under its key so the next read is direct.
 */
export async function readOrderDoc(doc: { id: number; s3Key: string | null; fileName: string; mimeType?: string | null }): Promise<{ body: Uint8Array; contentType: string } | null> {
  if (doc.s3Key) {
    const got = await getObject(doc.s3Key).catch(() => null);
    if (got) return got;
  }
  const [ref] = await prisma.$queryRaw<{ drive_url: string | null; source_ref: string | null; order_id: number | null; gmail_message_id: string | null; intake_id: number | null }[]>(Prisma.sql`SELECT drive_url, source_ref, order_id, gmail_message_id, intake_id FROM order_documents WHERE id = ${doc.id}`).catch(() => []);
  let driveId = ref?.source_ref?.match(/^drive:(.+)$/)?.[1] ?? ref?.drive_url?.match(/\/d\/([\w-]{10,})/)?.[1] ?? ref?.drive_url?.match(/[?&]id=([\w-]{10,})/)?.[1] ?? null;
  // No Drive ref on the row: the same attachment in the mail archive – the document's own thread, the PO intake's
  // thread, else the order's mapped mail threads (file name match).
  if (!driveId && ref) {
    try {
      const { getMailThread, mailDbConfigured } = await import('@/lib/mailDb');
      if (mailDbConfigured()) {
        const threads = new Set<string>();
        const own = ref.gmail_message_id?.match(/^thread:(.+)$/)?.[1];
        if (own) threads.add(own);
        if (ref.intake_id) {
          const it = await prisma.poIntake.findUnique({ where: { id: ref.intake_id }, select: { gmailMessageId: true } }).catch(() => null);
          const t = it?.gmailMessageId?.match(/^thread:(.+)$/)?.[1] ?? it?.gmailMessageId ?? null;
          if (t) threads.add(t);
        }
        if (ref.order_id) for (const r of await prisma.$queryRaw<{ thread_id: string }[]>(Prisma.sql`SELECT thread_id FROM order_mail_threads WHERE order_id = ${ref.order_id} AND NOT removed`).catch(() => [])) threads.add(r.thread_id);
        const want = doc.fileName.trim().toLowerCase();
        for (const t of [...threads].slice(0, 15)) {
          const th = await getMailThread(t).catch(() => null);
          const f = th?.files.find((x) => (x.name ?? '').trim().toLowerCase() === want && x.driveId);
          if (f?.driveId) { driveId = f.driveId; break; }
        }
      }
    } catch { /* mail archive not reachable – null below */ }
  }
  if (!driveId) return null;
  try {
    const { driveDownload } = await import('@/lib/mailbox');
    const d = await driveDownload(driveId);
    if (doc.s3Key) {
      const { putObject } = await import('@/lib/s3');
      await putObject(doc.s3Key, d.data, d.mimeType).catch(() => null);
    }
    return { body: new Uint8Array(d.data), contentType: d.mimeType };
  } catch {
    return null;
  }
}

/**
 * Puja 25-12-2026 ("BOM hamesha PO / MC ke saath aata hai" – never ask her for sets): pieces read from the PO documents
 * without sets take them from the PO itself – a single PO line in MT / KG: PO kg ÷ BOM kg per set, whole sets, marked
 * "Derived" (no sets printed in the PO / MC / BOM). Printed sets are never overwritten.
 */
export async function withPoSets(orderId: number, pieces: PieceIn[], steps: string[]): Promise<PieceIn[]> {
  if (!pieces.length || pieces.some((p) => p.sets !== null || p.totalQty !== null)) return pieces;
  const lines = await prisma.orderPoLine.findMany({ where: { orderId }, select: { unit: true, qty: true } });
  if (lines.length !== 1) return pieces;
  const u = String(lines[0].unit ?? '').toUpperCase().replace(/[^A-Z]/g, '');
  const q = lines[0].qty?.toNumber() ?? null;
  const poKg = q === null ? null : /^(MT|MTS|TON|TONNE|TONNES)$/.test(u) ? q * 1000 : /^(KG|KGS)$/.test(u) ? q : null;
  const std = new Map((await prisma.sectionMaster.findMany({ select: { sectionKey: true, kgPerM: true } })).map((x) => [x.sectionKey, x.kgPerM.toNumber()]));
  const perSet = pieces.reduce((a, p) => {
    const kgm = std.get(sectionKey(p.section) ?? '') ?? (p.unitWtKg && p.lengthMm ? p.unitWtKg / (p.lengthMm / 1000) : 0);
    return a + (kgm && p.lengthMm && p.qtyPerSet ? (kgm * p.lengthMm * p.qtyPerSet) / 1000 : 0);
  }, 0);
  const sets = derivedSets(poKg, perSet);
  if (!sets) return pieces;
  steps.push(`BOM: no sets printed in the PO / MC / BOM – Derived ${sets} sets = PO ${poKg} kg ÷ ${Math.round(perSet * 100) / 100} kg per set.`);
  return pieces.map((p) => ({ ...p, sets, description: p.description ? `${p.description} [sets Derived: PO kg ÷ kg/set]`.slice(0, 500) : '[sets Derived: PO kg ÷ kg/set]' }));
}

async function record(orderId: number, result: JobResult, user: AuthUser) {
  const before = await prisma.order.findUnique({ where: { id: orderId }, select: { jobStatus: true } });
  await prisma.order.update({ where: { id: orderId }, data: { jobStatus: result.status, jobNote: [result.note, ...result.steps].join('\n').slice(0, 4000), jobAt: new Date() } });
  await prisma.editLog.create({ data: { tableName: 'orders', recordId: orderId, fieldName: 'job_status', oldValue: before?.jobStatus ?? null, newValue: `${result.status}: ${result.note}`, ...auditUser(user) } });
  return result;
}

/** BOM -> drawing -> indent for one order. Safe to run again; it continues from where it stopped. */
export async function runIndentJob(orderId: number, user: AuthUser): Promise<JobResult> {
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true, onHold: true, holdReason: true } });
  if (!order) throw new UserError('Order not found.');
  const steps: string[] = [];
  try {
    // OBND = direct dispatch: never a BOM indent / production (Puja 19-12-2026).
    if (await isDirectDispatch(prisma, orderId)) return await record(orderId, { status: 'DISPATCHED', note: DIRECT_DISPATCH_MSG, steps }, user);
    if (order.onHold) return await record(orderId, { status: 'ON_HOLD', note: `${HOLD_LABEL}${order.holdReason ? `: ${order.holdReason.replace(/\.+$/, '')}` : ''}. Release the hold to continue.`, steps }, user);

    await loadBom(orderId, user, steps);
    const latest = await prisma.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { id: true, status: true, fileName: true, source: true } });
    if (!latest) return await record(orderId, { status: 'BOM_NEEDED', note: 'No BOM yet: attach the client BOM on the BOM tab (or with the PO), then re-run.', steps }, user);

    // Rule 242: a BOM read from a drawing on arrival stays DRAFT until Satya validates it – never confirmed by this job.
    if (latest.status !== 'CORRECT' && latest.source === DRAWING_READ_SOURCE)
      return await record(orderId, { status: 'BOM_FLAGS', note: `BOM "${latest.fileName}" was read from the drawing (rule 242): a DRAFT until Satya validates it – check it on the BOM tab and mark it ✓ Correct, then re-run. Its draft indent is never issued.`, steps }, user);

    if (latest.status !== 'CORRECT') {
      // Puja 26-12-2026: flags two records agree on are cleared by the app first (standard kg/m, earlier supply).
      await (await import('@/modules/bom/server/autoResolve')).autoResolveBomFlags(latest.id, user).catch(() => null);
      const [{ flagged }] = await prisma.$queryRaw<{ flagged: number }[]>(Prisma.sql`SELECT count(*)::int AS flagged FROM bom_pieces
        WHERE upload_id = ${latest.id} AND NOT scope_removed AND (flag_mark_length OR flag_blank_qty OR flag_kgm OR flag_fractional_sets OR flag_section)`);
      if (flagged > 0) return await record(orderId, { status: 'BOM_FLAGS', note: `BOM "${latest.fileName}" has ${flagged} flagged row(s). Fix them on the BOM tab and mark it ✓ Correct, then re-run.`, steps }, user);
      try {
        // This job makes the indent itself below (and cancels the draft planned on the draft BOM) – no re-make hook.
        await confirmBom(latest.id, '', user, { remakeDraftIndent: false });
        steps.push('BOM: no flags, marked ✓ Correct by the indent job.');
      } catch (e) {
        return await record(orderId, { status: 'BOM_FLAGS', note: `BOM could not be confirmed: ${(e as Error).message}`, steps }, user);
      }
    }

    // Rule 242: a draft planned while this BOM was still a DRAFT (read on arrival) does not count – it is never issued.
    const made = await prisma.rmIndent.findMany({ where: { orderId, kind: 'PRIMARY', status: { in: ['DRAFT', 'ISSUED'] }, bomUploadId: latest.id }, select: { id: true, indentNo: true, status: true, settings: true } });
    const existing = made.find((i) => !isDraftBomIndent(i.settings));
    if (existing) return await record(orderId, { status: 'INDENT_DRAFTED', note: `Indent ${existing.indentNo} (${existing.status.toLowerCase()}) already made from the current BOM.`, steps }, user);
    const stale = made.filter((i) => i.status === 'DRAFT' && isDraftBomIndent(i.settings));

    // Puja 06-12-2026: no new draft when the order's BOM is already fully dispatched (old / supply-history orders).
    const cover = await dispatchCover(orderId, latest.id);
    const { reconSettings } = await import('@/modules/finance/server/reconcile');
    const tol = (await reconSettings().catch(() => null))?.qtyTolPct ?? 1;
    if (bomFullyDispatched(cover, tol)) return await record(orderId, { status: 'DISPATCHED', note: dispatchDoneNote(cover), steps }, user);

    // Puja 25-12-2026: process the BOM, then first check what is already in stock – only the balance is indented.
    const { generateIndentStockFirst } = await import('@/modules/rm/server/stockFirst');
    const sf = await generateIndentStockFirst(orderId, 'MIXED', 'Made by the indent job when the order was confirmed from the PO copy (stock checked first).', user);
    steps.push(`Stock check: ${sf.message}`);
    if (!sf.indent) return await record(orderId, { status: 'INDENT_DRAFTED', note: sf.message, steps }, user);
    const ind = sf.indent;
    const { cancelReplacedDrafts } = await import('@/modules/rm/server/draftBomIndent');
    for (const no of await cancelReplacedDrafts(stale, ind.indentNo, 'planned while the BOM was a draft; made from the ✓ Correct BOM (rule 242)', user)) steps.push(`Draft ${no} (planned on the draft BOM) cancelled.`);
    return await record(orderId, { status: 'INDENT_DRAFTED', note: `${sf.message} Draft indent ${ind.indentNo} (Mixed: custom + 6 m) – check and issue it on the RM Indent tab.`, steps }, user);
  } catch (e) {
    const msg = e instanceof UserError ? e.message : 'Unexpected error, see the server log.';
    if (!(e instanceof UserError)) console.error('[indent job]', e);
    return record(orderId, { status: 'FAILED', note: msg, steps }, user);
  }
}

/** Put the order on hold (BOM/drawing awaiting client confirmation). */
export async function setHold(orderId: number, on: boolean, reason: string, user: AuthUser) {
  const why = reason.trim().slice(0, 1000);
  if (on && !why) throw new UserError('Say what the client still has to confirm.');
  const before = await prisma.order.findUnique({ where: { id: orderId }, select: { onHold: true, holdReason: true } });
  if (!before) throw new UserError('Order not found.');
  await prisma.$transaction([
    prisma.order.update({
      where: { id: orderId },
      data: on ? { onHold: true, holdReason: why, holdSince: new Date(), holdByName: user.name } : { onHold: false, holdReason: null, holdSince: null, holdByName: null },
    }),
    prisma.editLog.create({
      data: { tableName: 'orders', recordId: orderId, fieldName: 'on_hold', oldValue: before.onHold ? `ON: ${before.holdReason ?? ''}` : 'OFF', newValue: on ? `ON: ${why}` : 'OFF (released)', ...auditUser(user) },
    }),
  ]);
  // Releasing the hold continues the job; setting it records the stop.
  return runIndentJob(orderId, user);
}

const AUTO_USER: AuthUser = { id: 0, username: 'system', name: 'System (auto: MC + drawing received)', role: 'User' };

/**
 * Continue an order's BOM -> indent job after new mail facts or drawings (Puja 05-12-2026): releases a drawing / MC hold
 * once MC and the approved drawing are in (autoReleaseHold, logged in edit_logs), else re-runs a job that has not made
 * its indent yet. The job's own gates (BOM flags, mapping, Satya's validation) still apply. Never throws.
 */
export async function continueOrderJob(orderId: number, why: string): Promise<JobResult | null> {
  try {
    const { autoReleaseHold } = await import('@/lib/orders/mailCheck');
    const o = await prisma.order.findUnique({ where: { id: orderId }, select: { onHold: true, holdReason: true, jobStatus: true, drawingStatus: true, mailStatus: true, cancelStatus: true } });
    if (!o || o.cancelStatus) return null;
    const t = (o.mailStatus as { topics?: Record<string, { status?: string }> } | null)?.topics;
    if (o.onHold) {
      if (!autoReleaseHold({ onHold: true, holdReason: o.holdReason, mc: t?.mc?.status, drawing: t?.drawing?.status, drawingStatus: o.drawingStatus })) return null;
      return await setHold(orderId, false, `Auto-released: MC and drawing approval received (${why})`, AUTO_USER);
    }
    if (o.jobStatus === 'INDENT_DRAFTED') return null;
    return await runIndentJob(orderId, AUTO_USER);
  } catch (e) {
    console.error('[indent job] continue', orderId, e);
    return null;
  }
}
