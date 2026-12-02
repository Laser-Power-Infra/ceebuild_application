// M-list tracker (Puja 01-12-2026, not_configured_M.json M01–M22). Pure: no I/O.
//  - seedRows(): the JSON as setup_items rows (M21 / M22 also split into one DATA_REQUEST row per line).
//  - autoStatus(): what the app already has, from DB facts (counts), per M code.
//  - effectiveStatus(): a status a user set wins; otherwise the auto status; otherwise the stored one.
// tests/setupItems.test.ts

export const SETUP_STATUSES = ['OPEN', 'IN_PROGRESS', 'WAITING', 'DONE', 'EXCLUDED'] as const;
export type SetupStatus = (typeof SETUP_STATUSES)[number];
export const SETUP_STATUS_LABEL: Record<SetupStatus, string> = {
  OPEN: 'Open',
  IN_PROGRESS: 'In progress',
  WAITING: 'Waiting for data / access',
  DONE: 'Done',
  EXCLUDED: 'Excluded',
};

export interface MItemJson {
  id: string;
  area?: string;
  item: string;
  source?: string;
  tables?: string[];
  current_state?: string;
  required?: string;
  owner?: string;
  priority?: string;
  list?: string[];
}

export interface SetupSeedRow {
  code: string;
  parentCode: string | null;
  kind: 'SETUP' | 'DATA_REQUEST';
  area: string | null;
  title: string;
  currentState: string | null;
  required: string | null;
  owner: string | null;
  priority: string | null;
  status: SetupStatus;
  requestedOn: string | null;
  details: Record<string, unknown> | null;
  sortOrder: number;
}

/** Data the app is still owed by a person (M21 / M22): Home cockpit follow-ups. */
export const DATA_REQUEST_CODES = ['M21', 'M22'];

export function seedRows(doc: { date?: string; missing: MItemJson[] }): SetupSeedRow[] {
  const out: SetupSeedRow[] = [];
  const on = doc.date ?? null;
  doc.missing.forEach((m, i) => {
    const isReq = DATA_REQUEST_CODES.includes(m.id);
    const details: Record<string, unknown> = {};
    if (m.source) details.source = m.source;
    if (m.tables) details.tables = m.tables;
    if (m.list) details.list = m.list;
    out.push({
      code: m.id,
      parentCode: null,
      kind: 'SETUP',
      area: m.area ?? null,
      title: m.item,
      currentState: m.current_state ?? null,
      required: m.required ?? (m.list ? `${m.list.length} data items – see the lines below` : null),
      owner: m.owner ?? null,
      priority: m.priority ?? null,
      status: m.priority === 'none' ? 'EXCLUDED' : isReq ? 'WAITING' : 'OPEN',
      requestedOn: on,
      details: Object.keys(details).length ? details : null,
      sortOrder: (i + 1) * 100,
    });
    // M21 has one line per data item; M22 is a single request.
    const lines = m.list ?? (isReq ? [m.item] : []);
    lines.forEach((t, j) =>
      out.push({
        code: `${m.id}.${String(j + 1).padStart(2, '0')}`,
        parentCode: m.id,
        kind: 'DATA_REQUEST',
        area: m.area ?? null,
        title: t,
        currentState: 'Not received',
        required: null,
        owner: m.owner ?? null,
        priority: m.priority ?? null,
        status: 'WAITING',
        requestedOn: on,
        details: null,
        sortOrder: (i + 1) * 100 + j + 1,
      }),
    );
  });
  return out;
}

/** Counts read from the DB by the server (null = could not be read). */
export interface SetupFacts {
  /** lg_source.snapshot_date of the S4 planning register. */
  s4Snapshot: string | null;
  /** Planning rows flagged FORMULA_RESIDUE / NO_PLANNING_NO (kept as-is, hidden from views and counts). */
  residueExcluded: number | null;
  /** rows_loaded per legacy table (ACTIVE sources only). */
  legacyRows: Record<string, number>;
  derivedActive: number | null;
  derivedExcluded: number | null;
  diffRuleActive: Record<string, boolean>;
  tallyRuns: number | null;
  downloadsFailed: { deleted: number; http500: number; other: number } | null;
  itemsToVerify: number | null;
  dispatchNoPo: number | null;
  partCodes: number | null;
  productionCards: number | null;
  bomCheckRuns: number | null;
}

export interface AutoStatus {
  status: SetupStatus;
  note: string;
}

const loaded = (f: SetupFacts, tables: string[]) => tables.map((t) => ({ t, n: f.legacyRows[t] ?? 0 }));
const allLoaded = (f: SetupFacts, tables: string[]) => loaded(f, tables).every((x) => x.n > 0);
const rowsTxt = (f: SetupFacts, tables: string[]) =>
  loaded(f, tables)
    .map((x) => `${x.t} ${x.n.toLocaleString('en-IN')}`)
    .join(', ');

/** What the app already has for an M item (null = no automatic check; the stored status stands). */
export function autoStatus(code: string, f: SetupFacts): AutoStatus | null {
  switch (code) {
    case 'M01':
      if (f.s4Snapshot === null) return null;
      return /^30-11/.test(f.s4Snapshot) ? { status: 'DONE', note: `S4 loaded from the ${f.s4Snapshot} snapshot` } : { status: 'OPEN', note: `S4 still from: ${f.s4Snapshot}` };
    case 'M02':
      return f.residueExcluded ? { status: 'DONE', note: `${f.residueExcluded} residue rows kept as-is but excluded from every view, count and report` } : null;
    case 'M03': {
      const t = ['lg_indent_domestic', 'lg_indent_export', 'lg_indent_trading', 'lg_rm_ext'];
      if (!allLoaded(f, t)) return { status: 'OPEN', note: `Not fully loaded: ${rowsTxt(f, t)}` };
      return f.diffRuleActive.D17
        ? { status: 'DONE', note: `Loaded as-is (${rowsTxt(f, t)}); weight difference rule D17 (+ D18 order kg) active – Legacy Data → Differences` }
        : { status: 'IN_PROGRESS', note: `Loaded (${rowsTxt(f, t)}); rule D17 not active` };
    }
    case 'M04': {
      const t = ['lg_ad_inout', 'lg_ad_out', 'lg_ad_pi', 'lg_ad_consumption'];
      return allLoaded(f, t) ? { status: 'DONE', note: `Loaded as-is: ${rowsTxt(f, t)}` } : { status: 'OPEN', note: `Not loaded: ${rowsTxt(f, t)}` };
    }
    case 'M05': {
      const t = ['lg_pbi_indent', 'lg_pbi_po', 'lg_pbi_freight'];
      return allLoaded(f, t)
        ? { status: 'IN_PROGRESS', note: `Sheet loaded as-is (${rowsTxt(f, t)}); Power BI Build permission for auto-update still needed` }
        : { status: 'OPEN', note: `Not loaded: ${rowsTxt(f, t)}` };
    }
    case 'M06': {
      const t = ['lg_master_rm', 'lg_master_fg', 'lg_master_section_wt', 'lg_master_consumables'];
      return allLoaded(f, t)
        ? { status: 'DONE', note: `Loaded as-is: ${rowsTxt(f, t)}; MASTER SFG tab is empty in the sheet; costing tabs skipped` }
        : { status: 'OPEN', note: `Not loaded: ${rowsTxt(f, t)}` };
    }
    case 'M07':
      return { status: 'EXCLUDED', note: 'Quotations / costing are not loaded (Puja)' };
    case 'M08': {
      const t = ['lg_purchase_register'];
      return allLoaded(f, t) ? { status: 'IN_PROGRESS', note: `Loaded as-is (${rowsTxt(f, t)}); link to indent and Tally T01 waits for Tally access` } : { status: 'OPEN', note: 'Not loaded' };
    }
    case 'M09':
      if (f.derivedActive === null) return null;
      return f.derivedActive === 0 && (f.derivedExcluded ?? 0) > 0
        ? { status: 'DONE', note: `${f.derivedExcluded} lg_derived_* sources EXCLUDED – no view, rule or report uses them` }
        : { status: 'OPEN', note: `${f.derivedActive} derived sources still active` };
    case 'M10':
    case 'M12':
    case 'M15':
      if (f.tallyRuns === null || f.tallyRuns === 0) return { status: 'WAITING', note: 'No Tally load yet – Tally access awaited' };
      return { status: 'IN_PROGRESS', note: `${f.tallyRuns} Tally loads so far` };
    case 'M11':
      return { status: 'DONE', note: 'Order-wise pending screen: Home → Pending Orders (as on date)' };
    case 'M13':
      if (f.dispatchNoPo === null) return null;
      return f.dispatchNoPo === 0
        ? { status: 'DONE', note: 'Every legacy dispatch line has a PO' }
        : { status: 'IN_PROGRESS', note: `${f.dispatchNoPo.toLocaleString('en-IN')} dispatch lines "PO to be updated" (Legacy Dispatch – Confirm PO); Tally T06 fill waits for Tally` };
    case 'M14':
      if (f.itemsToVerify === null) return null;
      return f.itemsToVerify === 0 ? { status: 'DONE', note: 'No item left to verify' } : { status: 'IN_PROGRESS', note: `${f.itemsToVerify} items TO_VERIFY in the item master` };
    case 'M16': {
      const d = f.downloadsFailed;
      if (!d) return null;
      if (d.http500 + d.other + d.deleted === 0) return { status: 'DONE', note: 'All job cards stored' };
      if (d.http500 + d.other === 0) return { status: 'WAITING', note: `${d.deleted} files deleted from Drive – handover owner to re-share` };
      return { status: 'WAITING', note: `${d.http500 + d.other} still failing (HTTP 500 from Drive, retried 02-12-2026), ${d.deleted} deleted – handover owner to re-share` };
    }
    case 'M17':
      if (f.partCodes === null) return null;
      return { status: 'IN_PROGRESS', note: f.partCodes > 0 ? `${f.partCodes} part codes in the Part Codes master` : 'Part Codes screen built; no part code created yet' };
    case 'M18':
      if (f.productionCards === null) return null;
      return { status: 'IN_PROGRESS', note: `Daily plan + production cards built (${f.productionCards} cards so far); entry screen as specified still pending` };
    case 'M19':
      return { status: 'DONE', note: 'Vendor master + RM receipt discrepancy notice to the vendor (mail / WhatsApp)' };
    case 'M20':
      return { status: 'DONE', note: `BOM auto-check against offers built (${f.bomCheckRuns ?? 0} runs); auto-send switch in Planning Settings` };
    default:
      return null;
  }
}

export function effectiveStatus(stored: string, manual: boolean, auto: AutoStatus | null): SetupStatus {
  const s = (SETUP_STATUSES as readonly string[]).includes(stored) ? (stored as SetupStatus) : 'OPEN';
  if (manual || !auto) return s;
  return auto.status;
}
