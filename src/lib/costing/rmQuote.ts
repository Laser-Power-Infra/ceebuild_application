/**
 * Steel rate enquiry + supplier replies (Puja 06-12-2026, "Steel rate logic" parts 4–5). Pure – tests/rmQuote.test.ts.
 *
 *  enquiryMail     one neutral mail per supplier covering all stale families; subject tag [CB-RATE-<id>] so replies
 *                  can be matched; never a site / client name.
 *  checkRmQuote    the reply check (AI-validate rule): rate inside the band, GST extra (included -> / 1.18, flagged),
 *                  ex-works + freight, TC yes, quantity >= the enquiry quantity (10 MT), validity >= 3 days, and the move
 *                  against the last firm rate within RM_AUTO_MAX_MOVE_PCT. All pass = AUTO (new QUOTE row), else
 *                  PENDING for Puja with the reasons in plain words.
 *  overdueReplies  suppliers who were sent an enquiry and have not quoted within RM_REPLY_WAIT_DAYS.
 */

/** Band of a believable steel rate, Rs/kg excl. GST (same band as the RM_INDEX feed). */
export const RM_RATE_BAND = { min: 35, max: 90 } as const;
/** GST on steel: an "inclusive" rate is divided by this. */
export const STEEL_GST_FACTOR = 1.18;
/** Shortest offer validity accepted without Puja (days). */
export const RM_MIN_VALIDITY_DAYS = 3;

export const RATE_TAG_RE = /\[\s*CB-RATE-(\d+)\s*\]/i;
export const rateTag = (id: number) => `[CB-RATE-${id}]`;
export function enquiryIdOf(text: unknown): number | null {
  const m = String(text ?? '').match(RATE_TAG_RE);
  if (m) return Number(m[1]);
  const n = Number(text);
  return Number.isInteger(n) && n > 0 ? n : null;
}

// ------------------------------------------------------------------ enquiry mail

/**
 * Template of the enquiry mail. The approved text (supplier_rates/Steel_Rate_Enquiry_Mail_Draft_06-12-2026.md) was not
 * found in the repo / Drive, so this is a short neutral draft: `approved: false` keeps every enquiry a DRAFT (sent only
 * by the Send button) until Puja approves this text and it is set true here. Any change to the text needs her approval.
 */
export const RM_ENQUIRY_TEMPLATE = {
  version: 'neutral draft 06-12-2026',
  approved: false,
} as const;

const FAMILY_WORD: Record<string, string> = { CHANNEL: 'MS Channels', ANGLE: 'MS Angles', FLAT: 'MS Flats', ROD: 'MS Round bars' };

export interface EnquiryMailInput {
  id: number;
  supplier: string;
  families: string[];
  /** Family -> standard sizes (labels from the RM purchase list). */
  sizes: Record<string, string[]>;
  qtyMt: number;
  /** dd-mm-yyyy */
  date: string;
  replyDays: number;
}

/** Subject + plain-text body. Only sizes, quantity and terms – no site, client or order names. */
export function enquiryMail(e: EnquiryMailInput): { subject: string; body: string } {
  const fams = e.families.map((f) => FAMILY_WORD[f] ?? f);
  const subject = `Rate enquiry – ${fams.join(', ')} – ${e.qtyMt} MT ${rateTag(e.id)}`;
  const lines = e.families.flatMap((f) => [`${FAMILY_WORD[f] ?? f}:`, ...((e.sizes[f] ?? []).length ? e.sizes[f].map((s) => `  - ${s}`) : ['  - all standard sizes you stock'])]);
  const body = [
    `Dear Sir,`,
    ``,
    `Please send your best rate for the following, quantity ${e.qtyMt} MT (mixed sizes, full truck):`,
    ``,
    ...lines,
    ``,
    `Please state for each size:`,
    `  1. Rate in Rs/kg, GST extra`,
    `  2. Basis: FOR Dhulagarh or ex-works`,
    `  3. Test certificate (TC): yes / no`,
    `  4. Validity of the offer (days)`,
    `  5. Minimum quantity`,
    ``,
    `No negative tolerance on any size. Please reply on this mail within ${e.replyDays} days, keeping the subject as it is.`,
    ``,
    `Regards,`,
    `Purchase`,
    `(${e.date})`,
  ].join('\n');
  return { subject, body };
}

// ------------------------------------------------------------------ reply check

export interface QuoteLineIn {
  /** Section as written ("ISA 50x50x5") – null when the supplier quoted the family. */
  size?: string | null;
  family?: string | null;
  rate: number | string | null;
  /** EXTRA | INCLUDED | null (not stated). */
  gst?: string | null;
  /** FOR | EX_WORKS | null. */
  basis?: string | null;
  tc?: boolean | string | null;
  validityDays?: number | string | null;
  minQtyMt?: number | string | null;
}

export interface QuoteCtx {
  /** Last firm rate of the same size / family (Rs/kg), null when none. */
  lastFirm: number | null;
  /** RM_AUTO_MAX_MOVE_PCT. */
  maxMovePct: number;
  /** RM_ENQUIRY_MIN_MT – quantity the enquiry asked for. */
  minQtyMt: number;
  /** FREIGHT_MT to Dhulagarh in Rs/MT (ex-works offers), null when not in the Costing Master. */
  freightMt: number | null;
}

export interface QuoteCheck {
  /** Rate as quoted (before GST / freight), null when not readable. */
  rawRate: number | null;
  /** Rs/kg excl. GST, landed Dhulagarh (null when the rate could not be read). */
  rate: number | null;
  movePct: number | null;
  /** Informational: what was done to the rate. */
  notes: string[];
  /** Why it waits for Puja (plain words); empty = auto. */
  fails: string[];
  decision: 'AUTO' | 'PENDING';
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const numOf = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = String(v).replace(/rs\.?|₹|inr|,|\/\s*kg|days?|mt/gi, '').trim();
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : null;
};
const yes = (v: unknown): boolean | null => {
  if (v === true || v === false) return v;
  const s = String(v ?? '').trim().toUpperCase();
  if (!s) return null;
  if (/^(Y|YES|TRUE|1|WITH TC|AVAILABLE)$/.test(s)) return true;
  if (/^(N|NO|FALSE|0|WITHOUT TC|NOT AVAILABLE)$/.test(s)) return false;
  return null;
};

export function normGst(v: unknown): 'EXTRA' | 'INCLUDED' | null {
  const s = String(v ?? '').trim().toUpperCase();
  if (!s) return null;
  if (/INCL|INCLUSIVE|WITH GST|INCLUDING/.test(s)) return 'INCLUDED';
  if (/EXTRA|EXCL|PLUS|\+|ADDITIONAL|EXTRA AS APPLICABLE/.test(s)) return 'EXTRA';
  return null;
}
export function normBasis(v: unknown): 'FOR' | 'EX_WORKS' | null {
  const s = String(v ?? '').trim().toUpperCase().replace(/[-_.]/g, ' ');
  if (!s) return null;
  if (/EX ?WORKS|EXW|EX FACTORY|EX GODOWN|EX MILL/.test(s)) return 'EX_WORKS';
  if (/F\s?O\s?R|DELIVERED|DHULAGARH|LANDED|DOOR/.test(s)) return 'FOR';
  return null;
}

/** The reply check for one quoted size / family. */
export function checkRmQuote(l: QuoteLineIn, c: QuoteCtx): QuoteCheck {
  const notes: string[] = [];
  const fails: string[] = [];
  const raw = numOf(l.rate);
  if (raw === null || raw <= 0) return { rawRate: null, rate: null, movePct: null, notes, fails: ['Rate could not be read from the reply.'], decision: 'PENDING' };
  let rate = raw;
  const gst = normGst(l.gst);
  if (gst === 'INCLUDED') {
    rate = rate / STEEL_GST_FACTOR;
    notes.push(`GST included in ${raw} – divided by ${STEEL_GST_FACTOR} = ${r2(rate)}`);
  } else if (gst === null) fails.push('GST not stated (extra or included) – confirm with the supplier.');
  const basis = normBasis(l.basis);
  if (basis === 'EX_WORKS') {
    if (c.freightMt === null) fails.push('Ex-works rate and no freight (FREIGHT_MT) in the Costing Master to add.');
    else {
      rate += c.freightMt / 1000;
      notes.push(`Ex-works – freight ${r2(c.freightMt / 1000)}/kg added (FREIGHT_MT ${c.freightMt}/MT)`);
    }
  } else if (basis === null) fails.push('Basis not stated (FOR Dhulagarh or ex-works).');
  rate = r2(rate);
  if (rate < RM_RATE_BAND.min || rate > RM_RATE_BAND.max) fails.push(`Rate ${rate}/kg is outside Rs ${RM_RATE_BAND.min}–${RM_RATE_BAND.max}/kg – typing slip or per-MT figure?`);
  const tc = yes(l.tc);
  if (tc !== true) fails.push(tc === false ? 'No test certificate (TC) offered.' : 'Test certificate (TC) not stated.');
  const qty = numOf(l.minQtyMt);
  // The rate must be for a full-truck quantity (the enquiry's RM_ENQUIRY_MIN_MT); not stated = the quantity asked.
  if (qty === null) notes.push(`Quantity not stated – taken as the ${c.minQtyMt} MT asked`);
  else if (qty < c.minQtyMt) fails.push(`Rate is for ${qty} MT, less than the ${c.minQtyMt} MT asked (small-lot rate).`);
  const validity = numOf(l.validityDays);
  if (validity === null) fails.push('Validity of the offer not stated.');
  else if (validity < RM_MIN_VALIDITY_DAYS) fails.push(`Offer valid only ${validity} day(s) – at least ${RM_MIN_VALIDITY_DAYS} needed.`);
  let movePct: number | null = null;
  if (c.lastFirm === null || c.lastFirm <= 0) fails.push('No earlier firm rate to compare with.');
  else {
    movePct = Math.round(((rate - c.lastFirm) / c.lastFirm) * 1000) / 10;
    if (Math.abs(movePct) > c.maxMovePct) fails.push(`Rate ${rate} moves ${movePct > 0 ? '+' : ''}${movePct} % from the last firm rate ${c.lastFirm} (limit ±${c.maxMovePct} %).`);
  }
  return { rawRate: raw, rate, movePct, notes, fails, decision: fails.length ? 'PENDING' : 'AUTO' };
}

/**
 * "Lower of the two regulars becomes the base": an auto-accepted quote becomes the rate only when no other regular
 * supplier quoted the same size / family lower in the same enquiry.
 */
export function lowerWins(rate: number, others: { supplier: string; rate: number }[]): { wins: boolean; by: { supplier: string; rate: number } | null } {
  const lower = others.filter((o) => o.rate < rate).sort((a, b) => a.rate - b.rate)[0] ?? null;
  return { wins: !lower, by: lower };
}

// ------------------------------------------------------------------ replies overdue

export interface SentMail {
  mailId: number;
  enquiryId: number;
  supplier: string;
  /** yyyy-mm-dd the mail went out. */
  sentOn: string;
  replied: boolean;
}

/** Sent, not replied, older than the wait days on `today` -> days waited. */
export function overdueReplies(mails: SentMail[], today: string, waitDays: number): (SentMail & { days: number })[] {
  const day = 86_400_000;
  return mails
    .filter((m) => !m.replied)
    .map((m) => ({ ...m, days: Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${m.sentOn}T00:00:00Z`)) / day) }))
    .filter((m) => m.days >= waitDays);
}
