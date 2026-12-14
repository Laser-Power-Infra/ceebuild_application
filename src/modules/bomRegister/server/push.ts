import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { serviceAccountConfigured, serviceAccountEmail, serviceAccountSheetsToken } from '@/lib/driveStore';
import { sheetIdFrom } from '@/lib/legacy/laserPurchaseSync';
import { markKey, num } from '@/lib/bomRegister/parse';
import { planPush, touchesValidation, type AppRegisterLine, type PushPlan } from '@/lib/bomRegister/push';
import { loadMapping } from '@/modules/drawingmap/server/load';
import { openOrderIds } from '@/modules/production/server/plan';
import { BOM_REGISTER_TAB_SETTING, registerSource, registerTablesReady } from './sync';

// BOM Register – app → sheet push (rule 251, Puja 14-12-2026). The app fills ONLY its own columns of the sheet named
// by exec_settings BOM_REGISTER_PUSH_SHEET_ID (blank = push off; first a COPY of the register, the live sheet only
// after Puja's go-ahead). Validation columns (App BOM issue, Check vs approved drawing, Approved length / qty per set,
// Validated on) are never written: every write is an exact range of app-owned columns (planPush), checked again by
// touchesValidation before the call. Rows updated in place, new marks appended, marks gone from the app marked
// "REMOVED IN APP" (never deleted). The pull (sync.ts) then mirrors the register back, validation columns included.

export const PUSH_SHEET_SETTING = 'BOM_REGISTER_PUSH_SHEET_ID';
const API = 'https://sheets.googleapis.com/v4/spreadsheets';

export async function pushTarget(): Promise<{ id: string | null; tab: string; problem: string | null }> {
  const [row, src] = await Promise.all([prisma.execSetting.findUnique({ where: { key: PUSH_SHEET_SETTING } }).catch(() => null), registerSource()]);
  const raw = (row?.value ?? '').trim();
  if (!raw) return { id: null, tab: src.tab, problem: `App → sheet push is off – exec setting ${PUSH_SHEET_SETTING} is blank (Admin › Integrations: a COPY of the register first).` };
  const id = sheetIdFrom(raw);
  return id ? { id, tab: src.tab, problem: null } : { id: null, tab: src.tab, problem: `${PUSH_SHEET_SETTING} "${raw.slice(0, 80)}" is not a Google Sheet id or link.` };
}

async function api<T>(token: string, path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API}/${path}`, { ...init, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(init?.headers ?? {}) } });
  if (!res.ok) {
    const j = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    const who = serviceAccountEmail();
    const hint = res.status === 403 || res.status === 404 ? ` – share the sheet as Editor with ${who ?? 'the app service account'}` : '';
    throw new UserError(`Google Sheets ${res.status}: ${j?.error?.message ?? res.statusText}${hint}`.slice(0, 400));
  }
  return (await res.json()) as T;
}

const q = (tab: string) => `'${tab.replace(/'/g, "''")}'`;

/** Header + data rows (displayed values) and the tab's grid size. */
async function readTab(token: string, id: string, tab: string) {
  const meta = await api<{ sheets: { properties: { sheetId: number; title: string; gridProperties: { rowCount: number; columnCount: number } } }[] }>(
    token,
    `${encodeURIComponent(id)}?fields=sheets.properties(sheetId,title,gridProperties(rowCount,columnCount))`,
  );
  const sh = meta.sheets.find((s) => s.properties.title.trim().toLowerCase() === tab.trim().toLowerCase());
  if (!sh) throw new UserError(`Tab "${tab}" not found (exec setting ${BOM_REGISTER_TAB_SETTING}).`);
  const v = await api<{ values?: unknown[][] }>(token, `${encodeURIComponent(id)}/values/${encodeURIComponent(q(sh.properties.title))}?valueRenderOption=FORMATTED_VALUE`);
  const all = v.values ?? [];
  return { title: sh.properties.title, sheetId: sh.properties.sheetId, grid: sh.properties.gridProperties, header: (all[0] ?? []).map((x) => String(x ?? '')), rows: all.slice(1) };
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** Mark-wise dispatched pieces per order: packing lists tied to a dispatch (one per dispatch, lines by mark). */
async function dispatchedByMark(orderIds: number[]): Promise<Map<number, Map<string, number>>> {
  const out = new Map<number, Map<string, number>>();
  if (!orderIds.length) return out;
  const rows = await prisma.$queryRaw<{ order_id: number; mark_no: string; pcs: bigint | number }[]>`
    SELECT p.order_id, l.mark_no, sum(l.pieces) AS pcs
    FROM packing_lists p JOIN packing_list_lines l ON l.packing_list_id = p.id
    WHERE p.dispatch_id IS NOT NULL AND p.order_id = ANY(${orderIds}::int[])
    GROUP BY p.order_id, l.mark_no`.catch(() => []);
  for (const r of rows) {
    const m = out.get(r.order_id) ?? new Map<string, number>();
    m.set(markKey(r.mark_no), (m.get(markKey(r.mark_no)) ?? 0) + Number(r.pcs));
    out.set(r.order_id, m);
  }
  return out;
}

/** The app's lines for the orders: open orders + every order already on the register. */
export async function appLines(extraOrders: number[]): Promise<{ lines: AppRegisterLine[]; orders: Set<number> }> {
  const open = (await openOrderIds().catch(() => [])).map((o) => o.id);
  const ids = [...new Set([...open, ...extraOrders])].sort((a, b) => a - b);
  const disp = await dispatchedByMark(ids);
  const base = (process.env.APP_BASE_URL || process.env.NEXTAUTH_URL || '').replace(/\/+$/, '');
  const link = (label: string, path: string) => ({ label, url: base ? `${base}${path}` : null });
  const lines: AppRegisterLine[] = [];
  const orders = new Set<number>();
  for (const id of ids) {
    const m = await loadMapping(id, { sync: false }).catch(() => null);
    if (!m || !m.rows.length) continue;
    orders.add(id);
    const dm = disp.get(id);
    for (const r of m.rows) {
      if (r.markNo.startsWith('ROW ')) continue;
      const total = r.totalQty ?? (r.qtyPerSet !== null && r.sets !== null ? r.qtyPerSet * r.sets : null);
      const unitWt = r.totalWtKg !== null && total ? r.totalWtKg / total : null;
      const kgm = unitWt !== null && r.lengthMm ? unitWt / (r.lengthMm / 1000) : null;
      const sent = dm ? (dm.get(markKey(r.markNo)) ?? 0) : 0;
      const bal = total !== null ? Math.max(0, total - sent) : null;
      const appFile = r.approved?.file?.id ?? null;
      const page = r.production?.sheet && /^\d+$/.test(r.production.sheet) ? Number(r.production.sheet) : null;
      const prodFile = r.production?.fileId ?? null;
      lines.push({
        orderId: id,
        mark: r.markNo,
        section: r.section,
        values: {
          Section: r.section,
          'Length mm': r.lengthMm,
          'Qty/set': r.qtyPerSet,
          Sets: r.sets,
          'Total qty': total,
          'kg/m': kgm !== null ? r3(kgm) : null,
          'Unit wt kg': unitWt !== null ? r3(unitWt) : null,
          'Total wt kg': r.totalWtKg !== null ? r2(r.totalWtKg) : null,
          Description: r.description,
          'Approved drg id': appFile,
          'Prod drg id': prodFile,
          'PD page': page,
          // The app keeps no Grid (legacy) drawing: the sheet's own legacy cells stay as they are.
          'Legacy uid': undefined,
          'Legacy drawing (Grid)': undefined,
          'Approved drawing (open)': appFile ? link(`Approved #${appFile}`, `/api/drawings/open?id=${appFile}`) : null,
          'Production drawing (open)': prodFile ? link(`PD #${prodFile}${page ? ` p${page}` : ''}`, `/api/drawings/open?id=${prodFile}${page ? `&page=${page}` : ''}`) : null,
          Dispatched: sent,
          'Balance qty': bal,
          'Balance wt kg': bal !== null && unitWt !== null ? r2(bal * unitWt) : null,
          'Balance basis': dm ? `App: ${sent} dispatched (packing lists of dispatches)` : 'App: no mark-wise dispatch record – 0 dispatched',
        },
      });
    }
  }
  return { lines, orders };
}

const nowIst = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 16).replace('T', ' ');

export interface PushResult {
  text: string;
  plan: Pick<PushPlan, 'updated' | 'appended' | 'markedRemoved' | 'addedHeaders'> & { ranges: number };
}

/**
 * One push. dryRun = plan only (against any sheet, e.g. the LIVE register for the "diff vs live" report), nothing
 * written. Otherwise only to the push target (BOM_REGISTER_PUSH_SHEET_ID).
 */
export async function pushRegister(opts: { dryRun?: boolean; sheetId?: string } = {}): Promise<PushResult> {
  if (!serviceAccountConfigured()) throw new UserError('Register not connected – no Google service account on the server (GOOGLE_DRIVE_SA_KEY).');
  const target = opts.sheetId ? { id: sheetIdFrom(opts.sheetId), tab: (await registerSource()).tab, problem: null } : await pushTarget();
  if (!target.id) throw new UserError(target.problem ?? 'No sheet to push to.');
  const token = await serviceAccountSheetsToken();
  const tab = await readTab(token, target.id, target.tab);
  const onSheet = [...new Set(tab.rows.map((r) => num(r[tab.header.findIndex((h) => h.trim().toLowerCase() === 'order')])).filter((n): n is number => !!n && Number.isInteger(n)))];
  const { lines, orders } = await appLines(onSheet);
  const plan = planPush({ header: tab.header, rows: tab.rows }, lines, nowIst(), orders);
  const bad = touchesValidation(plan, tab.header);
  if (bad) throw new Error(`Push refused – ${bad}`);
  const counts = { updated: plan.updated, appended: plan.appended, markedRemoved: plan.markedRemoved, addedHeaders: plan.addedHeaders, ranges: plan.writes.length };
  const summary = `${lines.length} app line(s) of ${orders.size} order(s): ${plan.updated} row(s) updated, ${plan.appended} appended, ${plan.markedRemoved} marked "REMOVED IN APP"${plan.addedHeaders.length ? `, header(s) added: ${plan.addedHeaders.join(', ')}` : ''} – ${plan.writes.length} range(s), validation columns untouched`;
  if (opts.dryRun) return { text: `Dry run on “${tab.title}” of sheet ${target.id}: ${summary}. Nothing written.`, plan: counts };
  // Grow the grid when the appended rows / new headers do not fit.
  const grow: object[] = [];
  if (plan.rowsNeeded > tab.grid.rowCount) grow.push({ appendDimension: { sheetId: tab.sheetId, dimension: 'ROWS', length: plan.rowsNeeded - tab.grid.rowCount + 50 } });
  if (plan.colsNeeded > tab.grid.columnCount) grow.push({ appendDimension: { sheetId: tab.sheetId, dimension: 'COLUMNS', length: plan.colsNeeded - tab.grid.columnCount } });
  if (grow.length) await api(token, `${encodeURIComponent(target.id)}:batchUpdate`, { method: 'POST', body: JSON.stringify({ requests: grow }) });
  for (let i = 0; i < plan.writes.length; i += 500) {
    const data = plan.writes.slice(i, i + 500).map((w) => ({ range: `${q(tab.title)}!${w.range}`, values: w.values }));
    await api(token, `${encodeURIComponent(target.id)}/values:batchUpdate`, { method: 'POST', body: JSON.stringify({ valueInputOption: 'USER_ENTERED', data }) });
  }
  return { text: `Pushed to “${tab.title}” of sheet ${target.id}: ${summary}.`, plan: counts };
}

/** Change marker: latest BOM upload / BOM fix / dispatch / packing list change (for the push after a change). */
export async function lastAppChange(): Promise<Date | null> {
  const r = await prisma.$queryRaw<{ t: Date | null }[]>`
    SELECT greatest(
      (SELECT max(created_at) FROM bom_uploads),
      (SELECT max(updated_at) FROM dispatches),
      (SELECT max(updated_at) FROM packing_lists)
    ) AS t`.catch(() => [{ t: null }]);
  return r[0]?.t ?? null;
}

/** Last successful push time (bom_register_syncs, kind PUSH). */
export async function lastPushAt(): Promise<Date | null> {
  if (!(await registerTablesReady())) return null;
  const r = await prisma.$queryRaw<{ at: Date }[]>`SELECT at FROM bom_register_syncs WHERE status = 'OK' AND kind = 'PUSH' ORDER BY id DESC LIMIT 1`.catch(() => []);
  return r[0]?.at ?? null;
}
