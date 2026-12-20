import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';

// Puja 20-12-2026: "KGN ka check kro, maximum bahar se purchase hua tha, purchase data se milao phle". Report only.
const sql = Prisma.sql;
const d = (x: Date | null) => (x ? x.toISOString().slice(0, 10) : '–');
export async function kgnPurchase(): Promise<string[]> {
  const out: string[] = [];
  const sales = await prisma.$queryRaw<{ ref: string | null; item: string | null; uom: string | null; qty: number | null; val: number | null; d1: Date | null; d2: Date | null; n: number }[]>(sql`
    SELECT order_ref AS ref, item_name AS item, uom, sum(qty)::float AS qty, sum(taxable_value)::float AS val, min(voucher_date) AS d1, max(voucher_date) AS d2, count(DISTINCT voucher_no)::int AS n
    FROM tl_sales WHERE party_name ~* 'K\\.?\\s*G\\.?\\s*N' GROUP BY 1, 2, 3 ORDER BY 1, 2`);
  out.push(`KGN SALES (${sales.length} lines): ${sales.map((s) => `[${s.ref ?? '–'}] ${s.item} ${s.qty} ${s.uom ?? ''} Rs ${Math.round(s.val ?? 0)} ${d(s.d1)}..${d(s.d2)} (${s.n} inv)`).join('; ')}`.slice(0, 1800));
  const pref = await prisma.$queryRaw<{ party: string | null; item: string | null; uom: string | null; qty: number | null; amt: number | null; d1: Date | null; ref: string | null }[]>(sql`
    SELECT party_name AS party, item_name AS item, uom, sum(qty)::float AS qty, sum(amount)::float AS amt, min(voucher_date) AS d1, string_agg(DISTINCT order_ref, ',') AS ref
    FROM tl_purchase WHERE coalesce(order_ref, '') ~* 'KGN|K\\.G\\.N|NBPDCL|(^|[^0-9])(117|118|123)([^0-9]|$)' OR coalesce(narration, '') ~* 'KGN|K\\.G\\.N|NBPDCL'
    GROUP BY 1, 2, 3 ORDER BY 6`);
  out.push(`PURCHASES naming KGN / NBPDCL / 117 / 118 / 123 (${pref.length}): ${pref.map((p) => `${(p.party ?? '').slice(0, 25)} | ${p.item} ${p.qty} ${p.uom ?? ''} Rs ${Math.round(p.amt ?? 0)} ${d(p.d1)} [${p.ref ?? ''}]`).join('; ')}`.slice(0, 1800));
  const pitem = await prisma.$queryRaw<{ party: string | null; item: string | null; uom: string | null; qty: number | null; amt: number | null; d1: Date | null; d2: Date | null }[]>(sql`
    SELECT party_name AS party, item_name AS item, uom, sum(qty)::float AS qty, sum(amount)::float AS amt, min(voucher_date) AS d1, max(voucher_date) AS d2
    FROM tl_purchase WHERE voucher_date BETWEEN '2026-01-01' AND '2026-09-30' AND item_name ~* 'stay|earth|coil|pipe' GROUP BY 1, 2, 3 ORDER BY 6`);
  out.push(`PURCHASES Jan–Sep 2026 of stay / earthing / coil / pipe items (${pitem.length}): ${pitem.map((p) => `${(p.party ?? '').slice(0, 25)} | ${p.item} ${p.qty} ${p.uom ?? ''} Rs ${Math.round(p.amt ?? 0)} ${d(p.d1)}..${d(p.d2)}`).join('; ')}`.slice(0, 1800));
  const o = await prisma.$queryRaw<{ po: string; lines: string | null }[]>(sql`
    SELECT o.po_number AS po, string_agg(coalesce(l.item_name, '') || ' ' || coalesce(l.qty, '') || ' ' || coalesce(l.uom, ''), '; ') AS lines
    FROM orders o LEFT JOIN order_lines l ON l.order_id = o.id WHERE o.po_number ILIKE '%NBPDCL%' GROUP BY 1`).catch(() => []);
  out.push(`APP ORDER: ${o.map((x) => `${x.po}: ${(x.lines ?? '').slice(0, 600)}`).join(' | ') || 'none'}`);
  return out;
}

/** Puja 20-12-2026: "ek aur party se fabricated material aya tha" – fabricated / structural purchases Jan–Aug 2026 by voucher. */
export async function kgnFabPurchase(): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ party: string | null; vno: string | null; inv: string | null; dt: Date | null; item: string | null; qty: number | null; uom: string | null; amt: number | null; ref: string | null; narr: string | null }[]>(sql`
    SELECT party_name AS party, voucher_no AS vno, supplier_invoice_no AS inv, voucher_date AS dt, item_name AS item, sum(qty)::float AS qty, max(uom) AS uom, sum(amount)::float AS amt,
      max(order_ref) AS ref, left(max(narration), 80) AS narr
    FROM tl_purchase WHERE voucher_date BETWEEN '2026-01-01' AND '2026-08-31' AND item_name ~* 'fabricat|structur|stay ?set|v.?cross|cross ?arm|clamp'
    GROUP BY 1, 2, 3, 4, 5 ORDER BY 4`);
  const tot = new Map<string, number>();
  for (const r of rows) tot.set(r.party ?? '', (tot.get(r.party ?? '') ?? 0) + (r.qty ?? 0));
  return [`by party: ${[...tot].map(([p, q]) => `${p.slice(0, 30)} ${Math.round(q)}`).join('; ')}`,
    ...rows.slice(0, 40).map((r) => `${d(r.dt)} | ${(r.party ?? '').slice(0, 28)} | inv ${r.inv ?? r.vno} | ${(r.item ?? '').slice(0, 45)} ${r.qty} ${r.uom ?? ''} Rs ${Math.round(r.amt ?? 0)} | ref ${r.ref ?? '–'} | ${r.narr ?? ''}`)];
}

/** Puja 20-12-2026: "isi date ke aas paas ki purchase check kro" – every purchase 15-05 .. 10-06-2026 (around the KGN earthing buy of 26-05). */
export async function purchasesAround2605(): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ dt: Date | null; party: string | null; inv: string | null; item: string | null; qty: number | null; uom: string | null; amt: number | null; ref: string | null }[]>(sql`
    SELECT voucher_date AS dt, party_name AS party, coalesce(supplier_invoice_no, voucher_no) AS inv, item_name AS item, sum(qty)::float AS qty, max(uom) AS uom, sum(amount)::float AS amt, max(order_ref) AS ref
    FROM tl_purchase WHERE voucher_date BETWEEN '2026-05-15' AND '2026-06-10' GROUP BY 1, 2, 3, 4 ORDER BY 1, 2`);
  const out: string[] = [`purchases 15-05..10-06-2026: ${rows.length} lines`];
  let buf = '';
  for (const r of rows) {
    const x = `${d(r.dt).slice(5)} ${(r.party ?? '').slice(0, 22)} | ${(r.item ?? '').slice(0, 40)} ${r.qty ?? ''} ${r.uom ?? ''} Rs ${Math.round(r.amt ?? 0)}${r.ref ? ` [${r.ref}]` : ''}`;
    if ((buf + x).length > 950) { out.push(buf); buf = ''; }
    buf += (buf ? '; ' : '') + x;
  }
  if (buf) out.push(buf);
  return out;
}

/** Puja 20-12-2026: "isk against bhi SK Indus ki hi bill hoga, recheck kro" – the Professional India clamp bill vs S.K. Industries. */
export async function clampRecheck(): Promise<string[]> {
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>(sql`
    SELECT voucher_date::text AS dt, voucher_no, voucher_type, party_name, party_gstin, supplier_invoice_no, supplier_invoice_date::text AS inv_dt, order_ref, ledger_name, item_name, qty::float, uom, rate::float, amount::float, godown, narration
    FROM tl_purchase WHERE (party_name ~* 'PROFESSIONAL INDIA|S\\.?\\s*K\\.?\\s*INDUSTR') AND voucher_date BETWEEN '2026-04-01' AND '2026-08-31' ORDER BY voucher_date, voucher_no, line_no`);
  const out = rows.map((r) => Object.entries(r).filter(([, v]) => v !== null && v !== '').map(([k, v]) => `${k}=${String(v).slice(0, 80)}`).join(' · ').replace(/=/g, ': '));
  const jw = await prisma.$queryRaw<Record<string, unknown>[]>(sql`SELECT * FROM tl_jobwork WHERE party_name ~* 'PROFESSIONAL INDIA|S\\.?\\s*K\\.?\\s*INDUSTR' LIMIT 10`).catch(() => []);
  out.push(`job-work rows: ${jw.length}${jw.length ? ' – ' + jw.map((r) => `${r.voucher_date} ${r.party_name} ${r.item_name} ${r.qty} ${r.amount ?? ''} ${r.narration ?? ''}`).join('; ').slice(0, 600) : ''}`);
  const gstin = await prisma.$queryRaw<{ party: string | null; gstin: string | null }[]>(sql`SELECT DISTINCT party_name AS party, party_gstin AS gstin FROM tl_purchase WHERE party_name ~* 'PROFESSIONAL INDIA|S\\.?\\s*K\\.?\\s*INDUSTR'`);
  out.unshift(`parties / GSTIN: ${gstin.map((g) => `${g.party} ${g.gstin ?? '–'}`).join('; ')}`);
  return out;
}
