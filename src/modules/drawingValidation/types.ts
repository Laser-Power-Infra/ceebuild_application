import type { DiffRow, DrawingData } from '@/lib/drawingValidation/data';
import type { ApprovedFix, RuleCheck } from '@/lib/drawingValidation/route';
import type { MarkState } from '@/lib/drawingValidation/gate';
import type { ReplySuggestion } from '@/lib/drawingValidation/prompts';

export interface DvValidationView {
  id: number;
  status: string;
  drawingRef: string;
  revision: string | null;
  by: string | null;
  at: string | null;
  remarks: string | null;
}

export interface DvRequestView {
  id: number;
  route: 'A' | 'B';
  status: string;
  comment: string;
  interpretedBy: string;
  understood: string | null;
  diff: DiffRow[];
  reasons: string[];
  checks: RuleCheck[];
  createdBy: string | null;
  createdAt: string;
  decidedBy: string | null;
  newRevision: string | null;
  queryId: number | null;
}

export interface DvMarkRow {
  mark: string;
  item: string | null;
  description: string | null;
  state: MarkState;
  stateLabel: string;
  /** combined = the mark is only on a combined / multi-mark drawing (rule 216: reference only, per-mark sheet to make). */
  drawing: { ref: string; drawingNo: string; revision: string; url: string; combined?: boolean } | null;
  /** "Reference: combined drawing <no.>" shown beside the mark's own per-mark sheet (rule 216). */
  reference?: { label: string; url: string } | null;
  approved: { drawingNo: string | null; revision: string | null; url: string | null };
  approvedFix: ApprovedFix | null;
  data: DrawingData;
  validation: DvValidationView | null;
  requests: DvRequestView[];
  override: { by: string; at: string; reason: string } | null;
}

export interface DvGaRow {
  itemKey: string;
  label: string;
  drawingNo: string;
  revision: string;
  url: string;
  ref: string;
  marks: string[];
  clientApproved: boolean;
  validation: DvValidationView | null;
  /** Approved sheets of the marks on this GA (side-by-side choices). */
  approvedUrls: { drawingNo: string; url: string }[];
}

export interface DvQueryView {
  id: number;
  status: string;
  subject: string;
  body: string;
  aiUsed: boolean;
  requestIds: number[];
  marks: string[];
  approvedBy: string | null;
  approvalRemark: string | null;
  thread: { subject: string | null; link: string } | null;
  sendResult: string | null;
  replyText: string | null;
  suggestions: (ReplySuggestion & { mark: string })[] | null;
  createdAt: string;
}

export interface DvOrderView {
  order: { id: number; poNumber: string; client: string | null; project: string | null; needsClientApproval: boolean | null; gateApplies: boolean };
  marks: DvMarkRow[];
  gas: DvGaRow[];
  queries: DvQueryView[];
  settings: { gateFrom: string; lengthTolMm: number; autoSend: boolean; aiInterpret: boolean };
}

export interface DvOrderOption {
  id: number;
  poNumber: string;
  client: string | null;
  pending: number;
  awaiting: number;
}
