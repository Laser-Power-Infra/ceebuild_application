/**
 * Asset register and capex (spec 7D, agreed 01-12-2026). Pure rules; thresholds come from admin_settings
 * (ASSET_REPAIR_REPLACE_PCT, ASSET_BREAKDOWN_HOURS_FLAG, ASSET_VERIFY_INTERVAL_DAYS, ASSET_VALUE_THRESHOLD_RS).
 */

export const ASSET_CATEGORIES = ['PLANT', 'LAB_INSTRUMENT', 'TOOL', 'VEHICLE', 'DG', 'COMPRESSOR', 'CRANE', 'WEIGHING_SCALE', 'IT', 'BUILDING', 'OTHER'] as const;
export const ASSET_COST_KINDS = ['PM', 'REPAIR', 'SPARES', 'OTHER'] as const;
export const DISPOSAL_METHODS = ['SALE', 'SCRAP', 'TRANSFER', 'WRITE_OFF'] as const;

export interface AssetRuleSettings {
  repairReplacePct: number | null;
  breakdownHoursFlag: number | null;
  verifyIntervalDays: number;
  valueThresholdRs: number | null;
}

/** Repair-or-replace flag: 12-month maintenance cost over X % of the asset cost, or breakdown hours over Y. */
export function repairOrReplace(
  a: { costRs: number | null; maint12mRs: number; breakdownHours12m: number },
  s: Pick<AssetRuleSettings, 'repairReplacePct' | 'breakdownHoursFlag'>,
): { flag: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (s.repairReplacePct !== null && a.costRs && a.costRs > 0) {
    const pct = (a.maint12mRs / a.costRs) * 100;
    if (pct > s.repairReplacePct) reasons.push(`Maintenance ${pct.toFixed(0)} % of cost in 12 months (limit ${s.repairReplacePct} %)`);
  }
  if (s.breakdownHoursFlag !== null && a.breakdownHours12m > s.breakdownHoursFlag)
    reasons.push(`Breakdown ${a.breakdownHours12m.toFixed(0)} h in 12 months (limit ${s.breakdownHoursFlag} h)`);
  return { flag: reasons.length > 0, reasons };
}

/** Maintenance cost per MT of output (null when no output recorded). */
export function costPerMt(maintRs: number, outputKg: number): number | null {
  return outputKg > 0 ? Math.round((maintRs / (outputKg / 1000)) * 100) / 100 : null;
}

/** Utilisation % = working hours / available hours (available = days × shifts × hours per shift). */
export function utilisationPct(workHours: number, days: number, shiftsPerDay: number, hoursPerShift: number): number | null {
  const avail = days * shiftsPerDay * hoursPerShift;
  return avail > 0 ? Math.round((workHours / avail) * 1000) / 10 : null;
}

/** Physical verification: due when never verified or the last one is older than the interval. */
export function verificationDue(lastVerified: string | null, today: string, intervalDays: number): { due: boolean; nextDue: string | null } {
  if (!lastVerified) return { due: true, nextDue: null };
  const next = new Date(new Date(`${lastVerified}T00:00:00Z`).getTime() + intervalDays * 86_400_000).toISOString().slice(0, 10);
  return { due: next <= today, nextDue: next };
}

/** Only tools / small items need the value threshold; plant, vehicles etc. always go in. */
export function belongsInRegister(category: string, costRs: number | null, thresholdRs: number | null): boolean {
  if (category !== 'TOOL' && category !== 'IT') return true;
  if (thresholdRs === null) return true; // threshold pending from Puja: register everything
  return (costRs ?? 0) >= thresholdRs;
}

/** Breakdown hours from intervals (open breakdown counts to `nowMs`). */
export function breakdownHours(rows: { fromAt: Date; toAt: Date | null }[], sinceMs: number, nowMs: number): number {
  let ms = 0;
  for (const r of rows) {
    const a = Math.max(r.fromAt.getTime(), sinceMs);
    const b = (r.toAt ?? new Date(nowMs)).getTime();
    if (b > a) ms += b - a;
  }
  return Math.round((ms / 3_600_000) * 10) / 10;
}

// ---------- capex
/** Indian financial year of a date: 2026-12-02 -> "2026-27". */
export function fyOf(d: string): string {
  const [y, m] = d.split('-').map(Number);
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

export type Decision = 'APPROVED' | 'REJECTED' | null;
/** Proposal status from the two approvals (Puja + Deepakji): any reject = REJECTED, both approve = APPROVED. */
export function capexStatus(d1: Decision, d2: Decision): 'PENDING' | 'APPROVED' | 'REJECTED' {
  if (d1 === 'REJECTED' || d2 === 'REJECTED') return 'REJECTED';
  if (d1 === 'APPROVED' && d2 === 'APPROVED') return 'APPROVED';
  return 'PENDING';
}

/** Payback in months = amount / (annual benefit / 12). */
export function paybackMonths(amountRs: number, annualBenefitRs: number | null): number | null {
  if (!annualBenefitRs || annualBenefitRs <= 0) return null;
  return Math.round((amountRs / (annualBenefitRs / 12)) * 10) / 10;
}

/** Capex budget check for one FY: committed = approved + commissioned proposals. */
export function capexBudgetCheck(budgetRs: number | null, committedRs: number, proposalRs: number) {
  const after = committedRs + proposalRs;
  if (budgetRs === null) return { budgetRs, committedRs, after, balanceRs: null, over: false, text: 'No capex budget set for this year' };
  const balance = budgetRs - after;
  return { budgetRs, committedRs, after, balanceRs: balance, over: balance < 0, text: balance < 0 ? `Over budget by Rs ${Math.round(-balance).toLocaleString('en-IN')}` : 'Within budget' };
}

// ---------- vendor approval ("no PO without approval")
export interface VendorApprovalInput {
  status: string | null;
  validTill: string | null;
  vendorStatus?: string | null;
  gstNo?: string | null;
  panNo?: string | null;
  docs: { docType: string; validTo: string | null }[];
}
/** Missing / expired statutory documents (GST / PAN also satisfied by the vendor master fields). */
export function missingVendorDocs(v: VendorApprovalInput, required: string[], today: string): string[] {
  const out: string[] = [];
  for (const r of required.map((x) => x.trim().toUpperCase()).filter(Boolean)) {
    if (r === 'GST' && v.gstNo) continue;
    if (r === 'PAN' && v.panNo) continue;
    const docs = v.docs.filter((d) => d.docType.toUpperCase() === r);
    if (!docs.length) out.push(`${r} missing`);
    else if (!docs.some((d) => !d.validTo || d.validTo >= today)) out.push(`${r} expired`);
  }
  return out;
}
/** Can a PO be placed on this vendor? Approved, not expired, not on hold, and documents complete. */
export function vendorPoAllowed(v: VendorApprovalInput, required: string[], today: string): { ok: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (v.status !== 'APPROVED') reasons.push(v.status ? `Vendor approval ${v.status.toLowerCase()}` : 'Vendor not approved');
  else if (v.validTill && v.validTill < today) reasons.push(`Vendor approval expired on ${v.validTill}`);
  if (v.vendorStatus === 'ON_HOLD') reasons.push('Vendor on hold');
  reasons.push(...missingVendorDocs(v, required, today));
  return { ok: reasons.length === 0, reasons };
}
