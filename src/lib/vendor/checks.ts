// Material receipt checks against the PO line (Puja Agarwal, mail 01-12-2026 "Vendor master +
// automatic email / WhatsApp to vendor on length discrepancy at material receipt").
// Pure functions: no I/O. Lengths in mm, weights in kg, rates in Rs/kg. Every tolerance comes in
// through `cfg` (vendor master / vendor_notify_settings / Costing Master), never a constant here.
//
//  1 LENGTH_SHORT      received length below the ordered length (no negative tolerance) -> the size
//                      lot is REJECTED in totality (never individual bars); a short lot the
//                      auto-mapping accepted re-planned within the 2 % scrap rule stays "accepted
//                      with debit" (the lot's own debit note).
//  2 LENGTH_EXCESS     longer than ordered + the vendor's agreed plus tolerance -> accepted with
//                      debit, D20: excess length x kg/m x scrap rate (+ rate difference x kg).
//  3 LENGTH_UNORDERED  the section is on the PO but not this length -> on hold.
//  4 QTY               nos / kg received on the PO line more than the qty tolerance above the order,
//                      or below it once the line's delivery date has come -> on hold.
//  5 SECTION           section / thickness not on the PO -> rejected.
//  6 UNDERWEIGHT       actual kg/m more than the underweight % below the IS (section master) weight.
//  7 NO_MILL_TC        no mill test certificate with the receipt -> on hold.
//  + RATE_DIFF         invoice rate above the PO rate (debit = rate difference x kg; D20 second part).
//  + BUNDLING          sections not segregated / bundled in the vehicle (Satya 01-12-2026 supply
//                      condition 3) -> noted, accepted (no debit; counts against the vendor).
//  + SPACERS           flats not bundled on wooden spacers with sling clearance (condition 4) -> noted.

import { steppedLength } from '@/lib/rm/supplyLength';

export const CHECK_CODES = ['LENGTH_SHORT', 'LENGTH_EXCESS', 'LENGTH_UNORDERED', 'QTY', 'SECTION', 'UNDERWEIGHT', 'NO_MILL_TC', 'RATE_DIFF', 'BUNDLING', 'SPACERS'] as const;
export type CheckCode = (typeof CHECK_CODES)[number];
export const CHECK_LABEL: Record<CheckCode, string> = {
  LENGTH_SHORT: 'Length below ordered',
  LENGTH_EXCESS: 'Excess length (above ordered + agreed tolerance)',
  LENGTH_UNORDERED: 'Length not ordered on this PO',
  QTY: 'Quantity short / excess',
  SECTION: 'Section / thickness different from PO',
  UNDERWEIGHT: 'Underweight (kg/m below IS weight)',
  NO_MILL_TC: 'No mill test certificate',
  RATE_DIFF: 'Invoice rate above PO rate',
  BUNDLING: 'Sections not segregated / bundled',
  SPACERS: 'Flats not on wooden spacers / no sling clearance',
};

export type NoticeDecision = 'REJECTED' | 'ACCEPTED_DEBIT' | 'ON_HOLD';
export const DECISION_TEXT: Record<NoticeDecision, string> = {
  REJECTED: 'Rejected – whole size lot',
  ACCEPTED_DEBIT: 'Accepted with debit',
  ON_HOLD: 'On hold',
};
/** Worst decision first. */
const DECISION_RANK: Record<NoticeDecision, number> = { REJECTED: 3, ON_HOLD: 2, ACCEPTED_DEBIT: 1 };
export const worstDecision = (ds: NoticeDecision[]): NoticeDecision | null => (ds.length ? [...ds].sort((a, b) => DECISION_RANK[b] - DECISION_RANK[a])[0] : null);

export interface PoLineIn {
  id: number;
  sectionKey: string;
  sectionLabel: string;
  /** Ordered length (bar / plate length). */
  lengthMm: number;
  orderedNos: number;
  /** IS / standard kg per m of the line (section master, else the line's own). */
  kgPerM: number | null;
  /** PO rate Rs/kg; null = not known. */
  ratePerKg: number | null;
  /** yyyy-mm-dd; null = no delivery schedule. */
  deliveryDate: string | null;
  /** Already received on this line by earlier receipts. */
  receivedBeforeNos: number;
  receivedBeforeKg: number;
}

export interface LotIn {
  id: number;
  sectionKey: string;
  sectionLabel: string;
  orderedLengthMm: number;
  measuredLengthMm: number;
  nos: number;
  wtKg: number | null;
  /** PO line chosen at entry (null = match on section + ordered length). */
  indentLineId: number | null;
  /** Decision of the auto-mapping (ACCEPTED_REPLANNED = short lot within the 2 % scrap rule). */
  mappingDecision: string | null;
  /** Debit note value of a re-planned short lot (auto-mapping). */
  mappingDebit: number | null;
  /** Typed weighbridge kg (rm_receipt_lots.weighed_kg; the lot kg is the standard kg). undefined = use wtKg (older callers). */
  weighedKg?: number | null;
}

export interface CheckConfig {
  /** Vendor's agreed plus tolerance (upper bound), mm. */
  tolPlusMm: number;
  qtyTolPct: number;
  underweightPct: number;
  /** Costing Master SCRAP_RATE Rs/kg on the receipt date; null = not known (debit without scrap part). */
  scrapRate: number | null;
  /** IS weight per section (section master); preferred over the line's kg/m. */
  stdKgPerM: Record<string, number>;
  /** Supplier length step (exec_settings RM_SUPPLY_STEP_MM): the ordered length rounds UP to it before the + tolerance (0 = off). */
  stepMm?: number;
}

export interface ReceiptIn {
  /** yyyy-mm-dd */
  date: string;
  millTc: boolean;
  /** Rs/kg on the vendor's invoice; null = not entered. */
  invoiceRate: number | null;
  /** Supply conditions checked at unloading: false = failed, null / absent = not checked or n.a. */
  bundlingOk?: boolean | null;
  spacersOk?: boolean | null;
}

export interface CheckItem {
  code: CheckCode;
  lotId: number | null;
  lineId: number | null;
  sectionLabel: string | null;
  orderedLengthMm: number | null;
  receivedLengthMm: number | null;
  orderedQty: number | null;
  receivedQty: number | null;
  orderedKg: number | null;
  receivedKg: number | null;
  /** "−15 mm on 120 nos", "+12 nos (+10.0 %)" … */
  discrepancy: string;
  decision: NoticeDecision;
  debit: number;
  /** Working of the debit (D20). */
  debitWorking: string | null;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const sign = (n: number, d = 0) => `${n > 0 ? '+' : n < 0 ? '−' : '±'}${Math.abs(n).toFixed(d)}`;

/** Weight of a lot: the weighed kg, else measured length x nos x kg/m. */
export function lotKg(lot: Pick<LotIn, 'wtKg' | 'measuredLengthMm' | 'nos'>, kgPerM: number | null): number {
  if (lot.wtKg !== null && lot.wtKg > 0) return lot.wtKg;
  return kgPerM ? r3((lot.measuredLengthMm / 1000) * lot.nos * kgPerM) : 0;
}

/**
 * D20 debit (legacy rule "Supplier length / rate debit"):
 *   (supplier length − order length) x pcs x kg/m x scrap rate + rate difference x kg.
 * The rate difference counts only when the invoice rate is above the PO rate.
 */
export function d20Debit(o: { excessMm: number; nos: number; kgPerM: number; scrapRate: number | null; rateDiff: number; kg: number }): { amount: number; working: string } {
  const excessKg = (Math.max(0, o.excessMm) / 1000) * o.nos * o.kgPerM;
  const lengthPart = o.scrapRate ? excessKg * o.scrapRate : 0;
  const ratePart = o.rateDiff > 0 ? o.rateDiff * o.kg : 0;
  const parts = [
    o.excessMm > 0 ? `${o.excessMm} mm x ${o.nos} nos x ${o.kgPerM} kg/m = ${r3(excessKg)} kg x Rs ${o.scrapRate ?? 0}/kg scrap = Rs ${r2(lengthPart)}` : null,
    ratePart > 0 ? `rate diff Rs ${r2(o.rateDiff)}/kg x ${r3(o.kg)} kg = Rs ${r2(ratePart)}` : null,
  ].filter(Boolean);
  return { amount: r2(lengthPart + ratePart), working: parts.join(' + ') || '–' };
}

/** PO line a lot belongs to: the one chosen at entry, else same section + ordered length. */
export function lineOf(lot: LotIn, lines: PoLineIn[]): PoLineIn | null {
  if (lot.indentLineId) return lines.find((l) => l.id === lot.indentLineId) ?? null;
  return lines.find((l) => l.sectionKey === lot.sectionKey && l.lengthMm === lot.orderedLengthMm) ?? null;
}

/**
 * Run the 7 checks of one receipt against its PO lines. Returns the failed checks only (empty =
 * receipt OK, no notification).
 */
export function runReceiptChecks(receipt: ReceiptIn, lots: LotIn[], lines: PoLineIn[], cfg: CheckConfig): CheckItem[] {
  const out: CheckItem[] = [];
  const base = (lot: LotIn | null, line: PoLineIn | null) => ({
    lotId: lot?.id ?? null,
    lineId: line?.id ?? null,
    sectionLabel: lot?.sectionLabel ?? line?.sectionLabel ?? null,
    orderedLengthMm: line?.lengthMm ?? lot?.orderedLengthMm ?? null,
    receivedLengthMm: lot?.measuredLengthMm ?? null,
    orderedQty: line ? line.orderedNos : null,
    receivedQty: lot ? lot.nos : null,
    orderedKg: null as number | null,
    receivedKg: null as number | null,
    debitWorking: null as string | null,
  });
  const thisReceipt = new Map<number, { nos: number; kg: number }>();

  for (const lot of lots) {
    const line = lineOf(lot, lines);
    const kgm = cfg.stdKgPerM[lot.sectionKey] ?? line?.kgPerM ?? null;
    const kg = lotKg(lot, kgm);
    // 5 section / thickness not on the PO (or the chosen line is another section).
    const sectionOnPo = lines.some((l) => l.sectionKey === lot.sectionKey);
    if ((line && line.sectionKey !== lot.sectionKey) || (!line && !sectionOnPo && lines.length)) {
      out.push({ ...base(lot, line), code: 'SECTION', receivedKg: kg, discrepancy: `received ${lot.sectionLabel}${line ? `, PO line is ${line.sectionLabel}` : ' – section not on the PO'}`, decision: 'REJECTED', debit: 0 });
      continue;
    }
    // 3 length not on this PO.
    if (!line) {
      if (lines.length) out.push({ ...base(lot, null), code: 'LENGTH_UNORDERED', receivedKg: kg, discrepancy: `${lot.measuredLengthMm} mm x ${lot.nos} nos – length ${lot.orderedLengthMm} mm not ordered on this PO`, decision: 'ON_HOLD', debit: 0 });
      continue;
    }
    const diff = lot.measuredLengthMm - line.lengthMm;
    const rejected = diff < 0 && lot.mappingDecision !== 'ACCEPTED_REPLANNED';
    // A rejected size lot is not received against the order (it goes back).
    if (!rejected) {
      const t = thisReceipt.get(line.id) ?? { nos: 0, kg: 0 };
      thisReceipt.set(line.id, { nos: t.nos + lot.nos, kg: t.kg + kg });
    }
    // 1 below ordered: whole size lot rejected (re-planned short lot within 2 % scrap stays accepted with its debit).
    if (diff < 0) {
      const replanned = lot.mappingDecision === 'ACCEPTED_REPLANNED';
      out.push({
        ...base(lot, line),
        code: 'LENGTH_SHORT',
        receivedKg: kg,
        discrepancy: `${sign(diff)} mm on ${lot.nos} nos (received ${lot.measuredLengthMm} mm, ordered ${line.lengthMm} mm)`,
        decision: replanned ? 'ACCEPTED_DEBIT' : 'REJECTED',
        debit: replanned ? r2(lot.mappingDebit ?? 0) : 0,
        debitWorking: replanned ? 'short lot re-planned within the scrap limit: debit note for the short length' : null,
      });
    }
    // 2 above ordered + agreed tolerance: accepted with D20 debit.
    // Puja 06-12-2026: the ordered length rounds UP to the supplier step first (5496 -> 5500; 5510 = OK).
    const allowedOver = steppedLength(line.lengthMm, cfg.stepMm ?? 0) - line.lengthMm + cfg.tolPlusMm;
    if (diff > allowedOver) {
      const rateDiff = receipt.invoiceRate !== null && line.ratePerKg !== null ? receipt.invoiceRate - line.ratePerKg : 0;
      const d = d20Debit({ excessMm: diff, nos: lot.nos, kgPerM: kgm ?? 0, scrapRate: cfg.scrapRate, rateDiff, kg });
      out.push({
        ...base(lot, line),
        code: 'LENGTH_EXCESS',
        receivedKg: kg,
        discrepancy: `${sign(diff)} mm on ${lot.nos} nos (agreed tolerance +${cfg.tolPlusMm} mm${allowedOver > cfg.tolPlusMm ? ` over the ${cfg.stepMm} mm step` : ''}), excess ${r3((diff / 1000) * lot.nos * (kgm ?? 0))} kg`,
        decision: 'ACCEPTED_DEBIT',
        debit: d.amount,
        debitWorking: d.working,
      });
    } else if (!rejected && receipt.invoiceRate !== null && line.ratePerKg !== null && receipt.invoiceRate > line.ratePerKg) {
      const d = d20Debit({ excessMm: 0, nos: lot.nos, kgPerM: kgm ?? 0, scrapRate: cfg.scrapRate, rateDiff: receipt.invoiceRate - line.ratePerKg, kg });
      out.push({ ...base(lot, line), code: 'RATE_DIFF', receivedKg: kg, discrepancy: `invoice Rs ${receipt.invoiceRate}/kg vs PO Rs ${line.ratePerKg}/kg`, decision: 'ACCEPTED_DEBIT', debit: d.amount, debitWorking: d.working });
    }
    // 6 underweight (needs a weighed lot).
    const weighed = lot.weighedKg !== undefined ? lot.weighedKg : lot.wtKg;
    if (kgm && weighed !== null && weighed > 0) {
      const actual = weighed / ((lot.measuredLengthMm / 1000) * lot.nos);
      const pct = ((actual - kgm) / kgm) * 100;
      if (pct < -cfg.underweightPct) {
        out.push({
          ...base(lot, line),
          code: 'UNDERWEIGHT',
          receivedKg: weighed,
          orderedKg: r3((lot.measuredLengthMm / 1000) * lot.nos * kgm),
          discrepancy: `${r3(actual)} kg/m vs IS ${kgm} kg/m (${sign(pct, 1)} %, limit −${cfg.underweightPct} %)`,
          decision: 'ON_HOLD',
          debit: 0,
        });
      }
    }
  }

  // 4 quantity per PO line (nos and kg), cumulative with earlier receipts.
  for (const [lineId, now] of thisReceipt) {
    const line = lines.find((l) => l.id === lineId)!;
    const kgm = cfg.stdKgPerM[line.sectionKey] ?? line.kgPerM;
    const orderedKg = kgm ? r3((line.lengthMm / 1000) * line.orderedNos * kgm) : null;
    const nos = line.receivedBeforeNos + now.nos;
    const kg = r3(line.receivedBeforeKg + now.kg);
    const due = !line.deliveryDate || receipt.date >= line.deliveryDate;
    const pctN = line.orderedNos > 0 ? ((nos - line.orderedNos) / line.orderedNos) * 100 : 0;
    // kg band: ordered length (lower) to ordered length + the agreed plus tolerance (upper).
    const maxKg = kgm ? r3(((steppedLength(line.lengthMm, cfg.stepMm ?? 0) + cfg.tolPlusMm) / 1000) * line.orderedNos * kgm) : null;
    const pctK = orderedKg && maxKg ? (kg > maxKg ? ((kg - maxKg) / maxKg) * 100 : kg < orderedKg ? ((kg - orderedKg) / orderedKg) * 100 : 0) : 0;
    // A kg difference already explained by excess length / underweight on the line is not counted twice.
    const kgExplained = out.some((i) => i.lineId === lineId && (i.code === 'LENGTH_EXCESS' || i.code === 'UNDERWEIGHT'));
    const kgOk = (p: number) => kgExplained || orderedKg === null || kg <= 0 || Math.abs(p) <= cfg.qtyTolPct;
    const excess = pctN > cfg.qtyTolPct || (!kgOk(pctK) && pctK > 0);
    // Short only once the line is due (a delivery schedule); without a schedule the receipt is taken as the delivery.
    const short = due && (pctN < -cfg.qtyTolPct || (!kgOk(pctK) && pctK < 0));
    if (!excess && !short) continue;
    out.push({
      lotId: null,
      lineId,
      code: 'QTY',
      sectionLabel: line.sectionLabel,
      orderedLengthMm: line.lengthMm,
      receivedLengthMm: null,
      orderedQty: line.orderedNos,
      receivedQty: nos,
      orderedKg,
      receivedKg: kg,
      discrepancy: `${excess ? 'excess' : 'short'}: ${sign(nos - line.orderedNos)} nos (${sign(pctN, 1)} %)${orderedKg ? `, ${sign(r3(kg - orderedKg), 3)} kg (${sign(pctK, 1)} %)` : ''} – limit ±${cfg.qtyTolPct} %`,
      decision: 'ON_HOLD',
      debit: 0,
      debitWorking: null,
    });
  }

  // 7 mill TC.
  if (!receipt.millTc) {
    out.push({ lotId: null, lineId: null, code: 'NO_MILL_TC', sectionLabel: null, orderedLengthMm: null, receivedLengthMm: null, orderedQty: null, receivedQty: null, orderedKg: null, receivedKg: null, discrepancy: 'mill test certificate not received with the material', decision: 'ON_HOLD', debit: 0, debitWorking: null });
  }
  // Supply conditions (Satya 01-12-2026): a failure is recorded and notified; the material is accepted.
  const noted = (code: CheckCode, discrepancy: string): CheckItem => ({ lotId: null, lineId: null, code, sectionLabel: null, orderedLengthMm: null, receivedLengthMm: null, orderedQty: null, receivedQty: null, orderedKg: null, receivedKg: null, discrepancy, decision: 'ACCEPTED_DEBIT', debit: 0, debitWorking: null });
  if (receipt.bundlingOk === false) out.push(noted('BUNDLING', 'sections loaded together were not segregated and bundled section-wise – extra unloading, checking and counting time'));
  if (receipt.spacersOk === false) out.push(noted('SPACERS', 'flat sections not bundled on wooden supports / spacers with clearance for the Hydra lifting belt'));
  return out;
}

// ---------------------------------------------------------------- follow-up

/**
 * Reminder due (hourly n8n call): an unacknowledged, open notice gets a reminder every `hours`
 * after the notice (or the last reminder); the first reminder also flags it to the GM.
 */
export function reminderDue(n: { status: string; ackAt: Date | null; createdAt: Date; lastReminderAt: Date | null; reminders: number }, now: Date, hours: number): { due: boolean; reminderNo: number; flag: boolean } {
  if (n.status !== 'OPEN' || n.ackAt) return { due: false, reminderNo: n.reminders, flag: false };
  const from = n.lastReminderAt ?? n.createdAt;
  const due = now.getTime() - from.getTime() >= hours * 3600_000;
  return { due, reminderNo: due ? n.reminders + 1 : n.reminders, flag: due && n.reminders === 0 };
}

// ---------------------------------------------------------------- performance score

export interface ScoreWeights {
  discrepancyPct: number;
  rejectedLotPct: number;
  delayDays: number;
  delayCapDays: number;
  responseHours: number;
  responseCapHours: number;
}

export interface VendorStats {
  receipts: number;
  receiptsWithDiscrepancy: number;
  lots: number;
  lotsRejected: number;
  /** Average days late vs the delivery date (early = 0); null = no schedule. */
  avgDelayDays: number | null;
  debitValue: number;
  /** Average hours from notice to acknowledgement; null = none acknowledged yet. */
  avgResponseHours: number | null;
}

/** 0–100 (higher is better); null when the vendor has no receipt yet. */
export function vendorScore(s: VendorStats, w: ScoreWeights): number | null {
  if (!s.receipts) return null;
  const discPct = (s.receiptsWithDiscrepancy / s.receipts) * 100;
  const rejPct = s.lots ? (s.lotsRejected / s.lots) * 100 : 0;
  const delay = Math.min(1, Math.max(0, s.avgDelayDays ?? 0) / (w.delayCapDays || 1));
  const resp = Math.min(1, Math.max(0, s.avgResponseHours ?? 0) / (w.responseCapHours || 1));
  const score = 100 - discPct * w.discrepancyPct - rejPct * w.rejectedLotPct - delay * w.delayDays - resp * w.responseHours;
  return Math.round(Math.max(0, Math.min(100, score)));
}
