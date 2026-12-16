import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { parseMaxLenMm, parseSaleCategoryInput, saleCategoryCode } from '@/lib/bom/saleItemAdmin';

// Admin › Masters › Sale items (Puja 09-12-2026): the master sale_item_categories (label, match words, unit, active)
// and plan_settings.sale_item_max_len_mm. Add / edit / deactivate only (never deleted); every change in edit_logs.
// Raw SQL: the table comes from migration 20261214180000_sale_item_categories (not in the Prisma client).

export const SALE_ITEM_MIGRATION = '20261214180000_sale_item_categories';
const NOT_SET_UP = `Apply migration ${SALE_ITEM_MIGRATION} first (set up by the app on its next start).`;

export interface SaleCategoryRow {
  id: number;
  code: string;
  label: string;
  terms: string[];
  unit: 'SET' | 'NOS';
  active: boolean;
  updatedAt: string | null;
}

export interface SaleItemAdminView {
  setUp: boolean;
  hasLen: boolean;
  rows: SaleCategoryRow[];
  maxLenMm: number | null;
}

const exists = async (table: string, column?: string) =>
  (
    (await prisma
      .$queryRawUnsafe<{ n: number }[]>(
        column ? `SELECT 1 AS n FROM information_schema.columns WHERE table_name = $1 AND column_name = $2 LIMIT 1` : `SELECT 1 AS n FROM information_schema.tables WHERE table_name = $1 LIMIT 1`,
        ...(column ? [table, column] : [table]),
      )
      .catch(() => [])) as unknown[]
  ).length > 0;

const log = (user: AuthUser, table: string, recordId: number, fieldName: string, oldValue: string | null, newValue: string | null) =>
  prisma.editLog.create({ data: { tableName: table, recordId, fieldName, oldValue, newValue: newValue?.slice(0, 2000) ?? null, ...auditUser(user) } });

export async function saleItemAdminView(): Promise<SaleItemAdminView> {
  const [setUp, hasLen] = await Promise.all([exists('sale_item_categories'), exists('plan_settings', 'sale_item_max_len_mm')]);
  const rows = setUp
    ? await prisma.$queryRawUnsafe<{ id: number; code: string; label: string; match_terms: string[] | null; unit: string; active: boolean; updated_at: Date | null }[]>(
        `SELECT id, code, label, match_terms, unit, active, updated_at FROM sale_item_categories ORDER BY active DESC, label`,
      )
    : [];
  const len = hasLen ? await prisma.$queryRawUnsafe<{ v: number | null }[]>(`SELECT sale_item_max_len_mm AS v FROM plan_settings WHERE id = 1`).catch(() => []) : [];
  return {
    setUp,
    hasLen,
    rows: rows.map((r) => ({ id: Number(r.id), code: r.code, label: r.label, terms: r.match_terms ?? [], unit: r.unit === 'SET' ? 'SET' : 'NOS', active: r.active, updatedAt: r.updated_at ? r.updated_at.toISOString() : null })),
    maxLenMm: len[0]?.v === null || len[0]?.v === undefined ? null : Number(len[0].v),
  };
}

/** Add (no id) or edit a category. Changed fields are logged one by one. */
export async function saveSaleCategory(input: Record<string, unknown>, user: AuthUser): Promise<string> {
  if (!(await exists('sale_item_categories'))) throw new UserError(NOT_SET_UP);
  const v = parseSaleCategoryInput(input);
  if ('error' in v) throw new UserError(v.error);
  const id = Number(input.id) || 0;
  if (!id) {
    const code = saleCategoryCode(v.label);
    const dup = await prisma.$queryRawUnsafe<{ id: number }[]>(`SELECT id FROM sale_item_categories WHERE code = $1 OR lower(label) = lower($2) LIMIT 1`, code, v.label);
    if (dup.length) throw new UserError(`A category "${v.label}" is already there – edit it (or make it active again) instead.`);
    const r = await prisma.$queryRawUnsafe<{ id: number }[]>(
      `INSERT INTO sale_item_categories (code, label, match_terms, unit, active) VALUES ($1, $2, $3::text[], $4, TRUE) RETURNING id`,
      code,
      v.label,
      v.terms,
      v.unit,
    );
    const newId = Number(r[0].id);
    await log(user, 'sale_item_categories', newId, 'ALL_FIELDS', 'NONE (New Record)', JSON.stringify({ code, label: v.label, terms: v.terms, unit: v.unit, active: true }));
    return `Sale item category "${v.label}" added.`;
  }
  const cur = await prisma.$queryRawUnsafe<{ label: string; match_terms: string[] | null; unit: string }[]>(`SELECT label, match_terms, unit FROM sale_item_categories WHERE id = $1`, id);
  if (!cur.length) throw new UserError('Category not found.');
  const dup = await prisma.$queryRawUnsafe<{ id: number }[]>(`SELECT id FROM sale_item_categories WHERE lower(label) = lower($1) AND id <> $2 LIMIT 1`, v.label, id);
  if (dup.length) throw new UserError(`Another category is already called "${v.label}".`);
  const before = { label: cur[0].label, terms: (cur[0].match_terms ?? []).join('; '), unit: cur[0].unit };
  const after = { label: v.label, terms: v.terms.join('; '), unit: v.unit };
  const changed = (Object.keys(after) as (keyof typeof after)[]).filter((k) => before[k] !== after[k]);
  if (!changed.length) return 'Nothing changed.';
  await prisma.$executeRawUnsafe(`UPDATE sale_item_categories SET label = $1, match_terms = $2::text[], unit = $3, updated_at = now() WHERE id = $4`, v.label, v.terms, v.unit, id);
  for (const k of changed) await log(user, 'sale_item_categories', id, k === 'terms' ? 'match_terms' : k, before[k], after[k]);
  return `Sale item category "${v.label}" saved. New BOMs follow it; BOMs already saved keep their tags until re-uploaded.`;
}

/** Deactivate / make active again (never deleted). */
export async function setSaleCategoryActive(id: number, active: boolean, user: AuthUser): Promise<string> {
  if (!(await exists('sale_item_categories'))) throw new UserError(NOT_SET_UP);
  const cur = await prisma.$queryRawUnsafe<{ label: string; active: boolean }[]>(`SELECT label, active FROM sale_item_categories WHERE id = $1`, id);
  if (!cur.length) throw new UserError('Category not found.');
  if (cur[0].active === active) return 'Nothing changed.';
  await prisma.$executeRawUnsafe(`UPDATE sale_item_categories SET active = $1, updated_at = now() WHERE id = $2`, active, id);
  await log(user, 'sale_item_categories', id, 'active', String(cur[0].active), String(active));
  return `"${cur[0].label}" ${active ? 'is active again' : 'deactivated (kept in the master, no longer matched)'}.`;
}

/** Single piece longer than this (mm) quoted per nos / set = sale item; 0 = rule off. */
export async function setSaleItemMaxLen(value: unknown, user: AuthUser): Promise<string> {
  if (!(await exists('plan_settings', 'sale_item_max_len_mm'))) throw new UserError(NOT_SET_UP);
  const mm = parseMaxLenMm(value);
  if (typeof mm !== 'number') throw new UserError(mm.error);
  const cur = await prisma.$queryRawUnsafe<{ v: number | null }[]>(`SELECT sale_item_max_len_mm AS v FROM plan_settings WHERE id = 1`);
  if (!cur.length) throw new UserError('Planning settings row not found.');
  const old = cur[0].v === null ? null : Number(cur[0].v);
  if (old === mm) return 'Nothing changed.';
  await prisma.$executeRawUnsafe(`UPDATE plan_settings SET sale_item_max_len_mm = $1 WHERE id = 1`, mm);
  await log(user, 'plan_settings', 1, 'sale_item_max_len_mm', old === null ? null : String(old), String(mm));
  return mm === 0 ? 'Length rule switched off.' : `Single pieces longer than ${mm} mm (quoted per nos / set) are now sale items.`;
}
