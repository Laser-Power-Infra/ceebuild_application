import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { gmailThreadLink } from '@/lib/orders/mailThreads';
import { poNoKey } from '@/lib/orders/poNumber';
import { worksOrderNo } from '@/lib/orders/worksOrder';
import {
  mcCandidates,
  mcHeaderLine,
  mcKey,
  mcView,
  mergeMcs,
  NO_MC,
  parseMcDate,
  type McDateBasis,
  type McEntry,
  type McSource,
  type McSourceFacts,
  type McStatus,
  type OrderMcView,
} from '@/lib/orders/mfgClearance';

// Manufacturing clearance (MC) register per order (Puja 10-12-2026: "Add every manufacturing clearance against
// production plan"). Saved rows in order_mfg_clearances (migration 20261215121000) + the MCs the app already holds and
// the register does not have yet (planning register, past register, order mail check, MC documents, mail thread
// subjects, fresh PO / MC applied) – read in one batch for any number of orders (no query per order), so every planning
// screen, the production card and the factory job card show the same MC no(s). + date(s) or "MC pending".
// Rules only, no AI. Never blocks planning – it is shown, and orders planned without an MC are listed.

const sql = Prisma.sql;
const q = <T,>(x: Prisma.Sql) => prisma.$queryRaw<T[]>(x).catch(() => [] as T[]);
const ymd = (d: Date | string | null | undefined) => (d instanceof Date ? d.toISOString().slice(0, 10) : d ? String(d).slice(0, 10) : null);
const docLink = (orderId: number, id: number) => `/api/orders/${orderId}/docs?src=od&id=${id}`;

/** The register table is there (migration 20261215121000 applied). */
export async function mcTableReady(): Promise<boolean> {
  const r = await q<{ t: string | null }>(sql`SELECT to_regclass('order_mfg_clearances')::text AS t`);
  return !!r[0]?.t;
}

type SavedRow = {
  id: number;
  order_id: number;
  mc_no: string | null;
  mc_date: string | null;
  date_basis: string | null;
  lot: string | null;
  qty: number | null;
  qty_unit: string | null;
  status: string;
  source: string;
  source_key: string;
  source_ref: string | null;
  source_link: string | null;
  note: string | null;
  recorded_by: string | null;
};

const toEntry = (r: SavedRow): McEntry => ({
  id: r.id,
  orderId: r.order_id,
  mcNo: r.mc_no,
  mcDate: ymd(r.mc_date),
  dateBasis: (r.date_basis as McDateBasis | null) ?? null,
  lot: r.lot,
  qty: r.qty === null ? null : Number(r.qty),
  qtyUnit: r.qty_unit,
  status: r.status as McStatus,
  source: r.source as McSource,
  sourceKey: r.source_key,
  sourceRef: r.source_ref,
  link: r.source_link,
  recordedBy: r.recorded_by,
  note: r.note,
});

async function savedRows(ids: number[]): Promise<McEntry[]> {
  if (!ids.length) return [];
  const rows = await q<SavedRow>(sql`SELECT id, order_id, mc_no, mc_date::text AS mc_date, date_basis, lot, qty::float AS qty, qty_unit, status, source, source_key, source_ref, source_link, note, recorded_by
    FROM order_mfg_clearances WHERE order_id IN (${Prisma.join(ids)}) ORDER BY id`);
  return rows.map(toEntry);
}

/** What the app already holds about the orders' MCs (not the saved register), one query per source for all orders. */
export async function mcSourceFacts(ids: number[]): Promise<McSourceFacts> {
  if (!ids.length) return { register: [], legacy: [], mailCheck: [], documents: [], threads: [], revisions: [] };
  const IN = Prisma.join(ids);
  const [register, legacy, mails, docs, threads, revisions] = await Promise.all([
    q<{ orderId: number; planningNo: string | null; mcNo: string | null; mcDate: string | null; mcQty: number | null; uom: string | null }>(
      sql`SELECT order_id AS "orderId", planning_no AS "planningNo", mc_no AS "mcNo", mc_date::text AS "mcDate", mc_qty::float AS "mcQty", uom
        FROM register_planning_lots WHERE order_id IN (${IN}) AND (nullif(btrim(mc_no), '') IS NOT NULL OR mc_date IS NOT NULL)`,
    ),
    // Past register (S4): excluded / flagged legacy rows are left out, like every other view of it.
    q<{ orderId: number; planningNo: string | null; mcNo: string | null; mcDate: string | null; mcQty: number | null }>(
      sql`SELECT lo.order_id AS "orderId", nullif(m.planning_no, '') AS "planningNo", m.mc_no AS "mcNo", m.mc_date::text AS "mcDate", m.mc_qty::float AS "mcQty"
        FROM lg_order_mc m JOIN lg_order lo ON lo.id = m.lg_order_id
        WHERE lo.order_id IN (${IN}) AND (m.lg_row_id IS NULL OR NOT EXISTS (SELECT 1 FROM lg_row_flags f WHERE f.lg_row_id = m.lg_row_id AND f.excluded_reason IS NOT NULL))`,
    ),
    q<{ id: number; mc: { status?: string; date?: string | null; ref?: string | null; note?: string | null } | null }>(
      sql`SELECT id, mail_status -> 'topics' -> 'mc' AS mc FROM orders WHERE id IN (${IN}) AND mail_status IS NOT NULL`,
    ),
    // Documents named as an MC (or filed as MC); drive_url only on servers that have the column (to_jsonb never fails).
    q<{ id: number; orderId: number; kind: string; fileName: string; s3Key: string | null; driveUrl: string | null }>(
      sql`SELECT d.id, d.order_id AS "orderId", d.kind, d.file_name AS "fileName", d.s3_key AS "s3Key", to_jsonb(d) ->> 'drive_url' AS "driveUrl"
        FROM order_documents d WHERE d.order_id IN (${IN}) AND (d.kind = 'MC' OR d.file_name ~* '(manufactur|mfg|(^|[^a-z])mc([^a-z]|$))')`,
    ),
    q<{ orderId: number; threadId: string; subject: string | null; firstDate: Date | null; lastDate: Date | null }>(
      sql`SELECT order_id AS "orderId", thread_id AS "threadId", subject, first_date AS "firstDate", last_date AS "lastDate"
        FROM order_mail_threads WHERE order_id IN (${IN}) AND NOT removed AND subject ~* '(manufactur|mfg|(^|[^a-z])mc([^a-z]|$))'`,
    ),
    q<{ orderId: number; id: number; freshMcNo: string | null; freshPoNo: string | null }>(
      sql`SELECT order_id AS "orderId", id, fresh_mc_no AS "freshMcNo", fresh_po_no AS "freshPoNo" FROM order_awaited_revisions WHERE order_id IN (${IN}) AND status = 'APPLIED' AND nullif(btrim(fresh_mc_no), '') IS NOT NULL`,
    ),
  ]);
  return {
    register,
    legacy,
    mailCheck: mails.filter((m) => m.mc).map((m) => ({ orderId: m.id, status: m.mc?.status ?? null, date: m.mc?.date ?? null, ref: m.mc?.ref ?? null, note: m.mc?.note ?? null })),
    documents: docs.map((d) => ({ orderId: d.orderId, id: d.id, kind: d.kind, fileName: d.fileName, link: d.s3Key ? docLink(d.orderId, d.id) : (d.driveUrl ?? `/orders/${d.orderId}?tab=documents`) })),
    threads: threads.map((t) => ({ orderId: t.orderId, threadId: t.threadId, subject: t.subject, firstDate: ymd(t.firstDate ?? t.lastDate), link: gmailThreadLink(t.threadId) })),
    revisions,
  };
}

/** Every MC of the orders: saved register rows + what the app holds and the register lacks (one batch). */
export async function orderMcEntries(orderIds: number[]): Promise<Map<number, McEntry[]>> {
  const ids = [...new Set(orderIds.filter((x) => Number.isInteger(x) && x > 0))];
  const out = new Map<number, McEntry[]>(ids.map((id) => [id, []]));
  if (!ids.length) return out;
  const [saved, facts] = await Promise.all([savedRows(ids), mcSourceFacts(ids)]);
  for (const e of mergeMcs(saved, mcCandidates(facts))) out.get(e.orderId)?.push(e);
  return out;
}

/** The shared helper of the planning screens: order -> MC no(s). + date(s) / "MC pending" (one batch, never per order). */
export async function orderMcMap(orderIds: number[]): Promise<Map<number, OrderMcView>> {
  const entries = await orderMcEntries(orderIds).catch((e) => {
    console.error('[mfg clearance]', e);
    return new Map<number, McEntry[]>();
  });
  return new Map([...new Set(orderIds)].map((id) => [id, entries.has(id) ? mcView(entries.get(id)!) : NO_MC]));
}

/** Plain object for client screens (server action). */
export async function orderMcRecord(orderIds: number[]): Promise<Record<number, OrderMcView>> {
  return Object.fromEntries(await orderMcMap(orderIds.slice(0, 500)));
}

/**
 * The one header line of the production card / factory job card (orders by id, or by PO no.). Factory prints only
 * (rule 241, Puja 11-12-2026): several orders are named by their works order no. WO-<id>, never the client PO.
 */
export async function orderMcHeader(qy: { orderIds?: number[]; poNumbers?: string[] }): Promise<string> {
  try {
    let orders: { id: number; poNumber: string }[] = [];
    if (qy.orderIds?.length) orders = await prisma.order.findMany({ where: { id: { in: [...new Set(qy.orderIds)] } }, select: { id: true, poNumber: true } });
    else if (qy.poNumbers?.length) {
      const keys = new Set(qy.poNumbers.map(poNoKey));
      orders = (await prisma.order.findMany({ where: { poNumber: { in: [...new Set(qy.poNumbers)] } }, select: { id: true, poNumber: true } })).filter((o) => keys.has(poNoKey(o.poNumber)));
    }
    const map = await orderMcMap(orders.map((o) => o.id));
    const ordered = qy.orderIds?.length ? [...new Set(qy.orderIds)].map((id) => orders.find((o) => o.id === id)).filter((o): o is (typeof orders)[number] => !!o) : orders;
    return mcHeaderLine(ordered.map((o) => ({ po: worksOrderNo(o.id), view: map.get(o.id) })));
  } catch (e) {
    console.error('[mfg clearance header]', e);
    return 'MC: –';
  }
}

// ------------------------------------------------------------------ the register on the order page

export interface OrderMcRegister {
  ready: boolean;
  view: OrderMcView;
  entries: McEntry[];
}

export async function orderMcRegister(orderId: number): Promise<OrderMcRegister> {
  const [ready, map] = await Promise.all([mcTableReady(), orderMcEntries([orderId])]);
  const entries = (map.get(orderId) ?? []).sort((a, b) => String(a.mcDate ?? '9999').localeCompare(String(b.mcDate ?? '9999')) || (a.id ?? 1e9) - (b.id ?? 1e9));
  return { ready, view: mcView(entries), entries };
}

const text = (v: unknown, max: number) => {
  const s = String(v ?? '').trim();
  return s ? s.slice(0, max) : null;
};
const qtyOf = (v: unknown) => {
  const s = String(v ?? '').replace(/,/g, '').trim();
  if (!s) return null;
  const n = Number(s);
  if (!Number.isFinite(n) || n <= 0) throw new UserError('Qty: enter a number above 0, or leave it blank.');
  return n;
};

async function needTable() {
  if (!(await mcTableReady())) throw new UserError('The MC register is not set up on the server yet – apply migration 20261215121000_order_mfg_clearances (set up by the app on its next start).');
}

async function logMc(id: number, field: string, oldValue: unknown, newValue: unknown, user: AuthUser) {
  await prisma.editLog.create({
    data: { tableName: 'order_mfg_clearances', recordId: id, fieldName: field, oldValue: oldValue === null ? 'NONE (New Record)' : JSON.stringify(oldValue).slice(0, 4000), newValue: JSON.stringify(newValue).slice(0, 4000), ...auditUser(user) },
  });
}

export interface McInput {
  mcNo?: unknown;
  mcDate?: unknown;
  lot?: unknown;
  qty?: unknown;
  qtyUnit?: unknown;
  link?: unknown;
  note?: unknown;
}

/** An MC entered on the order (MC no. and / or date required – nothing is guessed). */
export async function addOrderMc(orderId: number, input: McInput, user: AuthUser): Promise<string> {
  await needTable();
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true, poNumber: true } });
  if (!order) throw new UserError('Order not found.');
  const mcNo = text(input.mcNo, 100);
  const rawDate = text(input.mcDate, 30);
  const mcDate = rawDate ? parseMcDate(rawDate) : null;
  if (rawDate && !mcDate) throw new UserError('MC date: enter it as dd-mm-yyyy.');
  if (!mcNo && !mcDate) throw new UserError('Enter the MC no. and / or the MC date as on the MC.');
  const key = mcNo ? `MC:${mcKey(mcNo)}` : `MANUAL:${mcDate}`;
  const dup = await q<{ id: number }>(sql`SELECT id FROM order_mfg_clearances WHERE order_id = ${orderId} AND source_key = ${key}`);
  if (dup.length) throw new UserError(`MC ${mcNo ?? mcDate} is already on PO ${order.poNumber}.`);
  const row = {
    mcNo,
    mcDate,
    lot: text(input.lot, 120),
    qty: qtyOf(input.qty),
    qtyUnit: text(input.qtyUnit, 20)?.toUpperCase() ?? null,
    link: text(input.link, 500),
    note: text(input.note, 500),
  };
  const ins = await prisma.$queryRaw<{ id: number }[]>(sql`INSERT INTO order_mfg_clearances (order_id, mc_no, mc_date, date_basis, lot, qty, qty_unit, status, source, source_key, source_ref, source_link, note, recorded_by, created_by_name)
    VALUES (${orderId}, ${row.mcNo}, ${row.mcDate}::date, ${row.mcDate ? 'MC' : null}, ${row.lot}, ${row.qty}, ${row.qtyUnit}, 'RECORDED', 'MANUAL', ${key}, 'Entered on the order', ${row.link}, ${row.note}, ${user.name}, ${user.name})
    RETURNING id`);
  await logMc(ins[0].id, 'ALL_FIELDS', null, { order: order.poNumber, ...row }, user);
  // Rule 244: a new MC releases the indent and the production order through the gates (in the background).
  (await import('./mcRelease')).mcReceivedLater(orderId, ins[0].id, user.name, 'MC entered on the order');
  return `MC ${[mcNo, mcDate ? `dt ${mcDate.split('-').reverse().join('-')}` : null].filter(Boolean).join(' ')} recorded on PO ${order.poNumber}. Indent and production order are released through the gates (rule 244) – see the MC row.`;
}

/**
 * Puja's decision on an MC to confirm (or any found / saved MC): confirm with the MC no. / date read from the source,
 * or dismiss (not an MC – reason; that source item is never raised again). A found item is saved first.
 */
export async function decideOrderMc(orderId: number, input: McInput & { id?: unknown; sourceKey?: unknown; op?: unknown; reason?: unknown }, user: AuthUser): Promise<string> {
  await needTable();
  const op = String(input.op ?? '');
  if (op !== 'confirm' && op !== 'dismiss') throw new UserError('Unknown action.');
  const reg = await orderMcRegister(orderId);
  const id = Number(input.id) || null;
  const key = text(input.sourceKey, 200);
  const e = reg.entries.find((x) => (id ? x.id === id : x.id === null && x.sourceKey === key));
  if (!e) throw new UserError('MC entry not found – reload the page.');
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { poNumber: true } });
  let mcNo = e.mcNo;
  let mcDate = e.mcDate;
  let basis = e.dateBasis;
  let status: McStatus;
  let note = e.note;
  if (op === 'dismiss') {
    const reason = text(input.reason, 300);
    if (!reason) throw new UserError('Give the reason (e.g. "MC request, not an MC" / "same as RC26Y-009").');
    status = 'DISMISSED';
    note = `Dismissed: ${reason}`;
  } else {
    const n = text(input.mcNo, 100);
    const rawDate = text(input.mcDate, 30);
    const d = rawDate ? parseMcDate(rawDate) : null;
    if (rawDate && !d) throw new UserError('MC date: enter it as dd-mm-yyyy.');
    if (n) mcNo = n;
    if (d) {
      mcDate = d;
      basis = 'MC';
    }
    if (!mcNo && !mcDate) throw new UserError('Enter the MC no. and / or the MC date read from the source.');
    if (mcNo && reg.entries.some((x) => x !== e && x.status !== 'DISMISSED' && x.mcNo && mcKey(x.mcNo) === mcKey(mcNo))) throw new UserError(`MC ${mcNo} is already on this order – dismiss this one as "same as ${mcNo}".`);
    status = 'RECORDED';
  }
  const lot = text(input.lot, 120) ?? e.lot;
  let savedId: number;
  if (e.id === null) {
    const ins = await prisma.$queryRaw<{ id: number }[]>(sql`INSERT INTO order_mfg_clearances (order_id, mc_no, mc_date, date_basis, lot, qty, qty_unit, status, source, source_key, source_ref, source_link, note, recorded_by, confirmed_by_name, confirmed_at, created_by_name)
      VALUES (${orderId}, ${mcNo}, ${mcDate}::date, ${mcDate ? basis : null}, ${lot}, ${e.qty}, ${e.qtyUnit}, ${status}, ${e.source}, ${e.sourceKey}, ${e.sourceRef}, ${e.link}, ${note}, ${e.recordedBy}, ${user.name}, now(), ${user.name})
      ON CONFLICT (order_id, source_key) DO NOTHING RETURNING id`);
    if (!ins.length) throw new UserError('Saved meanwhile by someone else – reload the page.');
    await logMc(ins[0].id, op === 'dismiss' ? 'DISMISSED' : 'CONFIRMED', null, { order: order?.poNumber, mcNo, mcDate, lot, status, source: e.source, sourceRef: e.sourceRef, note }, user);
    savedId = ins[0].id;
  } else {
    await prisma.$executeRaw(sql`UPDATE order_mfg_clearances SET mc_no = ${mcNo}, mc_date = ${mcDate}::date, date_basis = ${mcDate ? basis : null}, lot = ${lot}, status = ${status}, note = ${note}, confirmed_by_name = ${user.name}, confirmed_at = now(), updated_at = now() WHERE id = ${e.id}`);
    await logMc(e.id, op === 'dismiss' ? 'DISMISSED' : 'CONFIRMED', { mcNo: e.mcNo, mcDate: e.mcDate, lot: e.lot, status: e.status, note: e.note }, { mcNo, mcDate, lot, status, note }, user);
    savedId = e.id;
  }
  // Rule 244: an MC to confirm that Puja confirms is a new MC – indent + production order through the gates (background).
  // A found MC that was already shown as recorded is not new (it was on the order before).
  if (op === 'confirm' && e.status === 'TO_CONFIRM') (await import('./mcRelease')).mcReceivedLater(orderId, savedId, user.name, 'MC confirmed by Puja');
  return op === 'dismiss' ? `${e.sourceRef ?? 'Entry'}: dismissed (not an MC).` : `MC ${mcNo ?? ''}${mcDate ? ` dt ${mcDate.split('-').reverse().join('-')}` : ''} confirmed on PO ${order?.poNumber ?? ''}.`;
}

// ------------------------------------------------------------------ planned without MC (job report / cockpit)

export interface PlannedWithoutMc {
  orderId: number;
  poNumber: string;
  client: string | null;
  /** Where it is planned: daily plan cards / cutting jobs / production entries. */
  planned: string;
  view: OrderMcView;
}

/** Live orders on a production card, cutting job or production entry that have no recorded MC (shown, never blocked). */
export async function plannedWithoutMc(): Promise<PlannedWithoutMc[]> {
  const rows = await q<{ id: number; poNumber: string; client: string | null; cards: number; jobs: number; entries: number }>(sql`
    SELECT o.id, o.po_number AS "poNumber", o.client,
      (SELECT count(*)::int FROM production_card_line l WHERE l.order_id = o.id) AS cards,
      (SELECT count(*)::int FROM production_jobs j WHERE j.order_id = o.id) AS jobs,
      (SELECT count(*)::int FROM production_entries e WHERE e.order_id = o.id) AS entries
    FROM orders o
    WHERE o.cancel_status IS NULL AND (EXISTS (SELECT 1 FROM production_card_line l WHERE l.order_id = o.id)
      OR EXISTS (SELECT 1 FROM production_jobs j WHERE j.order_id = o.id) OR EXISTS (SELECT 1 FROM production_entries e WHERE e.order_id = o.id))
    ORDER BY o.id`);
  const map = await orderMcMap(rows.map((r) => r.id));
  return rows
    .map((r) => ({
      orderId: r.id,
      poNumber: r.poNumber,
      client: r.client,
      planned: [r.cards ? `${r.cards} card line(s)` : '', r.jobs ? `${r.jobs} cutting job(s)` : '', r.entries ? `${r.entries} production entr${r.entries === 1 ? 'y' : 'ies'}` : ''].filter(Boolean).join(', '),
      view: map.get(r.id) ?? NO_MC,
    }))
    .filter((r) => r.view.state !== 'MC');
}
