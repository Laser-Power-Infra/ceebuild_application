import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import type { AuthUser } from '@/lib/auth/server';
import { GST_STATE_CODES } from '@/lib/admin/gstin';
import { kgOfQty } from '@/lib/finance/takeover';
import { orderRefKeys } from '@/lib/finance/salesOrderMatch';
import {
  HISTORY_DOCKET_LABEL,
  HISTORY_DOCKET_NO,
  HISTORY_LABEL,
  HISTORY_STATUS,
  historyRows,
  mostCommon,
  planHistory,
  poKeyOf,
  titleState,
} from '@/lib/finance/tallyHistory';
import { TALLY_HISTORY_0612, WRONG_LINKS_0612 } from '@/data/tallyHistory0612';
import { needUser, type JobCtx, type JobReport } from '@/modules/maintenance/server/jobTypes';

/**
 * Orders from Tally – supply history (Puja 06-12-2026). Maintenance job TALLY_HISTORY (/admin/maintenance, dry run
 * first): unlink the vouchers linked to the wrong order (and remove their refs from it), create one order per Tally
 * order ref of Puja's sheet (src/data/tallyHistory0612.ts) on the docket "No offer – supply history (old PO)", tagged
 * "Supply history (from Tally)", link every voucher by its Tally ref, then re-run the sales auto-link (rules only).
 * Undo: maintenance undoRun (orders made by the run deleted, links / aliases restored from the run's copy).
 */
export const SUPPLY_HISTORY_MIGRATION = '20261209130000_supply_history';

const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const sysUser = (u: { id: number; name: string }): AuthUser => ({ id: u.id, username: 'system', name: u.name, role: 'Admin' });

/** The docket "No offer – supply history (old PO)" (made on first use when `create`). */
export async function historyDocketId(create: boolean): Promise<number | null> {
  const d = await prisma.dockerPartyName.findUnique({ where: { docketNoQtnNo: HISTORY_DOCKET_NO }, select: { id: true } });
  if (d || !create) return d?.id ?? null;
  const n = await prisma.dockerPartyName.upsert({
    where: { docketNoQtnNo: HISTORY_DOCKET_NO },
    update: {},
    create: { docketNoQtnNo: HISTORY_DOCKET_NO, partyName: HISTORY_DOCKET_LABEL, type: 'SUPPLY_HISTORY', attachments: 'Old PO supplied before the app – no offer in the app; the order is made from the Tally sales.' },
    select: { id: true },
  });
  await prisma.editLog.create({ data: { tableName: 'docket-party-name', recordId: n.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ docket: HISTORY_DOCKET_NO, label: HISTORY_DOCKET_LABEL }), userId: null, userName: 'system' } });
  return n.id;
}

export interface HistoryMeta {
  ref: string;
  lastDate: string;
  status: string;
  note: string | null;
  poCopyPending: boolean;
  poDateSource: string;
  tallySoNo: string | null;
  mcNo: string | null;
  mcDate: string | null;
}

/** Tag an order "Supply history (from Tally)": closed for live views (cancel_status), sheet details kept. */
export async function tagSupplyHistory(tx: Prisma.TransactionClient, orderId: number, m: HistoryMeta, by: string) {
  await tx.order.update({
    where: { id: orderId },
    data: { cancelStatus: HISTORY_STATUS, cancelReason: HISTORY_STATUS, cancelNote: `${HISTORY_LABEL} – old PO, made from the Tally sales`, cancelDate: new Date(`${m.lastDate}T00:00:00Z`), cancelledByName: by.slice(0, 200) },
  });
  const ok = await tx.$queryRaw<{ t: string | null }[]>`SELECT to_regclass('order_supply_history')::text AS t`;
  if (ok[0]?.t)
    await tx.$executeRaw`INSERT INTO order_supply_history (order_id, tally_ref, sheet_status, sheet_note, po_copy_pending, po_date_source, tally_so_no, mc_no, mc_date, created_by_name)
      VALUES (${orderId}, ${m.ref}, ${m.status}, ${m.note}, ${m.poCopyPending}, ${m.poDateSource}, ${m.tallySoNo}, ${m.mcNo}, ${m.mcDate}, ${by})
      ON CONFLICT (order_id) DO NOTHING`;
  await tx.editLog.create({ data: { tableName: 'orders', recordId: orderId, fieldName: 'cancel_status', oldValue: null, newValue: JSON.stringify({ tag: HISTORY_LABEL, ...m }), userId: null, userName: by.slice(0, 200) } });
}

/** Supply-history details of an order (null when none / table not there yet). */
export async function supplyHistoryOf(orderId: number): Promise<{ ref: string; status: string | null; poCopyPending: boolean; tallySoNo: string | null; mcNo: string | null; mcDate: string | null; poDateSource: string | null } | null> {
  const r = await prisma
    .$queryRaw<{ tally_ref: string; sheet_status: string | null; po_copy_pending: boolean; tally_so_no: string | null; mc_no: string | null; mc_date: string | null; po_date_source: string | null }[]>`
      SELECT tally_ref, sheet_status, po_copy_pending, tally_so_no, mc_no, mc_date, po_date_source FROM order_supply_history WHERE order_id = ${orderId}`
    .catch(() => []);
  const x = r[0];
  return x ? { ref: x.tally_ref, status: x.sheet_status, poCopyPending: x.po_copy_pending, tallySoNo: x.tally_so_no, mcNo: x.mc_no, mcDate: x.mc_date, poDateSource: x.po_date_source } : null;
}

// ------------------------------------------------------------------ the job

interface Voucher {
  guid: string;
  voucherNo: string | null;
  date: string;
  party: string | null;
  state: string | null;
  orderRef: string;
  lines: { item: string; qty: number; uom: string | null; value: number; kg: number | null }[];
}

export async function runTallyHistory(ctx: JobCtx): Promise<JobReport> {
  const apply = ctx.apply;
  const runUser = needUser(ctx);
  const has = await prisma.$queryRaw<{ a: string | null; b: string | null }[]>`SELECT to_regclass('order_supply_history')::text AS a, to_regclass('order_ref_aliases')::text AS b`;
  if (apply && !has[0]?.a) throw new Error(`Migration ${SUPPLY_HISTORY_MIGRATION} is not applied – apply it first (Migrations above).`);

  const rows = historyRows(TALLY_HISTORY_0612);
  const [orders, aliases, sales, links] = await Promise.all([
    prisma.order.findMany({ select: { id: true, poNumber: true, poSource: true, cancelStatus: true } }),
    has[0]?.b ? prisma.$queryRaw<{ id: number; alias_key: string; alias: string; order_id: number; tl_sales_guid: string | null }[]>`SELECT id, alias_key, alias, order_id, tl_sales_guid FROM order_ref_aliases` : Promise.resolve([]),
    prisma.tlSales.findMany({ where: { orderRef: { not: null } }, select: { id: true, guid: true, voucherNo: true, voucherDate: true, partyName: true, partyGstin: true, orderRef: true, itemName: true, qty: true, uom: true, taxableValue: true } }),
    prisma.tlOrderLink.findMany({ where: { tlTable: 'tl_sales' }, select: { tlRowId: true, orderId: true, linkedByName: true } }),
  ]);
  const poById = new Map(orders.map((o) => [o.id, o.poNumber]));
  const orderById = new Map(orders.map((o) => [o.id, o]));
  // An order of the sheet already made from Tally (Create order from Tally) but not tagged: tagged now (fix list 1).
  const retag: { orderId: number; po: string; row: (typeof rows)[number]; lastDate: string }[] = [];
  const orderByKey = new Map(orders.map((o) => [poKeyOf(o.poNumber), o.id]));

  // Vouchers by Tally ref key (the whole ref, or one of its keys – "PO NO-PF25Y-00267" = PF25Y00267).
  const vouchers = new Map<string, Voucher>();
  for (const s of sales) {
    const v = vouchers.get(s.guid) ?? { guid: s.guid, voucherNo: s.voucherNo, date: ymd(s.voucherDate)!, party: s.partyName, state: GST_STATE_CODES[String(s.partyGstin ?? '').trim().slice(0, 2)] ?? null, orderRef: s.orderRef!.trim(), lines: [] };
    const qty = s.qty == null ? 0 : Number(s.qty);
    v.lines.push({ item: (s.itemName ?? '–').trim(), qty, uom: s.uom, value: s.taxableValue == null ? 0 : Number(s.taxableValue), kg: kgOfQty(s.qty == null ? null : qty, s.uom) });
    vouchers.set(s.guid, v);
  }
  const rowIdsOf = new Map<string, bigint[]>();
  for (const s of sales) rowIdsOf.set(s.guid, [...(rowIdsOf.get(s.guid) ?? []), s.id]);
  const linkOf = new Map<string, number>();
  for (const l of links) linkOf.set(String(l.tlRowId), l.orderId);
  const linkedOrder = (guid: string) => {
    const ids = rowIdsOf.get(guid) ?? [];
    for (const id of ids) {
      const o = linkOf.get(String(id));
      if (o) return o;
    }
    return null;
  };
  const vouchersOfKey = (key: string) => [...vouchers.values()].filter((v) => poKeyOf(v.orderRef) === key || orderRefKeys(v.orderRef).includes(key));

  // ---- 1. wrong links (Puja's list): vouchers of these refs on the named wrong order + the refs saved on it.
  const unlinks: { guid: string; voucherNo: string | null; date: string; ref: string; fromPo: string }[] = [];
  const aliasDrops: { id: number; alias: string; po: string }[] = [];
  const cleared = new Set<number>();
  for (const w of WRONG_LINKS_0612) {
    const wrongId = orderByKey.get(poKeyOf(w.wrongPo));
    if (!wrongId) continue;
    cleared.add(wrongId);
    const keys = new Set(w.refs.flatMap((r) => [poKeyOf(r), ...orderRefKeys(r)]));
    for (const r of w.refs)
      for (const v of vouchersOfKey(poKeyOf(r))) if (linkedOrder(v.guid) === wrongId && !unlinks.some((u) => u.guid === v.guid)) unlinks.push({ guid: v.guid, voucherNo: v.voucherNo, date: v.date, ref: v.orderRef, fromPo: w.wrongPo });
    for (const a of aliases) if (Number(a.order_id) === wrongId && (keys.has(poKeyOf(a.alias_key)) || keys.has(poKeyOf(a.alias)))) aliasDrops.push({ id: Number(a.id), alias: a.alias, po: w.wrongPo });
  }

  // ---- 2. plan one order per ref.
  const plans = planHistory(rows, orders.map((o) => ({ id: o.id, po: o.poNumber })), aliases.map((a) => ({ key: a.alias_key, orderId: Number(a.order_id) })), cleared);
  const created: Record<string, unknown>[] = [];
  const skipped: Record<string, unknown>[] = [];
  const recon: Record<string, unknown>[] = [];
  const relinks: { guid: string; voucherNo: string | null; date: string; ref: string; fromPo: string | null; toRef: string; toOrderId: number | null }[] = [];
  const toCreate: { plan: (typeof plans)[number] & { kind: 'CREATE' }; vs: Voucher[]; party: string; state: string | null; poDate: string; poDateSource: string; lastDate: string; lines: { item: string; qty: number; uom: string | null; value: number; rate: number | null }[]; taxable: number; kg: number }[] = [];

  for (const p of plans) {
    const vs = vouchersOfKey(p.row.key);
    if (p.kind === 'OWN_SO') {
      skipped.push({ ref: p.row.ref, why: "Ceebuild's own Tally SO no. (CB-SO/…), not a client PO – no order made; its vouchers link to the client PO (other ref / saved ref / the order's Tally SO no.) or go to Fix", vouchers: vs.length });
      continue;
    }
    if (p.kind !== 'CREATE') {
      skipped.push({ ref: p.row.ref, why: p.kind === 'DUP_ORDER' ? `PO no. is already app order ${p.po}` : p.kind === 'DUP_SHEET' ? `Same PO as ${p.sameAs} (earlier in the sheet) – its vouchers go to that order` : `Ref already saved on order ${p.po}`, vouchers: vs.length });
      const ex = p.kind === 'DUP_ORDER' ? orderById.get(p.orderId) : null;
      if (ex && ex.poSource === 'TALLY' && !ex.cancelStatus && !retag.some((t) => t.orderId === ex.id))
        retag.push({ orderId: ex.id, po: ex.poNumber, row: p.row, lastDate: vs.map((v) => v.date).sort().at(-1) ?? new Date().toISOString().slice(0, 10) });
      if (p.kind === 'DUP_ORDER' || p.kind === 'ALIAS_ON_ORDER')
        for (const v of vs) {
          const cur = linkedOrder(v.guid);
          if (cur !== p.orderId) relinks.push({ guid: v.guid, voucherNo: v.voucherNo, date: v.date, ref: v.orderRef, fromPo: cur ? (poById.get(cur) ?? `#${cur}`) : null, toRef: p.po, toOrderId: p.orderId });
        }
      continue;
    }
    if (!vs.length) {
      skipped.push({ ref: p.row.ref, why: 'No Tally sales voucher with this order ref – party / items unknown, not created', vouchers: 0 });
      continue;
    }
    const party = mostCommon(vs.map((v) => v.party));
    const gstState = mostCommon(vs.filter((v) => v.party === party).map((v) => v.state));
    const state = gstState ? titleState(gstState) : p.row.sheetState;
    const dates = vs.map((v) => v.date).sort();
    const by = new Map<string, { item: string; qty: number; uom: string | null; value: number }>();
    let kg = 0;
    for (const v of vs)
      for (const l of v.lines) {
        const k = `${l.item}|${l.uom ?? ''}`;
        const c = by.get(k) ?? { item: l.item, qty: 0, uom: l.uom, value: 0 };
        c.qty += l.qty;
        c.value += l.value;
        by.set(k, c);
        kg += l.kg ?? 0;
      }
    const lines = [...by.values()].map((l) => ({ ...l, qty: Math.round(l.qty * 1000) / 1000, value: Math.round(l.value * 100) / 100, rate: l.qty ? Math.round((l.value / l.qty) * 100) / 100 : null }));
    const taxable = Math.round(lines.reduce((t, l) => t + l.value, 0));
    toCreate.push({ plan: p, vs, party, state, poDate: p.row.poDate ?? dates[0], poDateSource: p.row.poDate ? 'Puja sheet 06-12-2026' : 'not known – first Tally invoice date', lastDate: dates.at(-1)!, lines, taxable, kg: Math.round(kg) });
    if (p.row.sheetVouchers !== null && (p.row.sheetVouchers !== vs.length || Math.abs((p.row.sheetTaxable ?? 0) - taxable) > 1))
      recon.push({ ref: p.row.ref, sheetVouchers: p.row.sheetVouchers, tallyVouchers: vs.length, sheetTaxable: p.row.sheetTaxable, tallyTaxable: taxable });
    if (p.row.sheetState && state && p.row.sheetState.toUpperCase() !== state.toUpperCase()) recon.push({ ref: p.row.ref, note: `State: sheet ${p.row.sheetState}, Tally GSTIN ${state} – Tally used` });
    for (const v of vs) {
      const cur = linkedOrder(v.guid);
      if (cur && !unlinks.some((u) => u.guid === v.guid)) relinks.push({ guid: v.guid, voucherNo: v.voucherNo, date: v.date, ref: v.orderRef, fromPo: poById.get(cur) ?? `#${cur}`, toRef: p.row.ref, toOrderId: null });
    }
    created.push({ po: p.row.ref, party, state: state ?? 'STATE MISSING', poDate: p.row.poDate ?? dates[0], poDateSource: p.row.poDate ? 'sheet' : 'first Tally invoice (PO date not known)', project: p.row.project, tallySoNo: p.row.tallySoNo, mcNo: p.row.mcNo, mcDate: p.row.mcDate, vouchers: vs.length, taxable, kg: kg > 0 ? Math.round(kg) : '– (no kg in Tally)', units: [...new Set(lines.map((l) => l.uom ?? '–'))].join(', '), lines: lines.length, status: p.row.status, poCopyPending: p.row.poCopyPending ? 'yes' : '' });
  }

  // ---- 3. apply
  let made = 0;
  let linked = 0;
  let auto: { linked: number; noOrder: number; ai: number; flagged: number } | null = null;
  const newIdByKey = new Map<string, number>();
  if (apply) {
    const u = sysUser(runUser!);
    const { unlinkVoucher, linkVouchersByRef, runSalesOrderAutoLink } = await import('./salesOrderMap');
    for (const x of unlinks) await unlinkVoucher(x.guid, u);
    for (const a of aliasDrops) {
      await prisma.$executeRaw`DELETE FROM order_ref_aliases WHERE id = ${a.id}`;
      await prisma.editLog.create({ data: { tableName: 'order_ref_aliases', recordId: a.id, fieldName: 'alias', oldValue: JSON.stringify(a), newValue: 'REMOVED – Tally ref of another order (Puja 06-12-2026)', userId: runUser!.id, userName: runUser!.name } });
    }
    const docketId = (await historyDocketId(true))!;
    const { createOrderInTx } = await import('@/modules/orders/server/mutations');
    for (const c of toCreate) {
      const r = c.plan.row;
      const id = await prisma.$transaction(
        async (tx) => {
          const { id } = await createOrderInTx(
            tx,
            { docketId, poNumber: r.ref, poDate: c.poDate, client: c.party, remarks: `${HISTORY_LABEL}: made from Tally sales ${c.vs.map((v) => v.voucherNo).join(', ')}`.slice(0, 1000), poSource: 'TALLY', tallyLines: c.lines.map((l) => ({ item: l.item, uom: l.uom, qty: l.qty, rate: l.rate })) },
            u,
          );
          await tx.order.update({ where: { id }, data: { state: c.state, project: r.project, basicValue: c.taxable } });
          if (c.lines.length) await tx.orderPoLine.createMany({ data: c.lines.map((l, i) => ({ orderId: id, lineNo: i + 1, description: l.item.slice(0, 500), unit: l.uom, qty: l.qty, unitRate: l.rate, lineValue: l.value })) });
          await tagSupplyHistory(tx, id, { ref: r.ref, lastDate: c.lastDate, status: r.status, note: r.note, poCopyPending: r.poCopyPending, poDateSource: c.poDateSource, tallySoNo: r.tallySoNo, mcNo: r.mcNo, mcDate: r.mcDate }, runUser!.name);
          return id;
        },
        { timeout: 60_000 },
      );
      newIdByKey.set(r.key, id);
      made++;
    }
    for (const t of retag)
      await prisma.$transaction((tx) =>
        tagSupplyHistory(tx, t.orderId, { ref: t.row.ref, lastDate: t.lastDate, status: t.row.status, note: t.row.note, poCopyPending: t.row.poCopyPending, poDateSource: t.row.poDate ? 'Puja sheet 06-12-2026' : 'as typed on Create order from Tally', tallySoNo: t.row.tallySoNo, mcNo: t.row.mcNo, mcDate: t.row.mcDate }, runUser!.name),
      );
    const pairs = [
      ...toCreate.flatMap((c) => c.vs.map((v) => ({ guid: v.guid, orderId: newIdByKey.get(c.plan.row.key)! }))),
      ...relinks.filter((x) => x.toOrderId).map((x) => ({ guid: x.guid, orderId: x.toOrderId! })),
    ];
    linked = await linkVouchersByRef(pairs, `Auto – Tally order ref (${HISTORY_LABEL})`, u);
    auto = await runSalesOrderAutoLink(u, { ai: false });
  }

  // ---- 4. counts after (apply) / now (dry run)
  const { salesMapDataFresh } = await import('./salesOrderMap');
  const d = await salesMapDataFresh();
  const count = (s: string[]) => d.rows.filter((r) => s.includes(r.state)).length;
  const pendingCopy = created.filter((c) => c.poCopyPending).map((c) => ({ po: c.po, party: c.party, state: c.state }));
  // Gap check re-run after the orders and links (Puja 06-12-2026): open gaps per check, not-loaded files apart.
  const { gapRegister } = await import('@/modules/accounts/server/gapRegister');
  const gaps = await gapRegister().catch(() => null);
  return {
    Summary: [
      { item: 'Mode', value: apply ? 'APPLIED' : 'DRY RUN – nothing written' },
      { item: 'Sheet rows (Tally order refs)', value: rows.length },
      { item: apply ? 'Orders created' : 'Orders to create', value: apply ? made : toCreate.length },
      { item: apply ? 'Orders made from Tally earlier, tagged supply history' : 'Orders made from Tally earlier, to tag supply history', value: retag.length },
      { item: 'Skipped (already an order / same PO / ref on an order / no voucher)', value: skipped.length },
      { item: 'Wrong links to unlink', value: unlinks.length },
      { item: 'Refs to remove from UA25Y-00005 / AJ26Y-00002', value: aliasDrops.length },
      { item: 'Vouchers moved from another order to their Tally ref', value: relinks.length },
      { item: apply ? 'Vouchers linked by Tally ref' : 'Vouchers to link by Tally ref', value: apply ? linked : toCreate.reduce((t, c) => t + c.vs.length, 0) + relinks.filter((x) => x.toOrderId).length },
      ...(auto ? [{ item: 'Auto-link re-run (rules only)', value: `${auto.linked} linked, ${auto.noOrder} scrap = no order, ${auto.flagged} refs flagged for Admin` }] : []),
      { item: `Tally sales vouchers${apply ? '' : ' (now, before apply)'}: mapped`, value: count(['MAPPED', 'AUTO']) },
      { item: 'pending', value: count(['PENDING']) },
      { item: 'no order', value: count(['NO_ORDER']) },
      { item: 'Orders marked "PO copy pending – upload gradually"', value: pendingCopy.length },
      { item: 'Sheet vs Tally differences (see sheet)', value: recon.length },
      { item: `Gap check${apply ? ' (after the run)' : ' (now)'}: open gaps`, value: gaps ? gaps.summary.open : 'could not run' },
      { item: 'escalated', value: gaps ? gaps.summary.escalated : '–' },
      { item: 'not loaded (not counted as gaps)', value: gaps ? gaps.notLoaded.join(', ') || 'none' : '–' },
    ],
    'Gap check': gaps ? gaps.summary.byCheck.map((c) => ({ check: c.label, open: c.open, escalated: c.escalated, fixedInTally: c.marked, rs: c.rs })) : [],
    Created: created,
    Skipped: skipped,
    'Tagged supply history': retag.map((t) => ({ po: t.po, ref: t.row.ref, lastInvoice: t.lastDate })),
    'Wrong links': unlinks.map((x) => ({ voucher: x.voucherNo, date: x.date, tallyRef: x.ref, wronglyOn: x.fromPo })),
    'Refs removed': aliasDrops.map((a) => ({ ref: a.alias, fromOrder: a.po })),
    Relinked: relinks.map((x) => ({ voucher: x.voucherNo, date: x.date, tallyRef: x.ref, from: x.fromPo ?? '(not linked)', to: x.toRef })),
    'PO copy pending': pendingCopy,
    'Sheet vs Tally': recon,
    'Still pending': d.rows.filter((r) => r.state === 'PENDING').slice(0, 2000).map((r) => ({ voucher: r.voucherNo, date: r.date, party: r.party, tallyRef: r.orderRef ?? '–', why: r.how })),
  };
}
