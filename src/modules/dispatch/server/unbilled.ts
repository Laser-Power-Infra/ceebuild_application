import 'server-only';
import { cache } from 'react';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import type { AuthUser } from '@/lib/auth/server';
import { sameParty as sameName } from '@/lib/stores/tallyIncoming';
import { groupCompanyOf } from '@/lib/accounts/matching';
import { accSettings, sNum } from '@/modules/accounts/server/common';
import { reconSettings } from '@/modules/finance/server/reconcile';
import { partyIdMap } from '@/modules/accounts/server/partyMap';
import {
  dedupeOuts,
  matchOuts,
  unbilledSummary,
  vehicleIn,
  type BillDoc,
  type OutKind,
  type OutLink,
  type OutMove,
  type OutResult,
  type UnbilledSettings,
  isFactoryDispatch,
} from '@/lib/dispatch/unbilled';

// Unbilled dispatch check (Puja 06-12-2026): every OUT of material (app dispatches / galvanising + job-work challans,
// AD Report gate sheet OUT, Tally delivery notes / job-work OUT; server 242 challans not loaded yet) against the Tally
// sales invoices and the returns / job-work receipts (app challans IN, gate sheet IN, Tally job-work IN, inter-company
// purchases). Matching rules in src/lib/dispatch/unbilled.ts. Decisions are fix records of list "unbilled":
// LINK (targetRef INV:<doc ids> / RET:<doc ids>) or NOT_APPLICABLE (sample / replacement / inter-company, reason).
// Rule matches are recorded by runUnbilledAutoLink (scheduler job unbilled-dispatch, or "Run check now").

const sql = Prisma.sql;
export const UNBILLED_LIST = 'unbilled';
export const UNBILLED_HREF = '/dispatch/unbilled';
export const AUTO_UNBILLED_LABEL = 'Auto - unbilled dispatch check';
const safe = <T,>(p: Promise<T[]>, what: string, failed: string[]) =>
  p.catch((e) => {
    console.error(`[unbilled] ${what}`, e);
    failed.push(what);
    return [] as T[];
  });
const ymd = (d: Date | string | null) => (d ? (typeof d === 'string' ? d.slice(0, 10) : d.toISOString().slice(0, 10)) : null);
const istToday = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
/** kg of a Tally line from weight, else qty in KG / MT. */
const KG_SQL = (w: Prisma.Sql | null) => sql`coalesce(${w ?? sql`NULL::numeric`}, CASE
  WHEN upper(regexp_replace(coalesce(uom, ''), '[^A-Za-z]', '', 'g')) IN ('KG', 'KGS', 'KILOGRAM', 'KILOGRAMS') THEN qty
  WHEN upper(regexp_replace(coalesce(uom, ''), '[^A-Za-z]', '', 'g')) IN ('MT', 'MTS', 'TON', 'TONS', 'TONNE', 'TONNES') THEN qty * 1000 END)`;

export async function unbilledSettings(): Promise<UnbilledSettings> {
  const [s, r] = await Promise.all([accSettings().catch(() => ({}) as Awaited<ReturnType<typeof accSettings>>), reconSettings().catch(() => null)]);
  return {
    invoiceDays: sNum(s, 'UNBILLED_INVOICE_DAYS', 15) ?? 15,
    returnDays: sNum(s, 'UNBILLED_RETURN_DAYS', 60) ?? 60,
    awaitDays: sNum(s, 'UNBILLED_AWAIT_DAYS', 7) ?? 7,
    galvGainPct: sNum(s, 'UNBILLED_GALV_GAIN_PCT', 10) ?? 10,
    dupDays: sNum(s, 'UNBILLED_DUP_DAYS', 3) ?? 3,
    tolPct: r?.qtyTolPct ?? 1,
  };
}

/** Latest decision per OUT (UNDONE / REJECTED = none). */
export async function unbilledLinks(): Promise<Map<string, OutLink>> {
  const rows = await prisma.fixRecord.findMany({ where: { listKey: UNBILLED_LIST }, orderBy: [{ fixedAt: 'asc' }, { id: 'asc' }] }).catch(() => []);
  const out = new Map<string, OutLink>();
  for (const r of rows) {
    if (r.status === 'UNDONE' || r.status === 'REJECTED') {
      out.delete(r.rowKey);
      continue;
    }
    const ref = String(r.targetRef ?? '');
    const kind: OutLink['kind'] = r.action === 'NOT_APPLICABLE' ? 'MARK' : ref.startsWith('RET:') ? 'RET' : 'INV';
    const ids = kind === 'MARK' ? [] : ref.replace(/^(INV|RET):/, '').split('+').filter(Boolean);
    out.set(r.rowKey, { outId: r.rowKey, kind, docIds: ids, label: kind === 'MARK' ? `${r.targetLabel ?? 'Marked'}${r.reason ? `: ${r.reason}` : ''}` : r.targetLabel, by: r.fixedByName, pendingAdmin: r.status === 'PENDING_ADMIN' });
  }
  return out;
}

export interface UnbilledData {
  rows: OutResult[];
  settings: UnbilledSettings;
  /** First Tally sales voucher loaded; OUTs before it are not checked. null = Tally sales not loaded. */
  tallyFrom: string | null;
  beforeTally: number;
  /** Galvaniser / job-work sends (mapped, not counted in the tile – Puja 19-12-2026). */
  jobWorkOuts: number;
  notLoaded: string[];
  duplicates: number;
  docs: BillDoc[];
  today: string;
}

async function load(): Promise<UnbilledData> {
  const failed: string[] = [];
  const [settings, links, pidMap, parties, groups] = await Promise.all([
    unbilledSettings(),
    unbilledLinks(),
    partyIdMap().catch(() => new Map<string, number>()),
    prisma.partyMaster.findMany({ select: { id: true, name: true, vendorTypes: true, partyTypes: true } }).catch(() => []),
    prisma.accGroupCompany.findMany({ where: { active: true }, select: { name: true, aliases: true } }).catch(() => []),
  ]);
  const pname = new Map(parties.map((p) => [p.id, p.name]));
  const galvParty = new Set(parties.filter((p) => p.vendorTypes.includes('GALVANISER') || p.partyTypes.some((t) => /galvan/i.test(t))).map((p) => p.id));
  const tallyPid = (n: string | null) => (n ? (pidMap.get(n.trim().toUpperCase()) ?? null) : null);
  const isGroup = (n: string | null) => !!groupCompanyOf(n, groups);

  const [disp, galv, outside, gate, tdn, tjm, sales, scrap, ipur] = await Promise.all([
    // APP dispatches (sales) with the order's party, rate per kg and items
    safe(
      prisma.$queryRaw<{ id: number; d: Date; kg: number | null; vehicle: string | null; invoice_no: string | null; order_id: number; party: string | null; po: string; rate: number | null; items: string | null }[]>(sql`
        SELECT x.id, x.dispatch_date AS d, x.wt_kg::float AS kg, x.vehicle_no AS vehicle, x.invoice_no, x.order_id,
          coalesce(nullif(o.client, ''), dp.party_name) AS party, o.po_number AS po,
          (coalesce(o.basic_value, o.contract_value) / nullif((SELECT sum(p.total_wt_kg) FROM bom_pieces p WHERE p.order_id = o.id AND NOT p.scope_removed AND NOT p.client_supply), 0))::float AS rate,
          (SELECT string_agg(DISTINCT coalesce(pl.description, ''), ' | ') FROM order_po_lines pl WHERE pl.order_id = o.id) AS items
        FROM dispatches x JOIN orders o ON o.id = x.order_id LEFT JOIN "docket-party-name" dp ON dp.id = o.docket_id
        WHERE x.wt_kg > 0`),
      'App dispatches',
      failed,
    ),
    safe(
      prisma.$queryRaw<{ id: number; challan_no: string; direction: string; d: Date; black: number | null; galv: number | null; vendor_id: number | null; order_id: number | null; vehicle: string | null }[]>(sql`
        SELECT id, challan_no, direction, challan_date AS d, black_wt_kg::float AS black, galv_wt_kg::float AS galv, vendor_id, order_id, NULL::text AS vehicle FROM galv_challans`),
      'Galvanising challans',
      failed,
    ),
    safe(
      prisma.$queryRaw<{ id: number; challan_no: string; direction: string; d: Date; party_id: number | null; party_name: string | null; vehicle: string | null; kg: number | null }[]>(sql`
        SELECT c.id, c.challan_no, c.direction, c.challan_date AS d, c.party_id, c.party_name, c.vehicle_no AS vehicle,
          (SELECT sum(l.weight_kg) FROM outside_challan_lines l WHERE l.challan_id = c.id)::float AS kg
        FROM outside_challans c`),
      'Outside job-work challans',
      failed,
    ),
    safe(
      prisma.$queryRaw<{ k: string; d: Date; challan_no: string | null; party_id: number | null; party_raw: string | null; move_type: string; kg: number | null; descr: string | null; secs: string | null }[]>(sql`
        SELECT coalesce(nullif(m.challan_key, ''), m.lg_row_id::text) || '|' || m.move_type || '|' || coalesce(m.move_date::text, '') AS k,
          min(m.move_date) AS d, min(m.challan_no) AS challan_no, min(m.party_id) AS party_id, min(m.party_raw) AS party_raw, m.move_type,
          sum(m.kg)::float AS kg, string_agg(DISTINCT m.description, ' | ') AS descr, string_agg(DISTINCT sx.secs, ' | ') AS secs
        FROM lg_s6_movement m
        LEFT JOIN LATERAL (SELECT string_agg(j.key, ' | ') AS secs
          FROM jsonb_object_keys(CASE WHEN jsonb_typeof(m.by_section) = 'object' THEN m.by_section ELSE '{}'::jsonb END) AS j(key)) sx ON TRUE
        WHERE m.move_date IS NOT NULL AND m.move_type IN ('GI_OUT', 'JOB_OUT', 'DISPATCH_GI', 'DISPATCH_BLACK', 'SCRAP_SALE', 'GI_IN', 'JOB_IN')
        GROUP BY 1, m.move_type`),
      'Gate sheet (AD Report)',
      failed,
    ),
    safe(
      prisma.$queryRaw<{ guid: string; d: Date; no: string | null; party: string | null; vehicle: string | null; kg: number | null; items: string | null; narr: string | null }[]>(sql`
        SELECT guid, min(voucher_date) AS d, min(voucher_no) AS no, min(party_name) AS party, min(vehicle_no) AS vehicle,
          sum(${KG_SQL(sql`weight_kg`)})::float AS kg, string_agg(DISTINCT item_name, ' | ') AS items, min(narration) AS narr
        FROM tl_delivery_note GROUP BY guid`),
      'Tally delivery notes',
      failed,
    ),
    safe(
      prisma.$queryRaw<{ guid: string; d: Date; dir: string | null; no: string | null; challan: string | null; party: string | null; process: string | null; kg: number | null; items: string | null; narr: string | null }[]>(sql`
        SELECT guid, min(voucher_date) AS d, min(direction) AS dir, min(voucher_no) AS no, min(challan_no) AS challan, min(party_name) AS party,
          min(process) AS process, sum(${KG_SQL(sql`weight_kg`)})::float AS kg, string_agg(DISTINCT item_name, ' | ') AS items, min(narration) AS narr
        FROM tl_jobwork_movement GROUP BY guid`),
      'Tally job-work movements',
      failed,
    ),
    safe(
      prisma.$queryRaw<{ guid: string; d: Date; no: string | null; party: string | null; kg: number | null; value: number | null; items: string | null }[]>(sql`
        SELECT guid, min(voucher_date) AS d, min(voucher_no) AS no, min(party_name) AS party, sum(${KG_SQL(null)})::float AS kg,
          sum(taxable_value)::float AS value, string_agg(DISTINCT item_name, ' | ') AS items
        FROM tl_sales WHERE coalesce(voucher_type, '') NOT ILIKE '%credit%' GROUP BY guid`),
      'Tally sales (T01)',
      failed,
    ),
    safe(
      prisma.$queryRaw<{ guid: string; d: Date; no: string | null; party: string | null; kg: number | null; value: number | null; items: string | null }[]>(sql`
        SELECT guid, min(voucher_date) AS d, min(voucher_no) AS no, min(party_name) AS party, sum(${KG_SQL(sql`weight_kg`)})::float AS kg,
          sum(amount)::float AS value, string_agg(DISTINCT item_name, ' | ') AS items
        FROM tl_scrap_sales GROUP BY guid`),
      'Tally scrap sales',
      failed,
    ),
    safe(
      prisma.$queryRaw<{ guid: string; d: Date; no: string | null; party: string | null; kg: number | null; items: string | null }[]>(sql`
        SELECT guid, min(voucher_date) AS d, min(voucher_no) AS no, min(party_name) AS party, sum(${KG_SQL(null)})::float AS kg,
          string_agg(DISTINCT item_name, ' | ') AS items
        FROM tl_purchase GROUP BY guid`),
      'Tally purchases (inter-company receipts)',
      failed,
    ),
  ]);

  // ---- party rate (₹/kg) from its Tally sales, for the value of lots without an order rate
  const partyRate = new Map<string, { kg: number; value: number }>();
  for (const s of sales) {
    if (!s.party || !s.kg || !s.value) continue;
    const k = s.party.trim().toUpperCase();
    const x = partyRate.get(k) ?? { kg: 0, value: 0 };
    x.kg += s.kg;
    x.value += s.value;
    partyRate.set(k, x);
  }
  const rateOfParty = (party: string | null) => {
    if (!party) return null;
    for (const [k, v] of partyRate) if (v.kg > 0 && sameName(k, party)) return Math.round((v.value / v.kg) * 100) / 100;
    return null;
  };
  const items = (s: string | null | undefined) => (s ? s.split(' | ').map((x) => x.trim()).filter(Boolean) : []);

  // ---- OUTs
  const outs: OutMove[] = [];
  const push = (o: Omit<OutMove, 'rsPerKg' | 'rateBasis'> & { orderRate?: number | null }) => {
    const pr = o.orderRate ? null : rateOfParty(o.party);
    const { orderRate, ...rest } = o;
    outs.push({ ...rest, rsPerKg: orderRate ?? pr, rateBasis: orderRate ? 'order PO value / BOM kg' : pr ? "party's Tally sales ₹/kg" : null });
  };
  for (const x of disp) if (x.kg) push({ id: `APP:D${x.id}`, source: 'APP', kind: 'SALE', date: ymd(x.d)!, partyId: null, party: x.party, kg: x.kg, vehicle: x.vehicle ? x.vehicle.toUpperCase().replace(/[^A-Z0-9]/g, '') : null, challanNo: null, invoiceNo: x.invoice_no, items: items(x.items), orderId: x.order_id, orderRate: x.rate && Number.isFinite(x.rate) ? x.rate : null });
  const docs: BillDoc[] = [];
  for (const g of galv) {
    const party = g.vendor_id ? (pname.get(g.vendor_id) ?? null) : null;
    if (g.direction === 'OUT') {
      const kg = g.black ?? g.galv;
      if (kg) push({ id: `APP:G${g.id}`, source: 'APP', kind: 'GALV', date: ymd(g.d)!, partyId: g.vendor_id, party, kg, vehicle: null, challanNo: g.challan_no, invoiceNo: null, items: [], orderId: g.order_id });
    } else {
      const kg = g.black ?? g.galv;
      if (kg) docs.push({ id: `APP:G${g.id}`, type: 'RETURN', date: ymd(g.d)!, partyId: g.vendor_id, party, kg, items: [], docNo: g.challan_no, value: null, source: 'App' });
    }
  }
  for (const c of outside) {
    if (!c.kg) continue;
    const party = c.party_id ? (pname.get(c.party_id) ?? c.party_name) : c.party_name;
    if (c.direction === 'OUT') push({ id: `APP:J${c.id}`, source: 'APP', kind: 'JOBWORK', date: ymd(c.d)!, partyId: c.party_id, party, kg: c.kg, vehicle: c.vehicle ? c.vehicle.toUpperCase().replace(/[^A-Z0-9]/g, '') : null, challanNo: c.challan_no, invoiceNo: null, items: [], orderId: null });
    else docs.push({ id: `APP:J${c.id}`, type: 'RETURN', date: ymd(c.d)!, partyId: c.party_id, party, kg: c.kg, items: [], docNo: c.challan_no, value: null, source: 'App' });
  }
  const GATE_KIND: Record<string, OutKind> = { GI_OUT: 'GALV', JOB_OUT: 'JOBWORK', DISPATCH_GI: 'SALE', DISPATCH_BLACK: 'SALE', SCRAP_SALE: 'SCRAP' };
  for (const r of gate) {
    if (!r.kg || !r.d) continue;
    const party = r.party_id ? (pname.get(r.party_id) ?? r.party_raw) : r.party_raw;
    const it = [...items(r.secs), ...items(r.descr)];
    if (r.move_type.endsWith('_IN')) docs.push({ id: `GATE:${r.k}`, type: 'RETURN', date: ymd(r.d)!, partyId: r.party_id, party, kg: r.kg, items: it, docNo: r.challan_no, value: null, source: 'Gate sheet' });
    else push({ id: `GATE:${r.k}`, source: 'GATE', kind: GATE_KIND[r.move_type] ?? null, date: ymd(r.d)!, partyId: r.party_id, party, kg: r.kg, vehicle: vehicleIn(r.descr), challanNo: r.challan_no, invoiceNo: null, items: it, orderId: null });
  }
  for (const t of tdn) if (t.kg && t.d) push({ id: `TALLY:DN:${t.guid}`, source: 'TALLY', kind: null, date: ymd(t.d)!, partyId: tallyPid(t.party), party: t.party, kg: t.kg, vehicle: t.vehicle ? t.vehicle.toUpperCase().replace(/[^A-Z0-9]/g, '') : vehicleIn(t.narr), challanNo: t.no, invoiceNo: null, items: items(t.items), orderId: null });
  for (const t of tjm) {
    if (!t.kg || !t.d) continue;
    const galvJob = /galv/i.test(t.process ?? '');
    if (/^IN/i.test(t.dir ?? '')) docs.push({ id: `TALLY:JW:${t.guid}`, type: 'RETURN', date: ymd(t.d)!, partyId: tallyPid(t.party), party: t.party, kg: t.kg, items: items(t.items), docNo: t.challan ?? t.no, value: null, source: 'Tally' });
    else push({ id: `TALLY:JW:${t.guid}`, source: 'TALLY', kind: galvJob ? 'GALV' : 'JOBWORK', date: ymd(t.d)!, partyId: tallyPid(t.party), party: t.party, kg: t.kg, vehicle: vehicleIn(t.narr), challanNo: t.challan ?? t.no, invoiceNo: null, items: items(t.items), orderId: null });
  }
  // galvaniser by party master type: an OUT of unknown kind to a galvaniser waits for a return
  for (const o of outs) if (o.kind === null && o.partyId && galvParty.has(o.partyId)) o.kind = 'GALV';

  // ---- bills
  for (const s of sales) if (s.kg && s.d) docs.push({ id: `INV:TS:${s.guid}`, type: 'INVOICE', date: ymd(s.d)!, partyId: tallyPid(s.party), party: s.party, kg: s.kg, items: items(s.items), docNo: s.no, value: s.value, source: 'Tally sales' });
  for (const s of scrap) if (s.kg && s.d) docs.push({ id: `INV:SC:${s.guid}`, type: 'INVOICE', date: ymd(s.d)!, partyId: tallyPid(s.party), party: s.party, kg: s.kg, items: items(s.items), docNo: s.no, value: s.value, source: 'Tally scrap sales' });
  for (const p of ipur) if (p.kg && p.d && isGroup(p.party)) docs.push({ id: `RET:IC:${p.guid}`, type: 'RETURN', date: ymd(p.d)!, partyId: tallyPid(p.party), party: p.party, kg: p.kg, items: items(p.items), docNo: p.no, value: null, source: 'Tally (inter-company)' });

  // ---- coverage: OUTs before the first Tally sales voucher have no bill in the app
  const tallyFrom = sales.length ? sales.map((s) => ymd(s.d)!).sort()[0] : null;
  const same = (a: { partyId: number | null; party: string | null }, b: { partyId: number | null; party: string | null }) => (a.partyId && b.partyId ? a.partyId === b.partyId : sameName(a.party, b.party));
  const { kept, dropped } = dedupeOuts(outs, same, settings);
  // Puja 19-12-2026: galvaniser / job-work sends are mapped (return or direct-to-site option on Fix) but not counted.
  const jobWorkOuts = kept.filter((o) => !isFactoryDispatch(o.kind)).length;
  const checked = tallyFrom ? kept.filter((o) => o.date >= tallyFrom) : [];
  const today = istToday();
  const rows = matchOuts(checked, docs, links, settings, today, same);

  const notLoaded = ['Server 242 challans – not loaded (export not in the app yet)'];
  if (!tallyFrom) notLoaded.push('Tally sales (T01) – not loaded: no OUT can be checked');
  if (!gate.length && !failed.includes('Gate sheet (AD Report)')) notLoaded.push('Gate sheet (AD Report OUT / IN-OUT) – no rows (run scripts/legacy_history.ts)');
  if (!tdn.length) notLoaded.push('Tally delivery notes – not loaded');
  if (!tjm.length) notLoaded.push('Tally job-work movements – not loaded');
  for (const f of failed) notLoaded.push(`${f} – failed to load`);
  return { rows, settings, tallyFrom, beforeTally: kept.length - checked.length, jobWorkOuts, notLoaded, duplicates: dropped.length, docs, today };
}

export const unbilledData = cache(load);
export const unbilledDataFresh = load;

/** Home tile: N lots · X MT · ₹Y (null when Tally sales are not loaded – shown as "–"). */
export async function unbilledTile() {
  const d = await unbilledData();
  if (!d.tallyFrom) return { summary: null, notLoaded: d.notLoaded, asOf: null as string | null };
  const at = await prisma.$queryRaw<{ at: Date | null }[]>(sql`SELECT max(loaded_at) AS at FROM tl_sales`).catch(() => [{ at: null }]);
  return { summary: unbilledSummary(d.rows), notLoaded: d.notLoaded, asOf: at[0]?.at ? at[0].at.toISOString().slice(0, 10) : null };
}

export async function unbilledRow(outId: string) {
  const d = await unbilledDataFresh();
  return { d, r: d.rows.find((x) => x.out.id === outId) ?? null };
}

/**
 * Records the rule matches (one fit) as fix records "Auto - unbilled dispatch check" (status AUTO, edit_logs), so a
 * matched OUT keeps its bill. Scheduler job unbilled-dispatch and "Run check now".
 */
export async function runUnbilledAutoLink(user: AuthUser): Promise<{ linked: number; open: number; red: number }> {
  const d = await unbilledDataFresh();
  const { saveFix } = await import('@/modules/fix/server/records');
  let linked = 0;
  for (const r of d.rows) {
    if (!r.autoNew || !r.match) continue;
    const inv = r.match.docs[0].type === 'INVOICE';
    await saveFix(
      { listKey: UNBILLED_LIST, rowKey: r.out.id, action: 'LINK', ruleOk: true, targetRef: `${inv ? 'INV' : 'RET'}:${r.match.docs.map((x) => x.id).join('+')}`, targetLabel: `${inv ? 'Invoice' : 'Return'} ${r.match.docs.map((x) => x.docNo ?? x.id).join(', ')} – ${r.match.rule}`.slice(0, 300), ruleNote: r.match.why.slice(0, 300), owner: 'Accounts + Dispatch' },
      { ...user, name: `${AUTO_UNBILLED_LABEL} (${user.name})` },
    );
    linked++;
  }
  const s = unbilledSummary(d.rows);
  return { linked, open: s.lots, red: s.red };
}
