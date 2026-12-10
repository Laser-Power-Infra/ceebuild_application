/** Client-safe types of the inspection call process (src/modules/inspection). */
import type { CheckItem, MarkReadiness } from '@/lib/inspection/core';
import type { QaFlag } from '@/lib/qa/flags';
import type { QaLotType } from '@/lib/qa/forms';

export type { CheckItem, MarkReadiness };

export interface InspectionSettingsValues {
  contactPerson: string | null;
  contactMobile: string | null;
  /** Puja's mobile for LCC notices (satya_settings PUJA_NOTICE_MOBILE, used by the inspection trigger) – fix 21. */
  lccNoticeMobile: string | null;
  place: string;
  lastCallNo: number;
  lastCallFy: string | null;
  defaultLeadDays: number;
  /** What the next approved call will be numbered (today's FY). */
  nextCallNo: string;
  updatedByName: string | null;
  updatedAt: string | null;
}

/** Inspection fields kept on the order. */
export interface OrderInspectionFields {
  inspectionLeadDays: number | null;
  inspectionAddressee: string | null;
  inspectionAddress: string | null;
  inspectionAgency: string | null;
  inspectionTo: string | null;
  inspectionCc: string | null;
}

export interface CallLineView {
  id: number;
  markNo: string;
  /** Part No. (4P-5 / BO-n / JB-n) shown next to the mark when set. */
  partNo: string | null;
  drawingNo: string | null;
  drawingRev: string | null;
  /** Our production / part drawing no. of the mark ("CB/CEE-000532/PD-2"), printed in brackets after the client's (Puja 09-12-2026). */
  ourDrawingNo: string | null;
  section: string | null;
  rmType: string | null;
  lengthMm: number | null;
  unitWtKg: number | null;
  bomQty: number | null;
  bomKg: number | null;
  inspQty: number;
  inspKg: number | null;
  acceptedQty: number | null;
  reworkQty: number | null;
  reworkReason: string | null;
  /** Per-piece sale item (supplied separately, tag text from the BOM); null = structure mark. Never in the structure kg. */
  saleItem: string | null;
  /** Galvanised parts reused from store (Puja 09-12-2026): "ex 108-B2 x10" – shown as "new mark (ex old mark)". */
  exMark?: string | null;
}

export interface CallView {
  id: number;
  callNo: string | null;
  callDate: string | null;
  status: string;
  readinessDate: string | null;
  proposedDate: string | null;
  leadDays: number | null;
  place: string | null;
  contactPerson: string | null;
  contactMobile: string | null;
  addresseeName: string | null;
  addresseeAddress: string | null;
  agency: string | null;
  toEmails: string | null;
  ccEmails: string | null;
  planningNo: string | null;
  checkQap: boolean;
  checkCalibration: boolean;
  calibrationValidTill: string | null;
  checkPacking: boolean;
  overrideNote: string | null;
  approvedByName: string | null;
  approvedAt: string | null;
  sentMode: string | null;
  sentDate: string | null;
  sentByName: string | null;
  scheduledDate: string | null;
  inspector: string | null;
  inspectedDate: string | null;
  resultRemarks: string | null;
  inspectionId: number | null;
  miccNo: string | null;
  miccDate: string | null;
  /** Copy of the letter as sent (mailed by hand), link /api/attachments/<key>; null = none / column not there yet. */
  sentCopy?: { key: string; name: string } | null;
  cancelReason: string | null;
  /** QAP checkpoint offered by the call (4.1 / 7.1 / witness point). */
  qapSl: string | null;
  remarks: string | null;
  createdByName: string | null;
  createdAt: string;
  lines: CallLineView[];
  totalQty: number;
  /** Structure kg (sale-item lines left out). */
  totalKg: number;
  /** Pieces of sale-item lines in the call (supplied separately). */
  saleItemQty: number;
  /** Checklist with today's data (only meaningful before SENT). */
  checklist: CheckItem[];
  allGreen: boolean;
}

export interface OrderInspectionView {
  orderId: number;
  poNumber: string;
  client: string | null;
  project: string | null;
  state: string | null;
  projectRef: string | null;
  fields: OrderInspectionFields;
  /** Defaults a new call takes (order fields, else PO / docket data, else settings). */
  defaults: {
    addresseeName: string | null;
    addresseeAddress: string | null;
    agency: string | null;
    toEmails: string | null;
    ccEmails: string | null;
    leadDays: number;
    planningNo: string | null;
    place: string;
    contactPerson: string | null;
    contactMobile: string | null;
  };
  /** Marks of the latest BOM with ready / called / available qty. */
  /** partNo = Part No. (4P-5 / BO-n) shown next to the mark; supplyHold = DISCLAIMER line, on hold until the client confirms. */
  /** markPriority / priorityWhy = stage priority at the inspection call (backlog 3.9: marks offered first = P1), "P1" badge, P1 first in the new-call list. */
  marks: (MarkReadiness & { partNo: string | null; supplyHold: boolean; markPriority?: number | null; priorityWhy?: string })[];
  /** Pieces in the Inspection / MC register entered without a call (not split by mark). */
  clearedOutsideCalls: number;
  bomMissing: boolean;
  calls: CallView[];
  n8nConfigured: boolean;
  /** Lot-wise open "TO BE ARRANGED" items (Puja 01-12-2026): block the call for lots holding its marks. */
  toBeArranged: { key: string; lotType: QaLotType; lotId: number | null; lotLabel: string; flags: QaFlag[] }[];
  /** QAP approved by the client (approval register / QAP tab): the inspection offer is flagged until it is. */
  qapApproval?: { approved: boolean; detail: string };
  /** The order's QAP checkpoints (empty = no QAP) and its notice days (QAP 8.1). */
  qapCheckpoints?: { sl: string; kind: string; title: string; releasedDate: string | null }[];
  qapNoticeDays?: number | null;
  /** Projected readiness from the production plan / RM promised date + factory lead (02-12-2026 r3) and the date the call is due. */
  projectedReadiness?: { lot: string; readyFrom: string; readyTo: string; basis: 'RM' | 'FORECAST'; note: string; callDue: string } | null;
}
