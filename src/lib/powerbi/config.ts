// S11 Power BI source (Puja 01-12-2026): ids, pages, limits and the rule map live in
// scripts/legacy/sources.json, per-table keys in scripts/legacy/powerbi_keys.json. Both are bundled at
// build time, so a change is a commit + deploy (like the other legacy manifests). No secrets here:
// credentials are environment variables only (see auth.ts).

import sources from '../../../scripts/legacy/sources.json';
import keysFile from '../../../scripts/legacy/powerbi_keys.json';

export interface RuleMapEntry {
  what: string;
  pages: string[];
  rules: string[];
}

export interface S11Config {
  source: string;
  name: string;
  owner?: string;
  addedBy?: string;
  powerbi: { groupId: string; reportId: string; datasetId: string };
  tablePrefix: string;
  pages: string[];
  skipTablePrefixes: string[];
  limits: { maxRows: number; maxValues: number; safety: number };
  schedule?: string;
  alertTo: string[];
  alertFrom: string;
  sheetName: string;
  ruleMap: RuleMapEntry[];
}

export type KeySpec = 'TBD' | string[];

export function s11Config(): S11Config {
  const s = (sources.sources as unknown as (Partial<S11Config> & { kind?: string })[]).find((x) => x.kind === 'powerbi' && x.source === 'S11');
  if (!s || !s.powerbi) throw new Error('S11 Power BI source missing in scripts/legacy/sources.json');
  return s as S11Config;
}

/** Key columns for a Power BI table from powerbi_keys.json ("TBD" when not decided / not listed). */
export function keyFor(table: string, keys: Record<string, unknown> = (keysFile as { keys: Record<string, unknown> }).keys): KeySpec {
  const k = keys[table];
  if (Array.isArray(k) && k.length && k.every((c) => typeof c === 'string' && c.trim())) return k as string[];
  return 'TBD';
}

export const allKeys = (): Record<string, KeySpec> =>
  Object.fromEntries(Object.keys((keysFile as { keys: Record<string, unknown> }).keys).map((t) => [t, keyFor(t)]));

/** Alert recipients: POWERBI_ALERT_TO (comma separated) overrides the config list. */
export function alertRecipients(env: NodeJS.ProcessEnv = process.env): string[] {
  const e = (env.POWERBI_ALERT_TO ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  return e.length ? e : s11Config().alertTo;
}
