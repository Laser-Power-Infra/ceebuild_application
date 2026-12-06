// PO copy finder (Puja 06-12-2026: "setup backend pr configure kro ki wo auto search krk update kr ske" – PO
// 8100008312 had its copy only in mail). For an order without a PO copy the server searches the mailbox for the PO
// no. and attaches the copy by rules only (no AI): the file name carries the PO no. and is not an inspection call /
// invoice / DI / MC / challan / drawing; else a PO mail (subject) naming the PO no. with exactly one PDF. The oldest
// such mail wins (the original copy; revisions come as their own PO check). Pure; tests in tests/poCopyPick.test.ts.

export interface PickMail {
  messageId: string;
  subject: string;
  date: string;
  snippet?: string;
  attachments: { fileName: string; mimeType: string }[];
}

export const poKey = (s: string | null | undefined) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

const NOT_PO_FILE = /inspection|\bcall\b|_call_|invoice|\binv\b|dispatch|\bDI\b|_DI_|\bMC\b|MDCC|challan|e-?way|\bGRN\b|\bLR\b|packing|\bMTC\b|test.?cert|drawing|\bGTP\b|\bQAP\b|\bASN\b/i;
const NOT_PO_SUBJECT = /inspection|invoice|dispatch instruction|\bGRN\b|\bMC\b for|\bMDCC\b|rejected|e-?way|payment|remittance|debit note|credit note/i;
const PO_SUBJECT = /purchase\s*order|work\s*order|\bP\.?O\b|\bLOA\b/i;
const DOC = /\.(pdf|jpe?g|png|tiff?)$/i;

export type PoCopyPick = { messageId: string; fileName: string; date: string; why: string } | null;

export function pickPoCopy(poNumber: string, mails: PickMail[]): PoCopyPick {
  const key = poKey(poNumber);
  if (key.length < 6) return null;
  const sorted = [...mails].sort((a, b) => a.date.localeCompare(b.date) || a.messageId.localeCompare(b.messageId));
  // 1. a file named with the PO no.
  for (const m of sorted) {
    if (NOT_PO_SUBJECT.test(m.subject) && !PO_SUBJECT.test(m.subject)) continue;
    const f = m.attachments.find((a) => DOC.test(a.fileName) && !NOT_PO_FILE.test(a.fileName) && poKey(a.fileName).includes(key));
    if (f) return { messageId: m.messageId, fileName: f.fileName, date: m.date, why: `file name has PO no. ${poNumber}` };
  }
  // 2. a PO mail naming the PO no. with exactly one document
  for (const m of sorted) {
    if (!PO_SUBJECT.test(m.subject) || NOT_PO_SUBJECT.test(m.subject)) continue;
    if (!poKey(`${m.subject} ${m.snippet ?? ''}`).includes(key)) continue;
    const docs = m.attachments.filter((a) => DOC.test(a.fileName) && !NOT_PO_FILE.test(a.fileName));
    if (docs.length === 1) return { messageId: m.messageId, fileName: docs[0].fileName, date: m.date, why: `PO mail naming ${poNumber}, one document` };
  }
  return null;
}
