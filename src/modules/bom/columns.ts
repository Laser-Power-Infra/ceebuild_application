import type { DataColumn } from '@/components/data-table/types';

export interface PieceRow {
  id: number;
  rowNo: number;
  markNo: string | null;
  /** Part No. (4P-5 / BO-n / JB-n) when set (src/lib/assembly/partNo.ts). */
  partNo: string | null;
  description: string | null;
  section: string | null;
  lengthMm: number | null;
  qtyPerSet: number | null;
  sets: number | null;
  totalQty: number | null;
  kgPerM: number | null;
  unitWtKg: number | null;
  totalWtKg: number | null;
  flagged: boolean;
  issues: string | null;
  /** Per-piece sale item clubbed in the structure BOM (Puja 09-12-2026): badge + reason; not in structure weight / indent / plan. */
  saleItem: string | null;
  /** Rule 225 (Puja 11-12-2026): removed – not in PO scope; client / other party supply; the Bought-out <-> Fabricated switch. */
  scopeRemoved: boolean;
  clientSupply: boolean;
  fabOverride: string | null;
  scopeNote: string | null;
  scopeBy: string | null;
  scopeAt: string | null;
  /** "Scope check – not in PO BOQ: …" (amber, set when the BOM was read in). */
  scopeCheck: string | null;
  /** Badges in one line: Removed / Client supply · Switched · Scope check. */
  scope: string | null;
  /** Bought-out today (switch first, else the BOM's wording / mark) – filled after the page is read. */
  boughtOut?: boolean;
}

export const FLAGS = [
  { key: 'flagMarkLength', column: 'flag_mark_length', label: 'Same mark, different length' },
  { key: 'flagBlankQty', column: 'flag_blank_qty', label: 'Blank qty' },
  { key: 'flagKgm', column: 'flag_kgm', label: 'kg/m off by more than ±5%' },
  { key: 'flagFractionalSets', column: 'flag_fractional_sets', label: 'Fractional sets' },
  { key: 'flagSection', column: 'flag_section', label: 'Section not in GTP' },
] as const;
export type FlagKey = (typeof FLAGS)[number]['key'];

/** Rule 225 tiles on the BOM tab (quick filter "scope"). */
export const SCOPE_FILTERS = [
  { key: 'check', label: 'Scope check – not in PO BOQ', tone: 'amber' },
  { key: 'removed', label: 'Removed – not in PO scope', tone: 'slate' },
  { key: 'client', label: 'Client / other party supply', tone: 'slate' },
  { key: 'switched', label: 'Bought-out ↔ Fabricated switched', tone: 'slate' },
] as const;
export type ScopeFilterKey = (typeof SCOPE_FILTERS)[number]['key'];

export interface PiecesMeta {
  /** BOM weight without removed rows (client-supply rows included, also shown apart as clientWtKg). */
  totalWtKg: number;
  flagged: number;
  flagCounts: Record<FlagKey, number>;
  scopeCounts: Record<ScopeFilterKey, number>;
  clientWtKg: number;
  removedWtKg: number;
}

/** Fields an editor may change on a piece (re-runs the checks). */
export const EDITABLE_PIECE_FIELDS = ['markNo', 'section', 'lengthMm', 'qtyPerSet', 'sets', 'totalQty', 'kgPerM', 'unitWtKg'] as const;
export type EditablePieceField = (typeof EDITABLE_PIECE_FIELDS)[number];

export const PIECE_COLUMNS: DataColumn<PieceRow>[] = [
  { key: 'rowNo', label: 'Row', kind: 'number', sortable: true, sticky: true, width: 70, align: 'right' },
  { key: 'markNo', label: 'Mark no', kind: 'text', sortable: true, filter: true, sticky: true, width: 110, edit: 'text' },
  { key: 'partNo', label: 'Part No.', kind: 'text', sortable: true, filter: true, width: 90 },
  { key: 'section', label: 'Section', kind: 'text', sortable: true, filter: true, width: 150, edit: 'text' },
  { key: 'lengthMm', label: 'Length (mm)', kind: 'number', sortable: true, filter: true, align: 'right', width: 110, edit: 'text' },
  { key: 'qtyPerSet', label: 'Qty/set', kind: 'number', sortable: true, align: 'right', width: 90, edit: 'text' },
  { key: 'sets', label: 'Sets', kind: 'number', sortable: true, align: 'right', width: 80, edit: 'text' },
  { key: 'totalQty', label: 'Total qty', kind: 'number', sortable: true, align: 'right', width: 100, edit: 'text' },
  { key: 'kgPerM', label: 'kg/m', kind: 'number', sortable: true, align: 'right', width: 90, edit: 'text' },
  { key: 'unitWtKg', label: 'Unit wt (kg)', kind: 'number', sortable: true, align: 'right', width: 110, edit: 'text' },
  { key: 'totalWtKg', label: 'Total wt (kg)', kind: 'number', sortable: true, align: 'right', width: 120 },
  { key: 'description', label: 'Description', kind: 'text', sortable: true, width: 220 },
  { key: 'saleItem', label: 'Sale item (not in structure)', kind: 'text', filter: true, width: 260 },
  { key: 'issues', label: 'Issues', kind: 'text', width: 340 },
];
