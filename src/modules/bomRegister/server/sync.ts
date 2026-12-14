import 'server-only';
import * as XLSX from 'xlsx';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { serviceAccountConfigured } from '@/lib/driveStore';
import { mailboxDriveEnabled } from '@/lib/mailbox';
import { resolveSheetId, sheetIdFrom, sheetUrl } from '@/lib/legacy/laserPurchaseSync';
import { fetchLaserSheet, sheetAccounts } from '@/modules/legacy/server/laserPurchaseSync';
import { parseRegister, planSync, rowSig, storeKey, type Cell, type ParseResult, type RegisterRow } from '@/lib/bomRegister/parse';

// BOM Register (Google Sheet) – read-only sync (rule 248, Puja 14-12-2026). The sheet is exported as .xlsx from the
// server (app service account first, then the mailbox Drive sign-in – the same path as rule 245), the tab
// BOM_REGISTER_TAB is parsed by header text and mirrored into bom_register_rows. Never writes to the sheet, never
// changes the app BOM. Job bom-register-sync (every 30 min) + Sync now / Test connection on Admin › Integrations.

export const BOM_REGISTER_JOB = 'bom-register-sync';
export const BOM_REGISTER_MIGRATION = '20261221090000_bom_register_link';
export const BOM_REGISTER_SHEET_SETTING = 'BOM_REGISTER_SHEET_ID';
export const BOM_REGISTER_TAB_SETTING = 'BOM_REGISTER_TAB';
const SYNC_BY = 'BOM Register sync (automatic)';

export async function registerTablesReady(): Promise<boolean> {
  const r = await prisma.$queryRaw<{ t: string | null }[]>`SELECT to_regclass('bom_register_rows')::text AS t`.catch(() => [{ t: null }]);
  return !!r[0]?.t;
}

async function setting(key: string): Promise<string | null> {
  const row = await prisma.execSetting.findUnique({ where: { key } }).catch(() => null);
  return row?.value ?? null;
}

export async function registerSource(): Promise<{ id: string | null; tab: string; problem: string | null }> {
  const [sid, tab] = await Promise.all([setting(BOM_REGISTER_SHEET_SETTING), setting(BOM_REGISTER_TAB_SETTING)]);
  const r = resolveSheetId(sid, process.env.BOM_REGISTER_SHEET_ID);
  const problem = r.problem ? r.problem.replace(/LASER_PURCHASE_SHEET_ID/g, BOM_REGISTER_SHEET_SETTING).replace(/20261220130000_laser_purchase_gsheet/g, BOM_REGISTER_MIGRATION) : null;
  return { id: r.id, tab: (tab ?? process.env.BOM_REGISTER_TAB ?? 'BOM Register').trim() || 'BOM Register', problem };
}

/** "Register not connected" when the server has no Google account to read with. */
function notConnected(): string | null {
  if (serviceAccountConfigured() || mailboxDriveEnabled()) return null;
  return 'Register not connected – the server has no Google account to read the sheet with (set GOOGLE_DRIVE_SA_KEY, then share the sheet as Viewer with the service account).';
}

/** The tab's grid with each cell's value and link. */
export function gridOf(buf: Buffer, tab: string): { grid: Cell[][]; firstRowNo: number } | null {
  const wb = XLSX.read(buf, { type: 'buffer', cellDates: false });
  const name = wb.SheetNames.find((n) => n.trim().toLowerCase() === tab.trim().toLowerCase());
  if (!name) return null;
  const ws = wb.Sheets[name];
  if (!ws['!ref']) return { grid: [], firstRowNo: 1 };
  const rg = XLSX.utils.decode_range(ws['!ref']);
  const grid: Cell[][] = [];
  for (let R = rg.s.r; R <= rg.e.r; R++) {
    const row: Cell[] = [];
    for (let C = 0; C <= rg.e.c; C++) {
      const c = ws[XLSX.utils.encode_cell({ r: R, c: C })] as XLSX.CellObject | undefined;
      row.push({ v: c ? (c.v ?? null) : null, link: c?.l?.Target ?? null });
    }
    grid.push(row);
  }
  return { grid, firstRowNo: rg.s.r + 1 };
}

async function readSheet(): Promise<{ parsed: ParseResult; title: string; via: string; sheetId: string; tab: string }> {
  const nc = notConnected();
  if (nc) throw new UserError(nc);
  const src = await registerSource();
  if (!src.id) throw new UserError(src.problem ?? 'Sheet id not set');
  const file = await fetchLaserSheet(src.id);
  const g = gridOf(file.data, src.tab);
  if (!g) throw new UserError(`Tab "${src.tab}" not found in “${file.title}” (exec setting ${BOM_REGISTER_TAB_SETTING}).`);
  const parsed = parseRegister(g.grid, g.firstRowNo);
  if (parsed.missingColumns.length) throw new UserError(`Column(s) ${parsed.missingColumns.join(', ')} not found in row 1 of tab "${src.tab}".`);
  return { parsed, title: file.title, via: file.via, sheetId: src.id, tab: src.tab };
}

const perOrder = (rows: readonly RegisterRow[]) => {
  const m: Record<string, number> = {};
  for (const r of rows) m[r.orderId] = (m[r.orderId] ?? 0) + 1;
  return m;
};
const perOrderText = (m: Record<string, number>) =>
  Object.entries(m)
    .sort((a, b) => Number(a[0]) - Number(b[0]))
    .map(([o, n]) => `${o}→${n}`)
    .join(', ');

/** Test connection: reads the sheet, changes nothing. */
export async function testRegisterConnection(): Promise<string> {
  const s = await readSheet();
  return `Connected via ${s.via}: “${s.title}” › ${s.tab} – ${s.parsed.rows.length} rows, ${Object.keys(perOrder(s.parsed.rows)).length} orders (${perOrderText(perOrder(s.parsed.rows))})${s.parsed.skipped.length ? ` · ${s.parsed.skipped.length} row(s) skipped` : ''}. Nothing saved.`;
}

const dec = (n: number | null) => (n === null ? null : new Prisma.Decimal(n));

async function logSync(e: { by: string; sheetId?: string | null; title?: string | null; status: string; read?: number; ins?: number; upd?: number; rem?: number; skip?: number; per?: Record<string, number> | null; error?: string | null }) {
  await prisma.$executeRaw`INSERT INTO bom_register_syncs (by_name, sheet_id, sheet_title, status, rows_read, inserted, updated, removed, skipped, per_order, error)
    VALUES (${e.by}, ${e.sheetId ?? null}, ${e.title ?? null}, ${e.status}, ${e.read ?? 0}, ${e.ins ?? 0}, ${e.upd ?? 0}, ${e.rem ?? 0}, ${e.skip ?? 0}, ${e.per ? JSON.stringify(e.per) : null}::jsonb, ${e.error ?? null})`.catch(() => undefined);
}

/** One sync: sheet -> parse -> upsert / remove in bom_register_rows (one transaction) -> logged. */
export async function syncBomRegister(opts: { by?: string } = {}): Promise<string> {
  const by = opts.by ?? SYNC_BY;
  if (!(await registerTablesReady())) throw new Error(`BOM Register not set up – apply migration ${BOM_REGISTER_MIGRATION} (Admin › Maintenance › Migrations).`);
  let s: Awaited<ReturnType<typeof readSheet>>;
  try {
    s = await readSheet();
  } catch (e) {
    const msg = (e as Error).message ?? String(e);
    await logSync({ by, status: 'ERROR', error: msg.slice(0, 2000) });
    throw new Error(msg);
  }
  const rows = s.parsed.rows;
  const stored = new Map(
    (await prisma.$queryRaw<{ order_id: number; row_key: string; sig: string }[]>`SELECT order_id, row_key, sig FROM bom_register_rows`).map((r) => [storeKey({ orderId: r.order_id, rowKey: r.row_key }), r.sig]),
  );
  const plan = planSync(rows, stored, rowSig);
  const now = new Date();
  await prisma.$transaction(
    async (tx) => {
      for (const r of [...plan.insert, ...plan.update]) {
        await tx.$executeRaw`INSERT INTO bom_register_rows (order_id, row_key, mark, section, length_mm, qty_per_set, sets, total_qty, kg_per_m, unit_wt_kg, total_wt_kg,
            description, approved_drg_ids, prod_drg_ids, pd_page, legacy_uid, legacy_drawing_label, legacy_drawing_url, app_bom_issue, dispatched,
            balance_qty, balance_wt_kg, balance_basis, check_vs_approved, approved_length_mm, approved_qty_per_set, sheet_row_no, sig, synced_at)
          VALUES (${r.orderId}, ${r.rowKey}, ${r.mark}, ${r.section}, ${dec(r.lengthMm)}, ${dec(r.qtyPerSet)}, ${dec(r.sets)}, ${dec(r.totalQty)}, ${dec(r.kgPerM)},
            ${dec(r.unitWtKg)}, ${dec(r.totalWtKg)}, ${r.description}, ${r.approvedDrgIds}::int[], ${r.prodDrgIds}::int[],
            ${r.pdPage !== null && Number.isInteger(r.pdPage) ? r.pdPage : null}, ${r.legacyUid}, ${r.legacyDrawingLabel}, ${r.legacyDrawingUrl}, ${r.appBomIssue},
            ${dec(r.dispatched)}, ${dec(r.balanceQty)}, ${dec(r.balanceWtKg)}, ${r.balanceBasis}, ${r.checkVsApproved}, ${dec(r.approvedLengthMm)},
            ${dec(r.approvedQtyPerSet)}, ${r.sheetRowNo}, ${rowSig(r)}, ${now})
          ON CONFLICT (order_id, row_key) DO UPDATE SET mark = EXCLUDED.mark, section = EXCLUDED.section, length_mm = EXCLUDED.length_mm,
            qty_per_set = EXCLUDED.qty_per_set, sets = EXCLUDED.sets, total_qty = EXCLUDED.total_qty, kg_per_m = EXCLUDED.kg_per_m,
            unit_wt_kg = EXCLUDED.unit_wt_kg, total_wt_kg = EXCLUDED.total_wt_kg, description = EXCLUDED.description,
            approved_drg_ids = EXCLUDED.approved_drg_ids, prod_drg_ids = EXCLUDED.prod_drg_ids, pd_page = EXCLUDED.pd_page,
            legacy_uid = EXCLUDED.legacy_uid, legacy_drawing_label = EXCLUDED.legacy_drawing_label, legacy_drawing_url = EXCLUDED.legacy_drawing_url,
            app_bom_issue = EXCLUDED.app_bom_issue, dispatched = EXCLUDED.dispatched, balance_qty = EXCLUDED.balance_qty,
            balance_wt_kg = EXCLUDED.balance_wt_kg, balance_basis = EXCLUDED.balance_basis, check_vs_approved = EXCLUDED.check_vs_approved,
            approved_length_mm = EXCLUDED.approved_length_mm, approved_qty_per_set = EXCLUDED.approved_qty_per_set,
            sheet_row_no = EXCLUDED.sheet_row_no, sig = EXCLUDED.sig, synced_at = EXCLUDED.synced_at`;
      }
      for (const k of plan.remove) {
        const i = k.indexOf('|');
        await tx.$executeRaw`DELETE FROM bom_register_rows WHERE order_id = ${Number(k.slice(0, i))} AND row_key = ${k.slice(i + 1)}`;
      }
      // Unchanged rows: only the time they were last seen on the sheet.
      await tx.$executeRaw`UPDATE bom_register_rows SET synced_at = ${now}`;
    },
    { timeout: 120_000 },
  );
  const per = perOrder(rows);
  await logSync({ by, sheetId: s.sheetId, title: s.title, status: 'OK', read: rows.length, ins: plan.insert.length, upd: plan.update.length, rem: plan.remove.length, skip: s.parsed.skipped.length, per });
  return `“${s.title}” › ${s.tab}: ${rows.length} rows read (${perOrderText(per)}) – ${plan.insert.length} inserted, ${plan.update.length} updated, ${plan.unchanged} unchanged, ${plan.remove.length} removed${s.parsed.skipped.length ? `, ${s.parsed.skipped.length} skipped (${s.parsed.skipped.slice(0, 5).map((x) => `row ${x.rowNo}: ${x.why}`).join('; ')})` : ''}. App BOM not changed.`;
}

/** Scheduler entry (job bom-register-sync). */
export const bomRegisterSyncJob = () => syncBomRegister({ by: SYNC_BY });

// ------------------------------------------------------------------ Admin › Integrations

export interface RegisterStatus {
  ready: boolean;
  sheetId: string | null;
  sheetHref: string | null;
  tab: string;
  problem: string | null;
  notConnected: string | null;
  accounts: string[];
  schedule: string | null;
  enabled: boolean;
  last: { at: string; status: string; rowsRead: number; inserted: number; updated: number; removed: number; error: string | null; by: string | null } | null;
  rowsStored: number;
}

export async function registerStatus(): Promise<RegisterStatus> {
  const [ready, src, job] = await Promise.all([registerTablesReady(), registerSource(), prisma.scheduledJob.findUnique({ where: { jobKey: BOM_REGISTER_JOB } }).catch(() => null)]);
  const acc = sheetAccounts();
  let last: RegisterStatus['last'] = null;
  let rowsStored = 0;
  if (ready) {
    const l = await prisma.$queryRaw<{ at: Date; status: string; rows_read: number; inserted: number; updated: number; removed: number; error: string | null; by_name: string | null }[]>`
      SELECT at, status, rows_read, inserted, updated, removed, error, by_name FROM bom_register_syncs ORDER BY id DESC LIMIT 1`.catch(() => []);
    if (l[0]) last = { at: l[0].at.toISOString(), status: l[0].status, rowsRead: l[0].rows_read, inserted: l[0].inserted, updated: l[0].updated, removed: l[0].removed, error: l[0].error, by: l[0].by_name };
    const c = await prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM bom_register_rows`.catch(() => [{ n: BigInt(0) }]);
    rowsStored = Number(c[0]?.n ?? 0);
  }
  return {
    ready: ready && !!job,
    sheetId: src.id,
    sheetHref: src.id ? sheetUrl(src.id) : null,
    tab: src.tab,
    problem: src.problem,
    notConnected: notConnected(),
    accounts: [acc.serviceAccount, acc.mailbox].filter((x): x is string => !!x),
    schedule: job?.schedule ?? null,
    enabled: !!job?.enabled,
    last,
    rowsStored,
  };
}

/** Sync now (Admin): the job's Run now – logged on Admin › Scheduler, in bom_register_syncs and edit_logs. */
export async function syncBomRegisterNow(user: AuthUser): Promise<{ status: string; text: string }> {
  const job = await prisma.scheduledJob.findUnique({ where: { jobKey: BOM_REGISTER_JOB } }).catch(() => null);
  if (!job) throw new UserError(`BOM Register sync not set up yet – apply migration ${BOM_REGISTER_MIGRATION} (Admin › Maintenance › Migrations).`);
  const { runJobNow } = await import('@/modules/scheduler/server/admin');
  const out = await runJobNow(BOM_REGISTER_JOB, user);
  return { status: out.status, text: out.result ?? out.error ?? out.reason ?? '' };
}

/** Admin › Integrations: save the sheet id / link and the tab name (exec_settings; logged). */
export async function saveRegisterSettings(sheet: string, tab: string, user: AuthUser): Promise<string> {
  const id = sheetIdFrom(sheet);
  if (!id) throw new UserError('Not a Google Sheet id or link.');
  const t = tab.trim().slice(0, 100);
  if (!t) throw new UserError('Type the tab name.');
  const who = auditUser(user);
  await prisma.$transaction(async (tx) => {
    for (const [key, value] of [
      [BOM_REGISTER_SHEET_SETTING, id],
      [BOM_REGISTER_TAB_SETTING, t],
    ] as const) {
      const old = await tx.execSetting.findUnique({ where: { key } });
      if (!old) throw new UserError(`Setting ${key} missing – apply migration ${BOM_REGISTER_MIGRATION} first.`);
      if (old.value === value) continue;
      await tx.execSetting.update({ where: { key }, data: { value } });
      await tx.editLog.create({ data: { ...who, tableName: 'exec_settings', recordId: 0, fieldName: key, oldValue: old.value, newValue: value } });
    }
  });
  return `Saved – sheet ${id}, tab "${t}".`;
}
