import 'server-only';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { getObject, s3Configured } from '@/lib/s3';
import { safeText } from '@/lib/fabdrawing/primitives';
import { LOT_TYPE_LABEL, STAGES, columnsFor, formDef, formNoFor, type QaLotType } from '@/lib/qa/forms';
import { NCR_DISPOSITION_LABEL, type NcrDisposition } from '@/lib/qa/limits';
import { dmy } from '@/lib/qap/rules';
import { orderLots } from './service';

/**
 * QA dossier per consignment (dispatch), one PDF (Puja 01-12-2026 msg 2): cover + index, QAP
 * (latest revision), TC / NABL reports, inspection records (RM incoming, bought-out, stage-wise),
 * closed NCRs (F-10), galvanizing tests, final inspection, DCC. Records print as tables; their
 * attached PDF / image files are appended after each record. Dispatch has no mark list, so
 * order-wide records are included; final inspection and DCC are this consignment's (or order-level).
 */
const A4: [number, number] = [595.28, 841.89];
const M = 36;
const GREY = rgb(0.4, 0.4, 0.4);
const RED = rgb(0.7, 0.1, 0.1);
type Row = Record<string, string>;

class Writer {
  page!: PDFPage;
  y = 0;
  constructor(
    readonly doc: PDFDocument,
    readonly font: PDFFont,
    readonly bold: PDFFont,
    readonly footer: string,
  ) {}
  newPage() {
    this.page = this.doc.addPage(A4);
    this.y = A4[1] - M;
    this.page.drawText(safeText(this.footer), { x: M, y: 18, size: 7, font: this.font, color: GREY });
  }
  need(h: number) {
    if (!this.page || this.y - h < M) this.newPage();
  }
  fit(text: string, size: number, f: PDFFont, width: number) {
    let t = safeText(text);
    if (f.widthOfTextAtSize(t, size) <= width) return t;
    while (t.length > 1 && f.widthOfTextAtSize(`${t}...`, size) > width) t = t.slice(0, -1);
    return `${t}...`;
  }
  wrap(text: string, size: number, f: PDFFont, width: number): string[] {
    const words = safeText(text).split(/\s+/);
    const out: string[] = [];
    let cur = '';
    for (const w of words) {
      const next = cur ? `${cur} ${w}` : w;
      if (f.widthOfTextAtSize(next, size) > width && cur) {
        out.push(cur);
        cur = w;
      } else cur = next;
    }
    if (cur) out.push(cur);
    return out.length ? out : [''];
  }
  text(text: string, o: { size?: number; bold?: boolean; color?: ReturnType<typeof rgb>; gap?: number } = {}) {
    const size = o.size ?? 9;
    const f = o.bold ? this.bold : this.font;
    for (const line of this.wrap(text, size, f, A4[0] - 2 * M)) {
      this.need(size + 3);
      this.page.drawText(line, { x: M, y: this.y - size, size, font: f, color: o.color ?? rgb(0, 0, 0) });
      this.y -= size + 3;
    }
    this.y -= o.gap ?? 2;
  }
  heading(t: string) {
    this.need(40);
    this.y -= 6;
    this.text(t, { size: 13, bold: true, gap: 4 });
  }
  table(cols: string[], rows: string[][], size = 7) {
    if (!cols.length) return;
    const w = (A4[0] - 2 * M) / cols.length;
    const drawRow = (cells: string[], f: PDFFont) => {
      this.need(size + 5);
      cells.forEach((c, i) => this.page.drawText(this.fit(c ?? '', size, f, w - 3), { x: M + i * w, y: this.y - size, size, font: f }));
      this.y -= size + 4;
    };
    drawRow(cols, this.bold);
    for (const r of rows) drawRow(r, this.font);
    this.y -= 4;
  }
}

async function appendFile(w: Writer, key: string | null, name: string | null) {
  if (!key) return;
  if (!s3Configured) return w.text(`File ${name ?? key}: file storage not configured – not attached.`, { color: RED });
  try {
    const obj = await getObject(key);
    if (!obj) return w.text(`File ${name ?? key}: not found in storage.`, { color: RED });
    if (obj.contentType === 'application/pdf' || /\.pdf$/i.test(key)) {
      const src = await PDFDocument.load(obj.body, { ignoreEncryption: true });
      const pages = await w.doc.copyPages(src, src.getPageIndices());
      pages.forEach((p) => w.doc.addPage(p));
      w.newPage();
      return;
    }
    if (/^image\/(jpeg|png)$/.test(obj.contentType)) {
      const img = obj.contentType === 'image/png' ? await w.doc.embedPng(obj.body) : await w.doc.embedJpg(obj.body);
      const page = w.doc.addPage(A4);
      const s = Math.min((A4[0] - 2 * M) / img.width, (A4[1] - 2 * M) / img.height, 1);
      page.drawImage(img, { x: M, y: A4[1] - M - img.height * s, width: img.width * s, height: img.height * s });
      w.newPage();
      return;
    }
    w.text(`File ${name ?? key} (${obj.contentType}) cannot be bound into the PDF – open it in the app.`, { color: GREY });
  } catch {
    w.text(`File ${name ?? key}: could not be read / merged.`, { color: RED });
  }
}

type Rec = Awaited<ReturnType<typeof prisma.qaRecord.findMany>>[number];

async function writeRecord(w: Writer, r: Rec) {
  const f = formDef(r.form);
  const d = (r.data ?? {}) as { header?: Row; rows?: Row[] };
  const stage = r.stage ? ` – ${STAGES.find((s) => s.key === r.stage)?.label ?? r.stage}` : '';
  w.need(60);
  w.text(`${formNoFor(f, r.stage)} ${f?.title ?? r.form}${stage}`, { bold: true, size: 10 });
  w.text(
    `Date ${dmy(r.recordDate)} · ${LOT_TYPE_LABEL[r.lotType as QaLotType] ?? r.lotType}: ${r.lotLabel ?? ''}${r.markNo ? ` · mark ${r.markNo}` : ''}${r.reportNo ? ` · report ${r.reportNo}` : ''} · result ${r.result ?? '–'} · by ${r.createdByName ?? '–'} · QAP ${r.qapSl ?? ''}`,
    { size: 8, color: GREY },
  );
  const hdr = (f?.header ?? []).filter((h) => d.header?.[h.key]).map((h) => `${h.label}: ${d.header![h.key]}${h.unit ? ` ${h.unit}` : ''}`);
  if (hdr.length) w.text(hdr.join(' · '), { size: 8 });
  const cols = f ? columnsFor(f, r.stage) : [];
  if (cols.length && d.rows?.length) w.table(cols.map((c) => `${c.label}${c.unit ? ` (${c.unit})` : ''}`), d.rows.map((row) => cols.map((c) => row[c.key] ?? '')));
  if (r.remarks) w.text(`Remarks: ${r.remarks}`, { size: 8 });
  await appendFile(w, r.fileKey, r.fileName);
  w.y -= 4;
}

export async function buildDossier(dispatchId: number): Promise<{ bytes: Uint8Array; fileName: string }> {
  const disp = await prisma.dispatch.findUnique({ where: { id: dispatchId } });
  if (!disp) throw new UserError('Dispatch not found.');
  const orderId = disp.orderId;
  const [order, qap, lots] = await Promise.all([
    prisma.order.findUnique({ where: { id: orderId }, select: { poNumber: true, client: true, project: true, docketNo: true } }),
    prisma.orderQap.findUnique({ where: { orderId }, select: { qapNo: true, rev: true, status: true, revisions: { orderBy: { rev: 'desc' }, take: 1, select: { rev: true, status: true, pdf: true, issuedRef: true } } } }),
    orderLots(prisma, orderId),
  ]);
  const stockIds = lots.stockLots.map((s) => s.id);
  const [records, ncrs, receipts] = await Promise.all([
    prisma.qaRecord.findMany({
      where: { voidedAt: null, OR: [{ orderId }, ...(stockIds.length ? [{ lotType: 'STOCK', lotId: { in: stockIds } }] : [])] },
      orderBy: [{ recordDate: 'asc' }, { id: 'asc' }],
    }),
    prisma.qaNcr.findMany({ where: { orderId, status: 'CLOSED' }, orderBy: { id: 'asc' } }),
    prisma.rmReceipt.findMany({ where: { orderId, millTcKey: { not: null } }, select: { receiptNo: true, millTcKey: true, millTcName: true } }),
  ]);
  const of = (forms: string[]) => records.filter((r) => forms.includes(r.form));
  const mine = (r: Rec) => r.lotType === 'ORDER' || (r.lotType === 'CONSIGNMENT' && r.lotId === dispatchId);
  const sections = {
    tc: of(['MILL_TC', 'NABL_REPORT']),
    insp: of(['RM_INCOMING', 'BOUGHT_OUT', 'STAGE']),
    galv: of(['GALVANIZING']),
    final: of(['FINAL']).filter((r) => mine(r) || r.lotType === 'GALV_LOT'),
    dcc: of(['DISPATCH_CLEARANCE']).filter(mine),
  };
  const consignment = `${dmy(disp.dispatchDate)}${disp.invoiceNo ? ` · invoice ${disp.invoiceNo}` : ''}${disp.vehicleNo ? ` · vehicle ${disp.vehicleNo}` : ''}`;

  const doc = await PDFDocument.create();
  doc.setTitle(`QA dossier PO ${order?.poNumber ?? orderId} – ${consignment}`);
  const w = new Writer(doc, await doc.embedFont(StandardFonts.Helvetica), await doc.embedFont(StandardFonts.HelveticaBold), `QA dossier · PO ${order?.poNumber ?? ''} · consignment ${consignment}`);

  // Cover + index
  w.newPage();
  w.text('CEEBUILD – QA DOSSIER', { size: 18, bold: true, gap: 8 });
  w.text(`Client: ${order?.client ?? '–'}${order?.project ? ` · Project: ${order.project}` : ''}`, { size: 10 });
  w.text(`PO: ${order?.poNumber ?? '–'} · Docket: ${order?.docketNo ?? '–'}`, { size: 10 });
  w.text(`Consignment: ${consignment}${disp.pieces ? ` · ${disp.pieces} pcs` : ''}${disp.wtKg ? ` · ${Number(disp.wtKg)} kg` : ''}`, { size: 10 });
  const rev = qap?.revisions[0];
  w.text(`QAP: ${qap ? `${rev?.issuedRef ?? `${qap.qapNo} Rev ${rev?.rev ?? qap.rev}`} (${rev?.status ?? qap.status})` : 'no QAP for this order'}`, { size: 10, gap: 10 });
  const idx: [string, number][] = [
    ['1. Quality assurance plan', rev ? 1 : 0],
    ['2. Mill TC / NABL lab reports', sections.tc.length + receipts.length],
    ['3. Inspection records (incoming, bought-out, stage-wise)', sections.insp.length],
    ['4. Closed NCRs (F-10)', ncrs.length],
    ['5. Galvanizing tests (coating, Preece, stripping)', sections.galv.length],
    ['6. Final inspection', sections.final.length],
    ['7. Dispatch clearance (DCC)', sections.dcc.length],
  ];
  w.text('Contents', { bold: true, size: 11 });
  for (const [t, n] of idx) w.text(`${t} – ${n ? `${n} document(s)` : 'NOT AVAILABLE'}`, { size: 9, color: n ? undefined : RED });

  // 1. QAP
  w.newPage();
  w.heading('1. Quality assurance plan');
  if (rev?.pdf) {
    try {
      const src = await PDFDocument.load(rev.pdf, { ignoreEncryption: true });
      (await doc.copyPages(src, src.getPageIndices())).forEach((p) => doc.addPage(p));
      w.newPage();
    } catch {
      w.text('QAP PDF could not be read.', { color: RED });
    }
  } else w.text('No QAP revision stored.', { color: RED });

  // 2. TC / NABL
  w.heading('2. Mill TC / NABL lab reports');
  if (!sections.tc.length && !receipts.length) w.text('None on record.', { color: RED });
  for (const r of receipts) {
    w.text(`Mill TC on RM receipt ${r.receiptNo}`, { bold: true });
    await appendFile(w, r.millTcKey, r.millTcName);
  }
  for (const r of sections.tc) await writeRecord(w, r);

  w.heading('3. Inspection records');
  if (!sections.insp.length) w.text('None on record.', { color: RED });
  for (const r of sections.insp) await writeRecord(w, r);

  w.heading('4. Closed NCRs (F-10)');
  if (!ncrs.length) w.text('No closed NCR.', { color: GREY });
  else
    w.table(
      ['NCR no.', 'Raised', 'Lot / mark', 'Defect', 'Disposition', 'Root cause', 'Corrective action', 'Closed'],
      ncrs.map((x) => [
        x.ncrNo,
        dmy(x.raisedDate),
        `${x.lotLabel ?? ''}${x.markNo ? ` / ${x.markNo}` : ''}`,
        x.defect,
        `${NCR_DISPOSITION_LABEL[x.disposition as NcrDisposition] ?? x.disposition ?? ''}${x.dispositionApprovedBy ? ` (${x.dispositionApprovedBy})` : ''}`,
        x.rootCause ?? '',
        x.correctiveAction ?? '',
        `${dmy(x.closedDate)} ${x.closedByName ?? ''}`,
      ]),
      6,
    );
  for (const x of ncrs) w.text(`${x.ncrNo}: ${x.defect} | Root cause: ${x.rootCause ?? ''} | Action: ${x.correctiveAction ?? ''}`, { size: 7, color: GREY });

  w.heading('5. Galvanizing tests');
  if (!sections.galv.length) w.text('None on record.', { color: RED });
  for (const r of sections.galv) await writeRecord(w, r);

  w.heading('6. Final inspection');
  if (!sections.final.length) w.text('None on record.', { color: RED });
  for (const r of sections.final) await writeRecord(w, r);

  w.heading('7. Dispatch clearance (DCC)');
  if (!sections.dcc.length) w.text('None on record.', { color: RED });
  for (const r of sections.dcc) await writeRecord(w, r);

  // Drop a trailing empty page.
  const last = doc.getPageCount() - 1;
  if (last > 0 && w.page === doc.getPage(last) && w.y >= A4[1] - M - 1) doc.removePage(last);

  const bytes = await doc.save();
  const fileName = `QA-dossier_${(order?.poNumber ?? String(orderId)).replace(/[^A-Za-z0-9-]/g, '_')}_${dmy(disp.dispatchDate)}${disp.invoiceNo ? `_${disp.invoiceNo.replace(/[^A-Za-z0-9-]/g, '_')}` : ''}.pdf`;
  return { bytes, fileName };
}
