import 'server-only';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { getObject, s3Configured } from '@/lib/s3';
import { getChallan, listCards } from './service';
import { generatedPartPagePdf } from '@/modules/drawingValidation/server/service';
import { worksOrderNo } from '@/lib/orders/worksOrder';

// Outside job-work card PDF (part drawing appended) and the job-work / keyway challan PDF.
// Documents go outside (G.M. Dalui): order / mark no. only, never our client's name, no money.

const safe = (s: string) => s.replace(/[×]/g, 'x').replace(/[–—]/g, '-').replace(/[→]/g, '>').replace(/[·]/g, '|').replace(/[^\x20-\x7E]/g, '?');

function writer(page: PDFPage, font: PDFFont) {
  return (s: string, x: number, y: number, size = 10, f = font) => page.drawText(safe(s), { x, y, size, font: f, color: rgb(0, 0, 0) });
}

export async function outsideCardPdf(id: number): Promise<{ bytes: Uint8Array; fileName: string }> {
  const [c] = await listCards({ id, status: 'ALL' });
  if (!c) throw new UserError('Card not found.');
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const page = doc.addPage([595, 842]);
  const t = writer(page, font);
  let y = 800;
  page.drawRectangle({ x: 400, y: 788, width: 170, height: 34, borderWidth: 2, borderColor: rgb(0, 0, 0) });
  t(c.cardNo, 410, 798, 16, bold);
  t('OUTSIDE JOB-WORK CARD', 30, y, 16, bold);
  y -= 18;
  t(`Process: ${c.processLabel}   |   To: ${c.partyName}${c.contactPerson ? ` (${c.contactPerson})` : ''}`, 30, y, 11, bold);
  y -= 26;
  const row = (k: string, v: string) => {
    t(k, 30, y, 10, bold);
    t(v, 190, y, 10);
    y -= 16;
  };
  // Rule 241 (Puja 11-12-2026): the card names the order by its works order no. – never the client PO.
  row('Works order no.', worksOrderNo(c.orderId));
  row('Mark no.', c.markNo);
  if (c.prodCardNo) row('Production card', c.prodCardNo);
  row('Section / cut length', `${c.sectionLabel ?? '-'} / ${c.cutLengthMm ?? '-'} mm`);
  if (c.process === 'THREADING') {
    row('Thread size', c.threadSize ?? 'see part drawing');
    row('Pitch', c.threadPitchMm ? `${c.threadPitchMm} mm` : 'see part drawing');
    row('Thread length', c.threadLengthMm ? `${c.threadLengthMm} mm` : 'see part drawing');
  }
  row('Quantity to process', `${c.qty} nos`);
  row('Required by', c.requiredBy ?? '-');
  row('Part drawing', c.partDrawingFileId ? 'attached (next page)' : 'NOT ATTACHED - ask Ceebuild');
  if (c.remarks) row('Remarks', c.remarks.slice(0, 80));
  y -= 10;
  t('Movements (challans)', 30, y, 11, bold);
  y -= 16;
  ['Challan', 'Date', 'Out / in', 'Qty', 'Checked', 'Rejected'].forEach((h, k) => t(h, [30, 150, 230, 300, 350, 470][k], y, 9, bold));
  for (const m of c.moves) {
    y -= 14;
    [m.challanNo, m.date, m.direction, String(m.qty), m.direction === 'IN' ? (m.checkOk === null ? 'pending' : `yes - ${m.checkedBy ?? ''}`) : '', m.direction === 'IN' ? String(m.qtyRejected) : ''].forEach((v, k) => t(v.slice(0, 30), [30, 150, 230, 300, 350, 470][k], y, 9));
  }
  y -= 20;
  t(`Sent ${c.sent}  |  With party ${c.withParty}  |  Received ${c.received}  |  Cleared ${c.cleared}  |  Stage ${c.stage}${c.overdue ? '  |  OVERDUE' : ''}`, 30, y, 10, bold);
  y -= 34;
  t('On return (Ceebuild):', 30, y, 10, bold);
  y -= 18;
  page.drawRectangle({ x: 30, y: y - 2, width: 10, height: 10, borderWidth: 1, borderColor: rgb(0, 0, 0) });
  t(`Counted against this card: ______ nos`, 48, y, 10);
  y -= 18;
  page.drawRectangle({ x: 30, y: y - 2, width: 10, height: 10, borderWidth: 1, borderColor: rgb(0, 0, 0) });
  t(`${c.checkLabel}  - OK ______  Rejected ______`, 48, y, 10);
  y -= 18;
  t('The mark moves to the next stage only after this check is entered in the app.', 30, y, 9);
  y -= 40;
  t('Issued by ______________________          Received by (party) ______________________', 30, y, 10);
  // Generated part drawing: only this mark's page, one part per page (Puja 05-12-2026), without the client name; else the stored file.
  const own = c.partDrawingFileId ? await generatedPartPagePdf(c.partDrawingFileId, null, c.markNo, { outside: true }).catch(() => null) : null;
  if (own) {
    const src = await PDFDocument.load(own);
    for (const p of await doc.copyPages(src, src.getPageIndices())) doc.addPage(p);
  } else if (c.partDrawingFileId && s3Configured) {
    const f = await prisma.drawingFile.findUnique({ where: { id: c.partDrawingFileId }, select: { s3Key: true, fileName: true } });
    if (f && /\.pdf$/i.test(f.fileName)) {
      const obj = await getObject(f.s3Key).catch(() => null);
      if (obj) {
        try {
          const src = await PDFDocument.load(obj.body, { ignoreEncryption: true });
          for (const p of await doc.copyPages(src, src.getPageIndices())) doc.addPage(p);
        } catch {
          /* unreadable drawing: the card says attached; reprint after fixing the file */
        }
      }
    }
  }
  return { bytes: await doc.save(), fileName: `${c.cardNo}.pdf` };
}

export async function outsideChallanPdf(q: { id?: number | null; challanNo?: string | null }): Promise<{ bytes: Uint8Array; fileName: string }> {
  let id = q.id ?? null;
  if (!id && q.challanNo) id = (await prisma.outsideChallan.findUnique({ where: { challanNo: q.challanNo }, select: { id: true } }))?.id ?? null;
  if (!id) throw new UserError('Challan not found.');
  const c = await getChallan(id);
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const page = doc.addPage([595, 842]);
  const t = writer(page, font);
  let y = 800;
  t('CEEBUILD COMPANY PVT. LTD.', 30, y, 14, bold);
  y -= 20;
  const title = c.kind === 'KEYWAY' ? 'DELIVERY CHALLAN - SQUARE BAR PIECES FOR KEYWAYS (NOT SCRAP / NOT FOR SALE)' : c.direction === 'OUT' ? 'DELIVERY CHALLAN - MATERIAL SENT FOR JOB WORK (RETURNABLE)' : 'RECEIPT - MATERIAL RETURNED AFTER JOB WORK';
  t(title, 30, y, 11, bold);
  y -= 22;
  t(`Challan no. ${c.challanNo}    Date ${c.date}`, 30, y, 11, bold);
  y -= 16;
  t(`${c.direction === 'OUT' ? 'To' : 'From'}: ${c.partyName}${c.partyRef ? `   (party challan ${c.partyRef})` : ''}${c.vehicleNo ? `   Vehicle ${c.vehicleNo}` : ''}`, 30, y, 10);
  y -= 24;
  const cols = [30, 60, 150, 220, 470, 520];
  ['#', 'Card', 'Works order', 'Description', 'Qty', 'Kg'].forEach((h, k) => t(h, cols[k], y, 9, bold));
  c.lines.forEach((l, k) => {
    y -= 14;
    [String(k + 1), l.cardNo ?? '-', l.orderId ? worksOrderNo(l.orderId) : '-', l.description.slice(0, 50), String(l.qty), l.kg === null ? '-' : String(l.kg)].forEach((v, j) => t(v, cols[j], y, 8));
  });
  y -= 18;
  t(`Total: ${c.lines.reduce((a, l) => a + l.qty, 0)} nos${c.lines.every((l) => l.kg !== null) ? `, ${Math.round(c.lines.reduce((a, l) => a + (l.kg ?? 0), 0) * 1000) / 1000} kg` : ''}`, 30, y, 10, bold);
  if (c.remarks) {
    y -= 16;
    t(`Remarks: ${c.remarks}`.slice(0, 110), 30, y, 9);
  }
  y -= 50;
  t('Prepared by ____________________     Checked by ____________________     Received by ____________________', 30, y, 9);
  return { bytes: await doc.save(), fileName: `${c.challanNo}.pdf` };
}
