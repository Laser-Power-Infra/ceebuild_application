// Discovery report for Puja (pure): tables, rows, columns, proposed keys, datasources, page / rule match.

import type { Datasource } from './client';
import type { KeyProposal } from './keys';
import type { PageMatch } from './ruleMap';
import type { KeySpec } from './config';

export interface ReportTable {
  name: string;
  rowCount: number;
  columns: { column: string; cardinality: number; min: unknown; max: unknown }[];
  proposal: KeyProposal | null;
  keyInUse: KeySpec;
  page: string | null;
}

const esc = (s: unknown) => String(s ?? '').replace(/\|/g, '/').replace(/\r?\n/g, ' ');

export function discoveryReport(o: {
  when: string;
  datasetId: string;
  tables: ReportTable[];
  datasources: Datasource[] | null;
  datasourceError?: string | null;
  matches: PageMatch[];
  unmatchedTables: string[];
}): string {
  const md: string[] = [];
  md.push(`# S11 Power BI – CEEBUILD ORDER TO EXECUTION – discovery ${o.when}`, '');
  md.push(`Dataset ${o.datasetId}. ${o.tables.length} tables, ${o.tables.reduce((a, t) => a + t.rowCount, 0).toLocaleString('en-IN')} rows in all.`, '');
  md.push('## Data sources (what the report reads)', '');
  if (o.datasources?.length) {
    md.push('| Type | Looks like | Connection |', '|---|---|---|');
    for (const d of o.datasources) md.push(`| ${esc(d.datasourceType)} | ${esc(d.looksLike)} | ${esc(JSON.stringify(d.connectionDetails))} |`);
  } else md.push(o.datasourceError ? `Not readable: ${o.datasourceError}` : 'None returned.');
  md.push('', '## Tables, rows and proposed keys (please confirm the key per table)', '');
  md.push('| Table | Report page | Rows | Columns | Proposed key | Why | Key in use |', '|---|---|---:|---:|---|---|---|');
  for (const t of o.tables)
    md.push(
      `| ${esc(t.name)} | ${esc(t.page ?? '–')} | ${t.rowCount} | ${t.columns.length} | ${t.proposal?.key ? esc(t.proposal.key.join(' + ')) : 'none'} | ${esc(t.proposal?.basis ?? '')}${t.proposal?.alternatives.length ? ` (also: ${esc(t.proposal.alternatives.map((a) => a.join(' + ')).join('; '))})` : ''} | ${t.keyInUse === 'TBD' ? 'TBD' : esc(t.keyInUse.join(' + '))} |`,
    );
  md.push('', '## Report pages not matched to a table', '');
  const um = o.matches.filter((m) => !m.table);
  md.push(um.length ? um.map((m) => `- ${m.page}`).join('\n') : 'All pages matched.');
  md.push('', '## Tables not matched to a report page', '');
  md.push(o.unmatchedTables.length ? o.unmatchedTables.map((t) => `- ${t}`).join('\n') : 'None.');
  md.push('', '## Columns per table (min / max / distinct values)', '');
  for (const t of o.tables) {
    md.push(`### ${esc(t.name)} (${t.rowCount} rows)`, '', '| Column | Distinct | Min | Max |', '|---|---:|---|---|');
    for (const c of t.columns) md.push(`| ${esc(c.column)} | ${c.cardinality} | ${esc(c.min).slice(0, 40)} | ${esc(c.max).slice(0, 40)} |`);
    md.push('');
  }
  return md.join('\n');
}

/** powerbi_keys.json "keys" block with the proposals filled in for tables still TBD (for Puja / IT to confirm). */
export function proposedKeysJson(tables: ReportTable[]): Record<string, KeySpec> {
  return Object.fromEntries(tables.map((t) => [t.name, t.keyInUse !== 'TBD' ? t.keyInUse : (t.proposal?.key ?? 'TBD')]));
}
