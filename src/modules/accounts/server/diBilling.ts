import 'server-only';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { prisma } from '@/lib/prisma';
import { putObject, s3Configured, cleanFileName } from '@/lib/s3';
import { ceebuildLogoPng } from '@/lib/ceebuildLogo';
import { rupeesInWords } from '@/lib/accounts/lcbg';
import { buildDraftInvoice, unitKey as unitKeyOf, type DraftInvoice } from '@/lib/accounts/draftInvoice';
import { company } from './lcbg';

// New DI -> Accounts WhatsApp group (Puja 20-12-2026): a draft tax invoice (PDF, file store) and one outbox message to
// the accountant (exec_settings WA_ACCOUNTS_BILLING_TO, Kaushal) in exec_settings WA_GROUP_ACCOUNTS, tagged, asking to
// create the invoice after validating the weight with the kanta (weight) slips. Sent by the outbox rules (staff hours,
// Mon–Sat 9–7). DI_BILLING_AUTO_SEND = OFF keeps it held. Never fails the DI save.

const safe = (s: string) => s.replace(/[×]/g, 'x').replace(/[–—]/g, '-').replace(/[≠]/g, '<>').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[^\x20-\x7E]/g, '?');
const inr = (n: number | null) => (n == null ? '-' : n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const dmy = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10).split('-').reverse().join('-') : '-');

interface DiData {
  diNo: string;
  diDate: Date;
  clientDiNo: string | null;
  mcNo: string | null;
  consignee: string | null;
  deliveryTo: string | null;
  order: { poNumber: string; poDate: Date; client: string | null; customerGstin: string | null; billingAddress: string | null; deliveryAddress: string | null; state: string | null };
}

export async function draftInvoicePdf(di: DiData, inv: DraftInvoice): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const co = await company();
  const png = ceebuildLogoPng();
  const logo = png ? await doc.embedPng(png).catch(() => null) : null;
  let page: PDFPage = doc.addPage([595, 842]);
  let y = 800;
  const txt = (s: string, x: number, size = 9, f: PDFFont = font, color = rgb(0, 0, 0)) => page.drawText(safe(s), { x, y, size, font: f, color });
  const wrap = (s: string, maxW: number, size: number, f: PDFFont) => {
    const out: string[] = [];
    let line = '';
    for (const w of safe(s).split(/\s+/)) {
      const n = line ? `${line} ${w}` : w;
      if (f.widthOfTextAtSize(n, size) > maxW && line) {
        out.push(line);
        line = w;
      } else line = n;
    }
    if (line) out.push(line);
    return out;
  };
  if (logo) page.drawImage(logo, { x: 40, y: y - 28, width: (logo.width / logo.height) * 40, height: 40 });
  txt(co.name, 200, 14, bold);
  y -= 13;
  if (co.address) txt(co.address.replace(/\s*\n\s*/g, ', ').slice(0, 100), 200, 8);
  y -= 11;
  txt([co.gstin ? `GSTIN ${co.gstin}` : null, co.phone, co.email].filter(Boolean).join('  |  '), 200, 8);
  y -= 22;
  page.drawRectangle({ x: 40, y: y - 6, width: 515, height: 22, color: rgb(1, 0.93, 0.85) });
  txt('DRAFT TAX INVOICE - for checking only, not a GST invoice', 48, 11, bold, rgb(0.7, 0.2, 0));
  y -= 26;
  const left = [
    `Buyer: ${di.order.client ?? '-'}`,
    `GSTIN: ${di.order.customerGstin ?? '- (not on the order)'}`,
    `Billing address: ${di.order.billingAddress ?? '-'}`,
    `Consignee: ${di.consignee ?? '-'}`,
    `Deliver to: ${di.deliveryTo ?? di.order.deliveryAddress ?? '-'}`,
  ];
  const right = [`PO: ${di.order.poNumber} dt ${dmy(di.order.poDate)}`, `Our DI: ${di.diNo} dt ${dmy(di.diDate)}`, `Client DI: ${di.clientDiNo ?? '-'}`, `MC: ${di.mcNo ?? '-'}`, `State: ${di.order.state ?? '-'}`];
  const y0 = y;
  for (const l of left) for (const w of wrap(l, 300, 8.5, font)) {
    txt(w, 40, 8.5);
    y -= 11;
  }
  const yl = y;
  y = y0;
  for (const r of right) {
    txt(r, 360, 8.5);
    y -= 11;
  }
  y = Math.min(yl, y) - 10;
  const cols = [40, 62, 300, 355, 405, 440, 495];
  const head = ['#', 'Description (as per DI)', 'HSN', 'Qty', 'Unit', 'Rate', 'Amount Rs'];
  page.drawRectangle({ x: 40, y: y - 4, width: 515, height: 16, color: rgb(0.92, 0.92, 0.92) });
  head.forEach((h, i) => txt(h, cols[i], 8, bold));
  y -= 18;
  inv.lines.forEach((l, i) => {
    const d = wrap(l.description, 230, 8, font);
    const note = l.note ? wrap(l.note, 230, 7, font) : [];
    if (y - (d.length + note.length) * 10 < 120) {
      page = doc.addPage([595, 842]);
      y = 800;
    }
    txt(String(i + 1), cols[0], 8);
    txt(l.hsn ?? '-', cols[2], 8);
    txt(String(l.qty), cols[3], 8);
    txt(l.unit ?? '-', cols[4], 8);
    txt(l.rate == null ? '____' : String(l.rate), cols[5], 8);
    txt(l.amount == null ? '________' : inr(l.amount), cols[6], 8);
    for (const w of d) {
      txt(w, cols[1], 8);
      y -= 10;
    }
    for (const w of note) {
      txt(w, cols[1], 7, font, rgb(0.75, 0.1, 0.1));
      y -= 9;
    }
    y -= 3;
  });
  page.drawLine({ start: { x: 40, y: y + 4 }, end: { x: 555, y: y + 4 }, thickness: 0.6, color: rgb(0, 0, 0) });
  y -= 8;
  const tot = [
    ['Taxable value', inv.taxable],
    ...(inv.intraState ? [[`CGST ${inv.gstPct / 2}%`, inv.cgst], [`SGST ${inv.gstPct / 2}%`, inv.sgst]] : [[`IGST ${inv.gstPct}%`, inv.igst]]),
    ['Total (rounded)', inv.total],
  ] as [string, number][];
  for (const [k, v] of tot) {
    txt(k, 380, 9, k.startsWith('Total') ? bold : font);
    txt(inr(v), cols[6], 9, k.startsWith('Total') ? bold : font);
    y -= 13;
  }
  y -= 4;
  for (const w of wrap(`Amount in words: ${rupeesInWords(inv.total)}`, 515, 8.5, font)) {
    txt(w, 40, 8.5);
    y -= 11;
  }
  y -= 8;
  const notes = [
    'Before creating the tax invoice: validate the weight / quantity with the kanta (weight) slips of this dispatch.',
    inv.missingRates ? `${inv.missingRates} line(s) have no rate here (PO line not matched or unit differs) - fill from the PO.` : 'Rates are the PO line rates; check the PO amendments, freight and terms.',
    `GST ${inv.gstPct}% as per accounts settings (DRAFT_INVOICE_GST_PCT); ${inv.intraState ? 'same state - CGST + SGST' : 'other state - IGST'}.`,
  ];
  for (const n of notes) for (const w of wrap(`- ${n}`, 515, 8, font)) {
    txt(w, 40, 8, font, rgb(0.3, 0.3, 0.3));
    y -= 10;
  }
  return Buffer.from(await doc.save());
}

const execVal = async (key: string) => (await prisma.$queryRaw<{ value: string | null }[]>`SELECT value FROM exec_settings WHERE key = ${key}`.catch(() => []))[0]?.value ?? null;

/** Builds the draft and queues the Accounts group message for a new DI. Returns a short note; never throws. */
export async function queueDiBilling(diId: number, byName: string): Promise<string> {
  try {
    const di = await prisma.dispatchInstruction.findUnique({
      where: { id: diId },
      include: { lines: { orderBy: { lineNo: 'asc' } }, order: { select: { id: true, poNumber: true, poDate: true, client: true, customerGstin: true, billingAddress: true, deliveryAddress: true, state: true } } },
    });
    if (!di) return 'DI not found';
    const po = await prisma.orderPoLine.findMany({ where: { orderId: di.orderId }, orderBy: { lineNo: 'asc' } });
    const gst = await prisma.accSetting.findUnique({ where: { key: 'DRAFT_INVOICE_GST_PCT' } }).catch(() => null);
    const co = await company();
    const diLines = di.lines.length ? di.lines.map((l) => ({ description: l.description, uom: l.uom, qty: l.qty.toNumber() })) : di.wtKg ? [{ description: `As per DI ${di.diNo}`, uom: 'KG', qty: di.wtKg.toNumber() }] : [];
    // Backward calculation: recorded BOM weight per set / no. (latest BOM, qty per set x unit weight) when the order has
    // one piece-unit PO line; else total BOM kg / PO qty.
    let kgPerUnit: number | null = null;
    const pieceLines = po.filter((p) => ['SET', 'NOS'].includes(unitKeyOf(p.unit) ?? ''));
    if (pieceLines.length === 1) {
      const up = await prisma.bomPiece.findFirst({ where: { orderId: di.orderId }, orderBy: { uploadId: 'desc' }, select: { uploadId: true } });
      if (up) {
        const ps = await prisma.bomPiece.findMany({ where: { orderId: di.orderId, uploadId: up.uploadId, scopeRemoved: false }, select: { qtyPerSet: true, unitWtKg: true, totalWtKg: true } });
        const perSet = ps.reduce((a, x) => a + (x.qtyPerSet?.toNumber() ?? 0) * (x.unitWtKg?.toNumber() ?? 0), 0);
        const total = ps.reduce((a, x) => a + (x.totalWtKg?.toNumber() ?? 0), 0);
        const q = pieceLines[0].qty?.toNumber() ?? 0;
        kgPerUnit = perSet > 0 ? Math.round(perSet * 1000) / 1000 : total > 0 && q > 0 ? Math.round((total / q) * 1000) / 1000 : null;
      }
    }
    const inv = buildDraftInvoice(diLines, po.map((p) => ({ description: p.description, hsn: p.hsn, unit: p.unit, unitRate: p.unitRate?.toNumber() ?? null })), { gstPct: gst?.numValue?.toNumber() ?? 18, sellerGstin: co.gstin, buyerGstin: di.order.customerGstin, kgPerUnit });
    let key: string | null = null;
    const fileName = cleanFileName(`Draft Tax Invoice ${di.order.poNumber} DI ${di.diNo}.pdf`);
    if (s3Configured) {
      key = `di-billing/${di.id}/${fileName}`;
      await putObject(key, await draftInvoicePdf({ ...di, order: di.order }, inv), 'application/pdf');
    }
    const to = (await execVal('WA_ACCOUNTS_BILLING_TO'))?.trim() || null;
    const group = (await execVal('WA_GROUP_ACCOUNTS'))?.trim() || 'CEEBUILD Accounts';
    const auto = !/^off$/i.test((await execVal('DI_BILLING_AUTO_SEND')) ?? 'ON');
    const body = [
      `New DI ${di.diNo} dt ${dmy(di.diDate)} – ${di.order.client ?? ''} · PO ${di.order.poNumber}${di.clientDiNo ? ` · client DI ${di.clientDiNo}` : ''}.`,
      `Please create the tax invoice after validating the weight with the kanta (weight) slips.${key ? ' Draft tax invoice attached.' : ''}`,
      inv.lines.length ? `Draft: ${inv.lines.length} line(s), taxable Rs ${inr(inv.taxable)}, total Rs ${inr(inv.total)}${inv.missingRates ? ` – ${inv.missingRates} line(s) need the rate` : ''}.` : 'No DI lines – fill from the DI copy.',
    ].join('\n');
    const { queueWa } = await import('@/modules/stores/server/common');
    let row = await queueWa(prisma, { kind: 'DI_BILLING', to, toName: 'Kaushal', body, refTable: 'dispatch_instructions', refId: di.id, autoSend: auto, byName, groupName: group, attachmentKey: key, attachmentName: key ? fileName : null });
    // No accountant mobile yet: the message still goes to the group, without the tag.
    if (!to) row = await prisma.waOutbox.update({ where: { id: row.id }, data: { status: auto ? 'QUEUED' : 'HELD_AUTO_SEND_OFF', error: 'accountant mobile not set – sent to the group without a tag' } });
    await prisma.editLog.create({ data: { tableName: 'wa_outbox', recordId: row.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: `DI ${di.diNo} -> ${group}${to ? '' : ' (accountant mobile not set – WA_ACCOUNTS_BILLING_TO)'}`, userName: byName } });
    return to ? `Accounts message queued (#${row.id})` : `Accounts message queued (#${row.id}) – set the accountant's mobile (exec setting WA_ACCOUNTS_BILLING_TO)`;
  } catch (e) {
    console.error('[di billing]', e);
    return `Accounts message not queued: ${(e as Error).message}`;
  }
}
