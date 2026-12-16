import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { roleParts } from '@/lib/auth/session';

/** Admin only (not Management): Apply approved value. */
const isAdmin = (role: string | null | undefined) => roleParts(role).includes('Admin');
import type { AuthUser } from '@/lib/auth/server';
import { sheetUrl } from '@/lib/legacy/laserPurchaseSync';
import { applyChanges, compareOrder, type AppLine, type Compared, type RegisterRow } from '@/lib/bomRegister/parse';
import { loadMapping } from '@/modules/drawingmap/server/load';
import { fixLineSave } from '@/modules/drawingmap/server/fixLine';
import { registerSource, registerTablesReady } from './sync';

// BOM Register on the order page (rule 251): register rows beside the app BOM (order › BOM) and its drawing links per
// mark (order › Drawings & mapping). Read-only; "Apply approved value" (Admin) goes through Fix line.

type DbRow = {
  id: number;
  order_id: number;
  row_key: string;
  mark: string;
  section: string | null;
  length_mm: unknown;
  qty_per_set: unknown;
  sets: unknown;
  total_qty: unknown;
  kg_per_m: unknown;
  unit_wt_kg: unknown;
  total_wt_kg: unknown;
  description: string | null;
  approved_drg_ids: number[] | null;
  prod_drg_ids: number[] | null;
  pd_page: number | null;
  legacy_uid: string | null;
  legacy_drawing_label: string | null;
  legacy_drawing_url: string | null;
  app_bom_issue: string | null;
  dispatched: unknown;
  balance_qty: unknown;
  balance_wt_kg: unknown;
  balance_basis: string | null;
  check_vs_approved: string | null;
  approved_length_mm: unknown;
  approved_qty_per_set: unknown;
  sheet_row_no: number;
  synced_at: Date;
};

const n = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

const toRow = (r: DbRow): RegisterRow & { id: number } => ({
  id: r.id,
  sheetRowNo: r.sheet_row_no,
  rowKey: r.row_key,
  orderId: r.order_id,
  mark: r.mark,
  section: r.section,
  lengthMm: n(r.length_mm),
  qtyPerSet: n(r.qty_per_set),
  sets: n(r.sets),
  totalQty: n(r.total_qty),
  kgPerM: n(r.kg_per_m),
  unitWtKg: n(r.unit_wt_kg),
  totalWtKg: n(r.total_wt_kg),
  description: r.description,
  approvedDrgIds: r.approved_drg_ids ?? [],
  prodDrgIds: r.prod_drg_ids ?? [],
  pdPage: r.pd_page,
  legacyUid: r.legacy_uid,
  legacyDrawingLabel: r.legacy_drawing_label,
  legacyDrawingUrl: r.legacy_drawing_url,
  appBomIssue: r.app_bom_issue,
  dispatched: n(r.dispatched),
  balanceQty: n(r.balance_qty),
  balanceWtKg: n(r.balance_wt_kg),
  balanceBasis: r.balance_basis,
  checkVsApproved: r.check_vs_approved,
  approvedLengthMm: n(r.approved_length_mm),
  approvedQtyPerSet: n(r.approved_qty_per_set),
});

async function rowsOf(orderId: number) {
  const rs = await prisma.$queryRaw<DbRow[]>`SELECT * FROM bom_register_rows WHERE order_id = ${orderId} ORDER BY sheet_row_no`;
  return rs.map(toRow);
}

export interface RegisterOrderView {
  /** null = ready; else why nothing is shown (not set up / not connected). */
  state: string | null;
  sheetHref: string | null;
  syncedAt: string | null;
  rows: (Compared & { id: number; apply: { lengthMm?: number; qtyPerSet?: number } | null })[];
  onlyInRegister: string[];
  onlyInApp: string[];
  canApply: boolean;
}

export async function registerOrderView(orderId: number, role: string | null): Promise<RegisterOrderView> {
  const src = await registerSource();
  const sheetHref = src.id ? sheetUrl(src.id) : null;
  const empty = (state: string): RegisterOrderView => ({ state, sheetHref, syncedAt: null, rows: [], onlyInRegister: [], onlyInApp: [], canApply: false });
  if (!(await registerTablesReady())) return empty('Register not connected – the BOM Register link is not set up yet (set up by the app on its next start).');
  const reg = await rowsOf(orderId);
  const m = await loadMapping(orderId, { sync: false }).catch(() => null);
  const app: AppLine[] = (m?.rows ?? []).map((r) => ({ pieceId: r.pieceId, markNo: r.markNo, section: r.section, lengthMm: r.lengthMm, qtyPerSet: r.qtyPerSet }));
  const cmp = compareOrder(reg, app);
  const byKey = new Map(reg.map((r) => [r.rowKey, r.id]));
  const last = await prisma.$queryRaw<{ at: Date }[]>`SELECT at FROM bom_register_syncs WHERE status = 'OK' AND kind = 'PULL' ORDER BY id DESC LIMIT 1`.catch(() => []);
  return {
    state: null,
    sheetHref,
    syncedAt: last[0]?.at.toISOString() ?? null,
    rows: cmp.rows.map((c) => ({ ...c, id: byKey.get(c.reg.rowKey)!, apply: applyChanges(c) })),
    onlyInRegister: cmp.onlyInRegister,
    onlyInApp: cmp.onlyInApp,
    canApply: isAdmin(role),
  };
}

/**
 * "Apply approved value" (Admin, one line, after the confirm): the register's approved length / qty per set onto the
 * app BOM line through Fix line (reason names the register row; edit_logs + bom_line_fixes; refused once the indent
 * is issued). Re-checked against the current BOM and register first.
 */
export async function applyRegisterValue(orderId: number, registerRowId: number, user: AuthUser): Promise<string> {
  if (!isAdmin(user.role)) throw new UserError('Only an Admin can apply a register value to the BOM.');
  const v = await registerOrderView(orderId, user.role);
  const row = v.rows.find((r) => r.id === registerRowId);
  if (!row) throw new UserError('This register row is not on the order any more – reload.');
  if (!row.app) throw new UserError(`Mark ${row.reg.mark} is not on the app BOM – nothing to update.`);
  if (!row.apply) throw new UserError(`Mark ${row.reg.mark}: the app BOM already has the approved values.`);
  const f = new FormData();
  f.set('orderId', String(orderId));
  f.set('pieceId', String(row.app.pieceId));
  f.set('mode', 'FIX');
  if (row.apply.lengthMm !== undefined) f.set('lengthMm', String(row.apply.lengthMm));
  if (row.apply.qtyPerSet !== undefined) f.set('qtyPerSet', String(row.apply.qtyPerSet));
  const what = [row.apply.lengthMm !== undefined ? `length ${row.app.lengthMm ?? '–'} → ${row.apply.lengthMm} mm` : null, row.apply.qtyPerSet !== undefined ? `qty/set ${row.app.qtyPerSet ?? '–'} → ${row.apply.qtyPerSet}` : null]
    .filter(Boolean)
    .join(', ');
  f.set('reason', `BOM Register (Google Sheet) row ${row.reg.sheetRowNo}, mark ${row.reg.mark}: approved value applied – ${what}. Register check: ${row.reg.checkVsApproved ?? '–'}`.slice(0, 1000));
  const res = await fixLineSave(f, user);
  return `Mark ${row.reg.mark}: ${what} applied to the app BOM. ${res.message}`.trim();
}

export interface RegisterDrawingsView {
  state: string | null;
  sheetHref: string | null;
  marks: { mark: string; section: string | null; approved: number[]; production: number[]; pdPage: number | null; legacyLabel: string | null; legacyUrl: string | null }[];
}

/** Drawings & mapping: the register's drawing links of the order, by mark. */
export async function registerDrawingsView(orderId: number): Promise<RegisterDrawingsView> {
  const src = await registerSource();
  const sheetHref = src.id ? sheetUrl(src.id) : null;
  if (!(await registerTablesReady())) return { state: 'Register not connected – the BOM Register link is not set up yet.', sheetHref, marks: [] };
  const rows = await rowsOf(orderId);
  return {
    state: null,
    sheetHref,
    marks: rows.map((r) => ({ mark: r.mark, section: r.section, approved: r.approvedDrgIds, production: r.prodDrgIds, pdPage: r.pdPage, legacyLabel: r.legacyDrawingLabel, legacyUrl: r.legacyDrawingUrl })),
  };
}
