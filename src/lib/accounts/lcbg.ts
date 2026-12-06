// LC / BG documentation for the banker (screen ACC-02, Puja 02-12-2026). Pure logic, tested in tests/lcbg.test.ts:
// LC dispatch gate, LC bill state machine, bill pack checklist, rule discrepancy checks (names, amounts, dates,
// document list – AI only for free-text clauses), BG state machine + 60/30/15 expiry alerts, bank response escalation.
import { addDays, daysBetween } from './dates';

// ------------------------------------------------------------------ names / companies

/** Every print is in Ceebuild's name only – never Laser (common_ui.brand). */
export const CEEBUILD_NAME = 'Ceebuild Company (P) Ltd.';
export function ceebuildName(profileName: string | null | undefined): string {
  const n = String(profileName ?? '').trim();
  return n && !/laser/i.test(n) ? n : CEEBUILD_NAME;
}

/** Name compare for "exactly as in the LC": case, punctuation and spacing ignored; Pvt / Private / (P) treated alike. */
export function normName(s: string | null | undefined): string {
  return String(s ?? '')
    .toUpperCase()
    .replace(/\(P\)|\bPVT\b\.?|\bPRIVATE\b/g, 'PRIVATE')
    .replace(/\bLTD\b\.?|\bLIMITED\b/g, 'LIMITED')
    .replace(/\bCO\b\.?|\bCOMPANY\b/g, 'COMPANY')
    .replace(/&/g, 'AND')
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
}
/** First line of a "name / address" block = the name. */
export const firstLine = (s: string | null | undefined) => String(s ?? '').split(/\r?\n|,\s*(?=\d)/)[0].trim();
export const sameName = (a: string | null | undefined, b: string | null | undefined) => !!normName(a) && normName(a) === normName(b);

// ------------------------------------------------------------------ working days (Sundays off by default)

export function addWorkingDays(from: string, n: number, workDaysPerWeek = 6): string {
  let d = from;
  let left = n;
  while (left > 0) {
    d = addDays(d, 1);
    const dow = new Date(`${d}T00:00:00Z`).getUTCDay(); // 0 = Sunday
    const off = dow === 0 || (workDaysPerWeek <= 5 && dow === 6);
    if (!off) left -= 1;
  }
  return d;
}

/** No bank response N working days after the submission = escalate to Puja (once). */
export function bankResponseOverdue(s: { submittedOn: string | null; respondedOn: string | null; escalatedOn: string | null }, today: string, workingDays: number, workDaysPerWeek = 6): boolean {
  if (!s.submittedOn || s.respondedOn || s.escalatedOn) return false;
  return today > addWorkingDays(s.submittedOn, workingDays, workDaysPerWeek);
}

// ------------------------------------------------------------------ LC

export interface LcTerms {
  lcNo: string | null;
  amount: number | null;
  tolerancePct: number | null;
  expiryDate: string | null;
  lastShipmentDate: string | null;
  presentationDays: number | null;
  usanceDays: number | null;
  partialShipment: boolean | null;
  beneficiary: string | null;
  applicant: string | null;
  documentsRequired: string[];
  specialClauses: string | null;
}

/** LC amount + tolerance minus what has been drawn (bills not cancelled). */
export function lcBalance(lc: { amount: number | null; tolerancePct: number | null }, drawn: number): { max: number | null; balance: number | null } {
  if (lc.amount === null) return { max: null, balance: null };
  const max = Math.round(lc.amount * (1 + (lc.tolerancePct ?? 0) / 100) * 100) / 100;
  return { max, balance: Math.round((max - drawn) * 100) / 100 };
}

export interface GateProblem {
  code: 'EXPIRED' | 'PAST_LAST_SHIPMENT' | 'BALANCE_SHORT' | 'NO_TERMS';
  text: string;
}

/**
 * Dispatch gate on an LC order (Puja 02-12-2026): no dispatch if the LC is expired, past the last shipment date
 * or short of balance – an amendment / extension request comes first. `amount` = value of this dispatch when known.
 */
export function lcDispatchProblems(lc: Pick<LcTerms, 'lcNo' | 'amount' | 'tolerancePct' | 'expiryDate' | 'lastShipmentDate'>, today: string, drawn: number, amount: number | null = null): GateProblem[] {
  const out: GateProblem[] = [];
  const ref = lc.lcNo ? `LC ${lc.lcNo}` : 'The LC';
  if (!lc.expiryDate && !lc.lastShipmentDate && lc.amount === null) return [{ code: 'NO_TERMS', text: `${ref} has no terms entered (expiry, last shipment date, amount) – complete the LC checklist first.` }];
  if (lc.expiryDate && today > lc.expiryDate) out.push({ code: 'EXPIRED', text: `${ref} expired on ${lc.expiryDate}.` });
  if (lc.lastShipmentDate && today > lc.lastShipmentDate) out.push({ code: 'PAST_LAST_SHIPMENT', text: `${ref}: last shipment date ${lc.lastShipmentDate} has passed.` });
  const { balance } = lcBalance(lc, drawn);
  if (balance !== null && (balance <= 0 || (amount !== null && amount > balance))) out.push({ code: 'BALANCE_SHORT', text: `${ref} balance Rs ${Math.round(balance).toLocaleString('en-IN')}${amount !== null ? ` is short for this dispatch (Rs ${Math.round(amount).toLocaleString('en-IN')})` : ' is used up'}.` });
  return out;
}
export const gateMessage = (ps: GateProblem[]) => `Dispatch blocked (LC order): ${ps.map((p) => p.text).join(' ')} Raise an LC amendment / extension request first (Accounts › LC / BG).`;

/** Last day to present the documents: shipment date + presentation days, never after LC expiry. */
export function presentationDeadline(shipmentDate: string | null, presentationDays: number | null, expiryDate: string | null, defaultDays = 21): string | null {
  if (!shipmentDate) return expiryDate;
  const d = addDays(shipmentDate, presentationDays ?? defaultDays);
  return expiryDate && expiryDate < d ? expiryDate : d;
}
/** BOE due date = acceptance (or shipment, by LC wording) + usance days. Sight LC (0) = acceptance date. */
export const boeDueDate = (acceptedOn: string | null, usanceDays: number | null) => (acceptedOn ? addDays(acceptedOn, usanceDays ?? 0) : null);

// ---- LC bill state machine (tracking: submitted > scrutiny > discrepancy > accepted (BOE) > due > realised / discounted)
export const LC_BILL_STATES = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SUBMITTED', 'SCRUTINY', 'DISCREPANCY', 'ACCEPTED', 'DUE', 'REALISED', 'DISCOUNTED', 'CANCELLED'] as const;
export type LcBillState = (typeof LC_BILL_STATES)[number];
export const LC_BILL_LABEL: Record<LcBillState, string> = {
  DRAFT: 'Preparing',
  PENDING_APPROVAL: 'With Puja',
  APPROVED: 'Approved – send to banker',
  SUBMITTED: 'Submitted',
  SCRUTINY: 'Bank scrutiny',
  DISCREPANCY: 'Discrepancy',
  ACCEPTED: 'Accepted (BOE)',
  DUE: 'Due',
  REALISED: 'Realised',
  DISCOUNTED: 'Discounted',
  CANCELLED: 'Cancelled',
};
const BILL_NEXT: Record<LcBillState, LcBillState[]> = {
  DRAFT: ['PENDING_APPROVAL', 'CANCELLED'],
  PENDING_APPROVAL: ['APPROVED', 'DRAFT'],
  APPROVED: ['SUBMITTED', 'DRAFT'],
  SUBMITTED: ['SCRUTINY', 'DISCREPANCY', 'ACCEPTED'],
  SCRUTINY: ['DISCREPANCY', 'ACCEPTED'],
  DISCREPANCY: ['SCRUTINY', 'ACCEPTED', 'CANCELLED'],
  ACCEPTED: ['DUE', 'REALISED', 'DISCOUNTED'],
  DUE: ['REALISED', 'DISCOUNTED'],
  REALISED: [],
  DISCOUNTED: ['REALISED'],
  CANCELLED: [],
};
export const billNext = (s: string): LcBillState[] => BILL_NEXT[s as LcBillState] ?? [];
export function assertBillMove(from: string, to: string): string | null {
  return billNext(from).includes(to as LcBillState) ? null : `A bill in "${LC_BILL_LABEL[from as LcBillState] ?? from}" cannot move to "${LC_BILL_LABEL[to as LcBillState] ?? to}".`;
}
export const BILL_OPEN = (s: string) => !['REALISED', 'DISCOUNTED', 'CANCELLED'].includes(s);
/** Bills that count against the LC balance. */
export const BILL_DRAWS = (s: string) => s !== 'CANCELLED';

export type BillAlert = { code: 'PRESENTATION' | 'DISCREPANCY' | 'BOE_ACCEPTANCE' | 'MATURITY'; level: 'red' | 'amber'; text: string };
/** Alerts per bill: presentation deadline, discrepancy raised, BOE acceptance due, maturity date. */
export function billAlerts(b: { state: string; presentationDeadline: string | null; submittedOn: string | null; dueDate: string | null }, today: string, o: { presentationWarnDays: number; acceptanceDays: number; maturityWarnDays: number }): BillAlert[] {
  const out: BillAlert[] = [];
  if (['DRAFT', 'PENDING_APPROVAL', 'APPROVED'].includes(b.state) && b.presentationDeadline) {
    const left = daysBetween(today, b.presentationDeadline);
    if (left < 0) out.push({ code: 'PRESENTATION', level: 'red', text: `Presentation deadline ${b.presentationDeadline} passed` });
    else if (left <= o.presentationWarnDays) out.push({ code: 'PRESENTATION', level: 'amber', text: `Present by ${b.presentationDeadline} (${left} d)` });
  }
  if (b.state === 'DISCREPANCY') out.push({ code: 'DISCREPANCY', level: 'red', text: 'Discrepancy raised by the bank – fix and re-present' });
  if ((b.state === 'SUBMITTED' || b.state === 'SCRUTINY') && b.submittedOn) {
    const by = addDays(b.submittedOn, o.acceptanceDays);
    if (today > by) out.push({ code: 'BOE_ACCEPTANCE', level: 'red', text: `BOE acceptance overdue (expected by ${by})` });
    else out.push({ code: 'BOE_ACCEPTANCE', level: 'amber', text: `BOE acceptance due by ${by}` });
  }
  if ((b.state === 'ACCEPTED' || b.state === 'DUE') && b.dueDate) {
    const left = daysBetween(today, b.dueDate);
    if (left < 0) out.push({ code: 'MATURITY', level: 'red', text: `Matured ${b.dueDate} – not realised` });
    else if (left <= o.maturityWarnDays) out.push({ code: 'MATURITY', level: 'amber', text: `Matures ${b.dueDate} (${left} d)` });
  }
  return out;
}
/** ACCEPTED becomes DUE within the maturity warning window (shown and stored). */
export const shouldBeDue = (state: string, dueDate: string | null, today: string, warnDays: number) => state === 'ACCEPTED' && !!dueDate && daysBetween(today, dueDate) <= warnDays;

// ---- bill pack checklist
export const PACK_DOCS = [
  { code: 'BOE', label: 'Bill of exchange / draft', generated: true, signed: true },
  { code: 'INVOICE', label: 'Tax invoice', generated: false, signed: true },
  { code: 'PACKING_LIST', label: 'Packing list (mark-wise)', generated: false, signed: false },
  { code: 'LR', label: 'LR / consignment note', generated: false, signed: false },
  { code: 'EWAY', label: 'E-way bill', generated: false, signed: false },
  { code: 'INSPECTION', label: 'Signed inspection certificate / MDCC', generated: false, signed: true },
  { code: 'ITC', label: 'ITC (if LC asks)', generated: false, signed: true },
  { code: 'WEIGHBRIDGE', label: 'Weighbridge slip (actual-weight billing only)', generated: false, signed: false },
  { code: 'POD', label: 'Consignee acknowledgement / POD (if required)', generated: false, signed: false },
  { code: 'COVERING', label: 'Covering letter to banker (Ceebuild letterhead)', generated: true, signed: true },
] as const;
export type PackDocCode = (typeof PACK_DOCS)[number]['code'];

/** Document codes the LC's "documents required" list asks for (free text lines, regex, no AI). */
export function docsAskedByLc(lines: string[]): Set<PackDocCode> {
  const out = new Set<PackDocCode>();
  for (const raw of lines) {
    const l = raw.toLowerCase();
    if (/bill of exchange|\bdraft\b|\bboe\b/.test(l)) out.add('BOE');
    if (/invoice/.test(l)) out.add('INVOICE');
    if (/packing/.test(l)) out.add('PACKING_LIST');
    if (/\blr\b|lorry receipt|consignment note|transport document|road receipt|\brr\b|\bgr\b/.test(l)) out.add('LR');
    if (/e-?way/.test(l)) out.add('EWAY');
    if (/mdcc|dispatch clearance|inspection certificate|\bmicc\b|inspection report/.test(l)) out.add('INSPECTION');
    if (/\bitc\b|test certificate|inspection (and|&) test/.test(l)) out.add('ITC');
    if (/weigh ?bridge|weighment/.test(l)) out.add('WEIGHBRIDGE');
    if (/\bpod\b|proof of delivery|consignee('s)? (acknowledg|receipt)|material receipt|delivery receipt/.test(l)) out.add('POD');
  }
  return out;
}

export interface PackDocState {
  code: PackDocCode;
  label: string;
  /** Needed in this pack. */
  required: boolean;
  /** AVAILABLE (file in the app / S3), GENERATED (made by the app), MISSING (red), NOT_NEEDED. */
  status: 'AVAILABLE' | 'GENERATED' | 'MISSING' | 'NOT_NEEDED';
  source: string | null;
  ref: string | null;
  fileKey: string | null;
  /** Accounts ticked "LC no. shown" / "signed & stamped" on the physical copy. */
  lcNoShown: boolean;
  signed: boolean;
  needsSignature: boolean;
}

/**
 * Which documents a pack needs: BOE, invoice, packing list, LR, e-way bill, inspection certificate and covering
 * letter always; ITC only if the LC asks; weighbridge slip only for actual-weight billing; POD only if required.
 */
export function packRequirement(code: PackDocCode, ctx: { asked: Set<PackDocCode>; actualWeightBilling: boolean; podRequired: boolean }): boolean {
  if (code === 'ITC') return ctx.asked.has('ITC');
  if (code === 'WEIGHBRIDGE') return ctx.actualWeightBilling;
  if (code === 'POD') return ctx.podRequired || ctx.asked.has('POD');
  return true;
}

export function buildChecklist(found: Partial<Record<PackDocCode, { source: string; ref?: string | null; fileKey?: string | null; generated?: boolean }>>, ctx: { asked: Set<PackDocCode>; actualWeightBilling: boolean; podRequired: boolean }, ticks: Partial<Record<PackDocCode, { lcNoShown?: boolean; signed?: boolean }>> = {}): PackDocState[] {
  return PACK_DOCS.map((d) => {
    const required = packRequirement(d.code, ctx);
    const f = found[d.code];
    const generated = d.generated || !!f?.generated;
    const status: PackDocState['status'] = !required ? 'NOT_NEEDED' : generated ? 'GENERATED' : f && (f.fileKey || f.ref) ? 'AVAILABLE' : 'MISSING';
    return {
      code: d.code,
      label: d.label,
      required,
      status,
      source: generated ? 'Made by the app' : (f?.source ?? null),
      ref: f?.ref ?? null,
      fileKey: f?.fileKey ?? null,
      // Generated documents print the LC no. themselves; signatures are always by hand.
      lcNoShown: generated ? true : !!ticks[d.code]?.lcNoShown,
      signed: !!ticks[d.code]?.signed,
      needsSignature: d.signed,
    };
  });
}

// ---- rule discrepancy check (before submission; AI only for the free-text clauses)
export interface Discrepancy {
  code: string;
  severity: 'BLOCK' | 'WARN';
  text: string;
}
export interface BillFacts {
  billAmount: number;
  invoiceAmount: number | null;
  beneficiaryOnDocs: string;
  applicantOnDocs: string | null;
  shipmentDate: string | null;
  presentOn: string;
  otherBillsDrawn: number;
  earlierBills: number;
}
export function ruleDiscrepancies(lc: LcTerms, f: BillFacts, docs: PackDocState[], defaultPresentationDays = 21): Discrepancy[] {
  const out: Discrepancy[] = [];
  // names / addresses exactly as the LC
  if (!lc.beneficiary) out.push({ code: 'BENEFICIARY_MISSING', severity: 'BLOCK', text: 'LC beneficiary name not entered in the LC checklist.' });
  else if (!sameName(firstLine(lc.beneficiary), f.beneficiaryOnDocs)) out.push({ code: 'BENEFICIARY_NAME', severity: 'BLOCK', text: `Beneficiary on the documents "${f.beneficiaryOnDocs}" differs from the LC "${firstLine(lc.beneficiary)}".` });
  if (!lc.applicant) out.push({ code: 'APPLICANT_MISSING', severity: 'BLOCK', text: 'LC applicant name not entered in the LC checklist.' });
  else if (f.applicantOnDocs && !sameName(firstLine(lc.applicant), f.applicantOnDocs)) out.push({ code: 'APPLICANT_NAME', severity: 'BLOCK', text: `Buyer on the invoice "${f.applicantOnDocs}" differs from the LC applicant "${firstLine(lc.applicant)}" – the invoice must carry the applicant's name exactly.` });
  // amount within balance and tolerance
  const { balance } = lcBalance(lc, f.otherBillsDrawn);
  if (balance !== null && f.billAmount > balance + 0.5) out.push({ code: 'AMOUNT_OVER_BALANCE', severity: 'BLOCK', text: `Bill Rs ${Math.round(f.billAmount).toLocaleString('en-IN')} is more than the LC balance incl. tolerance (Rs ${Math.round(balance).toLocaleString('en-IN')}).` });
  if (f.invoiceAmount !== null && Math.abs(f.invoiceAmount - f.billAmount) > 0.5) out.push({ code: 'AMOUNT_BOE_INVOICE', severity: 'BLOCK', text: `Bill of exchange Rs ${f.billAmount} differs from the invoice Rs ${f.invoiceAmount}.` });
  if (lc.partialShipment === false && (f.earlierBills > 0 || (lc.amount !== null && f.billAmount < lc.amount * (1 - (lc.tolerancePct ?? 0) / 100) - 0.5))) out.push({ code: 'PARTIAL_SHIPMENT', severity: 'BLOCK', text: 'Partial shipment is not allowed under this LC – this bill is a part shipment.' });
  // dates within shipment and presentation deadlines
  if (lc.expiryDate && f.presentOn > lc.expiryDate) out.push({ code: 'LC_EXPIRED', severity: 'BLOCK', text: `LC expired on ${lc.expiryDate}.` });
  if (!f.shipmentDate) out.push({ code: 'SHIPMENT_DATE', severity: 'BLOCK', text: 'Shipment (dispatch / LR) date missing.' });
  else {
    if (lc.lastShipmentDate && f.shipmentDate > lc.lastShipmentDate) out.push({ code: 'LATE_SHIPMENT', severity: 'BLOCK', text: `Shipped ${f.shipmentDate}, after the last shipment date ${lc.lastShipmentDate}.` });
    const pd = presentationDeadline(f.shipmentDate, lc.presentationDays, lc.expiryDate, defaultPresentationDays);
    if (pd && f.presentOn > pd) out.push({ code: 'LATE_PRESENTATION', severity: 'BLOCK', text: `Presentation on ${f.presentOn} is after the deadline ${pd}.` });
  }
  // document list
  for (const d of docs) {
    if (d.status === 'MISSING') out.push({ code: `DOC_MISSING_${d.code}`, severity: 'BLOCK', text: `${d.label} missing.` });
    if (d.required && d.status !== 'MISSING' && !d.lcNoShown) out.push({ code: `LC_NO_${d.code}`, severity: 'WARN', text: `LC no. not confirmed on the ${d.label.toLowerCase()}.` });
    if (d.required && d.needsSignature && d.status !== 'MISSING' && !d.signed) out.push({ code: `SIGN_${d.code}`, severity: 'WARN', text: `${d.label}: signature / stamp not confirmed.` });
  }
  if (!lc.lcNo) out.push({ code: 'LC_NO', severity: 'BLOCK', text: 'LC no. not entered.' });
  return out;
}
export const blocking = (ds: Discrepancy[]) => ds.filter((d) => d.severity === 'BLOCK');

// ------------------------------------------------------------------ BG
export const BG_TYPES = ['PBG', 'ABG', 'EMD'] as const;
export const BG_STATES = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT_TO_BANK', 'ISSUED', 'SENT_TO_CLIENT', 'RELEASE_REQUESTED', 'RETURNED_TO_BANK', 'CANCELLED_BY_BANK', 'CANCELLED'] as const;
export type BgState = (typeof BG_STATES)[number];
export const BG_LABEL: Record<BgState, string> = {
  DRAFT: 'Preparing',
  PENDING_APPROVAL: 'With Puja',
  APPROVED: 'Approved – send to banker',
  SENT_TO_BANK: 'With banker',
  ISSUED: 'BG issued',
  SENT_TO_CLIENT: 'With client',
  RELEASE_REQUESTED: 'Release letter asked',
  RETURNED_TO_BANK: 'Original returned to bank',
  CANCELLED_BY_BANK: 'Cancelled – limit freed',
  CANCELLED: 'Request cancelled',
};
const BG_NEXT: Record<BgState, BgState[]> = {
  DRAFT: ['PENDING_APPROVAL', 'CANCELLED'],
  PENDING_APPROVAL: ['APPROVED', 'DRAFT'],
  APPROVED: ['SENT_TO_BANK', 'DRAFT'],
  SENT_TO_BANK: ['ISSUED'],
  ISSUED: ['SENT_TO_CLIENT'],
  SENT_TO_CLIENT: ['RELEASE_REQUESTED', 'RETURNED_TO_BANK'],
  RELEASE_REQUESTED: ['RETURNED_TO_BANK'],
  RETURNED_TO_BANK: ['CANCELLED_BY_BANK'],
  CANCELLED_BY_BANK: [],
  CANCELLED: [],
};
export const bgNext = (s: string): BgState[] => BG_NEXT[s as BgState] ?? [];
export function assertBgMove(from: string, to: string): string | null {
  return bgNext(from).includes(to as BgState) ? null : `A BG in "${BG_LABEL[from as BgState] ?? from}" cannot move to "${BG_LABEL[to as BgState] ?? to}".`;
}
/** BG is live (counts against the limit, alerts run) from issue until the bank cancels it. */
export const BG_LIVE = (s: string) => ['ISSUED', 'SENT_TO_CLIENT', 'RELEASE_REQUESTED', 'RETURNED_TO_BANK'].includes(s);

export type BgAlert = { level: 'red' | 'amber' | 'blue' | null; text: string | null; daysLeft: number | null; releaseDue: boolean };
/** Register alerts 60 / 30 / 15 days before expiry (claim expiry if later), red when expired; release at the release date. */
export function bgAlert(b: { state: string; expiryDate: string | null; claimExpiryDate: string | null; releaseDate: string | null }, today: string, days: number[] = [60, 30, 15]): BgAlert {
  if (!BG_LIVE(b.state)) return { level: null, text: null, daysLeft: null, releaseDue: false };
  const watch = [b.expiryDate, b.claimExpiryDate].filter((x): x is string => !!x).sort().pop() ?? null;
  const releaseDue = !!b.releaseDate && today >= b.releaseDate && b.state === 'SENT_TO_CLIENT';
  if (!watch) return { level: releaseDue ? 'amber' : null, text: releaseDue ? 'Release date reached – ask the client for the release letter' : 'No expiry date', daysLeft: null, releaseDue };
  const left = daysBetween(today, watch);
  const sorted = [...days].sort((a, b2) => a - b2);
  if (left < 0) return { level: 'red', text: `Expired ${-left} d ago – return original for cancellation / extend`, daysLeft: left, releaseDue };
  if (releaseDue) return { level: 'amber', text: 'Release date reached – ask the client for the release letter', daysLeft: left, releaseDue };
  const hit = sorted.find((d) => left <= d);
  if (hit === undefined) return { level: null, text: `${left} d left`, daysLeft: left, releaseDue };
  return { level: hit === sorted[0] ? 'red' : 'amber', text: `${left} d to expiry (${hit}-day alert)`, daysLeft: left, releaseDue };
}

// ---- amendment / extension
// REINSTATEMENT (Puja 06-12-2026, Lanarsy): LC lapsed before the BOE / documents were lodged – payment waits for the
// issuing bank to reinstate the LC.
export const AMENDMENT_KINDS = ['EXTENSION', 'AMENDMENT', 'ENHANCEMENT', 'REINSTATEMENT'] as const;
export const AMENDMENT_STATES = ['REQUESTED', 'CLIENT_LETTER', 'WITH_BANK', 'RECEIVED', 'SENT_TO_CLIENT', 'REJECTED'] as const;
const AMD_NEXT: Record<string, string[]> = {
  REQUESTED: ['CLIENT_LETTER', 'WITH_BANK', 'RECEIVED', 'REJECTED'],
  CLIENT_LETTER: ['WITH_BANK', 'REJECTED'],
  WITH_BANK: ['RECEIVED', 'REJECTED'],
  RECEIVED: ['SENT_TO_CLIENT'],
  SENT_TO_CLIENT: [],
  REJECTED: [],
};
export const amendmentNext = (s: string) => AMD_NEXT[s] ?? [];
export const AMENDMENT_OPEN = (s: string) => !['RECEIVED', 'SENT_TO_CLIENT', 'REJECTED'].includes(s);

// ------------------------------------------------------------------ amount in words (bill of exchange)
const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const two = (n: number) => (n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`);
const three = (n: number) => `${n >= 100 ? `${ONES[Math.floor(n / 100)]} Hundred${n % 100 ? ' ' : ''}` : ''}${n % 100 ? two(n % 100) : ''}`;
/** Indian system: "Rupees Seventy One Lakh Eighty Five Thousand Thirty Six Only". */
export function rupeesInWords(amount: number): string {
  const rs = Math.floor(Math.abs(amount));
  const paise = Math.round((Math.abs(amount) - rs) * 100);
  const parts: string[] = [];
  const crore = Math.floor(rs / 1e7);
  const lakh = Math.floor((rs % 1e7) / 1e5);
  const thousand = Math.floor((rs % 1e5) / 1e3);
  const rest = rs % 1e3;
  if (crore) parts.push(`${crore >= 100 ? three(crore) : two(crore)} Crore`);
  if (lakh) parts.push(`${two(lakh)} Lakh`);
  if (thousand) parts.push(`${two(thousand)} Thousand`);
  if (rest) parts.push(three(rest));
  const words = parts.join(' ') || 'Zero';
  return `Rupees ${words}${paise ? ` and ${two(paise)} Paise` : ''} Only`;
}

// ------------------------------------------------------------------ AI answer for the LC copy (normalise)
/** Clean what the AI read from an LC copy into the checklist (dates YYYY-MM-DD, numbers, list). */
export function normaliseLcRead(x: Record<string, unknown>): Partial<LcTerms> & { issuingBank: string | null; advisingBank: string | null } {
  const s = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 2000) : null);
  const n = (v: unknown) => {
    const k = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.replace(/[,\s]|rs\.?|inr/gi, '')) : NaN;
    return Number.isFinite(k) ? k : null;
  };
  const d = (v: unknown) => {
    const t = s(v);
    if (!t) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
    const m = t.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})$/);
    if (m) return `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    return null;
  };
  const b = (v: unknown) => (typeof v === 'boolean' ? v : typeof v === 'string' ? (/^(allowed|yes|true|permitted)/i.test(v) ? true : /^(not|no|false|prohibited)/i.test(v) ? false : null) : null);
  const docs = Array.isArray(x.documentsRequired) ? x.documentsRequired.map((v) => s(v)).filter((v): v is string => !!v).slice(0, 40) : [];
  return {
    lcNo: s(x.lcNo),
    issuingBank: s(x.issuingBank),
    advisingBank: s(x.advisingBank),
    amount: n(x.amount),
    tolerancePct: n(x.tolerancePct),
    expiryDate: d(x.expiryDate),
    lastShipmentDate: d(x.lastShipmentDate),
    presentationDays: n(x.presentationDays),
    usanceDays: n(x.usanceDays),
    partialShipment: b(x.partialShipment),
    beneficiary: s(x.beneficiary),
    applicant: s(x.applicant),
    documentsRequired: docs,
    specialClauses: s(x.specialClauses),
  };
}

// ------------------------------------------------------------------ LC copy from mail (Puja 06-12-2026)

/** Alphanumeric key of a PO / reference (case, spaces and punctuation ignored). */
const refKey = (s: string | null | undefined) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/**
 * Orders named in an LC mail / LC copy: a PO no. (or saved order ref alias) found in the text. Only keys of 6+
 * characters count (short numbers match by chance). Several = unclear (Accounts picks the PO).
 */
export function ordersNamedIn(text: string, orders: { id: number; refs: (string | null)[] }[]): number[] {
  const t = refKey(text);
  if (!t) return [];
  const hit = new Set<number>();
  for (const o of orders) for (const r of o.refs) {
    const k = refKey(r);
    if (k.length >= 6 && t.includes(k)) hit.add(o.id);
  }
  return [...hit];
}

/** The AI read looks like an LC (an LC no. or an amount with an expiry date); else the attachment is not an LC. */
export const looksLikeLc = (r: { lcNo?: string | null; amount?: number | null; expiryDate?: string | null } | null) => !!r && (!!r.lcNo || (r.amount != null && !!r.expiryDate));
