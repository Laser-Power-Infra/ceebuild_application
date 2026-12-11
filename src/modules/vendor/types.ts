// Vendor master – client-safe types and constants (Puja 01-12-2026).

export const VENDOR_TYPES = ['RM_SUPPLIER', 'BOUGHT_OUT', 'JOB_WORKER', 'GALVANISER', 'TRANSPORTER', 'FAB_CONTRACTOR'] as const;
export type VendorType = (typeof VENDOR_TYPES)[number];
export const VENDOR_TYPE_LABEL: Record<VendorType, string> = {
  RM_SUPPLIER: 'RM supplier',
  BOUGHT_OUT: 'Bought-out',
  JOB_WORKER: 'Job worker',
  GALVANISER: 'Galvaniser',
  TRANSPORTER: 'Transporter',
  // Contractor billing (Puja 01-12-2026): labour contractors working at the factory.
  FAB_CONTRACTOR: 'Fabrication contractor',
};
export const VENDOR_STATUSES = ['ACTIVE', 'ON_HOLD'] as const;
export type VendorStatus = (typeof VENDOR_STATUSES)[number];

export interface VendorPerf {
  receipts: number;
  receiptsWithDiscrepancy: number;
  discrepancyPct: number | null;
  lots: number;
  lotsRejected: number;
  avgDelayDays: number | null;
  debitValue: number | null;
  avgResponseHours: number | null;
  score: number | null;
}

export interface VendorRow {
  id: number;
  vendorCode: string | null;
  name: string;
  vendorTypes: string[];
  vendorStatus: string;
  gstNo: string | null;
  state: string | null;
  mobile: string | null;
  whatsapp: string | null;
  emailQuality: string | null;
  itemsSupplied: string | null;
  aliases: string[];
  /** Missing mobile / WhatsApp / GSTIN (fix 20) – for the team to fill in. */
  gaps: string[];
  perf: VendorPerf;
}

export interface RateContractView {
  id: number;
  item: string;
  sectionKey: string | null;
  rate: number | null;
  unit: string;
  basis: string | null;
  effectiveFrom: string;
  validTo: string | null;
  remarks: string | null;
  process: string | null;
  rateBasis: string | null;
  sizeFromMm: number | null;
  sizeToMm: number | null;
}

export interface WorkerView {
  id: number;
  name: string;
  processes: string[];
  machines: string[];
  active: boolean;
  remarks: string | null;
}
export interface ComplianceDocView {
  id: number;
  docType: string;
  docNo: string | null;
  validFrom: string | null;
  validTo: string | null;
  fileName: string | null;
  /** A file is stored (open with /api/vendor-docs/file?id=). */
  hasFile: boolean;
  remarks: string | null;
  status: 'EXPIRED' | 'EXPIRING' | 'VALID' | 'NO_DATE';
}

export interface VendorDetail extends VendorRow {
  billCycle: string | null;
  agreedDeductions: string | null;
  workers: WorkerView[];
  complianceDocs: ComplianceDocView[];
  panNo: string | null;
  address: string | null;
  factoryAddress: string | null;
  contactPerson: string | null;
  emailPo: string | null;
  paymentTerms: string | null;
  tolPlusMinMm: number | null;
  tolPlusMaxMm: number | null;
  defaultTolMin: number;
  defaultTolMax: number;
  vendorRemarks: string | null;
  partyTypes: string[];
  source: string | null;
  rateContracts: RateContractView[];
  notices: { id: number; noticeNo: string; createdAt: string; status: string; decision: string | null; debitAmount: number | null; outcome: string | null; receiptNo: string; /** Receipt's indent (rule 240 – no order on the supplier page). */ indentNo: string | null }[];
  money: boolean;
}

export interface VendorOption {
  id: number;
  code: string | null;
  name: string;
  types: string[];
  status: string;
  score: number | null;
  aliases: string[];
  /** Galvaniser pickers (fix 20): "zinc 12 % · Rs 9.5/kg" from the GI master contract. */
  contract?: string | null;
  /** Contract zinc % when every contract line agrees. */
  contractZincPct?: number | null;
  /** Admin-only fallback: no galvanising rate contract. */
  other?: boolean;
}

export interface NoticeView {
  id: number;
  noticeNo: string;
  receiptId: number;
  receiptNo: string;
  vendorId: number | null;
  vendorName: string | null;
  status: string;
  decision: string | null;
  debitAmount: number | null;
  ackAt: string | null;
  ackName: string | null;
  vendorResponse: string | null;
  vendorReply: string | null;
  reminders: number;
  flaggedAt: string | null;
  outcome: string | null;
  outcomeRemarks: string | null;
  outcomeByName: string | null;
  debitNoteNo: string | null;
  hasDebitNote: boolean;
  createdAt: string;
  ackPath: string;
  items: { id: number; checkCode: string; label: string; sectionLabel: string | null; orderedLengthMm: number | null; receivedLengthMm: number | null; orderedQty: number | null; receivedQty: number | null; discrepancy: string; decision: string; debitAmount: number | null }[];
  messages: { id: number; channel: string; kind: string; toAddr: string | null; status: string; error: string | null; createdAt: string }[];
}

export const OUTCOMES = ['REPLACED', 'DEBIT_NOTE', 'ACCEPTED'] as const;
export const OUTCOME_LABEL: Record<(typeof OUTCOMES)[number], string> = { REPLACED: 'Replaced', DEBIT_NOTE: 'Debit note raised', ACCEPTED: 'Accepted' };
export const VENDOR_RESPONSES = ['WILL_REPLACE', 'ACCEPT_DEBIT', 'DISPUTE', 'OTHER'] as const;
export const VENDOR_RESPONSE_LABEL: Record<(typeof VENDOR_RESPONSES)[number], string> = {
  WILL_REPLACE: 'We will replace the material',
  ACCEPT_DEBIT: 'We accept the debit',
  DISPUTE: 'We dispute this',
  OTHER: 'Other (see reply)',
};
