import type { DataColumn } from '@/components/data-table/types';

export interface DiffViewRow {
  id: number;
  ruleCode: string;
  ruleTitle: string;
  entity: string;
  entityKey: string;
  field: string;
  oldValue: string | null;
  newValue: string | null;
  diff: string | null;
  diffPct: number | null;
  refRows: number;
  source: string | null;
  status: string;
  remarks: string | null;
  reviewedBy: string | null;
}

export interface SourceCountRow {
  id: number;
  sourceCode: string;
  sourceFile: string;
  sourceTab: string;
  legacyTable: string;
  snapshotDate: string | null;
  rowsInFile: number;
  rowsLoaded: number;
  blankRows: number;
  columns: number;
  exceptions: { reason: string; count: number }[];
  lastRunOn: string;
  /** ACTIVE | EXCLUDED (not source data – no view, rule or screen uses it). */
  status: string;
  statusReason: string | null;
}

export interface RuleSummaryRow {
  code: string;
  title: string;
  flagWhen: string | null;
  status: string;
  needs: string | null;
  thresholdPct: number | null;
  thresholdDays: number | null;
  lastRunAt: string | null;
  open: number;
  accepted: number;
  corrected: number;
}

export const DIFF_COLUMNS: DataColumn<DiffViewRow>[] = [
  { key: 'ruleCode', label: 'Rule', kind: 'text', sortable: true, filter: true, sticky: true, width: 70 },
  { key: 'ruleTitle', label: 'What', kind: 'text', filter: true, width: 180 },
  { key: 'entity', label: 'Entity', kind: 'text', filter: true, width: 110 },
  { key: 'entityKey', label: 'Key', kind: 'text', sortable: true, width: 220 },
  { key: 'field', label: 'Field', kind: 'text', filter: true, width: 180 },
  { key: 'oldValue', label: 'Old value (legacy)', kind: 'text', width: 180 },
  { key: 'newValue', label: 'New value', kind: 'text', width: 140 },
  { key: 'diff', label: 'Difference', kind: 'text', filter: true, width: 180 },
  { key: 'diffPct', label: 'Diff %', kind: 'number', sortable: true, align: 'right', width: 80 },
  { key: 'refRows', label: 'Rows', kind: 'number', sortable: true, align: 'right', width: 70 },
  { key: 'source', label: 'Legacy row', kind: 'text', width: 170 },
  { key: 'status', label: 'Status', kind: 'text', sortable: true, filter: true, width: 110, edit: 'select', options: ['open', 'accepted', 'corrected'] },
  { key: 'remarks', label: 'Remarks', kind: 'text', width: 220, edit: 'text' },
  { key: 'reviewedBy', label: 'Reviewed', kind: 'text', width: 160 },
];
