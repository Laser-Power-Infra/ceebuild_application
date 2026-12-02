// Contractor billing master (Puja Agarwal to Satya, 01-12-2026) – pure helpers, client-safe.

/** Unit of a contractor rate line: per kg / piece / hole / cut / running metre of weld. */
export const RATE_BASES = ['KG', 'PIECE', 'HOLE', 'CUT', 'RM_WELD'] as const;
export type RateBasis = (typeof RATE_BASES)[number];
export const RATE_BASIS_UNIT: Record<RateBasis, string> = { KG: 'Rs/kg', PIECE: 'Rs/pc', HOLE: 'Rs/hole', CUT: 'Rs/cut', RM_WELD: 'Rs/m weld' };

/** Processes named in the mail (free text allowed beyond these). */
export const CONTRACT_PROCESSES = ['CUTTING', 'HOLING / PUNCHING', 'BENDING', 'WELDING', 'MARKING', 'LOADING / UNLOADING', 'OTHER'] as const;

export const BILL_CYCLES = ['FORTNIGHTLY', 'MONTHLY'] as const;

export const COMPLIANCE_DOC_TYPES = ['LABOUR_LICENCE', 'PF', 'ESI', 'INSURANCE', 'WORK_ORDER', 'OTHER'] as const;
export type ComplianceDocType = (typeof COMPLIANCE_DOC_TYPES)[number];
export const COMPLIANCE_DOC_LABEL: Record<ComplianceDocType, string> = {
  LABOUR_LICENCE: 'Labour licence',
  PF: 'PF registration / challan',
  ESI: 'ESI registration / challan',
  INSURANCE: 'Insurance',
  WORK_ORDER: 'Work order / agreement',
  OTHER: 'Other',
};

/** Days before expiry a document is flagged "expiring". */
export const COMPLIANCE_WARN_DAYS = 30;
export type ComplianceStatus = 'EXPIRED' | 'EXPIRING' | 'VALID' | 'NO_DATE';

export function complianceStatus(validTo: string | null, asOf: string, warnDays = COMPLIANCE_WARN_DAYS): ComplianceStatus {
  if (!validTo) return 'NO_DATE';
  if (validTo < asOf) return 'EXPIRED';
  const days = Math.round((Date.parse(`${validTo}T00:00:00Z`) - Date.parse(`${asOf}T00:00:00Z`)) / 86_400_000);
  return days <= warnDays ? 'EXPIRING' : 'VALID';
}

/** Mandatory documents for a fabrication contractor that are missing or expired (latest document of each type counts). */
export function complianceGaps(docs: { docType: string; validTo: string | null }[], asOf: string): string[] {
  const need: ComplianceDocType[] = ['LABOUR_LICENCE', 'PF', 'ESI', 'INSURANCE'];
  const out: string[] = [];
  for (const t of need) {
    const mine = docs.filter((d) => d.docType === t);
    if (!mine.length) out.push(`${COMPLIANCE_DOC_LABEL[t]} missing`);
    else if (!mine.some((d) => complianceStatus(d.validTo, asOf) !== 'EXPIRED')) out.push(`${COMPLIANCE_DOC_LABEL[t]} expired`);
  }
  return out;
}

/** S3 prefix of compliance document files (upload: /api/vendor-docs/upload, open: /api/vendor-docs/file?id=). */
export const VENDOR_DOC_PREFIX = 'vendor-compliance/';
