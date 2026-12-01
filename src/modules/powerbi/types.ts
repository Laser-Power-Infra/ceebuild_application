// S11 Power BI tab on /admin/legacy (client-safe types).

export interface S11RunRow {
  id: number;
  kind: string;
  status: string;
  startedAt: string;
  finishedAt: string | null;
  triggeredBy: string | null;
  tables: number;
  inserted: number;
  versions: number;
  errors: { step: string; table?: string; message: string }[];
  datasources: { datasourceType: string; looksLike: string; connectionDetails: Record<string, unknown> }[] | null;
  report: string | null;
  notes: string | null;
}

export interface S11TableRow {
  table: string;
  page: string | null;
  legacyTable: string | null;
  pbiRows: number | null;
  columns: number;
  lastExtractRows: number | null;
  lastInserted: number | null;
  lastVersions: number | null;
  lastRefresh: string | null;
  key: string;
  proposedKey: string | null;
  proposedWhy: string | null;
  paging: string | null;
  lastError: string | null;
}

export interface S11RuleRow {
  rule: string;
  what: string | null;
  page: string;
  table: string | null;
  rows: number;
  status: string;
}

export interface S11Overview {
  configured: boolean;
  authMode: string | null;
  missingEnv: string[];
  ids: { groupId: string; reportId: string; datasetId: string };
  schedule: string;
  sheetName: string;
  keysFile: Record<string, 'TBD' | string[]>;
  runs: S11RunRow[];
  tables: S11TableRow[];
  pages: { page: string; table: string | null; how: string | null }[];
  unmatchedTables: string[];
  rules: S11RuleRow[];
  ruleMapPending: S11RuleRow[];
}
