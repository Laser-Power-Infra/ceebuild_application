import 'server-only';
import { createHash } from 'crypto';
import { Prisma } from '@prisma/client';
import type { Client as PgClient } from 'pg';
import { prisma } from '@/lib/prisma';
import type { AuthUser } from '@/lib/auth/server';
import { getObject } from '@/lib/s3';
import { driveFileId } from '@/lib/legacyFiles';
import { attachmentKeys, attachmentName } from '@/lib/costing/attachBom';
import {
  AUTO_READ_RULE,
  BOM_FILES_AI_DEFAULT,
  duplicateOf,
  looksLikeBom,
  parseLimit,
  planReads,
  readModeOf,
  resolveDocket,
  type BomFileSource,
  type DocketResolution,
} from '@/lib/drawingCapture/autoRead';
import { needUser, type JobCtx, type JobReport } from './jobTypes';

// BOM_FILES_READ_1112 (Puja 11-12-2026: "Run all BOMs by AI read and attach against the respective docket"; rule 242).
// Every BOM file already in the app – order documents of kind BOM (stored or Drive link only), BOM files of order mails not
// filed on the order, enquiry / docket attachments that are BOMs (by name), BOM uploads whose sheet gave no rows – is found
// with its docket by rule only (the order's docket; a mail thread mapped to an order -> its docket; an enquiry attachment ->
// its docket; unclear = listed with the reason, never guessed). Dry run = the list: source, file, docket / order and how,
// already read (cached) or to read, what APPLY does. APPLY: the file is attached on the docket's order documents (same hash /
// same name + rev already there = skip), read through the read-on-arrival path (once per file hash; a BOM sheet by its
// columns), an order without a BOM gets the DRAFT BOM + draft indent, a ✓ Correct BOM only the revision check; docket
// attachments go through "Create BOM from attachments". New AI readings capped per run (limit=<n>, default 40) – the
// report says how many are left; a re-run continues. Undo = everything the run made goes, what it changed comes back.

export const BOM_FILES_READ_LABEL =
  'Read every BOM file and attach it to its docket (Puja 11-12-2026, rule 242): order documents of kind BOM (stored or Drive link), BOM files of order mails not filed yet, enquiry / docket attachments that are BOMs, BOM uploads whose sheet gave no rows – docket by rule only (order → its docket, mail thread mapped to an order → its docket, enquiry attachment → its docket; unclear = listed with the reason). Dry run lists each file, its docket and how, read (cached) or to read, and what APPLY does. APPLY attaches the file on the order documents (no duplicate: same hash / same name + rev = skip), reads it once (cached), order without a BOM = DRAFT BOM + draft indent (never issued), ✓ Correct BOM = BOM revision check only. New AI readings per run capped (limit=<n>, default 40) – re-run continues. Undo per run.';
export const BOM_FILES_READ_INPUT_HELP = `limit=${BOM_FILES_AI_DEFAULT}   (new AI readings this run; cached readings and BOM sheets are free)   only=<PO no. / docket no.> (optional)`;
export const BOM_FILES_READ_BACKUP = ['order_documents', 'drawing_captures', 'generated_drawings', 'bom_uploads', 'item_boms', 'bom_revision_checks', 'approval_requests'];

const sql = Prisma.sql;
type Row = Record<string, unknown>;

interface Cand {
  source: BomFileSource;
  ref: string;
  fileName: string;
  s3Key: string | null;
  driveId: string | null;
  driveUrl: string | null;
  mimeType: string | null;
  hash: string | null;
  documentId: number | null;
  orderId: number | null;
  docketId: number | null;
  uploadId: number | null;
  threadId: string | null;
  mailDate: Date | null;
  sender: string | null;
}

interface Planned extends Cand {
  res: DocketResolution;
  readState: string;
  needsAi: boolean;
  dup: string | null;
  action: string;
  docketNo: string | null;
  poNumber: string | null;
}

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

async function tableExists(t: string): Promise<boolean> {
  const r = await prisma.$queryRaw<{ t: string | null }[]>(sql`SELECT to_regclass(${t})::text AS t`).catch(() => [{ t: null }]);
  return !!r[0]?.t;
}

/** Every BOM file the app holds (see the header). */
async function collect(): Promise<Cand[]> {
  const base = { s3Key: null, driveId: null, driveUrl: null, mimeType: null, hash: null, documentId: null, orderId: null, docketId: null, uploadId: null, threadId: null, mailDate: null, sender: null };
  const out: Cand[] = [];
  // 1. Order documents of kind BOM (stored copy, or the Drive link only).
  const docs = await prisma.$queryRaw<{ id: number; order_id: number; file_name: string; s3_key: string | null; mime_type: string | null; drive_url: string | null; source_ref: string | null; file_hash: string | null }[]>(sql`
    SELECT id, order_id, file_name, s3_key, mime_type, drive_url, source_ref, file_hash FROM order_documents WHERE upper(kind) = 'BOM' AND order_id IS NOT NULL ORDER BY id`);
  for (const d of docs) {
    const driveId = d.source_ref?.startsWith('drive:') ? d.source_ref.slice(6) : driveFileId(d.drive_url ?? '') || null;
    out.push({ ...base, source: d.s3_key ? 'ORDER_DOCUMENT' : 'DRIVE_LINK', ref: `order document #${d.id}`, fileName: d.file_name, s3Key: d.s3_key, mimeType: d.mime_type, driveUrl: d.drive_url, driveId: d.s3_key ? null : driveId, hash: d.file_hash, documentId: d.id, orderId: d.order_id });
  }
  // 2. BOM files of order mails not filed on the order (duplicate / failed rows with a Drive copy).
  if (await tableExists('order_mail_files')) {
    const mf = await prisma.$queryRaw<{ id: number; order_id: number; thread_id: string; file_name: string; drive_id: string | null; link: string | null; file_hash: string | null; mail_date: Date | null; sender: string | null }[]>(sql`
      SELECT id, order_id, thread_id, file_name, drive_id, link, file_hash, mail_date, sender FROM order_mail_files
      WHERE kind = 'BOM' AND order_document_id IS NULL AND drive_id IS NOT NULL ORDER BY id`);
    for (const m of mf)
      out.push({ ...base, source: 'MAIL_FILE', ref: `order mail file #${m.id}`, fileName: m.file_name, driveId: m.drive_id, driveUrl: m.link, hash: m.file_hash, orderId: m.order_id, threadId: m.thread_id, mailDate: m.mail_date, sender: m.sender });
  }
  // 3. Enquiry / docket attachments that are BOMs by their name.
  const dockets = await prisma.dockerPartyName.findMany({ where: { attachments: { not: null } }, select: { id: true, attachments: true } });
  for (const d of dockets)
    for (const k of attachmentKeys(d.attachments)) {
      const name = attachmentName(k);
      if (looksLikeBom(name) && readModeOf(name)) out.push({ ...base, source: 'DOCKET_ATTACHMENT', ref: `docket #${d.id} attachment`, fileName: name, s3Key: k, docketId: d.id });
    }
  // 4. BOM uploads whose sheet gave no rows (the file was never read into the BOM).
  const ups = await prisma.$queryRaw<{ id: number; order_id: number; file_name: string; s3_key: string }[]>(sql`
    SELECT u.id, u.order_id, u.file_name, u.s3_key FROM bom_uploads u WHERE u.s3_key IS NOT NULL AND NOT EXISTS (SELECT 1 FROM bom_pieces p WHERE p.upload_id = u.id) ORDER BY u.id`);
  for (const u of ups) out.push({ ...base, source: 'BOM_UPLOAD', ref: `BOM upload #${u.id} (no rows)`, fileName: u.file_name, s3Key: u.s3_key, orderId: u.order_id, uploadId: u.id });
  return out;
}

export async function runBomFilesRead1112(ctx: JobCtx): Promise<JobReport> {
  const runUser = needUser(ctx);
  const apply = ctx.apply && !!runUser;
  const limit = parseLimit(ctx.input, BOM_FILES_AI_DEFAULT);
  const only = String(ctx.input?.only ?? '').trim().toUpperCase();
  const summary: Row[] = [
    { Item: 'Mode', Value: apply ? 'APPLY' : 'Dry run – nothing written (files are downloaded only to check the reading cache)' },
    { Item: 'Box', Value: ctx.inputText ?? '' },
    { Item: 'New AI readings allowed this run', Value: limit },
  ];
  const cands = await collect();
  // Orders / dockets of the candidates (docket by rule – never guessed).
  const orderIds = [...new Set(cands.map((c) => c.orderId).filter((x): x is number => !!x))];
  const orders = new Map((await prisma.order.findMany({ where: { id: { in: orderIds } }, select: { id: true, poNumber: true, docketId: true, cancelStatus: true } })).map((o) => [o.id, o]));
  const threadIds = [...new Set(cands.map((c) => c.threadId).filter((x): x is string => !!x))];
  const threadRows = threadIds.length ? await prisma.orderMailThread.findMany({ where: { threadId: { in: threadIds }, removed: false }, select: { threadId: true, orderId: true, order: { select: { docketId: true } } } }) : [];
  const docketIds = [...new Set([...cands.map((c) => c.docketId), ...[...orders.values()].map((o) => o.docketId)].filter((x): x is number => !!x))];
  const docketNo = new Map((await prisma.dockerPartyName.findMany({ where: { id: { in: docketIds } }, select: { id: true, docketNoQtnNo: true } })).map((d) => [d.id, d.docketNoQtnNo]));
  const latestBom = new Map<number, { status: string; source: string | null } | null>();
  const docsOf = new Map<number, { hash: string | null; name: string; id: number }[]>();
  const planned: Planned[] = [];
  for (const c of cands) {
    const o = c.orderId ? orders.get(c.orderId) : null;
    const res = resolveDocket({
      source: c.source,
      order: o ? { id: o.id, docketId: o.docketId } : null,
      threadOrders: c.threadId ? threadRows.filter((t) => t.threadId === c.threadId).map((t) => ({ id: t.orderId, docketId: t.order.docketId })) : undefined,
      docketId: c.docketId,
    });
    const p: Planned = { ...c, res, readState: '', needsAi: false, dup: null, action: '', docketNo: res.docketId ? (docketNo.get(res.docketId) ?? null) : null, poNumber: o?.poNumber ?? null };
    if (only && ![p.docketNo, p.poNumber].some((x) => String(x ?? '').toUpperCase() === only)) continue;
    planned.push(p);
    if ('why' in res) {
      p.action = `not applied – ${res.why}`;
      continue;
    }
    if (o?.cancelStatus) {
      p.action = `not applied – order ${o.poNumber} ${o.cancelStatus.toLowerCase()}`;
      continue;
    }
    const mode = readModeOf(c.fileName, c.mimeType);
    if (!mode) {
      p.action = 'not applied – not a PDF / image / spreadsheet';
      continue;
    }
    // Reading state: a capture of the same document / file, the cached reading of its hash, a sheet already loaded.
    if (c.s3Key && !c.hash && mode === 'VISION') {
      const obj = await getObject(c.s3Key).catch(() => null);
      if (obj) c.hash = p.hash = sha(Buffer.from(obj.body));
    }
    if (mode === 'SHEET') {
      p.readState = 'BOM sheet – read by its columns (no AI)';
    } else if (c.source === 'DOCKET_ATTACHMENT') {
      p.readState = 'docket attachments read together ("Create BOM from attachments", cached per file set)';
      p.needsAi = true;
    } else {
      const cap = c.documentId || c.s3Key ? await prisma.drawingCapture.findFirst({ where: { OR: [...(c.documentId ? [{ documentId: c.documentId }] : []), ...(c.s3Key ? [{ s3Key: c.s3Key }] : []), ...(p.hash ? [{ fileSha256: p.hash }] : [])] }, orderBy: { id: 'desc' }, select: { id: true, status: true } }) : null;
      const cached = p.hash ? !!(await prisma.drawingAiExtract.findUnique({ where: { sha256: p.hash }, select: { sha256: true } })) : false;
      p.readState = cap && !['UPLOADED', 'AI_FAILED'].includes(cap.status) ? `already read (capture #${cap.id}, ${cap.status})` : cached ? 'read (cache) – no new AI call' : c.s3Key ? 'to read (AI, once per file hash)' : 'to read (Drive file – downloaded on apply)';
      p.needsAi = !cached && !(cap && !['UPLOADED', 'AI_FAILED'].includes(cap.status));
    }
    // Attach: order files not on the order documents yet (same hash / same name + rev already there = skip).
    if (res.orderId && (c.source === 'MAIL_FILE' || c.source === 'DRIVE_LINK' || c.source === 'BOM_UPLOAD')) {
      if (!docsOf.has(res.orderId))
        docsOf.set(res.orderId, (await prisma.$queryRaw<{ id: number; file_name: string; file_hash: string | null }[]>(sql`SELECT id, file_name, file_hash FROM order_documents WHERE order_id = ${res.orderId} AND s3_key IS NOT NULL`)).map((d) => ({ id: d.id, name: d.file_name, hash: d.file_hash })));
      p.dup = duplicateOf(docsOf.get(res.orderId)!, { hash: p.hash, name: c.fileName });
    }
    if (res.orderId && !latestBom.has(res.orderId)) latestBom.set(res.orderId, await prisma.bomUpload.findFirst({ where: { orderId: res.orderId }, orderBy: { id: 'desc' }, select: { status: true, source: true } }));
    const bom = res.orderId ? latestBom.get(res.orderId) : null;
    const after = !res.orderId
      ? 'docket lines without a BOM get one (DRAFT) + BOM check'
      : bom?.status === 'CORRECT'
        ? '✓ Correct BOM – never changed: BOM revision check only (approved drawing; a BOM sheet is listed, not applied)'
        : !bom
          ? 'no BOM yet – DRAFT BOM (until Satya validates) + draft indent (never issued)'
          : `draft BOM (${bom.source ?? 'client file'}) – ${bom.source === 'DRAWING_READ' ? 'new DRAFT version + draft indent' : mode === 'SHEET' ? 'sheet = new DRAFT version + draft indent' : 'kept; the drawing BOM waits on Drawings › capture'}`;
    const attach = c.source === 'ORDER_DOCUMENT' ? 'on the order documents' : c.source === 'DOCKET_ATTACHMENT' ? 'on the docket' : p.dup ? `not attached – ${p.dup}` : 'attach on the order documents (BOM folder)';
    p.action = `${attach}; read; ${after}`;
  }
  // AI cap: files needing a new reading up to `limit`, the rest next run (docket attachments: one reading per docket).
  const ready = planned.filter((p) => p.res.docketId && !p.action.startsWith('not applied'));
  const perDocket = new Set<number>();
  const units = ready.map((p) => {
    if (p.source !== 'DOCKET_ATTACHMENT') return p;
    const first = !perDocket.has(p.docketId!);
    perDocket.add(p.docketId!);
    return { ...p, needsAi: p.needsAi && first };
  });
  const plan = planReads(units, limit);
  const laterRefs = new Set(plan.later.map((p) => p.ref + p.fileName));
  for (const p of planned) if (laterRefs.has(p.ref + p.fileName)) p.action = `next run (AI limit) – ${p.action}`;

  const results: Row[] = [];
  if (apply && runUser) {
    const user: AuthUser = { id: runUser.id, username: 'maintenance', name: runUser.name, role: 'Admin' } as AuthUser;
    const { processArrival } = await import('@/modules/drawingCapture/server/autoRead');
    const budget = { left: limit };
    const doneDockets = new Set<number>();
    for (const p of plan.now) {
      const row: Row = { Source: p.source, File: p.fileName, Docket: p.docketNo, PO: p.poNumber };
      try {
        if (p.source === 'DOCKET_ATTACHMENT') {
          if (doneDockets.has(p.docketId!)) continue;
          doneDockets.add(p.docketId!);
          const x = await processArrival({ kind: 'DOCKET', docketId: p.docketId!, why: `BOM_FILES_READ_1112 (${AUTO_READ_RULE})` }, { user, aiBudget: budget });
          results.push({ ...row, Status: x.status, Steps: x.steps.join(' · ').slice(0, 1000) });
          continue;
        }
        const documentId = await attachOnOrder(p, user);
        if (!documentId) {
          results.push({ ...row, Status: 'SKIPPED', Steps: p.dup ?? 'not attached (no file / storage)' });
          continue;
        }
        const x = await processArrival({ kind: 'ORDER_DOCUMENT', documentId, why: `BOM_FILES_READ_1112 (${AUTO_READ_RULE}) – ${p.ref}` }, { user, aiBudget: budget });
        results.push({ ...row, Status: x.status, 'BOM upload': x.uploadId, 'Draft indent': x.indentNo, Steps: x.steps.join(' · ').slice(0, 1000) });
      } catch (e) {
        results.push({ ...row, Status: 'FAILED', Steps: (e as Error).message.slice(0, 500) });
      }
    }
    summary.push({ Item: 'AI readings used', Value: limit - budget.left });
  }
  const count = (f: (p: Planned) => boolean) => planned.filter(f).length;
  summary.push(
    { Item: 'BOM files found', Value: planned.length },
    { Item: '… order documents (stored / Drive link only)', Value: `${count((p) => p.source === 'ORDER_DOCUMENT')} / ${count((p) => p.source === 'DRIVE_LINK')}` },
    { Item: '… order mail files not filed', Value: count((p) => p.source === 'MAIL_FILE') },
    { Item: '… enquiry / docket attachments', Value: count((p) => p.source === 'DOCKET_ATTACHMENT') },
    { Item: '… BOM uploads without rows', Value: count((p) => p.source === 'BOM_UPLOAD') },
    { Item: 'Docket not found (listed with the reason)', Value: count((p) => !p.res.docketId) },
    { Item: 'Already read / cached / sheets (no new AI)', Value: count((p) => !!p.res.docketId && !p.needsAi) },
    { Item: 'To read with AI this run', Value: plan.aiNow },
    { Item: 'Left for the next run (AI limit)', Value: plan.later.length },
    { Item: 'Duplicates on the docket (not attached again)', Value: count((p) => !!p.dup) },
  );
  return {
    Summary: summary,
    Files: planned.map((p) => ({
      Source: p.source,
      Ref: p.ref,
      File: p.fileName,
      Docket: p.docketNo,
      PO: p.poNumber,
      'Docket found – how': 'why' in p.res ? `NOT FOUND – ${p.res.why}` : p.res.how,
      Reading: p.readState,
      'APPLY does': p.action,
    })),
    ...(results.length ? { Applied: results } : {}),
  };
}

/** The file on the order documents: already there = that row; Drive-only row = the copy stored on it; else a new BOM row. */
async function attachOnOrder(p: Planned, user: AuthUser): Promise<number | null> {
  const orderId = p.res.orderId!;
  if (p.source === 'ORDER_DOCUMENT') return p.documentId;
  if (p.dup) return null;
  const { archiveFile } = await import('@/lib/s3');
  let s3Key = p.s3Key;
  let mime = p.mimeType;
  let hash = p.hash;
  if (!s3Key) {
    if (!p.driveId) return null;
    const { driveDownload } = await import('@/lib/mailbox');
    const d = await driveDownload(p.driveId);
    hash = sha(d.data);
    const docs = (await prisma.$queryRaw<{ file_name: string; file_hash: string | null }[]>(sql`SELECT file_name, file_hash FROM order_documents WHERE order_id = ${orderId} AND s3_key IS NOT NULL`)).map((x) => ({ name: x.file_name, hash: x.file_hash }));
    if (duplicateOf(docs, { hash, name: p.fileName })) return null;
    s3Key = await archiveFile('order-docs/mail/bom', d.fileName.slice(0, 200) || p.fileName, d.data, d.mimeType);
    mime = d.mimeType;
    if (!s3Key) return null;
  }
  if (p.source === 'DRIVE_LINK' && p.documentId) {
    // The Drive-only row gets its stored copy (old values kept in the run's copy for Undo).
    await prisma.$executeRaw(sql`UPDATE order_documents SET s3_key = ${s3Key}, mime_type = coalesce(mime_type, ${mime}), file_hash = coalesce(file_hash, ${hash}) WHERE id = ${p.documentId}`);
    await prisma.editLog.create({ data: { tableName: 'order_documents', recordId: p.documentId, fieldName: 's3_key (BOM_FILES_READ_1112)', oldValue: null, newValue: `stored copy of the Drive file ${p.driveUrl ?? p.driveId} (${AUTO_READ_RULE})`, userId: user.id, userName: user.name } });
    return p.documentId;
  }
  const doc = await prisma.orderDocument.create({ data: { orderId, kind: 'BOM', fileName: p.fileName.slice(0, 255), s3Key, mimeType: mime, source: p.source === 'MAIL_FILE' ? 'MAILBOX' : 'UPLOAD', gmailMessageId: p.threadId ? `thread:${p.threadId}` : null, uploadedByName: user.name } });
  await prisma.$executeRaw(sql`UPDATE order_documents SET drive_url = ${p.driveUrl}, source_ref = ${p.driveId ? `drive:${p.driveId}` : null}, file_hash = ${hash} WHERE id = ${doc.id}`).catch(() => undefined);
  await prisma.editLog.create({
    data: { tableName: 'order_documents', recordId: doc.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ orderId, kind: 'BOM', file: p.fileName, from: p.ref, docket: p.docketNo, how: p.res.docketId ? p.res.how : null, job: 'BOM_FILES_READ_1112' }).slice(0, 4000), userId: user.id, userName: user.name },
  });
  if (p.source === 'MAIL_FILE' && (await tableExists('order_mail_files')))
    await prisma.$executeRaw(sql`UPDATE order_mail_files SET order_document_id = ${doc.id}, updated_at = now() WHERE order_id = ${orderId} AND thread_id = ${p.threadId} AND file_name = ${p.fileName} AND order_document_id IS NULL`).catch(() => undefined);
  return doc.id;
}

/** Undo: rows the run made go (documents, captures + their drawings, BOM uploads, item BOMs, checks / requests); rows it changed come back from its copy. */
export async function undoBomFilesRead(c: PgClient, runUser: string, bk: (t: string) => string | undefined): Promise<string> {
  const done: string[] = [];
  const caps = (await c.query<{ id: number }>('SELECT id FROM drawing_captures WHERE created_by_name = $1', [runUser])).rows.map((x) => x.id);
  // Drawings / captures the run superseded come back first (from the copy).
  const bc = bk('drawing_captures');
  if (bc && caps.length) {
    const r = await c.query(`UPDATE drawing_captures x SET status = b.status, superseded_by_id = b.superseded_by_id FROM ${bc} b WHERE x.id = b.id AND x.superseded_by_id = ANY($1::int[])`, [caps]);
    done.push(`${r.rowCount} earlier capture(s) back from superseded`);
  }
  const bg = bk('generated_drawings');
  if (bg && caps.length) {
    const orders = (await c.query<{ id: number }>('SELECT DISTINCT order_id AS id FROM drawing_captures WHERE id = ANY($1::int[]) AND order_id IS NOT NULL', [caps])).rows.map((x) => x.id);
    const r = await c.query(`UPDATE generated_drawings x SET status = b.status, superseded_at = b.superseded_at FROM ${bg} b WHERE x.id = b.id AND x.order_id = ANY($1::int[]) AND x.status IS DISTINCT FROM b.status`, [orders]);
    done.push(`${r.rowCount} earlier generated drawing(s) restored`);
  }
  // Draft indents of the run go before the BOM uploads they were planned on (lines with them).
  const ri = await c.query('DELETE FROM rm_indents WHERE created_by_name = $1', [runUser]);
  if (ri.rowCount) done.push(`${ri.rowCount} draft indent(s) of the run deleted`);
  const gd = await c.query('DELETE FROM generated_drawings WHERE created_by_name = $1 OR capture_id = ANY($2::int[])', [runUser, caps]);
  const dc = await c.query('DELETE FROM drawing_captures WHERE id = ANY($1::int[])', [caps]);
  done.push(`${dc.rowCount} capture(s) and ${gd.rowCount} generated drawing(s) of the run deleted`);
  const bu = await c.query('DELETE FROM bom_uploads WHERE uploaded_by_name = $1', [runUser]);
  done.push(`${bu.rowCount} BOM upload(s) of the run deleted (with their rows)`);
  const ib = await c.query('DELETE FROM item_boms WHERE created_by_name = $1', [runUser]);
  done.push(`${ib.rowCount} item BOM(s) of the run deleted`);
  if ((await c.query("SELECT to_regclass('bom_revision_checks') AS t")).rows[0]?.t) {
    const rc = await c.query('DELETE FROM bom_revision_checks WHERE created_by_name = $1', [runUser]);
    done.push(`${rc.rowCount} BOM revision check(s) deleted`);
  }
  const ar = await c.query("DELETE FROM approval_requests WHERE requested_by_name = $1 AND status = 'PENDING'", [runUser]);
  if (ar.rowCount) done.push(`${ar.rowCount} pending approval request(s) deleted`);
  // Auto drafts the run cancelled (replaced) come back as drafts.
  const bi = bk('rm_indents');
  if (bi) {
    const ids = (await c.query<{ id: number }>(`SELECT DISTINCT record_id AS id FROM "edit-logs" WHERE table_name = 'rm_indents' AND field_name = 'status' AND (user_name = $1 OR user_name LIKE $1 || ' (%') AND new_value LIKE 'CANCELLED%'`, [runUser])).rows.map((x) => x.id);
    if (ids.length) {
      const r = await c.query(`UPDATE rm_indents x SET status = b.status, remarks = b.remarks FROM ${bi} b WHERE x.id = b.id AND x.id = ANY($1::int[])`, [ids]);
      done.push(`${r.rowCount} cancelled draft indent(s) back`);
    }
  }
  // Order documents: rows the run made go; Drive-only rows it stored a copy on lose it again.
  const od = await c.query('DELETE FROM order_documents WHERE uploaded_by_name = $1', [runUser]);
  const bo = bk('order_documents');
  let back = 0;
  if (bo) {
    const ids = (await c.query<{ id: number }>(`SELECT DISTINCT record_id AS id FROM "edit-logs" WHERE table_name = 'order_documents' AND field_name = 's3_key (BOM_FILES_READ_1112)' AND user_name = $1`, [runUser])).rows.map((x) => x.id);
    if (ids.length) back = (await c.query(`UPDATE order_documents x SET s3_key = b.s3_key, mime_type = b.mime_type, file_hash = b.file_hash FROM ${bo} b WHERE x.id = b.id AND x.id = ANY($1::int[])`, [ids])).rowCount ?? 0;
  }
  if ((await c.query("SELECT to_regclass('order_mail_files') AS t")).rows[0]?.t) await c.query('UPDATE order_mail_files SET order_document_id = NULL WHERE order_document_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM order_documents d WHERE d.id = order_mail_files.order_document_id)');
  done.push(`${od.rowCount} order document(s) of the run deleted, ${back} Drive-only row(s) back to the link only`);
  return done.join('; ');
}
