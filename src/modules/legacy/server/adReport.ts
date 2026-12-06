import 'server-only';
import { cache } from 'react';
import { createHash } from 'crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { challanKey, challanSerial } from '@/lib/legacy/s6Map';
import {
  AD_TARGET_LABEL,
  adMarker,
  adMarkerRow,
  adStatus,
  matchAppEntries,
  NEEDS_ORDER,
  planAdRow,
  targetOf,
  type AdPlan,
  type AdRow,
  type AdStatus,
  type AdTarget,
  type AppCand,
  type OldDispatch,
  type S1Ref,
} from '@/lib/legacy/adMap';
import { reconSettings } from '@/modules/finance/server/reconcile';
import { fixStates } from '@/modules/fix/server/records';
import { geminiConfigured } from '@/lib/gemini';
import { accountsAiJson } from '@/lib/accounts/ai';

// Old AD Report → app entries (Puja 06-12-2026). Reads lg_s6_movement (built by scripts/legacy_history.ts step 11b),
// the S1 movement lines and the old dispatch register of the same challan, and every app entry that may already hold
// the row. No double entries: an AD row is never created when an app entry has the same challan no. (any source),
// when the old dispatch register already has it, or when it was created before (marker in the remarks); the S1 lines
// are only the detail (marks, pieces, order) of their AD challan and are never created on their own.

const sql = Prisma.sql;
/** Same date window as the Tally gap links (Puja: ±3 days). */
export const AD_DAY_WINDOW = 3;
export const AD_LIST = 'adreport';
export const adRowKey = (id: number) => `ad:${id}`;

export interface AdView {
  row: AdRow;
  plan: AdPlan;
  status: AdStatus;
  app: ReturnType<typeof matchAppEntries>;
  partyName: string | null;
  partyIsVendor: boolean;
  s1: S1Ref[];
  oldDispatch: OldDispatch[];
}

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const ymd = (d: Date | string | null) => (d ? (typeof d === 'string' ? d.slice(0, 10) : d.toISOString().slice(0, 10)) : null);
const safe = <T,>(p: Promise<T[]>) => p.catch(() => [] as T[]);

export const adReportData = cache(async () => {
  let rowsRaw: { lg_row_id: number; tab: string; move_date: Date | null; challan_no: string | null; challan_key: string | null; party_id: number | null; party_raw: string | null; description: string | null; move_type: string; kg: number | null; amount: number | null; map_status: string; by_section: Record<string, number> | null }[];
  try {
    rowsRaw = await prisma.$queryRaw(sql`SELECT lg_row_id::int AS lg_row_id, tab, move_date, challan_no, challan_key, party_id, party_raw, description, move_type, kg::float AS kg, amount::float AS amount, map_status, by_section FROM lg_s6_movement ORDER BY move_date NULLS LAST, lg_row_id`);
  } catch {
    return null;
  }
  const [rs, take, parties, orders, s1Raw, odRaw, galv, outside, disp, scrap, zinc, rcpt] = await Promise.all([
    reconSettings(),
    prisma.takeoverSettings.findUnique({ where: { id: 1 }, select: { takeoverDate: true } }).catch(() => null),
    prisma.partyMaster.findMany({ select: { id: true, name: true, vendorCode: true } }),
    prisma.order.findMany({ select: { id: true, poNumber: true, client: true, cancelStatus: true }, orderBy: { poNumber: 'asc' } }),
    safe(prisma.$queryRaw<{ challan_no: string; move_date: Date | null; party_id: number | null; direction: string | null; pcs: number | null; kg: number | null; mark_no: string | null; order_id: number | null; lg_order_id: number | null; po_no: string | null }[]>(sql`
      SELECT m.challan_no, m.move_date, m.party_id, m.direction, m.pcs::float AS pcs, coalesce(m.kg_std, m.kg_legacy)::float AS kg, im.mark_no, lo.order_id, lo.id AS lg_order_id, lo.po_no
      FROM lg_movement_link m LEFT JOIN item_master im ON im.id = m.item_id LEFT JOIN lg_order lo ON lo.id = m.lg_order_id
      WHERE m.challan_no IS NOT NULL AND m.source = 'S1'`)),
    safe(prisma.$queryRaw<{ challan_no: string; dispatch_date: Date | null; kg: number | null; order_id: number | null; party_id: number | null }[]>(sql`
      SELECT challan_no, dispatch_date, coalesce(kg_std, kg_legacy)::float AS kg, eff_order_id AS order_id, customer_party_id AS party_id FROM lg_v_dispatch WHERE challan_no IS NOT NULL`)),
    safe(prisma.$queryRaw<{ id: number; order_id: number; challan_no: string; direction: string; challan_date: Date; kg: number | null; vendor_id: number | null; remarks: string | null; po_number: string }[]>(sql`
      SELECT g.id, g.order_id, g.challan_no, g.direction, g.challan_date, coalesce(CASE WHEN g.direction = 'IN' THEN g.galv_wt_kg ELSE g.black_wt_kg END, g.black_wt_kg, g.galv_wt_kg)::float AS kg, g.vendor_id, g.remarks, o.po_number
      FROM galv_challans g JOIN orders o ON o.id = g.order_id`)),
    safe(prisma.$queryRaw<{ id: number; challan_no: string; direction: string; challan_date: Date; party_id: number | null; remarks: string | null; kg: number | null }[]>(sql`
      SELECT c.id, c.challan_no, c.direction, c.challan_date, c.party_id, c.remarks, (SELECT sum(l.weight_kg) FROM outside_challan_lines l WHERE l.challan_id = c.id)::float AS kg FROM outside_challans c`)),
    safe(prisma.$queryRaw<{ id: number; order_id: number; invoice_no: string | null; dispatch_date: Date; kg: number | null; remarks: string | null; po_number: string }[]>(sql`
      SELECT d.id, d.order_id, d.invoice_no, d.dispatch_date, d.wt_kg::float AS kg, d.remarks, o.po_number FROM dispatches d JOIN orders o ON o.id = d.order_id`)),
    safe(prisma.$queryRaw<{ id: number; challan_no: string | null; sale_date: Date; kg: number; remarks: string | null }[]>(sql`SELECT id, challan_no, sale_date, kg::float AS kg, remarks FROM scrap_sales WHERE deleted_at IS NULL`)),
    safe(prisma.$queryRaw<{ id: number; doc_no: string | null; issue_date: Date; kg: number; party_id: number; remarks: string | null }[]>(sql`SELECT id, doc_no, issue_date, kg::float AS kg, party_id, remarks FROM zinc_issues`)),
    safe(prisma.$queryRaw<{ id: number; order_id: number; invoice_no: string | null; receipt_no: string; receipt_date: Date; vendor_id: number | null; remarks: string | null }[]>(sql`SELECT id, order_id, invoice_no, receipt_no, receipt_date, vendor_id, remarks FROM rm_receipts`)),
  ]);
  const partyBy = new Map(parties.map((p) => [p.id, p]));
  const poOf = new Map(orders.map((o) => [o.id, o.poNumber]));

  // App entries that may already hold an AD row (any source).
  const cands: AppCand[] = [
    ...galv.map((g) => ({ ref: `galv_challans:${g.id}`, label: `Galvanising challan ${g.challan_no} (${g.direction}) · PO ${g.po_number}`, target: (g.direction === 'IN' ? 'GALV_IN' : 'GALV_OUT') as AdTarget, date: ymd(g.challan_date), kg: num(g.kg), partyId: g.vendor_id, challanKey: challanKey(g.challan_no) || null, orderId: g.order_id, fromRow: adMarkerRow(g.remarks) })),
    ...outside.map((c) => ({ ref: `outside_challans:${c.id}`, label: `Job-work challan ${c.challan_no} (${c.direction})`, target: (c.direction === 'IN' ? 'JOB_IN' : 'JOB_OUT') as AdTarget, date: ymd(c.challan_date), kg: num(c.kg), partyId: c.party_id, challanKey: challanKey(c.challan_no) || null, orderId: null, fromRow: adMarkerRow(c.remarks) })),
    ...disp.map((d) => ({ ref: `dispatches:${d.id}`, label: `Dispatch ${d.invoice_no ?? `#${d.id}`} · PO ${d.po_number}`, target: 'DISPATCH' as AdTarget, date: ymd(d.dispatch_date), kg: num(d.kg), partyId: null, challanKey: challanKey(d.invoice_no) || null, orderId: d.order_id, fromRow: adMarkerRow(d.remarks) })),
    ...scrap.map((s) => ({ ref: `scrap_sales:${s.id}`, label: `Scrap sale ${s.challan_no ?? `#${s.id}`}`, target: 'SCRAP' as AdTarget, date: ymd(s.sale_date), kg: num(s.kg), partyId: null, challanKey: challanKey(s.challan_no) || null, orderId: null, fromRow: adMarkerRow(s.remarks) })),
    ...zinc.map((z) => ({ ref: `zinc_issues:${z.id}`, label: `Zinc issue ${z.doc_no ?? `#${z.id}`}`, target: 'ZINC' as AdTarget, date: ymd(z.issue_date), kg: num(z.kg), partyId: z.party_id, challanKey: challanKey(z.doc_no) || null, orderId: null, fromRow: adMarkerRow(z.remarks) })),
    ...rcpt.map((r) => ({ ref: `rm_receipts:${r.id}`, label: `Receipt ${r.receipt_no}${r.invoice_no ? ` · inv ${r.invoice_no}` : ''} · PO ${poOf.get(r.order_id) ?? '?'}`, target: 'PURCHASE' as AdTarget, date: ymd(r.receipt_date), kg: null, partyId: r.vendor_id, challanKey: challanKey(r.invoice_no) || null, orderId: r.order_id, fromRow: adMarkerRow(r.remarks) })),
  ];
  const candsByTarget = new Map<AdTarget, AppCand[]>();
  for (const c of cands) candsByTarget.set(c.target, [...(candsByTarget.get(c.target) ?? []), c]);

  const s1 = s1Raw.map((l) => ({ key: challanKey(l.challan_no), serial: challanSerial(l.challan_no), direction: l.direction, ref: { orderId: l.order_id, lgOrderId: l.lg_order_id, poLabel: l.order_id ? `PO ${poOf.get(l.order_id) ?? l.po_no}` : l.po_no ? `old PO ${l.po_no}` : null, markNo: l.mark_no, pcs: num(l.pcs), kg: num(l.kg), partyId: l.party_id, date: ymd(l.move_date) } as S1Ref }));
  const s1ByKey = new Map<string, typeof s1>();
  for (const l of s1) if (l.key) s1ByKey.set(l.key, [...(s1ByKey.get(l.key) ?? []), l]);
  const odByKey = new Map<string, OldDispatch[]>();
  for (const d of odRaw) {
    const k = challanKey(d.challan_no);
    if (k) odByKey.set(k, [...(odByKey.get(k) ?? []), { date: ymd(d.dispatch_date), kg: num(d.kg), orderId: d.order_id, partyId: d.party_id }]);
  }

  const rows: AdRow[] = rowsRaw.map((r) => ({ lgRowId: Number(r.lg_row_id), tab: r.tab, date: ymd(r.move_date), challanNo: r.challan_no, challanKey: r.challan_key, partyId: r.party_id, partyRaw: r.party_raw, description: r.description, moveType: r.move_type, kg: num(r.kg), amount: num(r.amount), mapStatus: r.map_status, bySection: r.by_section ?? {} }));
  const twins = new Map<string, AdRow[]>();
  for (const r of rows) if (r.challanKey) twins.set(`${targetOf(r.moveType)}|${r.challanKey}`, [...(twins.get(`${targetOf(r.moveType)}|${r.challanKey}`) ?? []), r]);
  const takeoverDate = ymd(take?.takeoverDate ?? null);

  const viewOf = (row: AdRow, picked?: { orderId: number; poLabel: string }): AdView => {
    const t = targetOf(row.moveType);
    const wantDir = /_IN$|PURCHASE/.test(t) ? 'IN' : 'OUT';
    let lines = (row.challanKey ? s1ByKey.get(row.challanKey) : undefined) ?? [];
    if (!lines.length && row.date) {
      const ser = challanSerial(row.challanNo);
      if (ser !== null) lines = s1.filter((l) => l.serial === ser && l.ref.date === row.date);
    }
    const s1Refs = lines.filter((l) => !l.direction || l.direction === wantDir).map((l) => l.ref);
    const od = t === 'DISPATCH' && row.challanKey ? (odByKey.get(row.challanKey) ?? []) : [];
    const party = row.partyId ? partyBy.get(row.partyId) : undefined;
    const sameChallanKg = (row.challanKey ? (twins.get(`${t}|${row.challanKey}`) ?? []) : []).filter((x) => x.lgRowId !== row.lgRowId && x.kg !== null).map((x) => x.kg!);
    const plan = planAdRow(row, { s1: s1Refs, oldDispatch: od, sameChallanKg, tolPct: rs.qtyTolPct, dayWindow: AD_DAY_WINDOW, partyIsVendor: !!party?.vendorCode, pickedOrderId: picked?.orderId ?? null, pickedPoLabel: picked?.poLabel ?? null });
    const app = matchAppEntries(row, candsByTarget.get(t) ?? [], rs.qtyTolPct, AD_DAY_WINDOW);
    return { row, plan, status: adStatus(row, plan, app, takeoverDate), app, partyName: party?.name ?? null, partyIsVendor: !!party?.vendorCode, s1: s1Refs, oldDispatch: od };
  };
  const views = rows.map((r) => viewOf(r));
  const orderOptions = orders.filter((o) => !o.cancelStatus).map((o) => ({ value: String(o.id), label: `PO ${o.poNumber}${o.client ? ` · ${o.client}` : ''}`, client: o.client }));
  return { views, viewOf, takeoverDate, orderOptions, poOf, tolPct: rs.qtyTolPct };
});

export async function adView(lgRowId: number) {
  const d = await adReportData();
  return d?.views.find((v) => v.row.lgRowId === lgRowId) ?? null;
}

/** Summary (dry-run reconciliation report): open rows by status and type, closed rows by fix. */
export async function adSummary() {
  const d = await adReportData();
  if (!d) return null;
  const states = await fixStates(AD_LIST);
  const byStatus = new Map<string, { n: number; kg: number }>();
  const byTarget = new Map<string, { n: number; kg: number }>();
  let closed = 0;
  let waiting = 0;
  for (const v of d.views) {
    const s = states.get(adRowKey(v.row.lgRowId));
    if (s?.state === 'CLOSED') {
      closed++;
      continue;
    }
    if (s?.state === 'WAITING_ADMIN') waiting++;
    const a = byStatus.get(v.status) ?? { n: 0, kg: 0 };
    a.n++;
    a.kg += v.row.kg ?? 0;
    byStatus.set(v.status, a);
    const label = AD_TARGET_LABEL[v.plan.target];
    const b = byTarget.get(label) ?? { n: 0, kg: 0 };
    b.n++;
    b.kg += v.row.kg ?? 0;
    byTarget.set(label, b);
  }
  return { total: d.views.length, closed, waiting, byStatus, byTarget, takeoverDate: d.takeoverDate };
}

// ------------------------------------------------------------------ AI: which order (only when the rules cannot tell)

/**
 * Best order for an AD row whose old sheets do not name one (Puja 06-12-2026 "use AI to identify gaps and fix it"):
 * rules first (the party's open orders around the date), AI lite only when several fit; cached per row content.
 */
export async function suggestAdOrder(v: AdView): Promise<{ orderId: string | null; by: 'rule' | 'AI' | null; why: string | null }> {
  const d = await adReportData();
  if (!d || !NEEDS_ORDER.includes(v.plan.target)) return { orderId: null, by: null, why: null };
  const name = (v.partyName ?? v.row.partyRaw ?? '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 6);
  // Dispatch: the client's orders; galvanising: orders with marks of the same section in the description – the rules
  // only narrow the list by the client's name for dispatches.
  const pool = v.plan.target === 'DISPATCH' && name.length >= 4 ? d.orderOptions.filter((o) => (o.client ?? '').toUpperCase().replace(/[^A-Z]/g, '').includes(name)) : [];
  if (pool.length === 1) return { orderId: pool[0].value, by: 'rule', why: `only open order of ${pool[0].client}` };
  if (!geminiConfigured()) return { orderId: null, by: null, why: null };
  const list = (pool.length ? pool : d.orderOptions).slice(0, 150);
  try {
    const desc = `${v.row.date} · ${v.row.challanNo} · ${v.partyName ?? v.row.partyRaw} · ${Math.round(v.row.kg ?? 0)} kg · ${v.row.description ?? ''}`;
    const { data } = await accountsAiJson<{ orderId: string | null }>({
      purpose: 'fix_suggest_ad_order',
      guardPurpose: 'fix_suggest',
      hash: createHash('sha256').update(`${desc}|${list.map((o) => o.value).join(',')}`).digest('hex'),
      lite: true,
      prompt: `An old challan of a steel fabricator (${AD_TARGET_LABEL[v.plan.target]}): "${desc}". Which purchase order does it most likely belong to? Answer with the id from this list, or null if none fits: ${list.map((o) => `${o.value}=${o.label}`).join('; ')}`,
      schema: { type: 'object', properties: { orderId: { type: 'string', nullable: true } }, required: ['orderId'] },
    });
    const ok = data.orderId && list.some((o) => o.value === data.orderId) ? data.orderId : null;
    return { orderId: ok, by: ok ? 'AI' : null, why: ok ? 'AI best match – Puja reviews' : null };
  } catch {
    return { orderId: null, by: null, why: null };
  }
}

// ------------------------------------------------------------------ create the app entry (no double entries)

export interface AdCreated {
  refs: string[];
  label: string;
}

type Tx = Prisma.TransactionClient;
const logNew = (tx: Tx, table: string, id: number, data: unknown, user: AuthUser) => {
  const who = auditUser(user);
  return tx.editLog.create({ data: { tableName: table, recordId: id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify(data).slice(0, 4000), userId: who.userId ?? null, userName: who.userName } });
};

/** Create the app entry of an AD row. Refuses when the app already holds it (same challan / created before / old register). */
export async function createFromAd(v: AdView, user: AuthUser): Promise<AdCreated> {
  const t = v.plan.target;
  const r = v.row;
  if (t === 'NONE') throw new UserError('Type of movement not known – set the party type in the party master first.');
  if (t === 'PURCHASE') throw new UserError('Purchases are entered on the receipt screen (the bars have to be counted) – or mark this row as history only.');
  if (v.plan.inOldRegister) throw new UserError('Already in the old dispatch register – nothing to create.');
  const hit = v.app.find((m) => m.ok || m.c.fromRow === r.lgRowId);
  if (hit) throw new UserError(`Already in the app: ${hit.c.label} – link it instead.`);
  if (!r.date || r.kg === null || r.kg <= 0) throw new UserError('Date or weight missing in the AD Report.');
  if (NEEDS_ORDER.includes(t) && !v.plan.orders.length) throw new UserError('Pick the order first.');
  const marker = adMarker(r.lgRowId);
  const remarks = `${marker} Old AD Report ${r.tab} challan ${r.challanNo ?? '?'}${r.description ? ` – ${r.description}` : ''}`.slice(0, 1000);
  const challanNo = (r.challanNo || `AD-${r.lgRowId}`).slice(0, 100);
  const date = new Date(`${r.date}T00:00:00Z`);
  const partyName = v.partyName ?? r.partyRaw ?? 'not given';
  const kg: number = r.kg;
  return prisma.$transaction(async (tx) => {
    // Never twice: an entry made from this row earlier (also after an undo) is linked, not created again.
    const again = await tx.$queryRaw<{ t: string; id: number }[]>(sql`
      SELECT 'galv_challans' AS t, id FROM galv_challans WHERE remarks LIKE ${`%${marker}%`}
      UNION ALL SELECT 'outside_challans', id FROM outside_challans WHERE remarks LIKE ${`%${marker}%`}
      UNION ALL SELECT 'dispatches', id FROM dispatches WHERE remarks LIKE ${`%${marker}%`}
      UNION ALL SELECT 'scrap_sales', id FROM scrap_sales WHERE remarks LIKE ${`%${marker}%`} AND deleted_at IS NULL
      UNION ALL SELECT 'zinc_issues', id FROM zinc_issues WHERE remarks LIKE ${`%${marker}%`}`);
    if (again.length) return { refs: again.map((a) => `${a.t}:${a.id}`), label: 'Already created from this row earlier – linked' };
    const refs: string[] = [];
    const parts: string[] = [];
    if (t === 'GALV_OUT' || t === 'GALV_IN') {
      for (const o of v.plan.orders) {
        const dup = await tx.galvChallan.findFirst({ where: { orderId: o.orderId, challanNo, direction: t === 'GALV_IN' ? 'IN' : 'OUT' }, select: { id: true } });
        if (dup) throw new UserError(`Galvanising challan ${challanNo} is already on PO ${o.poLabel ?? o.orderId} – link it instead.`);
        const data = { orderId: o.orderId, challanNo, direction: t === 'GALV_IN' ? 'IN' : 'OUT', challanDate: date, jobWorker: partyName.slice(0, 200), vendorId: v.partyIsVendor ? r.partyId : null, blackWtKg: t === 'GALV_OUT' ? o.kg : null, galvWtKg: t === 'GALV_IN' ? o.kg : null, remarks, createdByName: user.name };
        const row = await tx.galvChallan.create({ data: { ...data, lines: { create: o.lines.map((l) => ({ markNo: l.markNo, pieces: l.pcs })) } } });
        await logNew(tx, 'galv_challans', row.id, { ...data, lines: o.lines }, user);
        refs.push(`galv_challans:${row.id}`);
        parts.push(`${o.poLabel ?? `order ${o.orderId}`} ${Math.round(o.kg)} kg`);
      }
      return { refs, label: `Galvanising challan ${challanNo} (${t === 'GALV_IN' ? 'in' : 'out'}) created: ${parts.join(', ')}` };
    }
    if (t === 'DISPATCH') {
      for (const o of v.plan.orders) {
        const pcs = o.lines.reduce((a, l) => a + l.pcs, 0);
        const data = { orderId: o.orderId, dispatchDate: date, pieces: pcs || null, wtKg: o.kg, remarks, createdByName: user.name };
        const row = await tx.dispatch.create({ data });
        await logNew(tx, 'dispatches', row.id, data, user);
        refs.push(`dispatches:${row.id}`);
        parts.push(`${o.poLabel ?? `order ${o.orderId}`} ${Math.round(o.kg)} kg`);
      }
      return { refs, label: `Dispatch created: ${parts.join(', ')}` };
    }
    if (t === 'JOB_OUT' || t === 'JOB_IN') {
      if (!r.partyId) throw new UserError('Party not in the party master.');
      const taken = await tx.outsideChallan.findUnique({ where: { challanNo }, select: { id: true } });
      const no = taken ? `${challanNo} (AD ${r.lgRowId})`.slice(0, 100) : challanNo;
      const secs = Object.entries(v.row.bySection).filter(([, kg]) => kg > 0);
      const lines = (secs.length ? secs : [[(r.description ?? 'as per AD Report').slice(0, 100), kg]] as [string, number][]).map(([s, kg]) => ({ sectionLabel: s.slice(0, 100), qty: 0, weightKg: kg }));
      const data = { challanNo: no, kind: 'JOB_WORK', direction: t === 'JOB_IN' ? 'IN' : 'OUT', partyId: r.partyId, partyName: partyName.slice(0, 200), challanDate: date, remarks, createdByName: user.name };
      const row = await tx.outsideChallan.create({ data: { ...data, lines: { create: lines } } });
      await logNew(tx, 'outside_challans', row.id, { ...data, lines }, user);
      return { refs: [`outside_challans:${row.id}`], label: `Job-work challan ${no} (${t === 'JOB_IN' ? 'in' : 'out'}) created, ${Math.round(kg)} kg` };
    }
    if (t === 'SCRAP') {
      const data = { saleDate: date, buyer: partyName.slice(0, 120), challanNo, kg: kg, rate: r.amount && kg ? Math.round((r.amount / kg) * 100) / 100 : null, remarks, createdByName: user.name };
      const row = await tx.scrapSale.create({ data });
      await logNew(tx, 'scrap_sales', row.id, data, user);
      return { refs: [`scrap_sales:${row.id}`], label: `Scrap sale ${challanNo} created, ${Math.round(kg)} kg` };
    }
    if (t === 'ZINC') {
      if (!r.partyId) throw new UserError('Galvaniser not in the party master.');
      const data = { issueDate: date, partyId: r.partyId, kg: kg, docNo: challanNo, remarks, createdByName: user.name };
      const row = await tx.zincIssue.create({ data });
      await logNew(tx, 'zinc_issues', row.id, data, user);
      return { refs: [`zinc_issues:${row.id}`], label: `Zinc issue ${challanNo} created, ${Math.round(kg)} kg` };
    }
    throw new UserError('Nothing to create for this row.');
  });
}
