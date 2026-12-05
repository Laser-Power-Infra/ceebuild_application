// Contractor master, rate chart and last bills – the consolidated load file Puja sent to Minmoy on 05-12-2026
// ("Ceebuild app - contractor master, rate chart and last bills (data to load)"). Pure planning of the load:
// scripts/contractor_load.ts reads the file, matches parties and writes (dry run first, with a reconciliation report).
//
// Rules from the mail / file:
//  - contractor_rate rows with load_status = HOLD (RT-008, RT-015) are NOT loaded until confirmed (OI-01).
//  - needs_confirmation = true loads, but carries a visible "TO CONFIRM" mark.
//  - No Maa Bhagabati rate is picked automatically from the mark name (OI-03): only the plain-fabrication per-kg
//    rate is the contractor's general labour rate (basis KG); item-specific rates load as KG_ITEM / PCS_ITEM, which
//    the finance labour cost never sums or applies by itself (it uses KG / PIECE / HOLE / CUT / RM_WELD only).
//  - Bank account numbers are never in the file: entered through the vendor master maker-checker step.
//  - Bills are reference history (reconciliation against Tally job-work), not new payables.

import { checkGstin } from '@/lib/admin/gstin';

export interface CfContractor {
  contractor_id: string;
  contractor_code: string;
  legal_name: string;
  name_aliases?: string[];
  work_type: string;
  work_description?: string | null;
  proprietor?: string | null;
  contact_person?: string | null;
  whatsapp_no?: string | null;
  invoice_phone?: string | null;
  pan?: string | null;
  gstin?: string | null;
  state?: string | null;
  registered_address?: string | null;
  bank_name?: string | null;
  bank_branch?: string | null;
  bank_ifsc?: string | null;
  bank_account_no?: string | null;
  bill_cycle?: string | null;
  payment_terms_as_stated?: string | null;
  credit_days?: number | null;
  invoice_series?: string | null;
  service_sac?: string | null;
  gst_rate_pct?: number | null;
  compliance_docs_status?: string | null;
  compliance_docs_note?: string | null;
}
export interface CfWorker { worker_id: string; contractor_id: string; name: string; role?: string | null; phone?: string | null }
export interface CfRate {
  rate_id: string;
  contractor_id: string;
  rate_group: string;
  process_description: string;
  source_description?: string | null;
  uom: string;
  rate_inr: number;
  invoice_line_label?: string | null;
  rate_status?: string | null;
  load_status: string;
  needs_confirmation?: boolean;
  effective_from?: string | null;
  remarks?: string | null;
}
export interface CfRule { rule_id: string; contractor_id: string; rule: string; detail?: string | null }
export interface CfBill {
  bill_id: string;
  contractor_id: string;
  invoice_no: string;
  invoice_date: string;
  period_from?: string | null;
  period_to?: string | null;
  taxable_value?: number | null;
  total_amount: number;
  note?: string | null;
}
export interface CfBillLine { line_id: string; bill_id: string; description: string; uom?: string | null; qty_printed?: number | null; rate?: number | null; amount_printed?: number | null; rate_id?: string | null }
export interface ContractorFile {
  meta?: { title?: string; prepared?: string };
  tables: {
    contractor: CfContractor[];
    contractor_worker: CfWorker[];
    contractor_rate: CfRate[];
    contractor_billing_rule: CfRule[];
    contractor_bill: CfBill[];
    contractor_bill_line: CfBillLine[];
  };
  open_items?: { item_id: string; severity?: string; issue: string; action?: string; blocks_load?: boolean }[];
}

/** Vendor type per work type: fabrication labour feeds the finance labour cost; loading / unloading does not. */
export const VENDOR_TYPE_OF_WORK: Record<string, string> = { PRODUCTION: 'FAB_CONTRACTOR', LOADING_UNLOADING: 'LOADING_CONTRACTOR' };
/** Rate groups that are the contractor's general per-kg labour rate (the rest are item rates, never auto-applied). */
export const GENERAL_RATE_GROUPS = new Set(['PLAIN_FAB']);
export const TO_CONFIRM = 'TO CONFIRM';

export interface PlannedParty {
  contractorId: string;
  code: string;
  name: string;
  /** Names to match an existing party / store as aliases (legal name first). */
  names: string[];
  vendorType: string;
  fields: { gstNo: string | null; panNo: string | null; address: string | null; state: string | null; contactPerson: string | null; whatsapp: string | null; mobile: string | null; billCycle: string | null; paymentTerms: string | null };
  remarks: string;
}
export interface PlannedRate {
  rateId: string;
  contractorId: string;
  load: boolean;
  why: string;
  item: string;
  rate: number;
  unit: string;
  rateBasis: string;
  process: string | null;
  toConfirm: boolean;
  remarks: string;
}
export interface PlannedBill { billId: string; contractorId: string; billNo: string; billDate: string; wageMonth: string; amount: number; remarks: string }
export interface LoadPlan {
  parties: PlannedParty[];
  workers: { contractorId: string; name: string; processes: string[]; remarks: string | null }[];
  rates: PlannedRate[];
  bills: PlannedBill[];
  issues: string[];
}

const clean = (v: unknown) => {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim();
  return s || null;
};

function basisOf(r: CfRate): { unit: string; basis: string } {
  const u = r.uom.toUpperCase();
  if (u === 'MT') return { unit: 'Rs/MT', basis: 'MT' };
  if (u === 'KG') return { unit: 'Rs/kg', basis: GENERAL_RATE_GROUPS.has(r.rate_group) ? 'KG' : 'KG_ITEM' };
  if (u === 'PCS' || u === 'NOS' || u === 'PC') return { unit: 'Rs/pc', basis: 'PCS_ITEM' };
  return { unit: `Rs/${r.uom}`, basis: `${u}_ITEM` };
}

/** First day of the month of a YYYY-MM-DD date. */
const monthOf = (d: string) => `${d.slice(0, 7)}-01`;

/**
 * The load plan from the file. `effectiveFrom` = date the rates are in force from (the chart has none, OI-09);
 * default = the earliest bill period of that contractor in the file (the rates were billed then), else the date given.
 */
export function planContractorLoad(file: ContractorFile, opts: { effectiveFrom?: string | null } = {}): LoadPlan & { effectiveFrom: Record<string, string | null> } {
  const t = file.tables;
  const issues: string[] = [];
  const ids = new Set(t.contractor.map((c) => c.contractor_id));
  const eff: Record<string, string | null> = {};
  for (const c of t.contractor) {
    const periods = t.contractor_bill.filter((b) => b.contractor_id === c.contractor_id).map((b) => b.period_from || b.invoice_date).filter(Boolean).sort();
    eff[c.contractor_id] = opts.effectiveFrom || (periods[0] ?? null);
    if (!eff[c.contractor_id]) issues.push(`${c.contractor_code}: no effective-from date (chart has none and no bill) – pass --effective-from.`);
  }

  const parties: PlannedParty[] = t.contractor.map((c) => {
    const vendorType = VENDOR_TYPE_OF_WORK[c.work_type] ?? 'JOB_WORKER';
    if (!VENDOR_TYPE_OF_WORK[c.work_type]) issues.push(`${c.contractor_code}: work type ${c.work_type} unknown – loaded as JOB_WORKER.`);
    const g = c.gstin ? checkGstin(c.gstin) : null;
    if (g && g.problems.length) issues.push(`${c.contractor_code}: GSTIN ${c.gstin} – ${g.problems.join('; ')}`);
    if (c.bank_account_no) issues.push(`${c.contractor_code}: bank account no. present in the file – NOT loaded (maker-checker step only).`);
    const rules = t.contractor_billing_rule.filter((r) => r.contractor_id === c.contractor_id).map((r) => `${r.rule_id} ${r.rule}${r.detail ? `: ${r.detail}` : ''}`);
    const bank = [c.bank_name, c.bank_branch, c.bank_ifsc ? `IFSC ${c.bank_ifsc}` : null].filter(Boolean).join(', ');
    const remarks = [
      `Contractor ${c.contractor_code} (${c.work_type}): ${c.work_description ?? ''}`.trim(),
      c.proprietor ? `Proprietor: ${c.proprietor}` : null,
      c.invoice_phone ? `Invoice phone: ${c.invoice_phone}` : null,
      c.service_sac || c.gst_rate_pct ? `GST ${c.gst_rate_pct ?? '–'}%${c.service_sac ? `, SAC ${c.service_sac}` : ''}` : null,
      c.invoice_series ? `Invoice series: ${c.invoice_series}` : null,
      bank ? `Bank: ${bank} (account no. via maker-checker)` : null,
      c.compliance_docs_status ? `Compliance docs: ${c.compliance_docs_status}${c.compliance_docs_note ? ` – ${c.compliance_docs_note}` : ''}` : null,
      rules.length ? `Billing rules: ${rules.join(' | ')}` : null,
      `Loaded from the contractor master file of ${file.meta?.prepared ?? '05-12-2026'}.`,
    ]
      .filter(Boolean)
      .join('\n');
    return {
      contractorId: c.contractor_id,
      code: c.contractor_code,
      name: c.legal_name.trim(),
      names: [c.legal_name, ...(c.name_aliases ?? [])].map((n) => n.trim()).filter(Boolean),
      vendorType,
      fields: {
        gstNo: g?.gstin || clean(c.gstin),
        panNo: clean(c.pan),
        address: clean(c.registered_address),
        state: clean(c.state),
        contactPerson: clean(c.contact_person ?? c.proprietor),
        whatsapp: clean(c.whatsapp_no),
        mobile: clean(c.invoice_phone ?? c.whatsapp_no),
        billCycle: clean(c.bill_cycle),
        paymentTerms: clean([c.payment_terms_as_stated, c.credit_days ? `${c.credit_days} days` : null].filter(Boolean).join(', ')),
      },
      remarks,
    };
  });

  const workers = t.contractor_worker
    .filter((w) => {
      if (!ids.has(w.contractor_id)) issues.push(`Worker ${w.worker_id}: contractor ${w.contractor_id} not in the file – skipped.`);
      return ids.has(w.contractor_id) && !!clean(w.name);
    })
    .map((w) => ({ contractorId: w.contractor_id, name: clean(w.name)!, processes: w.role ? [w.role.toUpperCase()] : [], remarks: [w.role ? `Role: ${w.role}` : null, w.phone ? `Phone: ${w.phone}` : null, `File ${w.worker_id}`].filter(Boolean).join(' · ') || null }));

  const rates: PlannedRate[] = t.contractor_rate.map((r) => {
    const { unit, basis } = basisOf(r);
    const hold = r.load_status.toUpperCase() !== 'LOAD';
    const toConfirm = !!r.needs_confirmation;
    if (!ids.has(r.contractor_id)) issues.push(`Rate ${r.rate_id}: contractor ${r.contractor_id} not in the file.`);
    if (!(Number(r.rate_inr) > 0)) issues.push(`Rate ${r.rate_id}: rate ${r.rate_inr} not positive.`);
    const why = hold ? `${r.load_status} – waits for confirmation (open items)` : basis === 'KG' ? 'General per-kg labour rate' : basis === 'MT' ? 'Per MT handled (loading / unloading)' : 'Item rate – never applied automatically (mark-to-rate table pending, OI-03 / OI-12)';
    return {
      rateId: r.rate_id,
      contractorId: r.contractor_id,
      load: !hold && ids.has(r.contractor_id) && Number(r.rate_inr) > 0,
      why,
      item: r.process_description.trim(),
      rate: Number(r.rate_inr),
      unit,
      rateBasis: basis,
      process: basis === 'KG' ? null : r.rate_group,
      toConfirm,
      remarks: [
        toConfirm ? `${TO_CONFIRM} (${r.rate_id})` : r.rate_id,
        r.source_description ? `Chart: "${r.source_description.trim()}"` : null,
        r.invoice_line_label ? `Invoice label: ${r.invoice_line_label}` : null,
        r.rate_status && r.rate_status !== 'CHART' ? `Status: ${r.rate_status}` : null,
        r.remarks,
      ]
        .filter(Boolean)
        .join(' · '),
    };
  });

  const bills: PlannedBill[] = t.contractor_bill.map((b) => {
    const lines = t.contractor_bill_line.filter((l) => l.bill_id === b.bill_id);
    const linesTxt = lines.map((l) => `${l.description}${l.qty_printed !== null && l.qty_printed !== undefined ? ` ${l.qty_printed} ${l.uom ?? ''}` : ''}${l.rate ? ` @ ${l.rate}` : ''}${l.amount_printed !== null && l.amount_printed !== undefined ? ` = ${l.amount_printed}` : ''}`).join('; ');
    return {
      billId: b.bill_id,
      contractorId: b.contractor_id,
      billNo: b.invoice_no.trim(),
      billDate: b.invoice_date,
      wageMonth: monthOf(b.period_from || b.invoice_date),
      amount: Number(b.total_amount),
      remarks: [`Reference history (contractor master file) – not a new payable.`, b.taxable_value ? `Taxable ${b.taxable_value}` : null, b.period_from ? `Period ${b.period_from} – ${b.period_to ?? ''}` : null, linesTxt ? `Lines: ${linesTxt}` : null, b.note].filter(Boolean).join(' · ').slice(0, 3000),
    };
  });

  for (const o of file.open_items ?? []) if (o.blocks_load) issues.push(`Open item ${o.item_id} (${o.severity ?? ''}) blocks part of the load: ${o.issue}`);
  return { parties, workers, rates, bills, issues, effectiveFrom: eff };
}
