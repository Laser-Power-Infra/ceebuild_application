// Purchase PO made in our app (Puja 25-12-2026): the proper PO with detailed instructions is made here and mailed to
// the supplier from Puja's Laser mailbox; Purchase makes the same PO in Tally with the SAME PO no. and the app links the
// two. Rate: a firm rate <= PO_RATE_MAX_AGE_DAYS old, else the steel rate enquiry; above the master band = approval
// via Arpan. Supplier follow-up steps and the supplier score are decided here. Pure: no I/O.

export const PO_FOLLOWUP_STEPS = ['ACK_REMIND', 'PRE_DISPATCH', 'LATE_DAILY', 'CALL_PURCHASE', 'ESCALATE'] as const;
export type PoFollowupStep = (typeof PO_FOLLOWUP_STEPS)[number];

export interface PoTimeline {
  /** yyyy-mm-dd (IST) */
  today: string;
  hourIst: number;
  sentOn: string | null;
  ackOn: string | null;
  promisedOn: string | null;
  fullyReceived: boolean;
  /** Steps already done: "STEP" for one-off steps, "STEP:yyyy-mm-dd" for daily ones. */
  done: Set<string>;
}

export interface FollowupCfg {
  ackDays: number;
  preDispatchDays: number;
  lateCallDays: number;
  lateEscalateDays: number;
  sendHour: number;
}

const dayMs = 86_400_000;
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / dayMs);

/** Steps due now for one PO (never repeats a done step; daily ones once per day). */
export function dueFollowups(t: PoTimeline, c: FollowupCfg): PoFollowupStep[] {
  if (!t.sentOn || t.fullyReceived) return [];
  if (t.hourIst < c.sendHour) return [];
  const out: PoFollowupStep[] = [];
  if (!t.ackOn && daysBetween(t.sentOn, t.today) >= c.ackDays && !t.done.has('ACK_REMIND')) out.push('ACK_REMIND');
  if (t.promisedOn) {
    const toGo = daysBetween(t.today, t.promisedOn);
    if (toGo <= c.preDispatchDays && toGo >= 0 && !t.done.has('PRE_DISPATCH')) out.push('PRE_DISPATCH');
    const late = -toGo;
    if (late >= 1 && !t.done.has(`LATE_DAILY:${t.today}`)) out.push('LATE_DAILY');
    if (late >= c.lateCallDays && !t.done.has('CALL_PURCHASE')) out.push('CALL_PURCHASE');
    if (late >= c.lateEscalateDays && !t.done.has('ESCALATE')) out.push('ESCALATE');
  }
  return out;
}

export interface ScoreFacts {
  pos: number;
  late: number;
  lotsReceived: number;
  lotsRejected: number;
  /** Absolute % difference received vs ordered kg, averaged over POs with receipts. */
  qtyDevPct: number;
}

/** Supplier score 0–100: on-time 40, quality 40, qty accuracy 20. No history = neutral 70. */
export function supplierScore(f: ScoreFacts): number {
  if (!f.pos && !f.lotsReceived) return 70;
  const onTime = f.pos ? 1 - f.late / f.pos : 1;
  const quality = f.lotsReceived ? 1 - f.lotsRejected / f.lotsReceived : 1;
  const qty = Math.max(0, 1 - f.qtyDevPct / 20);
  return Math.round(40 * onTime + 40 * quality + 20 * qty);
}

export interface RateCandidate {
  supplier: string;
  rate: number;
  /** yyyy-mm-dd */
  on: string;
  score: number;
}

/** Cheapest firm rate within the age limit from a supplier with an acceptable score (blocked ones never). */
export function pickSupplier(cands: RateCandidate[], o: { today: string; maxAgeDays: number; minScore: number; blocked: (n: string) => boolean; preferred?: string | null }): RateCandidate | null {
  const ok = cands.filter((c) => !o.blocked(c.supplier) && daysBetween(c.on, o.today) <= o.maxAgeDays && c.score >= o.minScore);
  if (!ok.length) return null;
  ok.sort((a, b) => a.rate - b.rate || b.score - a.score);
  // The routing supplier (Aanchal for quoted sections) wins a tie on rate.
  const best = ok[0];
  const pref = o.preferred ? ok.find((c) => c.rate === best.rate && c.supplier.toLowerCase().startsWith(o.preferred!.toLowerCase())) : null;
  return pref ?? best;
}

/** Rate above the master band needs Puja's approval (via Arpan). */
export const needsRateApproval = (rate: number, master: number | null, bandPct: number) => master !== null && master > 0 && rate > master * (1 + bandPct / 100) + 1e-9;

/** Our PO no.: CB-PO/<FY>/<seq 4>. FY = yy-yy+1 (April start). */
export function appPoNo(seq: number, onYmd: string): string {
  const y = Number(onYmd.slice(2, 4));
  const m = Number(onYmd.slice(5, 7));
  const fy = m >= 4 ? `${y}-${y + 1}` : `${y - 1}-${y}`;
  return `CB-PO/${fy}/${String(seq).padStart(4, '0')}`;
}

/** Same PO ref in Tally (case, spaces and symbols ignored). */
export const poRefKey = (s: string | null | undefined) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Fixed PO instructions printed on every app PO (plus the 4 supply conditions and the makes per line). */
export function poInstructions(o: { toleranceText: string; deliveryPlace: string; paymentTerms: string; otherTerms: string }): string[] {
  return [
    `Supply length: ${o.toleranceText}`,
    'No negative tolerance is accepted on any size or length. Standard bar length 6 m; maximum bar 7 m except full-length members over 7 m (single piece, no joint).',
    'Test certificate: a valid mill TC as per IS 2062 (or the item specification) must come with every lot; material without TC is not accepted.',
    'Quote our PO no. on the invoice, the delivery challan and the e-way bill. Invoice quantity must match the weighbridge (kanta) weight at our gate.',
    `Delivery: ${o.deliveryPlace}. Please acknowledge this PO within 1 day with your dispatch date.`,
    `Payment: ${o.paymentTerms}`,
    ...(o.otherTerms.trim() ? [o.otherTerms.trim()] : []),
  ];
}

/** A PO text must never carry our client / party / site names (rule: supplier copies). */
export function leaksClient(text: string, names: string[]): string | null {
  const t = text.toUpperCase();
  for (const n of names) {
    const k = n.trim().toUpperCase();
    if (k.length >= 4 && t.includes(k)) return n;
  }
  return null;
}
