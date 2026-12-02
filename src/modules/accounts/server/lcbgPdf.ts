import 'server-only';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { getObject, s3Configured } from '@/lib/s3';
import { ceebuildLogoPng } from '@/lib/ceebuildLogo';
import { rupeesInWords, type PackDocState } from '@/lib/accounts/lcbg';
import { packingListPdf } from '@/modules/packing/server';
import { company } from './lcbg';
import { dec, today, ymd } from './common';

// ACC-02 prints (pdf-lib): bill of exchange, covering letter to the banker, LC bill pack (generated pages + the
// pack's documents from S3 / the app), BG application + authority letter + banker pack, BG release covering
// letter, amendment / extension request. Ceebuild name and logo only – never Laser.

const safe = (s: string) => s.replace(/[×]/g, 'x').replace(/[–—]/g, '-').replace(/[→]/g, '>').replace(/[·]/g, '|').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[^\x20-\x7E]/g, '?');
const rs = (n: number | null | undefined) => (n === null || n === undefined ? '-' : `Rs ${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);

interface Ctx {
  doc: PDFDocument;
  font: PDFFont;
  bold: PDFFont;
  co: Awaited<ReturnType<typeof company>>;
  logo: Awaited<ReturnType<PDFDocument['embedPng']>> | null;
}
async function ctx(): Promise<Ctx> {
  const doc = await PDFDocument.create();
  const png = ceebuildLogoPng();
  return { doc, font: await doc.embedFont(StandardFonts.Helvetica), bold: await doc.embedFont(StandardFonts.HelveticaBold), co: await company(), logo: png ? await doc.embedPng(png).catch(() => null) : null };
}

/** New A4 page with the Ceebuild letterhead; returns a writer with a running y. */
function letterPage(c: Ctx) {
  const page = c.doc.addPage([595, 842]);
  let y = 800;
  if (c.logo) {
    const h = 40;
    const w = (c.logo.width / c.logo.height) * h;
    page.drawImage(c.logo, { x: 40, y: y - h + 12, width: w, height: h });
  }
  page.drawText(safe(c.co.name), { x: 200, y, size: 15, font: c.bold });
  y -= 14;
  if (c.co.address) page.drawText(safe(c.co.address.replace(/\s*\n\s*/g, ', ').slice(0, 95)), { x: 200, y, size: 8, font: c.font });
  y -= 11;
  const line2 = [c.co.gstin ? `GSTIN ${c.co.gstin}` : null, c.co.phone, c.co.email].filter(Boolean).join('  |  ');
  if (line2) page.drawText(safe(line2), { x: 200, y, size: 8, font: c.font });
  y -= 14;
  page.drawLine({ start: { x: 40, y }, end: { x: 555, y }, thickness: 1, color: rgb(0, 0, 0) });
  y -= 24;
  const w = {
    page,
    get y() {
      return y;
    },
    text(s: string, o: { size?: number; bold?: boolean; x?: number; gap?: number } = {}) {
      const size = o.size ?? 10;
      const f = o.bold ? c.bold : c.font;
      // simple word wrap at 515 pt
      const words = safe(s).split(/\s+/);
      let line = '';
      const maxW = 555 - (o.x ?? 40);
      const flush = () => {
        if (y < 60) {
          y = 800;
          w.page = c.doc.addPage([595, 842]);
        }
        w.page.drawText(line, { x: o.x ?? 40, y, size, font: f });
        y -= size + 4;
        line = '';
      };
      for (const wd of words) {
        const next = line ? `${line} ${wd}` : wd;
        if (f.widthOfTextAtSize(next, size) > maxW && line) {
          flush();
          line = wd;
        } else line = next;
      }
      if (line) flush();
      y -= o.gap ?? 0;
    },
    space(n = 10) {
      y -= n;
    },
  };
  return w;
}

function signature(w: ReturnType<typeof letterPage>, co: string) {
  w.space(20);
  w.text(`For ${co}`, { bold: true });
  w.space(34);
  w.text('Authorised Signatory');
}

async function appendFile(doc: PDFDocument, key: string, title: string, missing: string[]) {
  try {
    const obj = await getObject(key);
    if (!obj) throw new Error('empty');
    const ext = (key.match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase();
    if (ext === 'pdf' || obj.contentType.includes('pdf')) {
      const src = await PDFDocument.load(obj.body, { ignoreEncryption: true });
      for (const p of await doc.copyPages(src, src.getPageIndices())) doc.addPage(p);
    } else if (['png', 'jpg', 'jpeg'].includes(ext)) {
      const img = ext === 'png' ? await doc.embedPng(obj.body) : await doc.embedJpg(obj.body);
      const page = doc.addPage([595, 842]);
      const scale = Math.min(515 / img.width, 762 / img.height, 1);
      page.drawImage(img, { x: 40, y: 802 - img.height * scale, width: img.width * scale, height: img.height * scale });
    } else missing.push(`${title} (file type .${ext} – print separately)`);
  } catch {
    missing.push(`${title} (could not be read from storage)`);
  }
}

async function billData(id: number) {
  const b = await prisma.accLcBill.findUnique({ where: { id } });
  if (!b || b.deletedAt) throw new UserError('LC bill not found.');
  const lc = await prisma.accLc.findUniqueOrThrow({ where: { id: b.lcId } });
  const inv = b.invoiceId ? await prisma.invoice.findUnique({ where: { id: b.invoiceId } }) : null;
  const order = b.orderId ? await prisma.order.findUnique({ where: { id: b.orderId }, select: { poNumber: true, poDate: true, client: true } }) : null;
  const contact = lc.bankerContactId ? await prisma.accBankerContact.findUnique({ where: { id: lc.bankerContactId } }) : null;
  return { b, lc, inv, order, contact };
}

function boePage(c: Ctx, d: Awaited<ReturnType<typeof billData>>) {
  const w = letterPage(c);
  const amount = dec(d.b.amount) ?? 0;
  w.text('BILL OF EXCHANGE', { size: 14, bold: true, x: 230, gap: 8 });
  w.text(`No. ${d.b.billNo}`, { bold: true });
  w.text(`Date: ${today()}            For ${rs(amount)}`, { gap: 10 });
  const tenor = d.lc.usanceDays ? `At ${d.lc.usanceDays} days from the date of acceptance` : 'At sight';
  w.text(`${tenor} of this FIRST Bill of Exchange (SECOND of the same tenor and date being unpaid), pay to the order of ${d.lc.advisingBank ?? 'our bankers'} the sum of ${rupeesInWords(amount)} for value received.`, { gap: 8 });
  w.text(`Drawn under Letter of Credit No. ${d.lc.lcNo ?? '-'} dated ${ymd(d.lc.issueDate) ?? '-'} issued by ${d.lc.issuingBank ?? '-'}.`, { gap: 6 });
  if (d.inv) w.text(`Against our invoice No. ${d.inv.invoiceNo} dated ${ymd(d.inv.invoiceDate)}${d.order ? ` (PO ${d.order.poNumber})` : ''}.`, { gap: 6 });
  w.space(8);
  w.text('To (Drawee):', { bold: true });
  w.text(d.lc.applicantText ?? d.order?.client ?? '-', {});
  w.text(`Through: ${d.lc.issuingBank ?? '-'}`, { gap: 6 });
  signature(w, c.co.name);
}

function coveringPage(c: Ctx, d: Awaited<ReturnType<typeof billData>>, list: PackDocState[]) {
  const w = letterPage(c);
  w.text(`Date: ${today()}`, { gap: 6 });
  w.text('To,', {});
  w.text(d.contact ? `${d.contact.rmName ? `${d.contact.rmName}, ` : ''}${d.contact.bank}${d.contact.branch ? `, ${d.contact.branch}` : ''}` : (d.lc.advisingBank ?? 'The Manager'), { gap: 10 });
  w.text(`Sub: Submission of documents under LC No. ${d.lc.lcNo ?? '-'} – bill ${d.b.billNo} for ${rs(dec(d.b.amount))}`, { bold: true, gap: 8 });
  w.text('Dear Sir / Madam,', { gap: 4 });
  w.text(`We submit herewith the following documents drawn under the above Letter of Credit issued by ${d.lc.issuingBank ?? '-'} on account of ${d.lc.applicantText?.split(/\r?\n/)[0] ?? d.order?.client ?? '-'}, for negotiation / acceptance and onward despatch to the issuing bank as per the LC terms:`, { gap: 6 });
  let n = 1;
  for (const doc of list.filter((x) => x.required)) w.text(`${n++}. ${doc.label}${doc.ref ? ` – ${doc.ref}` : ''}${doc.status === 'MISSING' ? '  [TO FOLLOW]' : ''}`, { x: 52 });
  w.space(6);
  w.text('Kindly acknowledge receipt and advise acceptance / maturity date. Proceeds may be credited to our account with you.', {});
  signature(w, c.co.name);
}

/** LC bill pack: covering letter + bill of exchange + every available document of the pack; missing ones listed. */
export async function billPackPdf(id: number, only?: 'BOE' | 'COVERING') {
  const d = await billData(id);
  const c = await ctx();
  const list = (d.b.checklist as unknown as PackDocState[]) ?? [];
  if (only !== 'BOE') coveringPage(c, d, list);
  if (only !== 'COVERING') boePage(c, d);
  const missing: string[] = [];
  if (!only) {
    for (const doc of list.filter((x) => x.required && x.code !== 'BOE' && x.code !== 'COVERING')) {
      if (doc.fileKey && s3Configured) await appendFile(c.doc, doc.fileKey, doc.label, missing);
      else if (doc.code === 'PACKING_LIST' && d.b.dispatchId) {
        const pl = await prisma.packingList.findFirst({ where: { dispatchId: d.b.dispatchId }, orderBy: { id: 'desc' } });
        if (pl) {
          const pdf = await packingListPdf(pl.id);
          const src = await PDFDocument.load(Buffer.from(pdf.base64, 'base64'));
          for (const p of await c.doc.copyPages(src, src.getPageIndices())) c.doc.addPage(p);
        } else missing.push(doc.label);
      } else missing.push(`${doc.label}${doc.ref ? ` (${doc.ref} – attach the copy)` : ''}`);
    }
    if (missing.length) {
      const w = letterPage(c);
      w.text('Documents not in this file (to attach by hand before submission):', { bold: true, gap: 6 });
      for (const m of missing) w.text(`- ${m}`, { x: 52 });
    }
  }
  return { bytes: await c.doc.save(), fileName: `${d.b.billNo.replace(/[^A-Za-z0-9-]+/g, '_')}${only ? `_${only}` : '_pack'}.pdf` };
}

async function bgData(id: number) {
  const g = await prisma.accBgRequest.findUnique({ where: { id } });
  if (!g || g.deletedAt) throw new UserError('BG request not found.');
  const order = g.orderId ? await prisma.order.findUnique({ where: { id: g.orderId }, select: { poNumber: true, poDate: true, client: true } }) : null;
  const contact = g.bankerContactId ? await prisma.accBankerContact.findUnique({ where: { id: g.bankerContactId } }) : null;
  return { g, order, contact };
}
const bgName = (t: string) => (t === 'ABG' ? 'Advance Bank Guarantee' : t === 'EMD' ? 'Bank Guarantee towards EMD' : 'Performance Bank Guarantee');
const toBank = (w: ReturnType<typeof letterPage>, contact: { rmName: string | null; bank: string; branch: string | null } | null) => {
  w.text(`Date: ${today()}`, { gap: 6 });
  w.text('To,', {});
  w.text(contact ? `${contact.rmName ? `${contact.rmName}, ` : ''}${contact.bank}${contact.branch ? `, ${contact.branch}` : ''}` : 'The Branch Manager', { gap: 10 });
};

/** BG banker pack: application letter, authority letter (if needed), client format, PO / LOA copy. */
export async function bgPackPdf(id: number, only?: 'APPLICATION' | 'RELEASE') {
  const { g, order, contact } = await bgData(id);
  const c = await ctx();
  const amount = dec(g.amount) ?? 0;
  if (only === 'RELEASE') {
    const w = letterPage(c);
    toBank(w, contact);
    w.text(`Sub: Return of original BG No. ${g.bgNo ?? '-'} for ${rs(amount)} for cancellation`, { bold: true, gap: 8 });
    w.text('Dear Sir / Madam,', { gap: 4 });
    w.text(`We return herewith the original ${bgName(g.bgType)} No. ${g.bgNo ?? '-'} dated ${ymd(g.issueDate) ?? '-'} for ${rs(amount)} issued in favour of ${g.beneficiary ?? '-'}, together with the beneficiary's release letter. Kindly cancel the guarantee and release the margin and the limit at the earliest.`, {});
    signature(w, c.co.name);
    return { bytes: await c.doc.save(), fileName: `BG_${(g.bgNo ?? String(id)).replace(/[^A-Za-z0-9-]+/g, '_')}_release.pdf` };
  }
  const w = letterPage(c);
  toBank(w, contact);
  w.text(`Sub: Request for issue of ${bgName(g.bgType)} for ${rs(amount)}`, { bold: true, gap: 8 });
  w.text('Dear Sir / Madam,', { gap: 4 });
  w.text(`We request you to issue a ${bgName(g.bgType)} on our behalf as per the details below, in the enclosed format of the beneficiary, debiting our limit / margin as applicable:`, { gap: 6 });
  const rows: [string, string][] = [
    ['Beneficiary', g.beneficiary ?? '-'],
    ['Amount', `${rs(amount)} (${rupeesInWords(amount)})`],
    ['Validity', ymd(g.validityDate) ?? '-'],
    ['Claim period', g.claimPeriodDays ? `${g.claimPeriodDays} days after validity` : '-'],
    ['Purpose', g.purpose ?? '-'],
    ['Against', order ? `PO / LOA ${order.poNumber} dated ${ymd(order.poDate)}` : '-'],
    ['Margin', [dec(g.marginPct) !== null ? `${dec(g.marginPct)} %` : null, dec(g.marginAmount) !== null ? rs(dec(g.marginAmount)) : null, g.limitNote].filter(Boolean).join(', ') || 'as per sanction'],
  ];
  for (const [k, v] of rows) w.text(`${k}: ${v}`, { x: 52 });
  w.space(6);
  w.text('Enclosures: beneficiary BG format, PO / LOA copy' + (g.authorityNeeded ? ', authority letter' : '') + '.', {});
  signature(w, c.co.name);
  if (only === 'APPLICATION') return { bytes: await c.doc.save(), fileName: `BG_request_${id}_application.pdf` };
  if (g.authorityNeeded) {
    const a = letterPage(c);
    toBank(a, contact);
    a.text('Sub: Authority for signing the BG application and documents', { bold: true, gap: 8 });
    a.text(`This is to confirm that the Board of Directors of ${c.co.name} has authorised the signatory below to apply for, sign and execute all documents relating to the ${bgName(g.bgType)} of ${rs(amount)} in favour of ${g.beneficiary ?? '-'}, and to deal with the bank in this matter.`, {});
    signature(a, c.co.name);
  }
  const missing: string[] = [];
  const fmtKey = g.formatFileKey ?? (g.formatDocId ? (await prisma.orderDocument.findUnique({ where: { id: g.formatDocId } }))?.s3Key : null);
  if (fmtKey && s3Configured) await appendFile(c.doc, fmtKey, 'Client BG format', missing);
  else missing.push('Client BG format');
  const po = g.poDocId ? await prisma.orderDocument.findUnique({ where: { id: g.poDocId } }) : g.orderId ? await prisma.orderDocument.findFirst({ where: { orderId: g.orderId, kind: 'PO', s3Key: { not: null } } }) : null;
  if (po?.s3Key && s3Configured) await appendFile(c.doc, po.s3Key, 'PO / LOA copy', missing);
  else missing.push('PO / LOA copy');
  if (missing.length) {
    const m = letterPage(c);
    m.text('Not in this file (attach by hand):', { bold: true, gap: 6 });
    for (const x of missing) m.text(`- ${x}`, { x: 52 });
  }
  return { bytes: await c.doc.save(), fileName: `BG_request_${id}_banker_pack.pdf` };
}

/** Amendment / extension request letter (LC: to the client / applicant; BG: to the bank). */
export async function amendmentPdf(id: number) {
  const a = await prisma.accInstrumentAmendment.findUnique({ where: { id } });
  if (!a) throw new UserError('Request not found.');
  const c = await ctx();
  const w = letterPage(c);
  if (a.subjectType === 'LC') {
    const lc = await prisma.accLc.findUniqueOrThrow({ where: { id: a.subjectId } });
    w.text(`Date: ${today()}`, { gap: 6 });
    w.text('To,', {});
    w.text(lc.applicantText ?? '-', { gap: 10 });
    w.text(`Sub: Request for ${a.kind.toLowerCase()} of LC No. ${lc.lcNo ?? '-'} issued by ${lc.issuingBank ?? '-'}`, { bold: true, gap: 8 });
    w.text('Dear Sir / Madam,', { gap: 4 });
    w.text(`${a.reason ?? ''} We request you to arrange the ${a.kind.toLowerCase()} of the above LC through your bank as under:`, { gap: 6 });
    if (a.newExpiryDate) w.text(`Expiry date: ${ymd(lc.expiryDate) ?? '-'} to ${ymd(a.newExpiryDate)}`, { x: 52 });
    if (a.newLastShipment) w.text(`Last shipment date: ${ymd(lc.lastShipmentDate) ?? '-'} to ${ymd(a.newLastShipment)}`, { x: 52 });
    if (a.newAmount) w.text(`LC amount: ${rs(dec(lc.amount))} to ${rs(dec(a.newAmount))}`, { x: 52 });
    w.space(6);
    w.text('Further dispatches will be made on receipt of the amendment. Kindly confirm.', {});
  } else {
    const g = await prisma.accBgRequest.findUniqueOrThrow({ where: { id: a.subjectId } });
    const contact = g.bankerContactId ? await prisma.accBankerContact.findUnique({ where: { id: g.bankerContactId } }) : null;
    toBank(w, contact);
    w.text(`Sub: ${a.kind === 'EXTENSION' ? 'Extension' : 'Amendment'} of BG No. ${g.bgNo ?? '-'} for ${rs(dec(g.amount))}`, { bold: true, gap: 8 });
    w.text('Dear Sir / Madam,', { gap: 4 });
    w.text(`As requested by the beneficiary ${g.beneficiary ?? ''} (letter enclosed), kindly ${a.kind === 'EXTENSION' ? 'extend' : 'amend'} the above guarantee${a.newExpiryDate ? ` up to ${ymd(a.newExpiryDate)}` : ''}${a.newAmount ? `, amount ${rs(dec(a.newAmount))}` : ''}. ${a.reason ?? ''}`, {});
  }
  signature(w, c.co.name);
  return { bytes: await c.doc.save(), fileName: `${a.subjectType}_${a.kind}_request_${id}.pdf` };
}
