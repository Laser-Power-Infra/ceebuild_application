// Difference rules D1–D29 (Puja 30-11, tab "5 Difference rules") + extra checks X1–X3.
// Seeded into legacy_diff_rules once (insert if missing); thresholds are then read from that table,
// so they can be changed there without a code change.

export type RuleStatus = 'ACTIVE' | 'PENDING_SOURCE' | 'MERGED';

export interface RuleDef {
  code: string;
  title: string;
  oldValue: string;
  newLogic: string;
  flagWhen: string;
  thresholdPct?: number;
  thresholdDays?: number;
  status: RuleStatus;
  needs?: string;
}

export const RULES: RuleDef[] = [
  { code: 'D1', title: 'Unit weight per piece', oldValue: 'S1 AVERAGE Wt Per Unit, S4 Unit Wt per Pc / PRODUCTION UNIT WEIGHT', newLogic: 'IS kg/m x length / 1000', flagWhen: '> ±8%', thresholdPct: 8, status: 'ACTIVE' },
  { code: 'D2', title: 'RM kg/m in planning', oldValue: 'S4 RM UNIT WEIGHT/MTR, "as IS"', newLogic: 'Section master (IS)', flagWhen: 'any difference', thresholdPct: 0, status: 'ACTIVE' },
  { code: 'D3', title: 'Production requirement kg', oldValue: 'S4 PRODUCTION REQUIREMENT_QTY_KG, RM INDENT WEIGHT', newLogic: 'req pcs x new unit wt', flagWhen: '> ±2%', thresholdPct: 2, status: 'ACTIVE' },
  { code: 'D4', title: 'RM order kg (planning)', oldValue: 'S4 RM ORDER QTY', newLogic: 'order pcs x length x IS kg/m', flagWhen: '> ±2%', thresholdPct: 2, status: 'PENDING_SOURCE', needs: 'S5 indent (order pcs per line) – S4 has no order pcs' },
  { code: 'D5', title: 'RM received vs ordered', oldValue: 'S4 RM RECEIVED QTY vs RM ORDER QTY', newLogic: '—', flagWhen: 'short / excess > 2%', thresholdPct: 2, status: 'ACTIVE' },
  { code: 'D6', title: 'Job worker / galvaniser balance', oldValue: 'S1 balance columns (derived 7-17)', newLogic: 'Σ out − Σ in per party', flagWhen: 'negative; no movement > 60 days', thresholdDays: 60, status: 'ACTIVE' },
  { code: 'D7', title: 'Order status by stage', oldValue: 'S4 stage / BAL / READY FOR SALE columns (#N/A)', newLogic: 'S4 ↔ S1 join', flagWhen: 'old blank or different', status: 'ACTIVE' },
  { code: 'D8', title: 'PO on dispatch', oldValue: 'S1 PARTY PO NO', newLogic: 'S4 PARTY PO NO for same line', flagWhen: 'missing / different', status: 'ACTIVE' },
  { code: 'D9', title: 'Party names', oldValue: 'S1 / S4 / S5 / S6 spellings', newLogic: 'party master', flagWhen: 'list aliases', status: 'ACTIVE', needs: 'S5 / S6 spellings added when loaded' },
  { code: 'D10', title: 'Galvanising zinc pick-up', oldValue: 'S1 GAL OUT vs GAL IN kg, S4 ACTUAL_FINISH WEIGHT', newLogic: 'zinc % by thickness', flagWhen: 'outside band', status: 'PENDING_SOURCE', needs: 'Zinc band by thickness (master) and weighed kg (S6 IN-OUT) – S1 kg are pcs x unit wt, not weighed' },
  { code: 'D11', title: '(merged into D22)', oldValue: '', newLogic: '', flagWhen: '', status: 'MERGED' },
  { code: 'D12', title: 'Drawing availability', oldValue: 'S2 vs item master', newLogic: '—', flagWhen: 'no drawing / link fails', status: 'ACTIVE', needs: 'link check runs with the downloads (step 14)' },
  { code: 'D13', title: '(merged into D19)', oldValue: '', newLogic: '', flagWhen: '', status: 'MERGED' },
  { code: 'D14', title: 'Dispatch above plan', oldValue: 'S1 SALE, S5 EXTRA DISPATCH', newLogic: 'S4 req pcs', flagWhen: 'dispatched > planned', status: 'ACTIVE', needs: 'S5 EXTRA DISPATCH added when loaded' },
  { code: 'D15', title: 'Tally purchase ↔ indent / PO (both ways)', oldValue: 'Tally purchase vouchers', newLogic: 'S5 indent + S7 PO_DETAILS + S10 purchase', flagWhen: 'missing either side, qty / rate / value > 1%', thresholdPct: 1, status: 'PENDING_SOURCE', needs: 'Tally access + S5, S7, S10' },
  { code: 'D16', title: 'Tally job work charges ↔ job work done', oldValue: 'Tally job work / galvanising bills', newLogic: 'S1 movements, S4 job cards, S5 job orders x rate contract', flagWhen: 'missing either side, kg / rate differs', status: 'PENDING_SOURCE', needs: 'Tally access + rate contracts + S5' },
  { code: 'D17', title: 'Indent kg/m vs IS', oldValue: 'S5 RM UNIT WEIGHT/MTR (KG)', newLogic: 'IS kg/m', flagWhen: '> 2%', thresholdPct: 2, status: 'ACTIVE', needs: 'S5 loaded 02-12-2026 (lg_indent_domestic / lg_indent_export)' },
  { code: 'D18', title: 'Indent kg calculation', oldValue: 'S5 RM ORDER QTY(KG)', newLogic: 'pcs x length x IS kg/m', flagWhen: '> 2%', thresholdPct: 2, status: 'ACTIVE', needs: 'S5 loaded 02-12-2026 (lg_indent_domestic / lg_indent_export)' },
  { code: 'D19', title: 'Planning vs indent kg', oldValue: 'Σ S4 RM ORDER QTY by CIND', newLogic: 'Σ S5 RM ORDER QTY(KG) by CIND', flagWhen: '> 2%', thresholdPct: 2, status: 'PENDING_SOURCE', needs: 'S5 RM indent sheet' },
  { code: 'D20', title: 'Supplier length / rate debit', oldValue: 'S5 DIFF (KG), SCRAP RATE, RATE DIFF, DEBIT VALUE', newLogic: '(supplier − order length) x pcs x kg/m x scrap rate + rate diff x kg', flagWhen: 'old ≠ new, debit not raised', status: 'PENDING_SOURCE', needs: 'S5 RM indent sheet' },
  { code: 'D21', title: 'Process progress', oldValue: 'S4 CUTTING…PACKING qty', newLogic: '≤ req pcs, sequence per process route', flagWhen: 'qty > req, stage skipped', status: 'ACTIVE' },
  { code: 'D22', title: 'Job turnaround', oldValue: 'S4 JOB target vs actual, S5 job return schedule vs actual', newLogic: '—', flagWhen: 'late, open past target', status: 'ACTIVE', needs: 'S5 job return schedule added when loaded' },
  { code: 'D23', title: 'Inspection / DI', oldValue: 'S4 INSPECTION OFFER / DONE / DI', newLogic: 'dispatch only after DI', flagWhen: 'dispatch without DI', status: 'ACTIVE' },
  { code: 'D24', title: 'Finish weight', oldValue: 'S4 Estimeted_FINISH WEIGHT (#REF!)', newLogic: 'pcs x std wt x (1 + zinc %)', flagWhen: 'recompute all (old not a number or > 2% off)', thresholdPct: 2, status: 'ACTIVE' },
  { code: 'D25', title: 'GRN', oldValue: 'S7 PO_DETAILS GRN QTY, S6 IN-OUT RECEIVE QTY, S4 RM RECEIVED QTY', newLogic: '—', flagWhen: 'mismatch between the three', status: 'PENDING_SOURCE', needs: 'S6 AD report + S7 Power BI export' },
  { code: 'D26', title: 'Galvaniser bill vs movement', oldValue: 'S6 IN-OUT / OUT AMOUNT', newLogic: 'S1 kg x rate contract', flagWhen: 'value differs', status: 'PENDING_SOURCE', needs: 'S6 AD report + galvaniser rate contracts' },
  { code: 'D27', title: 'Freight per dispatch', oldValue: 'S7 FREIGHT_HISTORY', newLogic: 'S1 dispatch kg / truck', flagWhen: 'dispatch without freight record, rate outlier', status: 'PENDING_SOURCE', needs: 'S7 FREIGHT_HISTORY' },
  { code: 'D28', title: 'PI value vs dispatch', oldValue: 'S6 PI WT, RATE, AMOUNT', newLogic: 'S1 dispatch kg x PO rate', flagWhen: 'differs', status: 'PENDING_SOURCE', needs: 'S6 PI tab + PO rates' },
  { code: 'D29', title: 'Scrap', oldValue: 'S6 Consumption RM WEIGHT vs WT, SCRAP', newLogic: '—', flagWhen: 'scrap > 2%', thresholdPct: 2, status: 'PENDING_SOURCE', needs: 'S6 Consumption tab' },
  { code: 'X1', title: 'Machine status: S3 vs app machine master', oldValue: 'S3 MACHINE STATUS / REASON', newLogic: 'machines.active', flagWhen: 'working in S3 but inactive in app, or not working / blank in S3 but active', status: 'ACTIVE' },
  { code: 'X2', title: 'Section master kg/m vs standard', oldValue: 'section_master kg/m (typed earlier)', newLogic: 'formula (flats, rounds, squares, plates) / IS 808 / IS 1239 from the derived section list', flagWhen: '> 0.1%', thresholdPct: 0.1, status: 'ACTIVE' },
  { code: 'X3', title: 'Derived item codes merged on item key', oldValue: 'Tab 8b proposed codes (mark + section + length + description)', newLogic: 'item key mark + section + length', flagWhen: 'more than one 8b code for one key', status: 'ACTIVE' },
  // S11 Power BI (Puja 01-12-2026): pending source until Power BI access is given (src/lib/powerbi).
  { code: 'X4', title: 'Receivables / payables', oldValue: 'S11 Debtors & Creditors, Ledger Balance', newLogic: 'Tally ledger / app billing and payments', flagWhen: 'balance differs', status: 'PENDING_SOURCE', needs: 'Pending source S11 (Power BI access)' },
  { code: 'X5', title: 'Stock', oldValue: 'S11 Ceebuild Stock', newLogic: 'App store stock / RM lots', flagWhen: 'qty or kg differs', status: 'PENDING_SOURCE', needs: 'Pending source S11 (Power BI access)' },
  { code: 'X6', title: 'Non-RM purchases', oldValue: 'S11 Store and Consumable Purchase History', newLogic: 'App store purchases', flagWhen: 'missing either side, qty / rate differs', status: 'PENDING_SOURCE', needs: 'Pending source S11 (Power BI access)' },
];

export const DIFF_STATUSES = ['open', 'accepted', 'corrected'] as const;
export type DiffStatus = (typeof DIFF_STATUSES)[number];
