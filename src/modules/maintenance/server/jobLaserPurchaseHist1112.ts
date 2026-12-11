// Project purchase history (Laser Power BI) – rule 245 (Puja 11-12-2026: "Refer this sheet, create a new tab and map it
// as the project historical purchase data"). Input: the Google Sheet "Project Purchase Execution Tracking – Power BI
// Data" downloaded as .xlsx (File › Download › Microsoft Excel). Every tab loaded as-is into laser_purchase_rows under
// one snapshot (laser_purchase_snapshots); PO nos. mapped to app orders by rules only. Loader:
// src/modules/legacy/server/laserPurchase.ts (also used by POST /api/n8n/laser-purchase-import). Page: /sales/laser-purchases.
import type { Client as PgClient } from 'pg';
import { needUser, type JobCtx, type JobReport } from './jobTypes';
import { LASER_PURCHASE_FILE, LASER_PURCHASE_HREF, LASER_PURCHASE_MIGRATION, poKeyOf } from '@/lib/legacy/laserPurchase';

export const LASER_PURCHASE_FILES = [LASER_PURCHASE_FILE];
export const LASER_PURCHASE_LABEL = `Project purchase history (Laser Power BI) – Puja 11-12-2026, rule 245. Input: ${LASER_PURCHASE_FILE} (the Google Sheet "Project Purchase Execution Tracking – Power BI Data" downloaded as .xlsx). Every tab is loaded as-is (row 1 = header, duplicate header names kept apart by column position; About and Summaries & Lists as raw rows with their block titles) into one snapshot – a newer snapshot is added beside the older ones, the same file (sha-256) is never loaded twice. Each VRNO is mapped to an app order only when exactly one order fits by PO no. / order ref alias (else "not a Ceebuild order" / not mapped – never guessed). Values stay in Rs crore as exported. Dry run = rows per tab, header check, value columns and their unit, Ceebuild-mapped / unmapped POs, the "may be cut at 998 rows" warning; Apply = snapshot + rows; Undo deletes the run's snapshot. Page: Sales › Project purchase history (Laser) (${LASER_PURCHASE_HREF}, Admin / Management). Needs migration ${LASER_PURCHASE_MIGRATION}.`;
export const LASER_PURCHASE_INPUT_HELP = 'snapshotDate=2026-12-09 – date of the Power BI snapshot (Empty = the date written in the About tab; Apply is refused when neither gives one).';

const countText = (m: Map<string, number>) => [...m].map(([t, n]) => `${t} (${n})`).join(' · ');

export async function runLaserPurchaseHist1112(ctx: JobCtx): Promise<JobReport> {
  const buf = ctx.files[LASER_PURCHASE_FILE];
  if (!buf) throw new Error(`File not uploaded: ${LASER_PURCHASE_FILE}`);
  const { planLaserLoad, applyLaserLoad } = await import('@/modules/legacy/server/laserPurchase');
  const plan = await planLaserLoad(buf, LASER_PURCHASE_FILE, { snapshotDate: ctx.input?.snapshotDate });
  const report: JobReport = { Summary: [] };
  const sum = (what: string, count: number | string, note = '') => report.Summary.push({ what, count, note });
  const rowsTotal = plan.tabs.reduce((t, x) => t + x.records.length, 0);

  sum('Mode', ctx.apply ? 'APPLY' : 'DRY RUN', ctx.apply ? '' : 'nothing written');
  sum('File', LASER_PURCHASE_FILE, `sha-256 ${plan.hash.slice(0, 16)}…`);
  sum('Snapshot date', plan.snapshotDate ?? '–', plan.dateBasis);
  sum('Already loaded (same file)', plan.dup ? `snapshot #${plan.dup.id}` : 'no', plan.dup ? `${plan.dup.snapshotDate}, by ${plan.dup.loadedBy ?? '–'} – nothing is loaded again` : 'new snapshot');
  sum('Tabs in the file', plan.tabs.length, plan.missingTabs.length ? `not in the file: ${plan.missingTabs.join(', ')}` : 'all 15 expected tabs present');
  sum('Rows to load (all tabs)', rowsTotal, plan.tabs.map((t) => `${t.spec.sheet}: ${t.records.length}`).join(' · '));
  sum('PO nos. (distinct, all tabs)', plan.stats.pos, 'VRNO by poNoKey');
  sum('Ceebuild orders – mapped POs', plan.stats.mapped, 'exactly one app order by PO no. / order ref alias');
  sum('Not mapped – several app orders fit', plan.stats.ambiguous, 'never guessed – see sheet "Not mapped"');
  sum('Not a Ceebuild order', plan.stats.none, "Laser's POs to other vendors");
  for (const w of plan.warnings) sum('Warning', '', w);

  // Per VRNO: the tabs (and rows) it appears in.
  const where = new Map<string, { vrno: string; tabs: Map<string, number> }>();
  for (const t of plan.tabs)
    for (const r of t.records) {
      const k = poKeyOf(r.vrno);
      if (!k) continue;
      const e = where.get(k) ?? { vrno: r.vrno!, tabs: new Map<string, number>() };
      e.tabs.set(t.spec.label, (e.tabs.get(t.spec.label) ?? 0) + 1);
      where.set(k, e);
    }

  report.Tabs = plan.tabs.map((t) => {
    const keys = new Set(t.records.map((r) => poKeyOf(r.vrno)).filter(Boolean));
    const mapped = [...keys].filter((k) => plan.maps.get(k!)?.state === 'MAPPED').length;
    return {
      sheet: t.spec.sheet,
      'page tab': t.spec.label,
      kind: t.spec.raw ? 'raw rows (block titles kept)' : 'table (row 1 = header)',
      rows: t.records.length,
      'header columns': t.cols.length,
      'same header name in several columns': t.dupNames.join(', ') || '–',
      'value columns (unit)': t.cols.filter((c) => c.value).map((c) => `${c.letter} ${c.name} (${c.unit})`).join(' · ') || '–',
      'blocks (raw tabs)': t.spec.raw ? new Set(t.records.map((r) => r.block).filter(Boolean)).size : '',
      POs: keys.size,
      'Ceebuild POs': mapped,
      notes: t.headerNotes.join(' · ') || '',
    };
  });
  report.Columns = plan.tabs.flatMap((t) => t.cols.map((c) => ({ sheet: t.spec.sheet, column: c.letter, header: c.name || '(blank)', 'stored as': c.key, kind: c.value ? 'value' : '', unit: c.unit ?? '' })));
  const mappedRows: Record<string, unknown>[] = [];
  const unmapped: Record<string, unknown>[] = [];
  const notOurs: Record<string, unknown>[] = [];
  for (const [k, e] of [...where].sort((a, b) => a[1].vrno.localeCompare(b[1].vrno))) {
    const m = plan.maps.get(k);
    const o = m?.orderId ? plan.orders.get(m.orderId) : null;
    const tabs = countText(e.tabs);
    if (m?.state === 'MAPPED') mappedRows.push({ VRNO: e.vrno, 'app order #': m.orderId, 'app PO no.': o?.po ?? '–', client: o?.client ?? '–', 'order status': o?.cancel ?? 'live / closed by its dispatches', basis: m.basis, 'tabs (rows)': tabs });
    else if (m?.state === 'AMBIGUOUS') unmapped.push({ VRNO: e.vrno, why: m.basis, 'tabs (rows)': tabs });
    else notOurs.push({ VRNO: e.vrno, 'tabs (rows)': tabs });
  }
  report['Ceebuild POs'] = mappedRows;
  report['Not mapped'] = unmapped;
  report['Not Ceebuild POs'] = notOurs;

  if (ctx.apply) {
    const user = needUser(ctx)!;
    const res = await applyLaserLoad(plan, user.name, user.id);
    sum('Applied', res.snapshotId ? `snapshot #${res.snapshotId}` : '–', res.note);
  }
  return report;
}

/** Undo: the run's snapshot(s) go, their rows with them (ON DELETE CASCADE); the load's edit_logs line stays (audit). */
export async function undoLaserPurchaseHist(c: PgClient, runUser: string): Promise<string> {
  if (!(await c.query("SELECT to_regclass('laser_purchase_snapshots') AS t")).rows[0]?.t) return 'no project purchase snapshot table – nothing to undo';
  const n = (await c.query<{ n: string }>('SELECT count(*) AS n FROM laser_purchase_rows WHERE snapshot_id IN (SELECT id FROM laser_purchase_snapshots WHERE loaded_by = $1)', [runUser])).rows[0]?.n ?? '0';
  const del = await c.query('DELETE FROM laser_purchase_snapshots WHERE loaded_by = $1', [runUser]);
  return `${del.rowCount ?? 0} project purchase snapshot(s) of the run deleted with their ${n} row(s)`;
}
