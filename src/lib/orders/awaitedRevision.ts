// Revision awaited – fresh PO / MC (Puja 08-12-2026, Laser DTR fencing Badarpur 33 sets): an order's balance is processed
// on the confirmed revision (offer / rate mail) before the client's fresh PO arrives. The order is never duplicated; when
// the fresh PO comes it edits the existing order. Pure (tested).

import { poNoKey, stripPoLabel } from './poNumber';

export type RevisionStatus = 'AWAITED' | 'APPLIED' | 'CANCELLED';

export interface CounterOffer {
  date: string;
  by: string;
  rate: number;
  basis?: string | null;
  decision: 'REJECTED' | 'ACCEPTED' | 'OPEN';
  decidedOn?: string | null;
  note?: string | null;
}

export interface AwaitedRevision {
  id: number;
  orderId: number;
  description: string;
  qty: number;
  unit: string;
  rate: number;
  basis: string;
  counterOffers: CounterOffer[];
  status: RevisionStatus;
  note: string | null;
  freshPoNo: string | null;
  freshPoDate: string | null;
  freshMcNo: string | null;
  appliedRate: number | null;
  appliedByName: string | null;
  appliedAt: string | null;
  createdByName: string | null;
  createdAt: string;
}

export interface FreshPoInput {
  poNo: string;
  poDate: string;
  mcNo?: string | null;
  /** Rate on the fresh PO; blank = the revision rate. */
  rate?: number | null;
  /** Qty on the fresh PO; blank = the revision qty. */
  qty?: number | null;
  /** More PO nos. for the same supply (client split it into several POs): saved as aliases of the order (Tally / mails map here). */
  extraPoNos?: string[] | null;
}

export interface FreshPoPlan {
  /** Same PO no. as the order (an amendment): amendment no. / date are set on the order. */
  samePo: boolean;
  /** Fresh PO no. saved as an alias of the order (another PO no.), so Tally / mails map to this order. */
  aliasKey: string | null;
  poNo: string;
  poDate: string;
  mcNo: string | null;
  qty: number;
  rate: number;
  value: number;
  /** PO line added to the order (as printed on the fresh PO). */
  poLine: { description: string; unit: string; qty: number; unitRate: number; lineValue: number };
  /** Rate on the fresh PO differs from the revision rate (shown; the PO rate is what is booked). */
  rateDiffers: boolean;
  /** Further PO nos. of the same supply (as printed) with their keys – each saved as an alias of the order. */
  extraPos: { poNo: string; key: string }[];
  summary: string;
}

const r2 = (v: number) => Math.round(v * 100) / 100;
const dmy = (ymd: string) => ymd.split('-').reverse().join('-');

export const revisionValue = (qty: number, rate: number) => r2(qty * rate);

/** Validates a fresh PO against the order and its awaited revision; throws a plain message on bad input. */
export function freshPoPlan(orderPoNumber: string, rev: Pick<AwaitedRevision, 'description' | 'qty' | 'unit' | 'rate' | 'status' | 'basis'>, f: FreshPoInput): FreshPoPlan {
  if (rev.status !== 'AWAITED') throw new Error(`This revision is already ${rev.status.toLowerCase()}.`);
  const poNo = stripPoLabel(f.poNo ?? '').trim();
  if (!poNo || poNoKey(poNo).length < 3) throw new Error('Enter the fresh PO no. as printed.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.poDate ?? '') || Number.isNaN(Date.parse(f.poDate))) throw new Error('Enter the fresh PO date.');
  const qty = f.qty != null && Number.isFinite(f.qty) ? f.qty : rev.qty;
  const rate = f.rate != null && Number.isFinite(f.rate) ? f.rate : rev.rate;
  if (!(qty > 0)) throw new Error('Qty must be more than 0.');
  if (!(rate > 0)) throw new Error('Rate must be more than 0.');
  const samePo = poNoKey(poNo) === poNoKey(orderPoNumber);
  const mcNo = f.mcNo?.trim() || null;
  const value = revisionValue(qty, rate);
  const seen = new Set([poNoKey(poNo), poNoKey(orderPoNumber)]);
  const extraPos: { poNo: string; key: string }[] = [];
  for (const x of f.extraPoNos ?? []) {
    const n = stripPoLabel(x).trim();
    const key = poNoKey(n);
    if (key.length < 3 || seen.has(key)) continue;
    seen.add(key);
    extraPos.push({ poNo: n, key });
  }
  const allPo = [poNo, ...extraPos.map((e) => e.poNo)].join(' / ');
  const ref = `${samePo ? 'amended PO' : extraPos.length ? 'fresh POs' : 'fresh PO'} ${allPo} dt ${dmy(f.poDate)}${mcNo ? `, MC ${mcNo}` : ''}`;
  return {
    samePo,
    aliasKey: samePo ? null : poNoKey(poNo),
    poNo,
    poDate: f.poDate,
    mcNo,
    qty,
    rate,
    value,
    poLine: { description: `${rev.description} – ${ref}`.slice(0, 1000), unit: rev.unit, qty, unitRate: rate, lineValue: value },
    rateDiffers: Math.abs(rate - rev.rate) > 0.005,
    extraPos,
    summary: `${qty} ${rev.unit.toLowerCase()} @ Rs ${rate.toLocaleString('en-IN')} = Rs ${value.toLocaleString('en-IN')} on ${ref}${Math.abs(rate - rev.rate) > 0.005 ? ` (revision rate was Rs ${rev.rate.toLocaleString('en-IN')})` : ''}`,
  };
}

/** One line per counter-offer for the order page. */
export function counterOfferText(c: CounterOffer): string {
  const d = c.decision === 'REJECTED' ? 'rejected' : c.decision === 'ACCEPTED' ? 'accepted' : 'open';
  return `${dmy(c.date)} ${c.by}: Rs ${c.rate.toLocaleString('en-IN')}${c.basis ? ` ${c.basis}` : ''} – ${d}${c.decidedOn ? ` ${dmy(c.decidedOn)}` : ''}${c.note ? ` (${c.note})` : ''}`;
}

/**
 * PO nos. typed in one box ("BA26Y-00022, BB26Y-00022 / BD26Y-00031"): split on comma / semicolon / new line / " / " (a slash with spaces – a slash inside a PO no. such as LIL/SBPDCL/… stays),
 * labels dropped, empty and repeated nos. (same key) left out. The first is the order's PO no., the rest are aliases.
 */
export function splitPoNos(text: string | null | undefined): string[] {
  const out: string[] = [];
  const keys = new Set<string>();
  for (const part of (text ?? '').split(/\s*[,;\n]+\s*|\s+\/\s+/)) {
    const n = stripPoLabel(part).trim();
    const k = poNoKey(n);
    if (k.length < 3 || keys.has(k)) continue;
    keys.add(k);
    out.push(n);
  }
  return out;
}
