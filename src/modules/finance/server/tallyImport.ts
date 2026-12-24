import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { TALLY_REPORTS, forbiddenReport, mapTallyRows, reportDateCol, reportKeys, type MappedRow } from '@/lib/finance/tally';

// Tally store loader (Puja 01-12-2026). Used by scripts/tally_import.ts (exported file) and
// /api/n8n/tally-import (daily auto-sync). Append by GUID, never delete; every run is logged in
// tl_load_run. No connection to Tally is made from the app.
// (No 'server-only' import: the CLI script imports this file too.)

const sql = Prisma.sql;
type Db = typeof prisma | Prisma.TransactionClient;

export interface ImportOptions {
  source: 'FILE' | 'N8N';
  fileName?: string | null;
  asOnDate?: string | null;
  dryRun?: boolean;
  byName?: string | null;
}
export interface ImportResult {
  runId: number | null;
  report: string;
  table: string;
  rowsIn: number;
  inserted: number;
  updated: number;
  unchanged: number;
  skippedBeforeFrom: number;
  rejected: number;
  errors: { row: number; error: string }[];
  dryRun: boolean;
}

function valueSql(type: string, v: string | number | null) {
  if (v === null || v === undefined) return sql`NULL`;
  if (type === 'date') return sql`${String(v)}::date`;
  if (type === 'num') return sql`${String(v)}::numeric`;
  if (type === 'int') return sql`${String(v)}::bigint`;
  return sql`${String(v)}`;
}

/** Load mapped rows of one report. Rows must already be in the report's column shape (see mapTallyRows). */
export async function importTallyRows(code: string, input: Record<string, unknown>[], opts: ImportOptions, db: Db = prisma): Promise<ImportResult> {
  const def = TALLY_REPORTS[String(code).toUpperCase()];
  if (!def) throw new UserError(`Report "${code}" is not imported. Allowed: ${Object.keys(TALLY_REPORTS).join(', ')} (never P&L, balance sheet, costing, quotations, payroll or bank details).`);
  if (forbiddenReport(opts.fileName)) throw new UserError(`File "${opts.fileName}" looks like a report that must not be imported (P&L / balance sheet / costing / quotation / payroll / bank).`);
  if (!Array.isArray(input)) throw new UserError('rows must be an array.');
  if (input.length > 50_000) throw new UserError('Send at most 50,000 rows per call.');
  if (opts.asOnDate && !/^\d{4}-\d{2}-\d{2}$/.test(opts.asOnDate)) throw new UserError('asOnDate must be YYYY-MM-DD.');
  const mapped = mapTallyRows(def.code, input, { asOnDate: opts.asOnDate ?? null });
  const res: ImportResult = {
    runId: null,
    report: def.code,
    table: def.table,
    rowsIn: input.length,
    inserted: 0,
    updated: 0,
    unchanged: 0,
    skippedBeforeFrom: mapped.skipped,
    rejected: mapped.errors.length,
    errors: mapped.errors.slice(0, 200),
    dryRun: !!opts.dryRun,
  };
  if (opts.dryRun) return res;

  const run = await db.tlLoadRun.create({
    data: { reportCode: def.code, source: opts.source, fileName: opts.fileName ?? null, asOnDate: opts.asOnDate ? new Date(`${opts.asOnDate}T00:00:00Z`) : null, rowsIn: input.length, byName: opts.byName ?? null },
  });
  res.runId = run.id;
  const cols = def.cols.map((c) => c.col);
  const keys = reportKeys(def);
  const nonKey = cols.filter((c) => !keys.includes(c));
  const colList = Prisma.raw([...cols, 'raw', 'load_run_id', 'loaded_at'].join(', '));
  const setList = Prisma.raw([...nonKey, 'raw', 'load_run_id', 'loaded_at'].map((c) => `${c} = EXCLUDED.${c}`).join(', '));
  const conflict = Prisma.raw(keys.join(', '));
  const table = Prisma.raw(def.table);
  // VOUCHER: update only when Tally altered the voucher (higher ALTERID). SNAPSHOT: a later export of the same day replaces the figures.
  // MASTER: a ledger / item is rewritten only when one of its values changed in Tally.
  const watch = def.changeCols ?? nonKey;
  const when =
    def.kind === 'VOUCHER'
      ? def.fillCols?.length
        ? // Same ALTERID, but a field the app could not read before now has a value (e-way bill no., fix 15).
          sql`WHERE (EXCLUDED.alter_id IS NOT NULL AND (${table}.alter_id IS NULL OR EXCLUDED.alter_id > ${table}.alter_id)) OR ${Prisma.raw(def.fillCols.map((c) => `(${def.table}.${c} IS NULL AND EXCLUDED.${c} IS NOT NULL)`).join(' OR '))}`
        : sql`WHERE EXCLUDED.alter_id IS NOT NULL AND (${table}.alter_id IS NULL OR EXCLUDED.alter_id > ${table}.alter_id)`
      : sql`WHERE (${Prisma.raw(watch.map((c) => `${def.table}.${c}`).join(', '))}) IS DISTINCT FROM (${Prisma.raw(watch.map((c) => `EXCLUDED.${c}`).join(', '))})`;
  const typeOf = new Map(def.cols.map((c) => [c.col, c.type]));

  const chunk = 200;
  for (let i = 0; i < mapped.rows.length; i += chunk) {
    const part = mapped.rows.slice(i, i + chunk);
    // de-duplicate keys inside one statement (ON CONFLICT cannot touch a row twice)
    const seen = new Map<string, MappedRow>();
    for (const r of part) seen.set(keys.map((k) => String(r[k])).join('|'), r);
    const values = [...seen.values()].map(
      (r) => sql`(${Prisma.join([...cols.map((c) => valueSql(typeOf.get(c)!, r[c] as string | number | null)), sql`${JSON.stringify(r.raw)}::jsonb`, sql`${run.id}`, sql`now()`])})`,
    );
    const out = await db.$queryRaw<{ ins: boolean }[]>(sql`INSERT INTO ${table} (${colList}) VALUES ${Prisma.join(values)}
      ON CONFLICT (${conflict}) DO UPDATE SET ${setList} ${when}
      RETURNING (xmax = 0) AS ins`);
    const ins = out.filter((o) => o.ins).length;
    res.inserted += ins;
    res.updated += out.length - ins;
    res.unchanged += part.length - out.length;
  }
  await db.tlLoadRun.update({
    where: { id: run.id },
    data: { inserted: res.inserted, updated: res.updated, skipped: res.unchanged + res.skippedBeforeFrom, rejected: res.rejected, errors: res.errors as unknown as Prisma.InputJsonValue, finishedAt: new Date() },
  });
  return res;
}

/** Rows, last load and date range per Tally report (finance pages show "Tally Tnn not loaded" when empty). */
export async function tallyStatus() {
  const out: { code: string; spec: string; kind: string; table: string; syncTable: string; label: string; rows: number; from: string | null; to: string | null; lastRun: { id: number; at: string; source: string; rowsIn: number; inserted: number; updated: number; rejected: number } | null }[] = [];
  // Speed 24-12-2026: the 21 reports' count + last run read 8 side by side (were 42 Neon round trips one after another); order kept.
  const defs = Object.values(TALLY_REPORTS);
  const res: (typeof out)[number][] = new Array(defs.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(8, defs.length) }, async () => {
    while (next < defs.length) {
      const i = next++;
      const def = defs[i];
      const t = Prisma.raw(def.table);
      const dc = reportDateCol(def);
      const dcol = Prisma.raw(dc ?? 'NULL::date');
      // A table whose migration is not applied yet counts as 0 rows (never breaks the page).
      const [[s], run] = await Promise.all([
        prisma
          .$queryRaw<{ n: bigint; dmin: Date | null; dmax: Date | null }[]>(sql`SELECT count(*) AS n, min(${dcol}) AS dmin, max(${dcol}) AS dmax FROM ${t}`)
          .catch(() => [{ n: BigInt(0), dmin: null, dmax: null }]),
        prisma.tlLoadRun.findFirst({ where: { reportCode: def.code, dryRun: false }, orderBy: { id: 'desc' } }),
      ]);
      res[i] = {
        code: def.code,
        spec: def.spec,
        kind: def.kind,
        table: def.table,
        syncTable: def.syncTable,
        label: def.label,
        rows: Number(s.n),
        from: s.dmin ? s.dmin.toISOString().slice(0, 10) : null,
        to: s.dmax ? s.dmax.toISOString().slice(0, 10) : null,
        lastRun: run ? { id: run.id, at: run.startedAt.toISOString(), source: run.source, rowsIn: run.rowsIn, inserted: run.inserted, updated: run.updated, rejected: run.rejected } : null,
      };
    }
  }));
  out.push(...res);
  return out;
}
