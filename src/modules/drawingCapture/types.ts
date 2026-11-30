// Client-safe view types of the drawing -> BOM capture.
import type { Captured, CaptureResult, DraftBom } from '@/lib/drawingCapture/types';

export type CaptureStatus = 'UPLOADED' | 'AI_FAILED' | 'CAPTURED' | 'BOM_DRAFT' | 'VALIDATED' | 'RELEASED' | 'SUPERSEDED';

export interface GeneratedDrawingView {
  id: number;
  kind: 'PART' | 'ASSEMBLY';
  markNo: string | null;
  drawingNo: string;
  rev: number;
  status: string;
  createdAt: string;
}

export interface CaptureView {
  id: number;
  /** Order (after PO) or docket item (offer stage). */
  orderId: number | null;
  itemId: number | null;
  /** Offer stage: the item BOM made from this capture. */
  itemBomId: number | null;
  fileName: string;
  documentId: number | null;
  status: CaptureStatus;
  template: 'DTR_FENCING' | 'AI_TAKEOFF' | null;
  aiModel: string | null;
  aiError: string | null;
  capture: CaptureResult;
  params: Record<string, Captured<number>>;
  sets: number | null;
  bom: DraftBom | null;
  rev: number;
  validatedBy: string | null;
  validatedAt: string | null;
  validateRemarks: string | null;
  releasedBy: string | null;
  releasedAt: string | null;
  bomUploadId: number | null;
  createdBy: string | null;
  createdAt: string;
  drawings: GeneratedDrawingView[];
}

export interface CaptureList {
  orderSets: number | null;
  captures: CaptureView[];
  aiConfigured: boolean;
}
