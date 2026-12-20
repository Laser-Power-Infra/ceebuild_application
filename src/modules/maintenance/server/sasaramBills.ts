import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import type { AuthUser } from '@/lib/auth/server';

// Puja 20-12-2026: "usi k sath map krna" (the bills of planning 104 / 105 go with Sasaram UA26Y-00011) and
// "117 bhi shyd wahi tha". 117 is only reported (her "shayad"); bills are linked by rule only:
// a pending job-work bill of the SAME party, dated 0..JW_LEGACY_WINDOW_DAYS after an IN docket of planning 104 / 105,
// kg within JW_MOVE_KG_TOL_PCT, and the pair is one-to-one (one bill for the docket, one docket for the bill).

const sql = Prisma.sql;
const day = (d: Date | string | null) => (d ? new Date(d).toISOString().slice(0, 10) : '–');
const norm = (s: string | null | undefined) => String(s ?? '').toUpperCase().replace(/[^A-Z]/g, '').replace(/(PVTLTD|PRIVATELIMITED|LIMITED|LTD|COMPANY|CO)$/g, '');

export async function sasaramBills(by: AuthUser): Promise<string[]> {
  const out: string[] = [];
  const order = (await prisma.$queryRaw<{ id: number; po: string }[]>(sql`
    SELECT id, po_number AS po FROM orders WHERE regexp_replace(upper(po_number), '[^A-Z0-9]', '', 'g') LIKE '%UA26Y00011%' ORDER BY id LIMIT 1`))[0];
  if (!order) return ['Sasaram order not found'];

  // 1. Planning 117 – report only
  const d117 = (col: string) => Prisma.raw(`regexp_replace(${col}, '[^0-9]', '', 'g') ~ '117$'`);
  const p117 = await prisma.$queryRaw<{ no: string; lines: number; orders: string | null; items: string | null }[]>(sql`
    SELECT p.planning_no AS no, count(pl.lg_row_id)::int AS lines, string_agg(DISTINCT o.po_no, ', ') AS orders,
      left(string_agg(DISTINCT coalesce(r.vals->>'ITEM', r.vals->>'ITEM DESCRIPTION', r.vals->>'DESCRIPTION', ''), ' | '), 300) AS items
    FROM lg_planning p LEFT JOIN lg_planning_line pl ON pl.planning_id = p.id LEFT JOIN lg_order o ON o.id = pl.lg_order_id
    LEFT JOIN lg_row r ON r.id = pl.lg_row_id
    WHERE ${d117('p.planning_no')} GROUP BY 1 ORDER BY 1`).catch(async () => prisma.$queryRaw<{ no: string; lines: number; orders: string | null; items: string | null }[]>(sql`
    SELECT p.planning_no AS no, count(pl.lg_row_id)::int AS lines, string_agg(DISTINCT o.po_no, ', ') AS orders, NULL::text AS items
    FROM lg_planning p LEFT JOIN lg_planning_line pl ON pl.planning_id = p.id LEFT JOIN lg_order o ON o.id = pl.lg_order_id
    WHERE ${d117('p.planning_no')} GROUP BY 1 ORDER BY 1`));
  out.push(`117 planning: ${p117.map((p) => `"${p.no}" ${p.lines} lines [${p.orders ?? 'no order'}]${p.items ? ` items: ${p.items}` : ''}`).join('; ') || 'none'}`);
  const m117 = await prisma.$queryRaw<{ k: string; dir: string; n: number; kg: number | null; d1: Date | null; d2: Date | null; party: string | null; orders: string | null }[]>(sql`
    SELECT split_part(m.planning_key, '@', 1) AS k, m.direction AS dir, count(*)::int AS n, sum(coalesce(m.kg_legacy, m.kg_std))::float AS kg,
      min(m.move_date) AS d1, max(m.move_date) AS d2, left(string_agg(DISTINCT m.party_raw, ', '), 80) AS party, string_agg(DISTINCT o.po_no, ', ') AS orders
    FROM lg_movement_link m LEFT JOIN lg_order o ON o.id = m.lg_order_id
    WHERE ${d117("split_part(m.planning_key, '@', 1)")} GROUP BY 1, 2 ORDER BY 1, 2`);
  out.push(`117 movement: ${m117.map((m) => `"${m.k}" ${m.dir} ${m.n} lines ${Math.round(m.kg ?? 0)} kg ${day(m.d1)}..${day(m.d2)} (${m.party ?? ''}) [${m.orders ?? 'no order'}]`).join('; ') || 'none'}`);
  const l117 = await prisma.$queryRaw<{ no: string; po: string; order_id: number | null }[]>(sql`SELECT planning_no AS no, po_number AS po, order_id FROM register_planning_lots WHERE ${d117('planning_no')}`);
  out.push(`117 register lots: ${l117.map((l) => `"${l.no}" PO ${l.po}${l.order_id ? ` #${l.order_id}` : ''}`).join('; ') || 'none'}`);
  const dsp117 = await prisma.$queryRaw<{ k: string; n: number; po: string | null; site: string | null }[]>(sql`
    SELECT split_part(planning_key, '@', 1) AS k, count(*)::int AS n, left(string_agg(DISTINCT coalesce(po_raw, suggested_po), ', '), 80) AS po, NULL::text AS site
    FROM lg_dispatch WHERE ${d117("split_part(planning_key, '@', 1)")} GROUP BY 1`).catch(() => []);
  out.push(`117 dispatch: ${dsp117.map((d) => `"${d.k}" ${d.n} lines (PO ${d.po ?? '–'})`).join('; ') || 'none'}`);

  // 2. Bills of the 104 / 105 IN dockets
  const d10x = Prisma.raw(`regexp_replace(split_part(m.planning_key, '@', 1), '[^0-9]', '', 'g') ~ '(104|105)$'`);
  const dockets = await prisma.$queryRaw<{ docket: string; d: Date; party: string | null; party_id: number | null; kg: number | null }[]>(sql`
    SELECT m.challan_no AS docket, m.move_date AS d, max(m.party_raw) AS party, m.party_id, sum(coalesce(m.kg_legacy, m.kg_std))::float AS kg
    FROM lg_movement_link m WHERE ${d10x} AND m.direction = 'IN' AND m.challan_no IS NOT NULL AND m.move_date IS NOT NULL
    GROUP BY 1, 2, 4 ORDER BY 2`);
  const s = await prisma.$queryRaw<{ key: string; num: number | null }[]>(sql`SELECT key, num_value::float AS num FROM acc_settings WHERE key IN ('JW_LEGACY_WINDOW_DAYS', 'JW_MOVE_KG_TOL_PCT')`).catch(() => []);
  const set = (k: string, d: number) => s.find((x) => x.key === k)?.num ?? d;
  const win = set('JW_LEGACY_WINDOW_DAYS', 60), tol = set('JW_MOVE_KG_TOL_PCT', 12);
  out.push(`104/105 IN dockets: ${dockets.length} (${dockets.map((d) => `${d.docket} ${day(d.d)} ${Math.round(d.kg ?? 0)} kg ${(d.party ?? '').slice(0, 20)}`).join('; ').slice(0, 900)})`);

  const { loadJwoData, linkJwBill } = await import('@/modules/accounts/server/jwOrders');
  const data = await loadJwoData();
  const already = data.rows.filter((r) => r.state !== 'PENDING' && r.parts.some((p) => p.orderId === order.id));
  const pend = data.rows.filter((r) => r.state === 'PENDING' && r.match?.rule !== 'REF');
  const t = (x: string | Date) => new Date(x).getTime() / 86400000;
  const pairs: { key: string; docket: string; bill: string; off: number }[] = [];
  for (const dk of dockets) {
    if (!dk.kg) continue;
    for (const r of pend) {
      const kg = r.receipt?.kg ?? r.kg;
      const gap = t(r.receipt?.date ?? r.date) - t(dk.d);
      const sameP = r.partyId && dk.party_id ? r.partyId === dk.party_id : norm(r.party).slice(0, 8) === norm(dk.party).slice(0, 8);
      if (!kg || !sameP || gap < 0 || gap > win) continue;
      const off = (Math.abs(kg - dk.kg) / dk.kg) * 100;
      if (off <= tol) pairs.push({ key: r.key, docket: `${dk.docket}|${day(dk.d)}`, bill: `${r.party} ${r.billNo} ${r.date} ${Math.round(kg)} kg`, off });
    }
  }
  const perBill = new Map<string, number>(), perDocket = new Map<string, number>();
  for (const p of pairs) { perBill.set(p.key, (perBill.get(p.key) ?? 0) + 1); perDocket.set(p.docket, (perDocket.get(p.docket) ?? 0) + 1); }
  const sure = pairs.filter((p) => perBill.get(p.key) === 1 && perDocket.get(p.docket) === 1);
  const unsure = pairs.filter((p) => !sure.includes(p));
  const done: string[] = [];
  for (const p of sure) {
    try { await linkJwBill(p.key, order.id, { ...by, name: `Rule – planning 104 / 105 movement ${p.docket} (Puja 20-12-2026)` } as AuthUser); done.push(`${p.bill} ← ${p.docket}`); }
    catch (e) { done.push(`${p.bill}: NOT linked – ${(e as Error).message}`); }
  }
  out.push(`bills already on Sasaram before: ${already.length}`);
  out.push(`bills linked now: ${done.length}${done.length ? ` – ${done.join('; ').slice(0, 900)}` : ''}`);
  out.push(`bills with more than one fit (left on Fix): ${unsure.length}${unsure.length ? ` – ${unsure.map((p) => `${p.bill} ~ ${p.docket}`).join('; ').slice(0, 700)}` : ''}`);
  return out;
}
