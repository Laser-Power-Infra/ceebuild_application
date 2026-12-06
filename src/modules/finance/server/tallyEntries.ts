import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { TALLY_REPORTS, reportDateCol } from '@/lib/finance/tally';
import { AMOUNT_COLS, KG_COLS, pickCol, type TallySummary } from '@/lib/finance/tallyEntries';

// Summarised view under each Tally tile on Accounts (Puja 06-12-2026): this month vs last month (entries, ₹, kg),
// total, latest as-on for snapshots, top parties. Table / column names come from the report definitions and
// information_schema only (never user input). A table not migrated / loaded = no summary.

const sql = Prisma.sql;
const f = (v: unknown) => (v === null || v === undefined ? null : Number(v));
type Agg = { n: bigint; rs: unknown; kg: unknown };

export async function tallySummaries(): Promise<Map<string, TallySummary>> {
  const defs = Object.values(TALLY_REPORTS);
  const cols = await prisma.$queryRaw<{ table_name: string; column_name: string }[]>(sql`
    SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name LIKE 'tl\_%'`).catch(() => []);
  const byTable = new Map<string, string[]>();
  for (const c of cols) (byTable.get(c.table_name) ?? byTable.set(c.table_name, []).get(c.table_name)!).push(c.column_name);
  const out = new Map<string, TallySummary>();
  await Promise.all(
    defs.map(async (def) => {
      const cs = byTable.get(def.table);
      if (!cs) return;
      const t = Prisma.raw(def.table);
      const amt = pickCol(cs, AMOUNT_COLS);
      const kgc = pickCol(cs, KG_COLS);
      const party = pickCol(cs, ['party_name', 'ledger_name']);
      const dc = reportDateCol(def);
      const rsE = Prisma.raw(amt ? `sum(${amt})::float` : 'NULL::float');
      const kgE = Prisma.raw(kgc ? `sum(${kgc})::float` : 'NULL::float');
      const agg = (a: Agg | undefined) => ({ n: Number(a?.n ?? 0), rs: f(a?.rs), kg: f(a?.kg) });
      try {
        if (def.kind === 'SNAPSHOT' && dc) {
          const d = Prisma.raw(dc);
          const [a] = await prisma.$queryRaw<(Agg & { d: Date | null })[]>(sql`SELECT count(*) AS n, ${rsE} AS rs, ${kgE} AS kg, max(${d}) AS d FROM ${t} WHERE ${d} = (SELECT max(${d}) FROM ${t})`);
          const top = party
            ? await prisma.$queryRaw<{ p: string; rs: unknown; n: bigint }[]>(sql`SELECT ${Prisma.raw(party)} AS p, ${rsE} AS rs, count(*) AS n FROM ${t} WHERE ${d} = (SELECT max(${d}) FROM ${t}) AND ${Prisma.raw(party)} IS NOT NULL GROUP BY 1 ORDER BY 2 DESC NULLS LAST, 3 DESC LIMIT 3`)
            : [];
          out.set(def.table, { table: def.table, kind: def.kind, asOn: a?.d ? a.d.toISOString().slice(0, 10) : null, thisMonth: null, lastMonth: null, total: agg(a), topParties: top.map((x) => ({ party: x.p, rs: f(x.rs), n: Number(x.n) })) });
          return;
        }
        if (def.kind === 'VOUCHER' && dc) {
          const d = Prisma.raw(dc);
          const [a] = await prisma.$queryRaw<(Agg & { tn: bigint; trs: unknown; tkg: unknown; ln: bigint; lrs: unknown; lkg: unknown })[]>(sql`
            SELECT count(*) AS n, ${rsE} AS rs, ${kgE} AS kg,
              count(*) FILTER (WHERE ${d} >= date_trunc('month', CURRENT_DATE)) AS tn,
              ${Prisma.raw(amt ? `sum(${amt}) FILTER (WHERE ${dc} >= date_trunc('month', CURRENT_DATE))::float` : 'NULL::float')} AS trs,
              ${Prisma.raw(kgc ? `sum(${kgc}) FILTER (WHERE ${dc} >= date_trunc('month', CURRENT_DATE))::float` : 'NULL::float')} AS tkg,
              count(*) FILTER (WHERE ${d} >= date_trunc('month', CURRENT_DATE) - interval '1 month' AND ${d} < date_trunc('month', CURRENT_DATE)) AS ln,
              ${Prisma.raw(amt ? `sum(${amt}) FILTER (WHERE ${dc} >= date_trunc('month', CURRENT_DATE) - interval '1 month' AND ${dc} < date_trunc('month', CURRENT_DATE))::float` : 'NULL::float')} AS lrs,
              ${Prisma.raw(kgc ? `sum(${kgc}) FILTER (WHERE ${dc} >= date_trunc('month', CURRENT_DATE) - interval '1 month' AND ${dc} < date_trunc('month', CURRENT_DATE))::float` : 'NULL::float')} AS lkg
            FROM ${t}`);
          const top = party
            ? await prisma.$queryRaw<{ p: string; rs: unknown; n: bigint }[]>(sql`SELECT ${Prisma.raw(party)} AS p, ${rsE} AS rs, count(*) AS n FROM ${t} WHERE ${Prisma.raw(party)} IS NOT NULL GROUP BY 1 ORDER BY 2 DESC NULLS LAST, 3 DESC LIMIT 3`)
            : [];
          out.set(def.table, {
            table: def.table,
            kind: def.kind,
            asOn: null,
            thisMonth: { n: Number(a?.tn ?? 0), rs: f(a?.trs), kg: f(a?.tkg) },
            lastMonth: { n: Number(a?.ln ?? 0), rs: f(a?.lrs), kg: f(a?.lkg) },
            total: agg(a),
            topParties: top.map((x) => ({ party: x.p, rs: f(x.rs), n: Number(x.n) })),
          });
          return;
        }
        const [a] = await prisma.$queryRaw<{ n: bigint }[]>(sql`SELECT count(*) AS n FROM ${t}`);
        out.set(def.table, { table: def.table, kind: def.kind, asOn: null, thisMonth: null, lastMonth: null, total: { n: Number(a?.n ?? 0), rs: null, kg: null }, topParties: [] });
      } catch {
        /* table not migrated yet */
      }
    }),
  );
  return out;
}
