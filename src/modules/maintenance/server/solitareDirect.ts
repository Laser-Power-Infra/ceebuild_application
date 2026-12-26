import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';

// Puja 25-12-2026 ("teenon chaaron milaakar bhi koi aisa dispatch nahi gaya?"): Solitare galvanising bills 965, 981,
// 780 (and 959, 952) – each bill's kg and date, every Tally sale / delivery note within 15 days after it, and every
// combination of 1–4 sales (and of the bills) whose kg is within 3 % of a bill or of the bills together. Report only.
const sql = Prisma.sql;
const d = (x: Date | null) => (x ? x.toISOString().slice(0, 10) : '–');

export async function solitareDirect(): Promise<string[]> {
  const bills = await prisma.$queryRaw<{ inv: string; dt: Date; kg: number }[]>(sql`
    SELECT supplier_invoice_no AS inv, min(voucher_date) AS dt, sum(qty_kg)::float AS kg FROM tl_jobwork
    WHERE party_name ~* 'SOLITA' AND supplier_invoice_no ~ '(^|[^0-9])(965|981|780|959|952)([^0-9]|$)' GROUP BY 1 ORDER BY 2`).catch(() => []);
  const out = [`BILLS: ${bills.map((b) => `${b.inv} ${d(b.dt)} ${Math.round(b.kg)} kg`).join('; ') || 'none found in Tally job work'}`];
  if (!bills.length) return out;
  const lo = new Date(Math.min(...bills.map((b) => b.dt.getTime())) - 5 * 86_400_000);
  const hi = new Date(Math.max(...bills.map((b) => b.dt.getTime())) + 20 * 86_400_000);
  const moves = await prisma.$queryRaw<{ src: string; dt: Date; no: string | null; party: string | null; kg: number }[]>(sql`
    SELECT 'SALE' AS src, voucher_date AS dt, voucher_no AS no, party_name AS party,
           sum(CASE WHEN uom ~* '^K' THEN qty WHEN uom ~* '^(MT|TON)' THEN qty * 1000 ELSE 0 END)::float AS kg
      FROM tl_sales WHERE voucher_date BETWEEN ${lo} AND ${hi} AND coalesce(voucher_type, '') !~* 'credit' GROUP BY 1, 2, 3, 4
    UNION ALL
    SELECT 'DN', voucher_date, voucher_no, party_name, sum(weight_kg)::float FROM tl_delivery_note WHERE voucher_date BETWEEN ${lo} AND ${hi} GROUP BY 1, 2, 3, 4
    ORDER BY 2`).catch(() => []);
  const mv = moves.filter((m) => m.kg > 100);
  out.push(`SALES / DN ${d(lo)}..${d(hi)} (>100 kg): ${mv.map((m) => `${m.src} ${d(m.dt).slice(5)} ${m.no ?? ''} ${(m.party ?? '').slice(0, 18)} ${Math.round(m.kg)}`).join('; ')}`.slice(0, 1500));
  // combinations of up to 4 sales within 15 days after the bill, kg within 3 %
  const combos = (target: number, from: Date, list: typeof mv) => {
    const c = list.filter((m) => m.dt >= from && m.dt.getTime() <= from.getTime() + 15 * 86_400_000).slice(0, 30);
    const hits: string[] = [];
    const rec = (i: number, pick: typeof c, sum: number) => {
      if (pick.length && Math.abs(sum - target) <= target * 0.03) hits.push(pick.map((p) => `${p.src} ${d(p.dt).slice(5)} ${p.no ?? ''} ${(p.party ?? '').slice(0, 14)}`).join(' + ') + ` = ${Math.round(sum)}`);
      if (pick.length === 4 || hits.length > 6) return;
      for (let j = i; j < c.length; j++) if (sum + c[j].kg <= target * 1.03) rec(j + 1, [...pick, c[j]], sum + c[j].kg);
    };
    rec(0, [], 0);
    return hits;
  };
  for (const b of bills) out.push(`${b.inv} (${Math.round(b.kg)} kg): ${combos(b.kg, b.dt, mv).join(' | ') || 'no sale / DN combination within 3 %'}`.slice(0, 700));
  const pick = bills.filter((b) => /(^|\D)(965|981|780)(\D|$)/.test(b.inv));
  if (pick.length > 1) {
    const tot = pick.reduce((t, b) => t + b.kg, 0);
    const first = new Date(Math.min(...pick.map((b) => b.dt.getTime())));
    out.push(`965 + 981 + 780 together (${Math.round(tot)} kg): ${combos(tot, first, mv).join(' | ') || 'no sale / DN combination within 3 %'}`.slice(0, 700));
  }
  // Puja 25-12-2026: Solitare 571 / 572 (AD Report remark "Sent to Laser for KGN sales lorry") vs the KGN sales –
  // exact dates, kg and value side by side.
  const sk = await prisma.$queryRaw<{ inv: string; dt: Date; kg: number; amt: number }[]>(sql`
    SELECT supplier_invoice_no AS inv, min(voucher_date) AS dt, sum(qty_kg)::float AS kg, sum(amount)::float AS amt FROM tl_jobwork
    WHERE party_name ~* 'SOLITA' AND supplier_invoice_no ~ '(^|[^0-9])(571|572)([^0-9]|$)' GROUP BY 1 ORDER BY 2`).catch(() => []);
  const kgn = await prisma.$queryRaw<{ dt: Date; no: string | null; item: string | null; kg: number; val: number }[]>(sql`
    SELECT voucher_date AS dt, voucher_no AS no, string_agg(DISTINCT left(item_name, 25), ', ') AS item,
           sum(CASE WHEN uom ~* '^K' THEN qty WHEN uom ~* '^(MT|TON)' THEN qty * 1000 ELSE 0 END)::float AS kg, sum(taxable_value)::float AS val
      FROM tl_sales WHERE party_name ~* 'K\\.?\\s*G\\.?\\s*N' GROUP BY 1, 2 ORDER BY 1`).catch(() => []);
  out.push(`SOLITARE 571/572: ${sk.map((b) => `${b.inv} ${d(b.dt)} ${Math.round(b.kg)} kg Rs ${Math.round(b.amt)}`).join('; ') || 'not in Tally job work'} | KGN SALES: ${kgn.map((k) => `${d(k.dt)} ${k.no ?? ''} ${Math.round(k.kg)} kg Rs ${Math.round(k.val)} [${k.item ?? ''}]`).join('; ') || 'none'}`.slice(0, 1800));
  return out;
}
