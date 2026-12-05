/**
 * Copies read from the mailbox (user 05-12-2026): which mails / files are outward invoice, e-way bill, LR, galvanising
 * or annealing ("ANIL") challans, Google Drive links in the mail text, and matching a read copy to its record by
 * invoice / challan number. Pure.
 */
import { driveFileId } from '@/lib/legacyFiles';

export type CopyReg = 'dispatch' | 'invoice' | 'galv' | 'outside' | 'legacy';

/** Gmail searches (with has:attachment OR a drive link), one per copy kind; the date window is added by the caller. */
export const MAIL_QUERIES: { kind: string; q: string }[] = [
  { kind: 'invoice / dispatch', q: '(invoice OR "tax invoice" OR "e-way bill" OR ewaybill OR "e way bill" OR LR OR "lorry receipt" OR "consignment note" OR dispatch OR "dispatch details")' },
  { kind: 'galvanising challan', q: '(galvanising OR galvanizing OR galv OR "GI challan" OR "gal out" OR "gal in" OR "delivery challan")' },
  { kind: 'annealing challan', q: '(annealing OR anil OR "anil out" OR "anil in" OR "job work challan" OR jobwork)' },
];

const DOC_EXT = /\.(pdf|jpe?g|png|webp|heic|heif)$/i;

/** Which register and copy type a mail file most likely is (subject + file name); null = not an outward copy. */
export function classifyCopy(subject: string, fileName: string): { register: CopyReg; docType: string } | null {
  const t = `${subject} ${fileName}`.toUpperCase();
  if (fileName && !DOC_EXT.test(fileName) && !/^DRIVE:/.test(fileName)) return null;
  if (/\bPO\b|PURCHASE ORDER|QUOTATION|OFFER|ENQUIRY|DRAWING|\bGTP\b|\bQAP\b|\bBOM\b/.test(t) && !/INVOICE|CHALLAN|E-?WAY|\bLR\b/.test(t)) return null;
  if (/ANNEAL|\bANIL\b/.test(t)) return { register: 'outside', docType: /RETURN|\bIN\b|RECEIV/.test(t) ? 'PARTY_CHALLAN' : 'CHALLAN_COPY' };
  if (/GALV|GALVA|\bGI\b|\bGAL\b|ZINC/.test(t) && /CHALLAN|\bDC\b|OUT\b|\bIN\b/.test(t)) return { register: 'galv', docType: /RETURN|\bIN\b|RECEIV/.test(t) ? 'PARTY_CHALLAN' : 'CHALLAN_COPY' };
  if (/E-?\s?WAY|EWB/.test(t)) return { register: 'dispatch', docType: 'EWAY_BILL' };
  if (/\bLR\b|LORRY|CONSIGNMENT|BILTY|\bGR\b/.test(t)) return { register: 'dispatch', docType: 'LR_COPY' };
  if (/WEIGH|KANTA/.test(t)) return { register: 'dispatch', docType: 'WEIGHMENT_SLIP' };
  if (/PACKING/.test(t)) return { register: 'dispatch', docType: 'PACKING_LIST' };
  if (/INVOICE|\bINV\b|TAX/.test(t)) return { register: 'invoice', docType: 'INVOICE_COPY' };
  if (/DISPATCH|DESPATCH|CHALLAN/.test(t)) return { register: 'dispatch', docType: 'INVOICE_COPY' };
  return null;
}

/** Google Drive file links in a mail text (unique file ids). */
export function driveLinksIn(text: string): { id: string; url: string }[] {
  const out = new Map<string, string>();
  for (const m of (text ?? '').matchAll(/https?:\/\/(?:drive|docs)\.google\.com\/[^\s<>"')\]]+/g)) {
    const id = driveFileId(m[0]);
    if (id && !out.has(id)) out.set(id, m[0]);
  }
  return [...out].map(([id, url]) => ({ id, url }));
}

export const refKey = (s: string | null | undefined) => (s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

export interface RecordRef { register: CopyReg; id: number; orderId: number | null; no: string }

/**
 * Record a read copy belongs to: invoice no. → invoice / dispatch; challan no. (ours or the party's) → galvanising /
 * outside / legacy dispatch. Exact normalised match only; several = none (listed to map by hand).
 */
export function matchRecord(ex: { invoiceNo?: string | null; challanNo?: string | null; partyChallanNo?: string | null }, preferred: CopyReg, recs: RecordRef[]): { rec: RecordRef | null; why: string } {
  const keys = [ex.invoiceNo, ex.challanNo, ex.partyChallanNo].map(refKey).filter((k) => k.length >= 3);
  if (!keys.length) return { rec: null, why: 'No invoice / challan no. read from the copy' };
  const hits = recs.filter((r) => keys.includes(refKey(r.no)));
  if (!hits.length) return { rec: null, why: `No record with no. ${keys.join(' / ')}` };
  const pref = hits.filter((h) => h.register === preferred);
  const use = pref.length ? pref : hits;
  // A dispatch and its invoice share the invoice no.: the preferred register decides; still several = by hand.
  if (use.length === 1) return { rec: use[0], why: `by no. ${use[0].no}` };
  return { rec: null, why: `${use.length} records with no. ${keys.join(' / ')} – map by hand` };
}
