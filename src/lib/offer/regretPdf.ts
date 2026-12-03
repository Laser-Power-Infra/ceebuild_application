// Regret letter PDF (03-12-2026 r4): short, polite letter to the party when an enquiry is regretted
// (e.g. state-specific mandatory utility without a pre-approved drawing). Same letterhead as the offer
// PDF; signs as "Ceebuild Company (P) Ltd." only. Wording from admin_settings (lib/offer/wording.ts).
// Never mailed by the app - downloaded and sent by hand. Pure: tests/offerRegretWording.test.ts.

import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { MM, Sheet } from '../fabdrawing/primitives';
import { COMPANY, drawLetterhead } from './offerPdf';
import { fillTemplate, type Wording } from './wording';

export const REGRET_COMPANY = 'Ceebuild Company (P) Ltd.';

export interface RegretLetterInput {
  /** Our reference (docket no. / enquiry id). */
  ref: string;
  date: string;
  partyName: string | null;
  address: string | null;
  contactName: string | null;
  utility: string | null;
  enquiryRef: string | null;
  reason: string;
  wording: Wording;
  logoPng?: Uint8Array | null;
}

const BLUE = rgb(0x02 / 255, 0x84 / 255, 0xc7 / 255);
const NAVY = rgb(0.12, 0.23, 0.54);
const GREYTXT = rgb(0.4, 0.45, 0.5);
const W = 210;
const H = 297;
const X0 = 12;
const X1 = 198;

/** The letter text (subject + paragraphs), filled - also what the screen preview shows. */
export function regretText(i: Pick<RegretLetterInput, 'utility' | 'enquiryRef' | 'reason' | 'partyName' | 'wording' | 'date'>) {
  const vars = { utility: i.utility, party: i.partyName, enquiryRef: i.enquiryRef, reason: i.reason.replace(/[.\s]+$/, ''), date: i.date };
  const w = i.wording;
  return {
    subject: fillTemplate(w.regretSubject, vars),
    paragraphs: [w.regretBody1, w.regretBody2, w.regretBody3].map((t) => fillTemplate(t, vars)).filter(Boolean),
  };
}

export async function renderRegretPdf(i: RegretLetterInput): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Regret ${i.ref}`);
  pdf.setAuthor(REGRET_COMPANY);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  let logo: Awaited<ReturnType<typeof pdf.embedPng>> | null = null;
  if (i.logoPng?.length) {
    try {
      logo = await pdf.embedPng(i.logoPng);
    } catch {
      logo = null;
    }
  }
  const page = pdf.addPage([W * MM, H * MM]);
  const s = new Sheet(page, font, bold);
  s.rect(8, 8, W - 16, H - 16, { w: 0.6, stroke: BLUE });
  let y = drawLetterhead(s, COMPANY, logo, H - 12);
  const t = regretText(i);

  s.text(`Ref: ${i.ref}`, X0, y - 4, { size: 8.5, bold: true, color: NAVY });
  s.text(`Date: ${i.date}`, X1, y - 4, { size: 8.5, bold: true, color: NAVY, align: 'right' });
  y -= 11;
  s.text('To,', X0, y, { size: 9, bold: true });
  y -= 4.6;
  s.text(i.partyName || '-', X0, y, { size: 9, bold: true, maxWidth: X1 - X0 });
  y -= 4.4;
  if (i.address) y = s.para(i.address, X0, y, 110, { size: 8, color: GREYTXT, lead: 3.8 }) - 1;
  if (i.contactName) {
    y -= 2;
    s.text(`Kind attn.: ${i.contactName}`, X0, y, { size: 8.5 });
    y -= 4;
  }
  y -= 5;
  s.text('Sub: ', X0, y, { size: 9, bold: true });
  y = s.para(t.subject, X0 + s.textWidth('Sub: ', 9, true), y, X1 - X0 - 12, { size: 9, bold: true, lead: 4.4 }) - 4;
  s.text('Dear Sir / Madam,', X0, y, { size: 9 });
  y -= 7;
  for (const p of t.paragraphs) y = s.para(p, X0, y, X1 - X0, { size: 9, lead: 4.6 }) - 3;
  y -= 6;
  s.text('Thanks & Regards,', X0, y, { size: 9, bold: true });
  y -= 5;
  s.text(`For ${REGRET_COMPANY}`, X0, y, { size: 9, bold: true, color: NAVY });
  y -= 14;
  s.text('Authorised Signatory', X0, y, { size: 9 });

  s.line(X0, 15, X1, 15, { w: 0.15, color: rgb(0.8, 0.82, 0.85) });
  s.text(`Ref: ${i.ref}`, X0, 11.5, { size: 6.5, color: GREYTXT });
  s.text(REGRET_COMPANY, X1, 11.5, { size: 6.5, color: GREYTXT, align: 'right' });
  return pdf.save();
}
