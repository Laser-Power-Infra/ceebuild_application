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
import { geminiConfigured, geminiJson, geminiMimeOf } from '@/lib/gemini';
import { ACCEPTED_DECISIONS, lotKg } from '@/lib/costing/poProgress';
import { execGap, sectionLinesOf, traceBack, type DocExtract, type ExecMapRow, type SectionLine, type TraceLine } from '@/lib/registers/dispatchTrace';

const sql = Prisma.sql;
const NOT_SET_UP = 'Dispatch / invoice copies are not set up on the server yet (migration 20261205220000_dispatch_docs).';

export const COPY_TYPES = ['INVOICE_COPY', 'EWAY_BILL', 'LR_COPY', 'WEIGHMENT_SLIP', 'LOADING_PHOTO', 'POD', 'PACKING_LIST', 'CHALLAN_COPY', 'PARTY_CHALLAN'] as const;
export type CopyType = (typeof COPY_TYPES)[number];
export const COPY_LABELS: Record<CopyType, string> = { INVOICE_COPY: 'Invoice copy', EWAY_BILL: 'E-way bill', LR_COPY: 'LR / consignment note', WEIGHMENT_SLIP: 'Weighment slip', LOADING_PHOTO: 'Loading photo', POD: 'Proof of delivery', PACKING_LIST: 'Packing list', CHALLAN_COPY: 'Our challan copy', PARTY_CHALLAN: "Party's return challan" };
/** Copies OCR reads (photos / POD are only stored). */
const OCR_TYPES: CopyType[] = ['INVOICE_COPY', 'EWAY_BILL', 'LR_COPY', 'WEIGHMENT_SLIP', 'PACKING_LIST', 'CHALLAN_COPY', 'PARTY_CHALLAN'];
// Dispatch, invoice, galvanising challan (in / out) and outside job-work challan – annealing / threading (in / out), user 05-12-2026.
const REF_TABLE = { dispatch: 'dispatches', invoice: 'invoices', galv: 'galv_challans', outside: 'outside_challans' } as const;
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
}

/** Store the copy (S3 + order_documents) and read it by OCR (cached per file hash). The entry is linked on save. */
export async function uploadCopy(i: { orderId: number | null; register: CopyRegister; docType: string; file: File }, user: AuthUser): Promise<CopyUpload> {
  const docType = (COPY_TYPES as readonly string[]).includes(i.docType) ? (i.docType as CopyType) : 'INVOICE_COPY';
  if (!i.file || !i.file.size) throw new UserError('Choose the file.');
  if (i.file.size > 15 * 1024 * 1024) throw new UserError('File is larger than 15 MB.');
  const mime = geminiMimeOf(i.file.name);
  if (!mime) throw new UserError('Only PDF or a photo (JPG / PNG / WEBP / HEIC).');
  if (i.orderId) {
    const o = await prisma.order.findUnique({ where: { id: i.orderId }, select: { id: true } });
    if (!o) throw new UserError('Order not found.');
  }
  const buf = Buffer.from(await i.file.arrayBuffer());
  const hash = createHash('sha256').update(buf).digest('hex');
  const { archiveFile } = await import('@/lib/s3');
  const key = await archiveFile(`dispatch-docs/${i.register}`, i.file.name.slice(0, 200), buf, mime);
  if (!key) throw new UserError('File storage is not configured on the server.');
  const doc = await prisma.orderDocument.create({ data: { orderId: i.orderId, kind: docType, fileName: i.file.name.slice(0, 255), s3Key: key, mimeType: mime, sizeBytes: buf.length, source: 'UPLOAD', uploadedByName: user.name } });
  await prisma.editLog.create({ data: { tableName: 'order_documents', recordId: doc.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ kind: docType, register: i.register, file: i.file.name, sha256: hash }), ...auditUser(user) } });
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
  if (!ex && OCR_TYPES.includes(docType)) {
    if (!geminiConfigured()) note = 'OCR is not set up on the server – the copy is kept; enter the fields by hand.';
    else {
      try {
        const r = await geminiJson<DocExtract>({ files: [{ name: i.file.name, mimeType: mime, data: buf }], prompt: PROMPT, schema: SCHEMA, purpose: 'dispatch_copy_read', refTable: 'order_documents', refId: doc.id });
        ex = r.data;
        await prisma.$executeRaw(sql`UPDATE order_documents SET ai_extract = ${JSON.stringify(ex)}::jsonb, ai_model = ${r.model} WHERE id = ${doc.id}`).catch(() => null);
      } catch (e) {
        note = `Copy kept; OCR could not read it (${(e as Error).message}) – enter the fields by hand.`;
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
  return { docId: doc.id, fileName: doc.fileName, docType, cached, fields, lines: ex ? sectionLinesOf(ex) : [], note };
}

/** Order of an entry (outside challan: the order of its first card line; may be none). Null = entry not found. */
async function entryOrder(register: CopyRegister, id: number): Promise<{ orderId: number | null } | null> {
  if (register === 'dispatch') return prisma.dispatch.findUnique({ where: { id }, select: { orderId: true } });
  if (register === 'invoice') return prisma.invoice.findUnique({ where: { id }, select: { orderId: true } });
  if (register === 'galv') return prisma.galvChallan.findUnique({ where: { id }, select: { orderId: true } });
  const c = await prisma.outsideChallan.findUnique({ where: { id }, select: { id: true, lines: { select: { card: { select: { orderId: true } } }, take: 1 } } });
  return c ? { orderId: c.lines[0]?.card?.orderId ?? null } : null;
}

/** On save: link the copies to the new entry and store its section-wise lines (as checked by the user). */
export async function linkCopies(register: CopyRegister, entryId: number, docIds: number[], lines: SectionLine[], user: AuthUser) {
  const table = REF_TABLE[register];
  const row = await entryOrder(register, entryId);
  if (!row) throw new UserError('Entry not found.');
  try {
    await prisma.$transaction(async (tx) => {
      for (const id of docIds) {
        await tx.$executeRaw(sql`UPDATE order_documents SET ref_table = ${table}, ref_id = ${entryId}, order_id = coalesce(order_id, ${row.orderId}) WHERE id = ${id}`);
        await tx.editLog.create({ data: { tableName: 'order_documents', recordId: id, fieldName: 'ref', oldValue: null, newValue: `${table} #${entryId}`, ...auditUser(user) } });
      }
      for (const l of row.orderId ? lines.filter((x) => x.sectionKey || x.description || x.wtKg) : []) {
        await tx.$executeRaw(sql`INSERT INTO dispatch_section_lines (ref_table, ref_id, order_id, section_key, section_label, mark_no, description, pcs, wt_kg, rate, amount, source_doc_id, created_by_name)
          VALUES (${table}, ${entryId}, ${row.orderId}, ${l.sectionKey}, ${l.sectionLabel}, ${l.markNo}, ${l.description}, ${l.pcs}, ${l.wtKg}, ${l.rate}, ${l.amount}, ${docIds[0] ?? null}, ${user.name})`);
      }
      if (lines.length) await tx.editLog.create({ data: { tableName: table, recordId: entryId, fieldName: 'section_lines', oldValue: null, newValue: JSON.stringify(lines).slice(0, 4000), ...auditUser(user) } });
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
      SELECT s.ref_table, s.ref_id, s.section_key, s.wt_kg::float AS wt_kg, coalesce(d.dispatch_date, i.invoice_date) AS d, coalesce(d.invoice_no, i.invoice_no) AS no
      FROM dispatch_section_lines s
      LEFT JOIN dispatches d ON s.ref_table = 'dispatches' AND d.id = s.ref_id
      LEFT JOIN invoices i ON s.ref_table = 'invoices' AND i.id = s.ref_id
      WHERE s.order_id = ${orderId} AND s.ref_table IN ('dispatches', 'invoices') AND coalesce(d.dispatch_date, i.invoice_date) >= ${since}::date`);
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
  const disp = rows.map((r) => ({ ref: `${r.ref_table === 'dispatches' ? 'Dispatch' : 'Invoice'} #${r.ref_id}${r.no ? ` (inv ${r.no})` : ''}`, date: r.d ? r.d.toISOString().slice(0, 10) : since, sectionKey: r.section_key, kg: Math.round(((r.wt_kg ?? 0) / (1 + zinc)) * 1000) / 1000 }));
  const lines = traceBack(disp, lotRows);

  // Execution map (user 05-12-2026): each section of the order through BOM → indent → received → produced → dispatched (kg).
  const up = await prisma.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { id: true } });
  const [pieces, indentLines, made, settings] = await Promise.all([
    up ? prisma.bomPiece.findMany({ where: { uploadId: up.id }, select: { markNo: true, sectionKey: true, totalWtKg: true, totalQty: true } }) : Promise.resolve([]),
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
