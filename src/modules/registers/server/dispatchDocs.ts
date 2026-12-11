import 'server-only';
// Invoice / dispatch copies (user 05-12-2026): attached to the dispatch / invoice entry; OCR reads the copy ONCE per
// file (cached by SHA-256: the same file is never sent again) and proposes the entry fields and the section-wise lines
// – the user checks them before saving. Section lines are traced back to the incoming supplier invoices (receipt lots)
// for order cost tracking. Guarded raw SQL until migration 20261205220000_dispatch_docs is applied.
import { createHash } from 'crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { GEMINI_MAX_INLINE_BYTES, geminiConfigured, geminiJson, geminiVia, N8N_MAX_INLINE_BYTES } from '@/lib/gemini';
import { aiReadPlan, checkUpload, readFailNote, withTimeLimit } from '@/lib/factory/uploadFile';
import { ACCEPTED_DECISIONS, lotKg } from '@/lib/costing/poProgress';
import { BACKFILL_NO_PREFIX } from '@/lib/inspection/inspectionBackfill';
import { execGap, sectionLinesOf, traceBack, validateLineWeights, type DocExtract, type ExecMapRow, type SectionLine, type TraceLine, type WeightRef } from '@/lib/registers/dispatchTrace';

const sql = Prisma.sql;
const NOT_SET_UP = 'Dispatch / invoice copies are not set up on the server yet (migration 20261205220000_dispatch_docs).';
/** Longest wait for the OCR of a copy before the upload answers "Copy kept – type the fields" (multi-page invoices need more than a slip). */
const COPY_OCR_TIMEOUT_MS = 30_000;

export const COPY_TYPES = ['INVOICE_COPY', 'EWAY_BILL', 'LR_COPY', 'WEIGHMENT_SLIP', 'LOADING_PHOTO', 'POD', 'PACKING_LIST', 'CHALLAN_COPY', 'PARTY_CHALLAN'] as const;
export type CopyType = (typeof COPY_TYPES)[number];
export const COPY_LABELS: Record<CopyType, string> = { INVOICE_COPY: 'Invoice copy', EWAY_BILL: 'E-way bill', LR_COPY: 'LR / consignment note', WEIGHMENT_SLIP: 'Weighment slip', LOADING_PHOTO: 'Loading photo', POD: 'Proof of delivery', PACKING_LIST: 'Packing list', CHALLAN_COPY: 'Our challan copy', PARTY_CHALLAN: "Party's return challan" };
/** Copies OCR reads (photos / POD are only stored). */
const OCR_TYPES: CopyType[] = ['INVOICE_COPY', 'EWAY_BILL', 'LR_COPY', 'WEIGHMENT_SLIP', 'PACKING_LIST', 'CHALLAN_COPY', 'PARTY_CHALLAN'];
// Dispatch, invoice, galvanising challan (in / out) and outside job-work challan – annealing / threading (in / out), user 05-12-2026.
// legacy = a dispatch of the old sheets (lg_dispatch, by lg_row_id): scanned back for the 2-year record.
// Packing lists, Tally sales / scrap bills and factory scrap sales (Puja 06-12-2026): the copy is stored only (no OCR call).
const REF_TABLE = { dispatch: 'dispatches', invoice: 'invoices', galv: 'galv_challans', outside: 'outside_challans', legacy: 'lg_dispatch', packing: 'packing_lists', tsale: 'tl_sales', scrap: 'scrap_sales', tscrap: 'tl_scrap_sales' } as const;
const STORE_ONLY: string[] = ['packing', 'tsale', 'scrap', 'tscrap'];
export const isCopyRegister = (v: unknown): v is CopyRegister => typeof v === 'string' && v in REF_TABLE;
export type CopyRegister = keyof typeof REF_TABLE;

const PROMPT =
  'This is a steel-structure document of our factory: a tax invoice, e-way bill, LR (consignment note), weighment slip or packing list for supply to a client, or a job-work delivery challan (out to / back from a galvaniser or an annealing / threading job worker). ' +
  'For a challan also return the challan number, OUT or IN, the job-work party, the party’s own challan number, black weight and galvanised weight in kg. ' +
  'Return exactly as printed: invoice number, invoice date (YYYY-MM-DD), e-way bill number, LR number, vehicle number, transporter, consignee, delivery place and delivery state, total pieces, total weight in kg (convert MT to kg), taxable value and invoice total in rupees. ' +
  'Also return every item line: description, the steel section if printed (e.g. ISA 50x50x6, ISMC 100x50, FLAT 75x6), mark no. if printed, pieces, weight in kg, rate and amount. Leave a field out when it is not printed; never guess.';
const SCHEMA = {
  type: 'object',
  properties: {
    challanNo: { type: 'string' }, direction: { type: 'string' }, party: { type: 'string' }, partyChallanNo: { type: 'string' }, blackWtKg: { type: 'number' }, galvWtKg: { type: 'number' },
    invoiceNo: { type: 'string' }, invoiceDate: { type: 'string' }, ewayBillNo: { type: 'string' }, lrNo: { type: 'string' }, vehicleNo: { type: 'string' }, transporter: { type: 'string' }, consignee: { type: 'string' }, deliveryPlace: { type: 'string' }, deliveryState: { type: 'string' },
    totalPieces: { type: 'number' }, totalWtKg: { type: 'number' }, taxableAmount: { type: 'number' }, totalAmount: { type: 'number' },
    lines: { type: 'array', items: { type: 'object', properties: { description: { type: 'string' }, section: { type: 'string' }, markNo: { type: 'string' }, pcs: { type: 'number' }, wtKg: { type: 'number' }, rate: { type: 'number' }, amount: { type: 'number' } } } },
  },
};

export interface CopyUpload {
  docId: number;
  fileName: string;
  docType: CopyType;
  cached: boolean;
  /** Proposed entry fields (user checks before saving). */
  fields: Record<string, string>;
  lines: SectionLine[];
  note: string | null;
  /** The OCR answer (for matching the copy to its record). */
  extract?: DocExtract | null;
}

/** Store the copy (S3 + order_documents) and read it by OCR (cached per file hash). The entry is linked on save. */
export async function uploadCopy(i: { orderId: number | null; register: CopyRegister; docType: string; file: File }, user: AuthUser): Promise<CopyUpload> {
  if (!i.file || !i.file.size) throw new UserError('Choose the file.');
  const c = checkUpload(i.file);
  if (!c.ok) throw new UserError(c.error);
  return storeCopy({ orderId: i.orderId, register: i.register, docType: i.docType, name: i.file.name, type: i.file.type, buf: Buffer.from(await i.file.arrayBuffer()) }, user);
}

/**
 * Same as an upload, for a file read from the mailbox (attachment or Google Drive link): source MAILBOX with the mail
 * id, the Drive link kept on the copy. `sourceRef` (mail id + file / Drive id) makes a re-run skip a file already stored.
 */
export async function storeCopy(
  i: { orderId: number | null; register: CopyRegister; docType: string; name: string; type?: string | null; buf: Buffer; source?: 'UPLOAD' | 'MAILBOX'; gmailMessageId?: string | null; driveUrl?: string | null; sourceRef?: string | null },
  user: { id: number | null; name: string },
): Promise<CopyUpload> {
  const docType = (COPY_TYPES as readonly string[]).includes(i.docType) ? (i.docType as CopyType) : 'INVOICE_COPY';
  if (!i.buf.length) throw new UserError('Choose the file.');
  // Puja 10-12-2026 (factory could not upload PDFs): 20 MB like every factory upload; the type by extension, else by what
  // the browser says (a phone photo without a usual extension is still a photo).
  const chk = checkUpload({ name: i.name, type: i.type, size: i.buf.length });
  if (!chk.ok) throw new UserError(chk.error);
  const mime = chk.mime;
  if (i.orderId) {
    const o = await prisma.order.findUnique({ where: { id: i.orderId }, select: { id: true } });
    if (!o) throw new UserError('Order not found.');
  }
  const buf = i.buf;
  const hash = createHash('sha256').update(buf).digest('hex');
  // No duplicate entry (05-12-2026): the same file already stored for this register is not stored again – its earlier
  // copy (and OCR reading) is returned.
  const same = await prisma
    .$queryRaw<{ id: number; file_name: string; kind: string; ai_extract: DocExtract | null }[]>(sql`SELECT id, file_name, kind, ai_extract FROM order_documents WHERE file_hash = ${hash} AND s3_key LIKE ${`dispatch-docs/${i.register}/%`} ORDER BY id LIMIT 1`)
    .catch(() => []);
  if (same.length) {
    const ex0 = same[0].ai_extract;
    return { docId: same[0].id, fileName: same[0].file_name, docType: (COPY_TYPES as readonly string[]).includes(same[0].kind) ? (same[0].kind as CopyType) : docType, cached: true, fields: {}, lines: ex0 ? sectionLinesOf(ex0) : [], note: `This copy is already in the app (#${same[0].id}) – not stored twice.`, extract: ex0 };
  }
  const { archiveFile } = await import('@/lib/s3');
  const key = await archiveFile(`dispatch-docs/${i.register}`, i.name.slice(0, 200), buf, mime);
  if (!key) throw new UserError('File storage is not configured on the server.');
  const doc = await prisma.orderDocument.create({ data: { orderId: i.orderId, kind: docType, fileName: i.name.slice(0, 255), s3Key: key, mimeType: mime, sizeBytes: buf.length, source: i.source ?? 'UPLOAD', gmailMessageId: i.gmailMessageId ?? null, uploadedByName: user.name } });
  await prisma.editLog.create({ data: { tableName: 'order_documents', recordId: doc.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ kind: docType, register: i.register, file: i.name, sha256: hash, source: i.source ?? 'UPLOAD', drive: i.driveUrl ?? null }), userId: user.id, userName: user.name } });
  if (i.driveUrl || i.sourceRef) await prisma.$executeRaw(sql`UPDATE order_documents SET drive_url = ${i.driveUrl ?? null}, source_ref = ${i.sourceRef ?? null} WHERE id = ${doc.id}`).catch(() => null);
  let ex: DocExtract | null = null;
  let cached = false;
  let note: string | null = null;
  try {
    await prisma.$executeRaw(sql`UPDATE order_documents SET file_hash = ${hash} WHERE id = ${doc.id}`);
    const hit = await prisma.$queryRaw<{ ai_extract: DocExtract; ai_model: string | null }[]>(sql`SELECT ai_extract, ai_model FROM order_documents WHERE file_hash = ${hash} AND ai_extract IS NOT NULL AND id <> ${doc.id} ORDER BY id LIMIT 1`);
    if (hit.length) {
      ex = hit[0].ai_extract;
      cached = true;
    }
  } catch {
    note = NOT_SET_UP;
  }
  if (!ex && OCR_TYPES.includes(docType) && !STORE_ONLY.includes(i.register)) {
    const plan = aiReadPlan({ mime, sizeBytes: buf.length, aiConfigured: geminiConfigured(), maxReadBytes: geminiVia() === 'key' ? GEMINI_MAX_INLINE_BYTES : N8N_MAX_INLINE_BYTES });
    if (!plan.read) note = `Copy kept. ${plan.note}`;
    else {
      // Puja 10-12-2026: the upload never waits more than COPY_OCR_TIMEOUT_MS for OCR (n8n down / slow); a late answer
      // is still written to the copy, so attaching the same file again fills the fields at once.
      const save = (r: { data: DocExtract; model: string }) => prisma.$executeRaw(sql`UPDATE order_documents SET ai_extract = ${JSON.stringify(r.data)}::jsonb, ai_model = ${r.model} WHERE id = ${doc.id}`).catch(() => null);
      const call = geminiJson<DocExtract>({ files: [{ name: i.name, mimeType: mime, data: buf }], prompt: PROMPT, schema: SCHEMA, purpose: 'dispatch_copy_read', refTable: 'order_documents', refId: doc.id, timeoutMs: COPY_OCR_TIMEOUT_MS * 2 });
      const r = await withTimeLimit(call, COPY_OCR_TIMEOUT_MS);
      if (r.ok) {
        ex = r.value.data;
        await save(r.value);
      } else {
        if (r.timedOut) void call.then(save, () => null);
        note = `Copy kept. ${readFailNote(r)}`;
      }
    }
  }
  const fields: Record<string, string> = {};
  if (ex) {
    const set = (k: string, v: unknown) => {
      if (v !== undefined && v !== null && String(v).trim()) fields[k] = String(v).trim();
    };
    set('date', /^\d{4}-\d{2}-\d{2}$/.test(ex.invoiceDate ?? '') ? ex.invoiceDate : undefined);
    if (i.register === 'galv' || i.register === 'outside') {
      set(i.register === 'outside' ? 'partyRef' : 'challanNo', i.register === 'outside' ? ex.partyChallanNo : ex.challanNo);
      set('direction', /^(IN|OUT)$/i.test(ex.direction ?? '') ? ex.direction!.toUpperCase() : undefined);
      set('vehicleNo', ex.vehicleNo?.toUpperCase().replace(/\s+/g, ''));
      set('blackWtKg', ex.blackWtKg);
      set('galvWtKg', ex.galvWtKg);
    } else set('invoiceNo', ex.invoiceNo);
    if (i.register === 'dispatch') {
      set('ewayBillNo', ex.ewayBillNo);
      set('lrNo', ex.lrNo);
      set('vehicleNo', ex.vehicleNo?.toUpperCase().replace(/\s+/g, ''));
      set('pieces', ex.totalPieces);
      set('wtKg', ex.totalWtKg);
    } else if (i.register === 'invoice') {
      set('wtKg', ex.totalWtKg);
      set('taxableAmount', ex.taxableAmount);
      set('totalAmount', ex.totalAmount);
    }
  }
  let lines = ex ? sectionLinesOf(ex) : [];
  if (ex && i.orderId && lines.length) {
    const v = validateLineWeights(lines, ex.totalWtKg ?? null, await weightRefFor(i.orderId));
    lines = v.lines;
    if (v.notes.length) note = [note, ...v.notes].filter(Boolean).join(' · ');
  }
  return { docId: doc.id, fileName: doc.fileName, docType, cached, fields, lines, note, extract: ex };
}

/**
 * Reference weights of an order for the weight check (user 05-12-2026: "weights against each section validated by
 * logics"): BOM unit kg per mark (latest BOM), per section when all its marks weigh the same per piece, section master
 * kg/m, zinc % (Costing Master ZINC_PCT) when the order is galvanised (has galvanising challans), tolerance BOM_CHECK WT_TOL_PCT.
 */
export async function weightRefFor(orderId: number): Promise<WeightRef> {
  const up = await prisma.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { id: true } });
  const [pieces, sm, zinc, tol, galv] = await Promise.all([
    up ? prisma.bomPiece.findMany({ where: { uploadId: up.id, scopeRemoved: false, clientSupply: false }, select: { markNo: true, sectionKey: true, totalWtKg: true, totalQty: true } }) : Promise.resolve([]),
    prisma.sectionMaster.findMany({ select: { sectionKey: true, kgPerM: true } }),
    prisma.costRate.findFirst({ where: { kind: 'ZINC_PCT', withdrawnAt: null }, orderBy: { effectiveFrom: 'desc' }, select: { value: true } }),
    prisma.costRate.findFirst({ where: { kind: 'BOM_CHECK', subject: 'WT_TOL_PCT', withdrawnAt: null }, orderBy: { effectiveFrom: 'desc' }, select: { value: true } }),
    prisma.galvChallan.count({ where: { orderId } }),
  ]);
  const markUnitKg = new Map<string, number>();
  const bySec = new Map<string, Set<number>>();
  for (const p of pieces) {
    const q = p.totalQty?.toNumber() ?? 0;
    const kg = p.totalWtKg?.toNumber() ?? 0;
    if (!p.markNo || q <= 0 || kg <= 0) continue;
    const u = Math.round((kg / q) * 1000) / 1000;
    markUnitKg.set(p.markNo.toUpperCase().replace(/\s+/g, ''), u);
    if (p.sectionKey) bySec.set(p.sectionKey.toUpperCase(), (bySec.get(p.sectionKey.toUpperCase()) ?? new Set()).add(u));
  }
  const sectionUnitKg = new Map([...bySec].filter(([, v]) => v.size === 1).map(([k, v]) => [k, [...v][0]]));
  return { markUnitKg, sectionUnitKg, sectionKgm: new Map(sm.map((x) => [x.sectionKey.toUpperCase(), x.kgPerM.toNumber()])), zincPct: zinc?.value.toNumber() ?? 0, galvanised: galv > 0, tolPct: tol ? tol.value.toNumber() : null };
}

/** A mail file already stored (re-runs skip it). */
export async function copyStored(sourceRef: string): Promise<boolean> {
  const r = await prisma.$queryRaw<{ n: number }[]>(sql`SELECT count(*)::int AS n FROM order_documents WHERE source_ref = ${sourceRef}`).catch(() => [{ n: 0 }]);
  return (r[0]?.n ?? 0) > 0;
}

/** Records a read copy can belong to (by no.): invoices, dispatches, galvanising / outside challans, legacy dispatches. */
export async function recordRefs(): Promise<import('@/lib/registers/mailCopies').RecordRef[]> {
  const [inv, dis, galv, out, lg] = await Promise.all([
    prisma.invoice.findMany({ select: { id: true, orderId: true, invoiceNo: true } }),
    prisma.dispatch.findMany({ where: { invoiceNo: { not: null } }, select: { id: true, orderId: true, invoiceNo: true } }),
    prisma.galvChallan.findMany({ select: { id: true, orderId: true, challanNo: true } }),
    prisma.outsideChallan.findMany({ select: { id: true, challanNo: true, partyRef: true, lines: { select: { card: { select: { orderId: true } } }, take: 1 } } }),
    prisma.$queryRaw<{ id: number; order_id: number | null; no: string | null }[]>(sql`SELECT lg_row_id::int AS id, eff_order_id AS order_id, challan_no AS no FROM lg_v_dispatch WHERE challan_no IS NOT NULL`).catch(() => []),
  ]);
  return [
    ...inv.map((x) => ({ register: 'invoice' as const, id: x.id, orderId: x.orderId, no: x.invoiceNo })),
    ...dis.map((x) => ({ register: 'dispatch' as const, id: x.id, orderId: x.orderId, no: x.invoiceNo! })),
    ...galv.map((x) => ({ register: 'galv' as const, id: x.id, orderId: x.orderId, no: x.challanNo })),
    ...out.flatMap((x) => [x.challanNo, x.partyRef].filter((n): n is string => !!n).map((no) => ({ register: 'outside' as const, id: x.id, orderId: x.lines[0]?.card?.orderId ?? null, no }))),
    ...lg.filter((x) => x.no).map((x) => ({ register: 'legacy' as const, id: x.id, orderId: x.order_id, no: x.no! })),
  ];
}

/** Order of an entry (outside challan: the order of its first card line; may be none). Null = entry not found. */
async function entryOrder(register: CopyRegister, id: number): Promise<{ orderId: number | null } | null> {
  if (register === 'dispatch') return prisma.dispatch.findUnique({ where: { id }, select: { orderId: true } });
  if (register === 'invoice') return prisma.invoice.findUnique({ where: { id }, select: { orderId: true } });
  if (register === 'galv') return prisma.galvChallan.findUnique({ where: { id }, select: { orderId: true } });
  if (register === 'packing') return prisma.packingList.findUnique({ where: { id }, select: { orderId: true } });
  if (register === 'scrap') return (await prisma.scrapSale.findUnique({ where: { id }, select: { id: true } })) ? { orderId: null } : null;
  if (register === 'tsale') return (await prisma.tlSales.findUnique({ where: { id: BigInt(id) }, select: { id: true } })) ? { orderId: null } : null;
  if (register === 'tscrap') return (await prisma.tlScrapSales.findUnique({ where: { id: BigInt(id) }, select: { id: true } })) ? { orderId: null } : null;
  if (register === 'legacy') {
    const r = await prisma.$queryRaw<{ order_id: number | null }[]>(sql`SELECT eff_order_id AS order_id FROM lg_v_dispatch WHERE lg_row_id = ${id}`).catch(() => []);
    return r.length ? { orderId: r[0].order_id } : null;
  }
  const c = await prisma.outsideChallan.findUnique({ where: { id }, select: { id: true, lines: { select: { card: { select: { orderId: true } } }, take: 1 } } });
  return c ? { orderId: c.lines[0]?.card?.orderId ?? null } : null;
}

/** On save: link the copies to the new entry and store its section-wise lines (as checked by the user). */
export async function linkCopies(register: CopyRegister, entryId: number, docIds: number[], lines: SectionLine[], user: { id: number | null; name: string }) {
  const table = REF_TABLE[register];
  const row = await entryOrder(register, entryId);
  if (!row) throw new UserError('Entry not found.');
  // Weights validated by the rules again on save (the client's copy of the check is never trusted).
  const keep = row.orderId ? lines.filter((x) => x.sectionKey || x.description || x.wtKg) : [];
  const checked = keep.length && row.orderId ? validateLineWeights(keep, null, await weightRefFor(row.orderId)).lines : keep;
  try {
    await prisma.$transaction(async (tx) => {
      for (const id of docIds) {
        await tx.$executeRaw(sql`UPDATE order_documents SET ref_table = ${table}, ref_id = ${entryId}, order_id = coalesce(order_id, ${row.orderId}) WHERE id = ${id}`);
        await tx.editLog.create({ data: { tableName: 'order_documents', recordId: id, fieldName: 'ref', oldValue: null, newValue: `${table} #${entryId}`, userId: user.id, userName: user.name } });
      }
      for (const l of checked) {
        await tx.$executeRaw(sql`INSERT INTO dispatch_section_lines (ref_table, ref_id, order_id, section_key, section_label, mark_no, description, pcs, wt_kg, rate, amount, source_doc_id, created_by_name)
          VALUES (${table}, ${entryId}, ${row.orderId}, ${l.sectionKey}, ${l.sectionLabel}, ${l.markNo}, ${l.description}, ${l.pcs}, ${l.wtKg}, ${l.rate}, ${l.amount}, ${docIds[0] ?? null}, ${user.name})`);
        if (l.check) await tx.$executeRaw(sql`UPDATE dispatch_section_lines SET weight_check = ${l.check} WHERE id = (SELECT max(id) FROM dispatch_section_lines WHERE ref_table = ${table} AND ref_id = ${entryId})`).catch(() => null);
      }
      if (lines.length) await tx.editLog.create({ data: { tableName: table, recordId: entryId, fieldName: 'section_lines', oldValue: null, newValue: JSON.stringify(lines).slice(0, 4000), userId: user.id, userName: user.name } });
    });
  } catch (e) {
    if (e instanceof UserError) throw e;
    throw new UserError(NOT_SET_UP);
  }
  return { linked: docIds.length, lines: lines.length };
}

/** Attach a copy to an existing entry (no OCR overwrite of saved fields – the read values are shown for checking). */
export async function attachToEntry(register: CopyRegister, entryId: number, docType: string, file: File, user: AuthUser) {
  const row = await entryOrder(register, entryId);
  if (!row) throw new UserError('Entry not found.');
  const up = await uploadCopy({ orderId: row.orderId, register, docType, file }, user);
  const has = await prisma.$queryRaw<{ n: number }[]>(sql`SELECT count(*)::int AS n FROM dispatch_section_lines WHERE ref_table = ${REF_TABLE[register]} AND ref_id = ${entryId}`).catch(() => [{ n: 0 }]);
  await linkCopies(register, entryId, [up.docId], has[0]?.n ? [] : up.lines, user);
  return up;
}

export interface CopyRow { id: number; refId: number; kind: string; fileName: string; uploadedBy: string | null; at: string }

export async function copiesFor(register: CopyRegister, ids: number[]): Promise<CopyRow[]> {
  if (!ids.length) return [];
  try {
    const rows = await prisma.$queryRaw<{ id: number; ref_id: number; kind: string; file_name: string; uploaded_by_name: string | null; created_at: Date }[]>(sql`
      SELECT id, ref_id, kind, file_name, uploaded_by_name, created_at FROM order_documents WHERE ref_table = ${REF_TABLE[register]} AND ref_id IN (${Prisma.join(ids)}) ORDER BY id`);
    return rows.map((r) => ({ id: r.id, refId: r.ref_id, kind: r.kind, fileName: r.file_name, uploadedBy: r.uploaded_by_name, at: r.created_at.toISOString() }));
  } catch {
    return [];
  }
}

/** The stored copy (for the open-file route): only dispatch / invoice copies. */
export async function copyFile(id: number): Promise<{ key: string; name: string; refTable: string | null } | null> {
  const rows = await prisma.$queryRaw<{ s3_key: string | null; file_name: string; ref_table: string | null }[]>(sql`SELECT s3_key, file_name, ref_table FROM order_documents WHERE id = ${id} AND s3_key LIKE 'dispatch-docs/%'`).catch(() => []);
  return rows[0]?.s3_key ? { key: rows[0].s3_key, name: rows[0].file_name, refTable: rows[0].ref_table } : null;
}

/**
 * Backward mapping (user 05-12-2026): each dispatched section line → the incoming supplier invoices (accepted receipt
 * lots of the same order + section, FIFO) with their actual invoice rate. Default window: the last 2 years.
 * Galvanised dispatch kg are turned into black kg with the order's zinc % (Costing Master ZINC_PCT of the date).
 */
export async function traceOrder(orderId: number, from: string | null = null): Promise<{ lines: TraceLine[]; map: ExecMapRow[]; notes: string[] }> {
  const since = from ?? new Date(Date.now() - 2 * 365 * 86400_000).toISOString().slice(0, 10);
  const notes: string[] = [];
  let dl: { ref_table: string; ref_id: number; section_key: string | null; wt_kg: number | null; d: Date | null; no: string | null }[] = [];
  try {
    dl = await prisma.$queryRaw(sql`
      SELECT s.ref_table, s.ref_id, s.section_key, s.wt_kg::float AS wt_kg, coalesce(d.dispatch_date, i.invoice_date, g.dispatch_date) AS d, coalesce(d.invoice_no, i.invoice_no, g.challan_no) AS no
      FROM dispatch_section_lines s
      LEFT JOIN dispatches d ON s.ref_table = 'dispatches' AND d.id = s.ref_id
      LEFT JOIN invoices i ON s.ref_table = 'invoices' AND i.id = s.ref_id
      LEFT JOIN lg_dispatch g ON s.ref_table = 'lg_dispatch' AND g.lg_row_id = s.ref_id
      WHERE s.order_id = ${orderId} AND s.ref_table IN ('dispatches', 'invoices', 'lg_dispatch') AND coalesce(d.dispatch_date, i.invoice_date, g.dispatch_date) >= ${since}::date`);
  } catch {
    return { lines: [], map: [], notes: [NOT_SET_UP] };
  }
  // A dispatch and its invoice carry the same lines: count each invoice no. once (dispatch copy first).
  const seen = new Set<string>();
  const rows = dl.filter((r) => {
    const k = `${r.no ?? `${r.ref_table}#${r.ref_id}`}|${r.section_key}|${r.wt_kg}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  if (!rows.length) notes.push('No section-wise dispatch lines yet: attach the invoice / dispatch copies (OCR reads the sections).');
  const [lots, sm, zincRow] = await Promise.all([
    prisma.rmReceiptLot.findMany({ where: { receipt: { orderId, receiptDate: { gte: new Date(`${since}T00:00:00Z`) } } }, select: { id: true, sectionKey: true, decision: true, wtKg: true, measuredLengthMm: true, nos: true, receipt: { select: { receiptNo: true, receiptDate: true, supplier: true, invoiceNo: true, invoiceRate: true } } } }),
    prisma.sectionMaster.findMany({ select: { sectionKey: true, kgPerM: true } }),
    prisma.costRate.findFirst({ where: { kind: 'ZINC_PCT', withdrawnAt: null }, orderBy: { effectiveFrom: 'desc' }, select: { value: true } }),
  ]);
  const kgm = Object.fromEntries(sm.map((s) => [s.sectionKey, s.kgPerM.toNumber()]));
  const zinc = zincRow ? zincRow.value.toNumber() / 100 : 0;
  if (!zincRow) notes.push('ZINC_PCT missing in the Costing Master: dispatch kg taken as black kg.');
  const lotRows = lots
    .filter((l) => (ACCEPTED_DECISIONS as readonly string[]).includes(l.decision))
    .map((l) => ({ lotId: l.id, receiptNo: l.receipt.receiptNo, receiptDate: l.receipt.receiptDate.toISOString().slice(0, 10), supplier: l.receipt.supplier, invoiceNo: l.receipt.invoiceNo, invoiceRate: l.receipt.invoiceRate ? l.receipt.invoiceRate.toNumber() : null, sectionKey: l.sectionKey, kg: lotKg({ wtKg: l.wtKg ? l.wtKg.toNumber() : null, measuredLengthMm: l.measuredLengthMm, nos: l.nos, sectionKey: l.sectionKey }, kgm) }));
  const disp = rows.map((r) => ({ ref: `${r.ref_table === 'dispatches' ? 'Dispatch' : r.ref_table === 'lg_dispatch' ? 'Old-sheet dispatch' : 'Invoice'} #${r.ref_id}${r.no ? ` (inv ${r.no})` : ''}`, date: r.d ? r.d.toISOString().slice(0, 10) : since, sectionKey: r.section_key, kg: Math.round(((r.wt_kg ?? 0) / (1 + zinc)) * 1000) / 1000 }));
  const lines = traceBack(disp, lotRows);

  // Execution map (user 05-12-2026): each section of the order through BOM → indent → received → produced → dispatched (kg).
  const up = await prisma.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { id: true } });
  const [pieces, indentLines, made, settings] = await Promise.all([
    up ? prisma.bomPiece.findMany({ where: { uploadId: up.id, scopeRemoved: false, clientSupply: false }, select: { markNo: true, sectionKey: true, totalWtKg: true, totalQty: true } }) : Promise.resolve([]),
    prisma.rmIndentLine.findMany({ where: { indent: { orderId, status: { not: 'CANCELLED' } } }, select: { sectionKey: true, wtKg: true, indent: { select: { kind: true, status: true } } } }),
    prisma.$queryRaw<{ mark: string; pcs: number }[]>(sql`SELECT upper(btrim(mark_no)) AS mark, coalesce(sum(pieces),0)::int AS pcs FROM production_entries WHERE order_id = ${orderId} AND operation IN ('CROPPING','SHEARING') GROUP BY 1`),
    import('@/modules/finance/server/reconcile').then((m) => m.reconSettings()).catch(() => null),
  ]);
  const M = new Map<string, Omit<ExecMapRow, 'gap'>>();
  const row = (k: string | null) => {
    const key = (k ?? '–').toUpperCase();
    const cur = M.get(key) ?? { sectionKey: key, bomKg: 0, indentKg: 0, receivedKg: 0, producedKg: 0, dispatchedKg: 0 };
    M.set(key, cur);
    return cur;
  };
  const unit = new Map<string, { kg: number; key: string | null }>();
  for (const p of pieces) {
    const kg = p.totalWtKg ? p.totalWtKg.toNumber() : 0;
    row(p.sectionKey).bomKg += kg;
    const q = p.totalQty ? p.totalQty.toNumber() : 0;
    if (p.markNo && q > 0) unit.set(p.markNo.trim().toUpperCase(), { kg: kg / q, key: p.sectionKey });
  }
  // Supplementary indents add to the primary; drafts count too (they are the plan until issued).
  for (const l of indentLines) row(l.sectionKey).indentKg += l.wtKg ? l.wtKg.toNumber() : 0;
  const allLots = await prisma.rmReceiptLot.findMany({ where: { receipt: { orderId } }, select: { sectionKey: true, decision: true, wtKg: true, measuredLengthMm: true, nos: true } });
  for (const l of allLots) if ((ACCEPTED_DECISIONS as readonly string[]).includes(l.decision)) row(l.sectionKey).receivedKg += lotKg({ wtKg: l.wtKg ? l.wtKg.toNumber() : null, measuredLengthMm: l.measuredLengthMm, nos: l.nos, sectionKey: l.sectionKey }, kgm);
  for (const m of made) {
    const u = unit.get(m.mark.replace(/\/.*$/, ''));
    if (u) row(u.key).producedKg += u.kg * m.pcs;
  }
  for (const d of disp) row(d.sectionKey).dispatchedKg += d.kg;
  const tol = settings?.qtyTolPct ?? 1;
  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  const map = [...M.values()]
    .map((x) => ({ ...x, bomKg: r3(x.bomKg), indentKg: r3(x.indentKg), receivedKg: r3(x.receivedKg), producedKg: r3(x.producedKg), dispatchedKg: r3(x.dispatchedKg) }))
    .map((x) => ({ ...x, gap: execGap(x, tol) }))
    .sort((a, b) => b.bomKg - a.bomKg);
  return { lines, map, notes };
}

export interface MissingCopy { register: CopyRegister; id: number; no: string; date: string | null; what: string }

/** Upload + scan back (user 05-12-2026): records of the order in the window that have no copy yet. */
export async function recordsWithoutCopy(orderId: number, from: string): Promise<MissingCopy[]> {
  const since = new Date(`${from}T00:00:00Z`);
  const [dis, inv, galv, outs, lg, has] = await Promise.all([
    prisma.dispatch.findMany({ where: { orderId, dispatchDate: { gte: since } }, select: { id: true, invoiceNo: true, dispatchDate: true, wtKg: true } }),
    prisma.invoice.findMany({ where: { orderId, invoiceDate: { gte: since } }, select: { id: true, invoiceNo: true, invoiceDate: true } }),
    // Rule 227: inspection-backfill lots (BF-IC…) have no paper challan to upload.
    prisma.galvChallan.findMany({ where: { orderId, challanDate: { gte: since }, NOT: { challanNo: { startsWith: BACKFILL_NO_PREFIX, mode: 'insensitive' } } }, select: { id: true, challanNo: true, direction: true, challanDate: true } }),
    prisma.outsideChallan.findMany({ where: { challanDate: { gte: since }, lines: { some: { card: { orderId } } } }, select: { id: true, challanNo: true, direction: true, challanDate: true, partyName: true } }),
    prisma.$queryRaw<{ id: number; no: string | null; d: Date | null; kg: number | null }[]>(sql`SELECT lg_row_id::int AS id, challan_no AS no, dispatch_date AS d, coalesce(kg_std, kg_legacy)::float AS kg FROM lg_v_dispatch WHERE eff_order_id = ${orderId} AND dispatch_date >= ${from}::date AND lg_row_active(lg_row_id)`).catch(() => []),
    prisma.$queryRaw<{ ref_table: string; ref_id: number }[]>(sql`SELECT DISTINCT ref_table, ref_id FROM order_documents WHERE ref_table IS NOT NULL AND (order_id = ${orderId} OR order_id IS NULL)`).catch(() => []),
  ]);
  const H = new Set(has.map((h) => `${h.ref_table}|${h.ref_id}`));
  const no = (t: string, id: number) => !H.has(`${t}|${id}`);
  const d = (x: Date | null) => (x ? x.toISOString().slice(0, 10) : null);
  return [
    ...dis.filter((x) => no('dispatches', x.id)).map((x) => ({ register: 'dispatch' as const, id: x.id, no: x.invoiceNo ?? `#${x.id}`, date: d(x.dispatchDate), what: `Dispatch${x.wtKg ? ` ${x.wtKg.toNumber()} kg` : ''}` })),
    ...inv.filter((x) => no('invoices', x.id)).map((x) => ({ register: 'invoice' as const, id: x.id, no: x.invoiceNo, date: d(x.invoiceDate), what: 'Invoice' })),
    ...galv.filter((x) => no('galv_challans', x.id)).map((x) => ({ register: 'galv' as const, id: x.id, no: x.challanNo, date: d(x.challanDate), what: `Galvanising ${x.direction}` })),
    ...outs.filter((x) => no('outside_challans', x.id)).map((x) => ({ register: 'outside' as const, id: x.id, no: x.challanNo, date: d(x.challanDate), what: `Job work ${x.direction} – ${x.partyName}` })),
    ...lg.filter((x) => no('lg_dispatch', x.id)).map((x) => ({ register: 'legacy' as const, id: x.id, no: x.no ?? `row ${x.id}`, date: d(x.d), what: `Old-sheet dispatch${x.kg ? ` ${Math.round(x.kg)} kg` : ''}` })),
  ].sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''));
}

export interface LooseCopy { id: number; kind: string; fileName: string; driveUrl: string | null; readNo: string | null; at: string }

/** Copies read from mail / uploaded but not matched to a record (order known, or none). */
export async function unmatchedCopies(orderId: number | null): Promise<LooseCopy[]> {
  const rows = await prisma
    .$queryRaw<{ id: number; kind: string; file_name: string; drive_url: string | null; ai_extract: DocExtract | null; created_at: Date }[]>(sql`
      SELECT id, kind, file_name, drive_url, ai_extract, created_at FROM order_documents
      WHERE s3_key LIKE 'dispatch-docs/%' AND ref_table IS NULL ${orderId ? sql`AND (order_id = ${orderId} OR order_id IS NULL)` : sql``} ORDER BY id DESC LIMIT 300`)
    .catch(() => []);
  return rows.map((r) => ({ id: r.id, kind: r.kind, fileName: r.file_name, driveUrl: r.drive_url, readNo: r.ai_extract?.invoiceNo ?? r.ai_extract?.challanNo ?? r.ai_extract?.partyChallanNo ?? null, at: r.created_at.toISOString() }));
}

/** Link a loose copy to a record; its read section lines are saved when the record has none. */
export async function linkLooseCopy(docId: number, register: CopyRegister, entryId: number, user: AuthUser) {
  const r = await prisma.$queryRaw<{ ai_extract: DocExtract | null }[]>(sql`SELECT ai_extract FROM order_documents WHERE id = ${docId} AND ref_table IS NULL`).catch(() => []);
  if (!r.length) throw new UserError('Copy not found or already linked.');
  const has = await prisma.$queryRaw<{ n: number }[]>(sql`SELECT count(*)::int AS n FROM dispatch_section_lines WHERE ref_table = ${REF_TABLE[register]} AND ref_id = ${entryId}`).catch(() => [{ n: 0 }]);
  return linkCopies(register, entryId, [docId], has[0]?.n || !r[0].ai_extract ? [] : sectionLinesOf(r[0].ai_extract), user);
}

export interface SuppliedRow {
  registerLineId: number;
  markNo: string | null;
  sectionKey: string | null;
  bomPieceId: number | null;
  indent: string;
  purchase: string;
  suppliedPcs: number | null;
  suppliedKg: number | null;
  gaps: string[];
  /** Absurd legacy figures replaced by the rule figure: field → remark shown under the corrected entry. */
  corrections: { field: string; legacy: number; corrected: number; rule: string }[];
}

/** Backward record of what was supplied for the order (supplied_trace), with the corrected figures. */
export async function suppliedRecord(orderId: number): Promise<SuppliedRow[] | null> {
  try {
    const rows = await prisma.$queryRaw<{ register_line_id: number; mark_no: string | null; section_key: string | null; bom_piece_id: number | null; indent_kind: string | null; indent_no: string | null; purchase: { lines?: { poNo: string | null; supplier: string | null; grnQty: number | null }[]; note?: string | null } | null; supplied_pcs: number | null; supplied_kg: number | null; gaps: string[]; corrections: SuppliedRow['corrections'] | null }[]>(sql`
      SELECT register_line_id, mark_no, section_key, bom_piece_id, indent_kind, indent_no, purchase, supplied_pcs::float AS supplied_pcs, supplied_kg::float AS supplied_kg, gaps, corrections
      FROM supplied_trace WHERE order_id = ${orderId} ORDER BY mark_no`);
    return rows.map((r) => ({
      registerLineId: r.register_line_id,
      markNo: r.mark_no,
      sectionKey: r.section_key,
      bomPieceId: r.bom_piece_id,
      indent: `${r.indent_kind ?? ''}${r.indent_no ? ` ${r.indent_no}` : ''}`.trim() || '–',
      purchase: (r.purchase?.lines ?? []).map((p) => `${p.poNo ?? '–'} ${p.supplier ?? ''}${p.grnQty !== null ? ` GRN ${p.grnQty}` : ''}`).join('; ') || r.purchase?.note || '–',
      suppliedPcs: r.supplied_pcs,
      suppliedKg: r.supplied_kg,
      gaps: r.gaps ?? [],
      corrections: r.corrections ?? [],
    }));
  } catch {
    return null;
  }
}
