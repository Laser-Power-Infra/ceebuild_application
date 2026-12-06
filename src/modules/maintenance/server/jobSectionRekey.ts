// SECTION_REKEY_0612 (Puja 06-12-2026, points 2 + 5): section names the same everywhere. Keys stored before the 28-11
// key rules ("FT75X40", "L75X75X6", "FL50X8") were never re-keyed, and every planner join (BOM -> indent -> receipt ->
// stock) is an exact key match; the weight fixes need a section master kg/m for the stored key.
//  1. Every stored *section_key is re-keyed with the current key function (FT / FL decided by the section master).
//     section_master rows that now share a key: the locked / standard kg/m row is kept, the others are listed (the
//     table has no active column, so nothing is deactivated there); rm_purchase_items duplicates are deactivated as old
//     spellings. Never deleted. Legacy store tables (lg_*) and the Costing Master are listed only.
//  2. Lot weights: RM_FIX_0612's step (lotWeightStep) – lots typed in MT / outside the limit get the standard kg.
// Every table is copied before the apply (bk_maint<run>_…); Undo puts the keys / weights back from the copy.
import { planMaster, planRekey, rekey, type MasterRow, type StoredKey } from '@/lib/bom/sectionRekey';
import { sectionMasterIndex } from '@/lib/bom/parse';
import { needUser, type JobCtx, type JobReport } from './jobTypes';
import { lotWeightStep } from './jobRmFix';

/** Tables re-keyed (copied before the apply). A *section_key column found elsewhere is listed, not changed. */
export const REKEY_TABLES = [
  'section_master', 'rm_purchase_items', 'master_versions', 'bom_pieces', 'rm_indent_lines', 'rm_receipt_lots', 'rm_store_stock', 'production_entries',
  'approved_drawing_lines', 'item_bom_lines', 'production_jobs', 'inspection_call_lines', 'register_lines', 'part_validations', 'production_logs',
  'part_codes', 'daily_production_entries', 'item_master', 'daily_plan_line', 'production_card', 'production_entry', 'daily_exceptions',
  'vendor_rate_contracts', 'outside_job_cards', 'outside_challan_lines', 'keyway_bin_moves', 'scrap_entries', 'rm_purchase_refs', 'stage_card_lines',
  'cut_piece_stock', 'stock_allocations', 'purchase_line_state', 'purchase_enquiry_lines', 'ready_stock_lots', 'tally_item_map',
  'proposed_vendor_overrides', 'lab_test_results', 'additional_supply_lot_lines', 'dispatch_section_lines', 'supplied_trace', 'flag_allocations',
  'tally_voucher_size', 'legacy_cycle_entries',
] as const;
/** Lot weight step (same copies as RM_FIX_0612). */
export const REKEY_BACKUP = [...REKEY_TABLES, 'wa_outbox', 'vendor_notices'];

const JOB = 'SECTION_REKEY_0612';
const ident = (s: string) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(s)) throw new Error(`bad identifier ${s}`);
  return `"${s}"`;
};
const isUnique = (e: unknown) => /23505|unique/i.test(String((e as { code?: string })?.code ?? '') + String((e as Error)?.message ?? ''));

export async function runSectionRekey(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const { prisma } = await import('@/lib/prisma');
  const { Prisma } = await import('@prisma/client');
  const { unmappedSections } = await import('@/modules/sections/server/keys');

  // ---------------------------------------------------------------- section master
  const mrows = await prisma.sectionMaster.findMany({ orderBy: { id: 'asc' }, select: { id: true, sectionKey: true, label: true, kgPerM: true, kgLocked: true, stdBasis: true, approved: true, sectionType: true } });
  const master: MasterRow[] = mrows.map((r) => ({ ...r, kgPerM: Number(r.kgPerM) }));
  const { renames, merges } = planMaster(master);
  const idx = sectionMasterIndex(master);
  const hasActive = ((await prisma.$queryRaw<{ n: number }[]>(Prisma.sql`SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'section_master' AND column_name = 'active'`).catch(() => []))[0]?.n ?? 0) > 0;

  // ---------------------------------------------------------------- stored keys in every table
  const cols = await prisma.$queryRaw<{ t: string; c: string }[]>(Prisma.sql`SELECT c.table_name AS t, c.column_name AS c FROM information_schema.columns c
      JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
     WHERE c.table_schema = 'public' AND c.column_name LIKE '%section_key' AND c.data_type = 'text' AND c.table_name NOT LIKE 'bk\\_%' AND c.table_name NOT LIKE '\\_%'
     ORDER BY 1, 2`);
  const stored: StoredKey[] = [];
  for (const { t, c } of cols) {
    if (t === 'section_master' || !/^[a-z_][a-z0-9_]*$/.test(t) || !/^[a-z_][a-z0-9_]*$/.test(c)) continue;
    const rows = await prisma.$queryRawUnsafe<{ v: string; n: number }[]>(`SELECT ${ident(c)} AS v, count(*)::int AS n FROM ${ident(t)} WHERE ${ident(c)} IS NOT NULL GROUP BY 1`).catch(() => []);
    for (const r of rows) stored.push({ table: t, column: c, value: r.v, rows: r.n });
  }
  // Costing Master subjects that are section keys (listed only: rows are never edited, a new dated row is added).
  const rateSubjects = await prisma.$queryRaw<{ v: string; n: number }[]>(Prisma.sql`SELECT subject AS v, count(*)::int AS n FROM cost_rates WHERE kind IN ('RM_RATE', 'WASTAGE_PCT', 'RM_SIZE_EXTRA') AND subject <> 'DEFAULT' GROUP BY 1`).catch(() => []);
  for (const r of rateSubjects) stored.push({ table: 'cost_rates', column: 'subject', value: r.v, rows: r.n });

  const { changes, cannotMap } = planRekey(stored, idx);
  const backed = new Set<string>(REKEY_TABLES);
  const actionOf = (t: string) =>
    t === 'cost_rates' ? 'Listed only – Costing Master rows are never edited (add a dated row under the new key)'
    : t.startsWith('lg_') ? 'Listed only – legacy store rows stay as loaded'
    : t === 'rm_purchase_items' ? 'Re-keyed; an old spelling of a key already in the list is deactivated'
    : backed.has(t) ? 'Re-keyed'
    : 'Listed only – table not in the job backup list';

  // ---------------------------------------------------------------- apply
  const changedRows = new Map<string, number>();
  const conflicts: Record<string, unknown>[] = [];
  const masterActions: Record<string, unknown>[] = [];
  const bump = (t: string, n: number) => changedRows.set(t, (changedRows.get(t) ?? 0) + n);
  const log = (tableName: string, fieldName: string, oldValue: string | null, newValue: string) =>
    prisma.editLog.create({ data: { tableName, recordId: 0, fieldName: `${fieldName} (${JOB})`.slice(0, 100), oldValue: oldValue?.slice(0, 20000) ?? null, newValue: newValue.slice(0, 20000), userId: user!.id, userName: user!.name } });

  if (ctx.apply && user) {
    // 1a. Master renames (the new key is free: planMaster groups every row of a key together).
    for (const r of renames) {
      await prisma.$transaction([
        prisma.sectionMaster.update({ where: { id: r.row.id }, data: { sectionKey: r.newKey } }),
        prisma.masterVersion.updateMany({ where: { tableName: 'section_master', recordKey: r.row.sectionKey }, data: { recordKey: r.newKey } }),
        prisma.editLog.create({ data: { tableName: 'section_master', recordId: r.row.id, fieldName: `section_key re-keyed (${JOB})`, oldValue: r.row.sectionKey, newValue: r.newKey, userId: user.id, userName: user.name } }),
      ]);
      bump('section_master', 1);
    }
    // 1b. Merges: deactivate old spellings only when the master has an active column; else listed.
    if (hasActive) {
      for (const m of merges) {
        if (m.keep.sectionKey !== m.key) continue; // kept row on an old spelling: by hand
        for (const o of m.others) {
          await prisma.$executeRawUnsafe(`UPDATE section_master SET active = false WHERE id = $1 AND active IS DISTINCT FROM false`, o.id);
          await prisma.editLog.create({ data: { tableName: 'section_master', recordId: o.id, fieldName: `active – old spelling of ${m.key} (${JOB})`, oldValue: 'true', newValue: 'false', userId: user.id, userName: user.name } });
        }
      }
    }
    // 1c. rm_purchase_items (unique key): rename when free, else the old spelling is deactivated.
    const items = await prisma.rmPurchaseItem.findMany({ select: { id: true, sectionKey: true, active: true } });
    const taken = new Set(items.map((i) => i.sectionKey));
    for (const i of items) {
      const nk = rekey(i.sectionKey, idx);
      if (!nk) continue;
      if (!taken.has(nk)) {
        await prisma.$transaction([
          prisma.rmPurchaseItem.update({ where: { id: i.id }, data: { sectionKey: nk } }),
          prisma.editLog.create({ data: { tableName: 'rm_purchase_items', recordId: i.id, fieldName: `section_key re-keyed (${JOB})`, oldValue: i.sectionKey, newValue: nk, userId: user.id, userName: user.name } }),
        ]);
        taken.delete(i.sectionKey);
        taken.add(nk);
        bump('rm_purchase_items', 1);
      } else if (i.active) {
        await prisma.$transaction([
          prisma.rmPurchaseItem.update({ where: { id: i.id }, data: { active: false } }),
          prisma.editLog.create({ data: { tableName: 'rm_purchase_items', recordId: i.id, fieldName: `active – old spelling of ${nk} (${JOB})`, oldValue: 'true', newValue: 'false', userId: user.id, userName: user.name } }),
        ]);
        bump('rm_purchase_items', 1);
      }
    }
    // 1d. Every other table: one UPDATE per old key; a unique clash falls back to row by row (clashing rows stay).
    const byTable = new Map<string, typeof changes>();
    for (const ch of changes) {
      if (ch.table === 'rm_purchase_items' || actionOf(ch.table) !== 'Re-keyed') continue;
      byTable.set(`${ch.table}|${ch.column}`, [...(byTable.get(`${ch.table}|${ch.column}`) ?? []), ch]);
    }
    for (const [tc, list] of byTable) {
      const [t, c] = tc.split('|');
      const done: string[] = [];
      for (const ch of list) {
        try {
          const n = await prisma.$executeRawUnsafe(`UPDATE ${ident(t)} SET ${ident(c)} = $1 WHERE ${ident(c)} = $2`, ch.newKey, ch.value);
          bump(t, n);
          done.push(`${ch.value} -> ${ch.newKey} (${n})`);
        } catch (e) {
          if (!isUnique(e)) throw e;
          const ids = await prisma.$queryRawUnsafe<{ r: string }[]>(`SELECT ctid::text AS r FROM ${ident(t)} WHERE ${ident(c)} = $1`, ch.value);
          let n = 0;
          for (const { r } of ids) {
            try {
              n += await prisma.$executeRawUnsafe(`UPDATE ${ident(t)} SET ${ident(c)} = $1 WHERE ctid = $2::tid`, ch.newKey, r);
            } catch (e2) {
              if (!isUnique(e2)) throw e2;
              conflicts.push({ Table: t, Column: c, 'Old key': ch.value, 'New key': ch.newKey, Note: 'A row with the new key already exists – this row kept the old key' });
            }
          }
          bump(t, n);
          done.push(`${ch.value} -> ${ch.newKey} (${n} of ${ch.rows})`);
        }
      }
      if (done.length) await log(t, `${c} re-keyed`, null, done.join('; '));
    }
  }

  // ---------------------------------------------------------------- 2. lot weights (after the re-key)
  const w = await lotWeightStep(ctx);

  // ---------------------------------------------------------------- report
  const unmapped = await unmappedSections().catch(() => []);
  const shown = new Set(['bom_pieces', 'rm_indent_lines', 'rm_receipt_lots', 'rm_store_stock']);
  for (const m of merges) {
    masterActions.push({
      'New key': m.key,
      Kept: `${m.keep.label} (${m.keep.sectionKey}) ${m.keep.kgPerM} kg/m${m.keep.kgLocked ? ', locked' : ''}${m.keep.stdBasis ? `, ${m.keep.stdBasis}` : ''}`,
      'Other rows': m.others.map((o) => `${o.label} (${o.sectionKey}) ${o.kgPerM} kg/m`).join('; '),
      'kg/m differ': m.others.some((o) => Math.abs(o.kgPerM - m.keep.kgPerM) > 1e-6) ? 'yes' : '',
      Action: !hasActive ? 'Listed only – section_master has no active column; the other rows stay as old spellings (never deleted)'
        : m.keep.sectionKey !== m.key ? 'Kept row is on an old spelling – fix by hand in Masters › Sections'
        : 'Other rows deactivated as old spellings',
    });
  }
  const changeRows = [
    ...renames.map((r) => ({ Table: 'section_master', Column: 'section_key', 'Old key': r.row.sectionKey, 'New key': r.newKey, Rows: 1, Action: 'Re-keyed (master row renamed)' })),
    ...changes.map((c) => ({ Table: c.table, Column: c.column, 'Old key': c.value, 'New key': c.newKey, Rows: c.rows, Action: actionOf(c.table) })),
  ];
  const tables = [...new Set(changeRows.map((r) => r.Table))];
  return {
    Summary: [
      { Item: 'Mode', Value: ctx.apply ? 'APPLY' : 'DRY RUN – nothing written' },
      { Item: 'Section master rows', Value: master.length },
      { Item: 'Master rows renamed to the current key', Value: renames.length },
      { Item: 'Master keys with duplicate rows (merge – see sheet)', Value: merges.length },
      { Item: 'section_master has an active column', Value: hasActive ? 'yes – old spellings deactivated' : 'no – duplicates listed only' },
      { Item: 'Columns *section_key read', Value: cols.length },
      { Item: 'Old keys to re-key (table + key)', Value: changes.length },
      { Item: ctx.apply ? 'Rows re-keyed' : 'Rows to re-key', Value: ctx.apply ? [...changedRows.values()].reduce((a, b) => a + b, 0) : changes.filter((c) => actionOf(c.table).startsWith('Re-keyed')).reduce((a, c) => a + c.rows, 0) },
      ...tables.map((t) => ({ Item: `  ${t}`, Value: ctx.apply ? (changedRows.get(t) ?? 0) : changeRows.filter((r) => r.Table === t).reduce((a, r) => a + r.Rows, 0) })),
      { Item: 'Rows that kept the old key (unique clash)', Value: conflicts.length },
      { Item: 'Texts that cannot be mapped (no key / key not in the section master)', Value: unmapped.length + cannotMap.filter((c) => !shown.has(c.table)).length },
      { Item: 'Step 2 – receipt weight limit (BOM_CHECK RECEIPT_WT_PCT, ±%)', Value: w.limit },
      { Item: ctx.apply ? 'Step 2 – receipt lots set to the standard kg' : 'Step 2 – receipt lots with a wrong typed kg', Value: ctx.apply ? w.lotsFixed : w.wrong.length },
      { Item: '… of these typed in MT (× 1000 fits)', Value: w.wrong.filter((x) => x.row['Looks like MT']).length },
      { Item: 'Step 2 – lots still without a kg/m (see sheet)', Value: w.noKgm.length },
      { Item: 'Receipts re-checked (no vendor message)', Value: ctx.apply ? w.receiptsRechecked : new Set(w.wrong.map((x) => x.receiptId)).size },
    ],
    'Changed keys': changeRows,
    'Master merges': masterActions,
    'Cannot map': [
      ...unmapped.map((u) => ({ Where: u.where, Text: u.text, 'Stored key': u.key, Rows: u.count, Why: u.key ? 'Key not in the section master' : 'Section not understood – no key' })),
      ...cannotMap.filter((c) => !shown.has(c.table)).map((c) => ({ Where: `${c.table}.${c.column}`, Text: c.value, 'Stored key': c.key, Rows: c.rows, Why: c.why })),
    ],
    'Unique clashes': conflicts,
    'Lot weights': w.wrong.map((x) => x.row),
    'Lots without kg-m': w.noKgm,
  };
}
