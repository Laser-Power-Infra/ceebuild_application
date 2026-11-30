/** Client-safe types of the item mapping (src/modules/drawingmap). */
export type { MappingRow, ItemStage, MapFlag, IndentValidation } from '@/lib/drawingmap/mapping';
export { STAGES } from '@/lib/drawingmap/mapping';

export interface DrawingDocLink {
  key: string;
  title: string;
  revision: string | null;
  superseded: boolean;
  /** In-app link (served through the app, signed in). */
  href: string;
  note: string | null;
}
export interface DrawingDocGroup {
  kind: 'PO' | 'GTP' | 'APPROVED' | 'PRODUCTION';
  label: string;
  docs: DrawingDocLink[];
}

/** Links of one mapping row, built on the server (always the latest revision). */
export interface RowLinks {
  approved: string | null;
  production: string | null;
}

export interface ValidationQueueRow {
  orderId: number;
  poNumber: string;
  client: string | null;
  indentNo: string | null;
  lines: number;
  done: number;
  recheck: number;
  since: string | null;
}
