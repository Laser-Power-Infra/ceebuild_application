// Client-safe types of the daily production entry (phone screen, Puja 30-11 items 10 + 6).
import type { MapCandidate } from '@/lib/planning/autoMap';
import type { MarkProgressRow } from '@/lib/planning/dailyEntry';
import type { Operation } from '@/lib/planning/machines';

export interface DailyOptions {
  machines: { id: number; code: string; name: string; operation: Operation; opLabel: string }[];
  operations: { value: Operation; label: string }[];
  orders: { id: number; poNumber: string; client: string; state: string | null; hasBom: boolean; hasPlan: boolean; unmapped: number }[];
  unmapped: number;
}

export interface OrderHead {
  orderId: number;
  poNumber: string;
  client: string | null;
  projectRef: string | null;
  state: string | null;
  deliveryDue: string | null;
}

export interface DailyOrderOptions {
  order: OrderHead;
  hasBom: boolean;
  bomStatus: string | null;
  boughtOutLines: number;
  sections: { sectionKey: string; label: string; lengths: { lengthMm: number; marks: string[]; bomQty: number; planPending: number }[] }[];
  stock: { id: number; sectionKey: string; reserved: boolean; label: string }[];
  unmapped: number;
}

export type DailySplitLine = MapCandidate & {
  pieces: number;
  wtKg: number | null;
  partCode: string | null;
  bomLine: string | null;
  bomDrawing: string | null;
  unitWtKg: number | null;
  balanceAfter: number;
};

export interface DailyPreview {
  basis: 'PLAN' | 'BOM' | 'MANUAL';
  order: OrderHead;
  machineCode: string;
  operation: Operation;
  sectionLabel: string;
  kgPerM: number | null;
  split: DailySplitLine[];
  allocated: number;
  excess: number;
  edited: boolean;
  totalKg: number | null;
  cuttingHeld: string[];
  manualMarkNo: string | null;
  /** BOM basis because the plan lines of this length are on hold (mark: reason). */
  planHold: string[];
}

export interface DailyRow {
  id: number;
  date: string;
  shift: string;
  machineCode: string;
  operation: string;
  orderId: number;
  poNumber: string;
  sectionKey: string | null;
  sectionLabel: string | null;
  lengthMm: number;
  pieces: number;
  wtKg: number | null;
  source: string;
  stockId: number | null;
  operatorName: string | null;
  /** "In-house labour" / "Contractor labour – <name>" / "Not stated" (user 05-12-2026). */
  labour: string;
  remarks: string | null;
  photoKey: string | null;
  status: string;
  basis: string;
  manualMarkNo: string | null;
  logId: number | null;
  allocated: number;
  excess: number;
  mapNote: string | null;
  createdByName: string | null;
  marks: string;
}

export interface DailyList {
  filters: { from: string; to: string; machineId: number | null; orderId: number | null };
  rows: DailyRow[];
  totals: { date: string; machineCode: string; entries: number; pieces: number; mt: number; kgMissing: boolean }[];
  progress: MarkProgressRow[] | null;
  unmapped: number;
}
