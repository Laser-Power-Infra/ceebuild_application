// Vendor discrepancy messages (e-mail + WhatsApp template) rendered from vendor-safe facts only.
// Pure: no I/O. The facts never carry our client / project / order names (Puja: supplier copies and
// anything sent outside never show them); `leaksIn` is the last guard before anything is sent.

import { CHECK_LABEL, DECISION_TEXT, type CheckCode, type NoticeDecision } from './checks';
import { clientLeaks } from '@/lib/planning/supplierCopy';

export interface NoticeFactItem {
  code: CheckCode;
  section: string | null;
  orderedLengthMm: number | null;
  orderedQty: number | null;
  receivedLengthMm: number | null;
  receivedQty: number | null;
  orderedKg: number | null;
  receivedKg: number | null;
  discrepancy: string;
  decision: NoticeDecision;
  debit: number;
  debitWorking: string | null;
}

/** Everything a vendor may see about one discrepancy notice. */
export interface NoticeFacts {
  noticeNo: string;
  company: string;
  vendorName: string;
  /** Our purchase order to the vendor ("PO ref. awaited" when not yet issued). */
  poNo: string;
  poDate: string | null;
  grnNo: string;
  grnDate: string;
  vehicleNo: string | null;
  invoiceNo: string | null;
  items: NoticeFactItem[];
  decision: NoticeDecision;
  debitTotal: number;
  photoUrls: string[];
  ackUrl: string;
}

const dmy = (ymd: string | null) => (ymd && /^\d{4}-\d{2}-\d{2}/.test(ymd) ? `${ymd.slice(8, 10)}-${ymd.slice(5, 7)}-${ymd.slice(0, 4)}` : (ymd ?? '–'));
const rs = (n: number) => `Rs ${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const n0 = (v: number | null) => (v === null ? '–' : String(Math.round(v * 1000) / 1000));

function itemLines(f: NoticeFacts): string[] {
  return f.items.flatMap((it, i) => [
    `${i + 1}. ${CHECK_LABEL[it.code]}${it.section ? ` – ${it.section}` : ''}`,
    ...(it.orderedLengthMm !== null || it.orderedQty !== null ? [`   Ordered: ${it.orderedLengthMm !== null ? `${it.orderedLengthMm} mm` : ''}${it.orderedQty !== null ? ` x ${n0(it.orderedQty)} nos` : ''}${it.orderedKg !== null ? ` (${n0(it.orderedKg)} kg)` : ''}`] : []),
    ...(it.receivedLengthMm !== null || it.receivedQty !== null ? [`   Received: ${it.receivedLengthMm !== null ? `${it.receivedLengthMm} mm` : ''}${it.receivedQty !== null ? ` x ${n0(it.receivedQty)} nos` : ''}${it.receivedKg !== null ? ` (${n0(it.receivedKg)} kg)` : ''}`] : []),
    `   Discrepancy: ${it.discrepancy}`,
    `   Decision: ${DECISION_TEXT[it.decision]}${it.debit > 0 ? ` – debit ${rs(it.debit)}${it.debitWorking ? ` (${it.debitWorking})` : ''}` : ''}`,
  ]);
}

/** E-mail to the vendor's quality address (NOTICE) or the reminder after 24 h without acknowledgement. */
export function renderNoticeEmail(f: NoticeFacts, kind: 'NOTICE' | 'REMINDER' = 'NOTICE', reminderNo = 0): { subject: string; text: string } {
  const head = kind === 'REMINDER' ? `Reminder ${reminderNo}: ` : '';
  const subject = `${head}Material discrepancy ${f.noticeNo} – PO ${f.poNo} – GRN ${f.grnNo} – ${DECISION_TEXT[f.decision]}`;
  const text = [
    `Dear ${f.vendorName},`,
    '',
    kind === 'REMINDER'
      ? `We have not yet received your acknowledgement of the material discrepancy below (notice ${f.noticeNo}). Please acknowledge and reply today.`
      : 'The material received against our purchase order below does not match the order. Details:',
    '',
    `PO no: ${f.poNo}${f.poDate ? ` dated ${dmy(f.poDate)}` : ''}`,
    `GRN / receipt no: ${f.grnNo} dated ${dmy(f.grnDate)}`,
    `Vehicle no: ${f.vehicleNo ?? '–'}${f.invoiceNo ? `   Your invoice no: ${f.invoiceNo}` : ''}`,
    '',
    ...itemLines(f),
    '',
    `Overall decision: ${DECISION_TEXT[f.decision]}${f.debitTotal > 0 ? ` – total debit ${rs(f.debitTotal)} (before GST)` : ''}`,
    'Rejection is per size lot in totality (never individual bars / pieces). Rejected lots are to be lifted and replaced at your cost.',
    ...(f.photoUrls.length ? ['', `Photos (${f.photoUrls.length}): see the link below.`] : []),
    '',
    `Please acknowledge and reply here (no login needed): ${f.ackUrl}`,
    '',
    'Regards,',
    `Purchase / Quality – ${f.company}`,
  ].join('\n');
  return { subject, text };
}

/**
 * WhatsApp Business template (approved template with body variables, sent from the company's
 * WhatsApp Business number). Params in order: {{1}} vendor, {{2}} notice no, {{3}} PO, {{4}} GRN +
 * date, {{5}} vehicle, {{6}} discrepancy summary, {{7}} decision + debit, {{8}} acknowledge link.
 */
export function renderWhatsApp(f: NoticeFacts, kind: 'NOTICE' | 'REMINDER' = 'NOTICE'): { params: string[]; preview: string } {
  const summary = f.items
    .map((it) => `${CHECK_LABEL[it.code]}${it.section ? ` ${it.section}` : ''}: ${it.discrepancy}`)
    .join('; ')
    .slice(0, 900);
  const params = [
    f.vendorName,
    f.noticeNo,
    `${f.poNo}${f.poDate ? ` dt ${dmy(f.poDate)}` : ''}`,
    `${f.grnNo} dt ${dmy(f.grnDate)}`,
    f.vehicleNo ?? '–',
    summary,
    `${DECISION_TEXT[f.decision]}${f.debitTotal > 0 ? `, debit ${rs(f.debitTotal)}` : ''}`,
    f.ackUrl,
  ];
  const preview = [
    kind === 'REMINDER' ? 'REMINDER – please acknowledge.' : '',
    `Dear ${params[0]}, material discrepancy ${params[1]} on PO ${params[2]}, GRN ${params[3]}, vehicle ${params[4]}.`,
    `${params[5]}.`,
    `Decision: ${params[6]}.`,
    `Acknowledge / reply: ${params[7]}`,
  ]
    .filter(Boolean)
    .join(' ');
  return { params, preview };
}

/** Internal flag to the GM (no acknowledgement within the reminder window). */
export function renderFlagEmail(f: NoticeFacts, orderRef: string, hours: number): { subject: string; text: string } {
  return {
    subject: `Vendor not responding: ${f.vendorName} – ${f.noticeNo} (${DECISION_TEXT[f.decision]})`,
    text: [
      'Dear Madam,',
      '',
      `${f.vendorName} has not acknowledged discrepancy notice ${f.noticeNo} within ${hours} h. A reminder has been sent (e-mail + WhatsApp).`,
      `Internal ref: ${orderRef}; PO ${f.poNo}; GRN ${f.grnNo} dt ${dmy(f.grnDate)}.`,
      '',
      ...itemLines(f),
      '',
      `Vendor page: ${f.ackUrl}`,
    ].join('\n'),
  };
}

/** Debit note e-mail to the vendor (accounts in copy). */
export function renderDebitNoteEmail(f: NoticeFacts, dnNo: string, amount: number): { subject: string; text: string } {
  return {
    subject: `Debit note ${dnNo} – PO ${f.poNo} – GRN ${f.grnNo}`,
    text: [`Dear ${f.vendorName},`, '', `Please find attached our debit note ${dnNo} for ${rs(amount)} (before GST) against notice ${f.noticeNo}, PO ${f.poNo}, GRN ${f.grnNo}.`, 'Kindly adjust it in your next bill.', '', 'Regards,', `Accounts / Purchase – ${f.company}`].join('\n'),
  };
}

/** Our client / project / order names found in a vendor message (must be empty before sending). */
export function leaksIn(texts: string[], forbidden: (string | null | undefined)[]): string[] {
  return clientLeaks(texts.join('\n'), forbidden);
}
