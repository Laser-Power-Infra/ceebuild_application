import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import {
  detectPoSignals,
  revisionPoNumber,
  sameProjectPairs,
  WATCH_ACTIONS,
  type PoSignalKind,
  type WatchKind,
} from '@/lib/orders/poLifecycle';
import type { PoExtraction, PoFieldKey } from '@/lib/po/fields';
import { PO_FIELDS } from '@/lib/po/fields';
import { cancelOrder } from './mutations';

// PO lifecycle checks (Puja 06-12-2026): LCC 42008150 was booked from the first copy and the corrected one came
// later; a Lanarsy PO was rejected but stayed open. The app now raises a check for Puja, and on her confirmation
// cancels the order or books the later PO as the one that supersedes the earlier (both stay in the repository;
// only open work moves – dispatches and invoices stay on the earlier order).

const sql = Prisma.sql;
export const STATUS_WATCH_MIGRATION = '20261208140000_order_status_watch';

export interface WatchRow {
  id: number;
  kind: WatchKind;
  orderId: number | null;
  relatedOrderId: number | null;
  intakeId: number | null;
  threadId: string | null;
  signal: PoSignalKind | null;
  phrase: string | null;
  evidence: string | null;
  status: 'OPEN' | 'DONE' | 'DISMISSED';
  decision: string | null;
  remark: string | null;
  decidedByName: string | null;
  decidedAt: Date | null;
  createdAt: Date;
  poNumber: string | null;
  relatedPoNumber: string | null;
  party: string | null;
}

const SELECT = sql`SELECT w.id, w.kind, w.order_id AS "orderId", w.related_order_id AS "relatedOrderId", w.intake_id AS "intakeId", w.thread_id AS "threadId",
  w.signal, w.phrase, w.evidence, w.status, w.decision, w.remark, w.decided_by_name AS "decidedByName", w.decided_at AS "decidedAt", w.created_at AS "createdAt",
  o.po_number AS "poNumber", r.po_number AS "relatedPoNumber", coalesce(nullif(o.client, ''), d.party_name) AS party
  FROM order_status_watch w LEFT JOIN orders o ON o.id = w.order_id LEFT JOIN orders r ON r.id = w.related_order_id
  LEFT JOIN "docket-party-name" d ON d.id = o.docket_id`;

/** Open checks (null = the migration is not on the server yet). */
export async function listStatusWatch(opts: { orderId?: number; all?: boolean } = {}): Promise<WatchRow[] | null> {
  const where = [opts.all ? sql`TRUE` : sql`w.status = 'OPEN'`, opts.orderId ? sql`(w.order_id = ${opts.orderId} OR w.related_order_id = ${opts.orderId})` : sql`TRUE`];
  return prisma.$queryRaw<WatchRow[]>`${SELECT} WHERE ${Prisma.join(where, ' AND ')} ORDER BY w.status = 'OPEN' DESC, w.created_at DESC LIMIT 300`.catch(() => null);
}

async function raise(r: { kind: WatchKind; orderId?: number | null; relatedOrderId?: number | null; intakeId?: number | null; threadId?: string | null; signal?: string | null; phrase?: string | null; evidence: string }) {
  const n = await prisma.$executeRaw`INSERT INTO order_status_watch (kind, order_id, related_order_id, intake_id, thread_id, signal, phrase, evidence)
    VALUES (${r.kind}, ${r.orderId ?? null}, ${r.relatedOrderId ?? null}, ${r.intakeId ?? null}, ${r.threadId ?? null}, ${r.signal ?? null}, ${r.phrase ?? null}, ${r.evidence.slice(0, 2000)})
    ON CONFLICT DO NOTHING`;
  return n > 0;
}

const pkey = (s: string | null | undefined) => String(s ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '');
const intakeTexts = (subject: string | null, x: PoExtraction | null) => [subject, x?.documentType, ...(x?.warnings ?? []), x?.latestPosition ?? null];

/**
 * Scan for new checks (n8n after each mail run, and the Orders page). Rules only – no AI call.
 * Returns how many new checks were raised; null when the table is missing.
 */
export async function scanStatusWatch(): Promise<{ raised: number } | null> {
  const ok = await prisma.$queryRaw<{ t: string | null }[]>`SELECT to_regclass('order_status_watch')::text AS t`.catch(() => [{ t: null }]);
  if (!ok[0]?.t) return null;
  let raised = 0;
  const open = await prisma.order.findMany({
    where: { cancelStatus: null },
    select: { id: true, poNumber: true, poDate: true, client: true, project: true, deliveryAddress: true, endClient: true, docket: { select: { partyName: true, deliveryLocation: true } } },
  });
  const byPo = new Map(open.map((o) => [pkey(o.poNumber).replace(/R\d+$/, ''), o]));

  // 1. Mail threads of open orders whose subject says the PO is rejected / cancelled.
  const threads = await prisma.orderMailThread.findMany({ where: { removed: false, orderId: { in: open.map((o) => o.id) } }, select: { orderId: true, threadId: true, subject: true, lastDate: true } });
  for (const t of threads) {
    const s = detectPoSignals([t.subject]).find((x) => x.kind === 'CANCELLED' || x.kind === 'REJECTED');
    if (s && (await raise({ kind: 'CANCEL_MAIL', orderId: t.orderId, threadId: t.threadId, signal: s.kind, phrase: s.phrase, evidence: `Mail "${t.subject ?? ''}"${t.lastDate ? ` (last ${t.lastDate.toISOString().slice(0, 10)})` : ''}` })))
      raised++;
  }

  // 2. PO mails read by the app: waiting ones (same PO again, or a reject / cancel mail for a booked PO),
  //    and the ones an open order was booked from (draft copy).
  const intakes = await prisma.poIntake.findMany({
    where: { OR: [{ status: 'EXTRACTED' }, { status: 'CONFIRMED', orderId: { in: open.map((o) => o.id) } }] },
    select: { id: true, status: true, orderId: true, mailSubject: true, extracted: true, createdAt: true },
    orderBy: { id: 'desc' },
    take: 500,
  });
  for (const it of intakes) {
    const x = it.extracted as unknown as PoExtraction | null;
    const sig = detectPoSignals(intakeTexts(it.mailSubject, x));
    const po = x?.fields?.poNumber?.value ? String(x.fields.poNumber.value) : null;
    if (it.status === 'CONFIRMED' && it.orderId) {
      const d = sig.find((s) => s.kind === 'DRAFT');
      if (d && (await raise({ kind: 'DRAFT_PO', orderId: it.orderId, intakeId: it.id, signal: 'DRAFT', phrase: d.phrase, evidence: `Booked from "${it.mailSubject ?? 'PO mail'}" – the PO copy says ${d.phrase}. Check the approved copy (lines, rates).` })))
        raised++;
      continue;
    }
    const hit = po ? byPo.get(pkey(po).replace(/R\d+$/, '')) : undefined;
    if (!hit) continue;
    const cx = sig.find((s) => s.kind === 'CANCELLED' || s.kind === 'REJECTED');
    if (cx) {
      if (await raise({ kind: 'CANCEL_MAIL', orderId: hit.id, intakeId: it.id, signal: cx.kind, phrase: cx.phrase, evidence: `PO mail "${it.mailSubject ?? ''}" (${it.createdAt.toISOString().slice(0, 10)}) for PO ${po}` })) raised++;
      continue;
    }
    if (sig.some((s) => s.kind === 'DRAFT')) continue; // a draft of a PO already booked adds nothing
    const rev = sig.find((s) => s.kind === 'REVISION');
    if (
      await raise({
        kind: 'REVISION',
        orderId: hit.id,
        intakeId: it.id,
        signal: rev ? 'REVISION' : null,
        phrase: rev?.phrase ?? null,
        evidence: `PO ${po} received again: "${it.mailSubject ?? ''}" (${it.createdAt.toISOString().slice(0, 10)})${x?.fields?.amendmentNo?.value ? `, amendment ${x.fields.amendmentNo.value}` : ''}. Compare lines and rates with order ${hit.poNumber}.`,
      })
    )
      raised++;
  }

  // 3. Same party + same project / site, PO dates within the window (Planning Settings, default 60 days).
  const win = await prisma.$queryRaw<{ d: number | null }[]>`SELECT po_same_project_days AS d FROM plan_settings LIMIT 1`.catch(() => [{ d: 60 }]);
  const days = Number(win[0]?.d ?? 60) || 60;
  // PO lines as printed (order_po_lines), else the order lines (quotation snapshot).
  const [poLines, ordLines] = await Promise.all([
    prisma.orderPoLine.findMany({ where: { orderId: { in: open.map((o) => o.id) } }, select: { orderId: true, description: true, unit: true, qty: true } }),
    prisma.orderLine.findMany({ where: { orderId: { in: open.map((o) => o.id) } }, select: { orderId: true, itemName: true, uom: true, qty: true } }),
  ]);
  const linesOf = new Map<number, { item: string | null; unit: string | null; qty: number | null }[]>();
  for (const l of poLines) linesOf.set(l.orderId, [...(linesOf.get(l.orderId) ?? []), { item: l.description, unit: l.unit, qty: l.qty == null ? null : Number(l.qty) }]);
  const hasPo = new Set(poLines.map((p) => p.orderId));
  for (const l of ordLines) {
    if (hasPo.has(l.orderId)) continue;
    const q = l.qty == null ? NaN : Number(String(l.qty).replace(/,/g, ''));
    linesOf.set(l.orderId, [...(linesOf.get(l.orderId) ?? []), { item: l.itemName, unit: l.uom, qty: Number.isFinite(q) ? q : null }]);
  }
  const briefs = open.map((o) => ({
      id: o.id,
      poNumber: o.poNumber,
      party: o.client || o.docket?.partyName || null,
      place: [o.project, o.docket?.deliveryLocation, o.deliveryAddress].filter(Boolean).join(' '),
      poDate: o.poDate,
      lines: linesOf.get(o.id) ?? [],
    }));
  const pairs = sameProjectPairs(briefs, days);
  // Open SAME_PROJECT checks raised before the items + qty rule and no longer a pair are closed (logged), never deleted.
  const keep = new Set(pairs.map((p) => `${p.earlier.id}|${p.later.id}`));
  const stale = await prisma.$queryRaw<{ id: number; order_id: number | null; related_order_id: number | null; evidence: string | null }[]>`
    SELECT id, order_id, related_order_id, evidence FROM order_status_watch WHERE kind = 'SAME_PROJECT' AND status = 'OPEN'`;
  for (const w of stale) {
    if (keep.has(`${w.order_id}|${w.related_order_id}`)) continue;
    const note = 'Auto – items / quantities differ (Puja 06-12-2026: only POs with the same items and quantities are flagged)';
    await prisma.$executeRaw`UPDATE order_status_watch SET status = 'DISMISSED', decision = 'DISMISS', remark = ${note}, decided_by_name = 'system', decided_at = now() WHERE id = ${w.id} AND status = 'OPEN'`;
    await prisma.editLog.create({ data: { tableName: 'order_status_watch', recordId: w.id, fieldName: 'decision', oldValue: `SAME_PROJECT ${w.evidence ?? ''}`.slice(0, 5000), newValue: note, userName: 'system' } });
  }
  for (const p of pairs)
    if (
      await raise({
        kind: 'SAME_PROJECT',
        orderId: p.earlier.id,
        relatedOrderId: p.later.id,
        evidence: `PO ${p.earlier.poNumber} (${p.earlier.poDate?.toISOString().slice(0, 10)}) and PO ${p.later.poNumber} (${p.later.poDate?.toISOString().slice(0, 10)}): same party, same project / site (${p.common.join(', ')}) and the same items and quantities. Is the later PO a replacement?`,
      })
    )
      raised++;
  return { raised };
}

// ------------------------------------------------------------------ moving open work to the later order

/** Open work of the earlier order moves to the later one; dispatched / invoiced work stays. Each step is logged. */
export async function moveOpenWork(fromId: number, toId: number, user: AuthUser): Promise<string[]> {
  const done: string[] = [];
  const has = async (q: Prisma.Sql) => ((await prisma.$queryRaw<{ n: number }[]>(q))[0]?.n ?? 0) > 0;
  const dispatched = await has(sql`SELECT count(*)::int AS n FROM dispatches WHERE order_id = ${fromId}`);
  const targetIndents = await has(sql`SELECT count(*)::int AS n FROM rm_indents WHERE order_id = ${toId} AND status IN ('DRAFT', 'ISSUED')`);
  const targetBom = await has(sql`SELECT count(*)::int AS n FROM bom_pieces WHERE order_id = ${toId}`);
  const steps: [string, Prisma.Sql, boolean, string][] = [
    ['open RM indents', sql`UPDATE rm_indents SET order_id = ${toId} WHERE order_id = ${fromId} AND status IN ('DRAFT', 'ISSUED')`, !targetIndents, 'the later order already has its own indents – the earlier ones are voided / flagged for transfer'],
    ['stock reservations', sql`UPDATE stock_allocations SET order_id = ${toId} WHERE order_id = ${fromId} AND status IN ('PENDING', 'APPROVED')`, true, ''],
    ['drawings', sql`UPDATE drawing_files SET order_id = ${toId} WHERE order_id = ${fromId}`, true, ''],
    ['fabrication drawing sets', sql`UPDATE fab_drawing_sets SET order_id = ${toId} WHERE order_id = ${fromId}`, true, ''],
    ['part / assembly drawings', sql`UPDATE generated_drawings SET order_id = ${toId} WHERE order_id = ${fromId}`, !dispatched, 'part of the earlier order is dispatched – they stay with its marks'],
    ['BOM', sql`UPDATE bom_uploads SET order_id = ${toId} WHERE order_id = ${fromId}`, !dispatched && !targetBom, dispatched ? 'part of the earlier order is dispatched' : 'the later order has its own BOM'],
    ['BOM marks', sql`UPDATE bom_pieces SET order_id = ${toId} WHERE order_id = ${fromId}`, !dispatched && !targetBom, ''],
    ['cutting plans', sql`UPDATE cutting_plans SET order_id = ${toId} WHERE order_id = ${fromId}`, !dispatched && !targetBom, ''],
    ['production jobs', sql`UPDATE production_jobs SET order_id = ${toId} WHERE order_id = ${fromId}`, !dispatched && !targetBom, ''],
    ['open production card lines', sql`UPDATE production_card_line SET order_id = ${toId} WHERE order_id = ${fromId} AND status = 'OPEN'`, !dispatched && !targetBom, ''],
    ['production entries', sql`UPDATE production_entries SET order_id = ${toId} WHERE order_id = ${fromId}`, !dispatched && !targetBom, ''],
  ];
  for (const [label, q, go, why] of steps) {
    if (!go) {
      if (why) done.push(`${label}: kept (${why})`);
      continue;
    }
    try {
      const n = await prisma.$executeRaw(q);
      if (n) done.push(`${label}: ${n} moved`);
    } catch (e) {
      done.push(`${label}: not moved (${(e as Error).message.slice(0, 120)})`);
    }
  }
  await prisma.editLog.create({
    data: { tableName: 'orders', recordId: toId, fieldName: 'open_work_moved_from', oldValue: String(fromId), newValue: (done.join(' · ') || 'nothing open to move').slice(0, 5000), ...auditUser(user) },
  });
  return done;
}

// ------------------------------------------------------------------ Puja's decision

const today = () => new Date().toISOString().slice(0, 10);

export async function decideStatusWatch(id: number, action: string, remark: string | null, user: AuthUser): Promise<string> {
  const rows = await prisma.$queryRaw<WatchRow[]>`${SELECT} WHERE w.id = ${id}`.catch(() => []);
  const w = rows[0];
  if (!w) throw new UserError(`PO check not found (or migration ${STATUS_WATCH_MIGRATION} not applied).`);
  if (w.status !== 'OPEN') throw new UserError('This check is already decided.');
  if (!(WATCH_ACTIONS[w.kind] as string[]).includes(action)) throw new UserError('This action does not fit the check.');
  if (action === 'DISMISS' && !remark) throw new UserError('Say why the order stays open (remark).');
  let result = '';
  if (action === 'CANCEL') {
    if (!w.orderId) throw new UserError('No order on this check.');
    await cancelOrder(w.orderId, { reason: 'PO_REJECTED', cancelDate: today(), note: [w.phrase, w.evidence, remark].filter(Boolean).join(' · ').slice(0, 1000) }, user);
    result = `Order ${w.poNumber} cancelled (PO rejected / withdrawn). It stays in the repository.`;
  } else if (action === 'SUPERSEDE') {
    if (!w.orderId || !w.relatedOrderId || !w.relatedPoNumber) throw new UserError('Both orders are needed.');
    const moved = await moveOpenWork(w.orderId, w.relatedOrderId, user);
    await cancelOrder(w.orderId, { reason: 'SUPERSEDED', replacedByPo: w.relatedPoNumber, cancelDate: today(), note: [`Later PO ${w.relatedPoNumber} supersedes`, remark, moved.join('; ')].filter(Boolean).join(' · ').slice(0, 1000) }, user);
    result = `PO ${w.relatedPoNumber} supersedes ${w.poNumber}. ${moved.join('; ') || 'No open work to move.'}`;
  } else if (action === 'BOOK_REVISION') {
    if (!w.orderId || !w.intakeId) throw new UserError('The PO mail of this check is missing.');
    const newId = await bookRevision(w.orderId, w.intakeId, user);
    const moved = await moveOpenWork(w.orderId, newId.id, user);
    await cancelOrder(w.orderId, { reason: 'SUPERSEDED', replacedByPo: newId.poNumber, cancelDate: today(), note: [`Revised copy booked as ${newId.poNumber}`, remark, moved.join('; ')].filter(Boolean).join(' · ').slice(0, 1000) }, user);
    await prisma.$executeRaw`UPDATE order_status_watch SET related_order_id = ${newId.id} WHERE id = ${id}`;
    result = `Booked as ${newId.poNumber}; it supersedes ${w.poNumber}. ${moved.join('; ') || 'No open work to move.'}`;
  } else if (action === 'DISMISS') {
    result = 'Kept open.';
  } else throw new UserError('Unknown action.');

  const status = action === 'DISMISS' ? 'DISMISSED' : 'DONE';
  await prisma.$executeRaw`UPDATE order_status_watch SET status = ${status}, decision = ${action}, remark = ${remark}, decided_by_name = ${user.name}, decided_at = now() WHERE id = ${id}`;
  await prisma.editLog.create({
    data: { tableName: 'order_status_watch', recordId: id, fieldName: 'decision', oldValue: `${w.kind} ${w.evidence ?? ''}`.slice(0, 5000), newValue: `${action}${remark ? ` – ${remark}` : ''}: ${result}`.slice(0, 5000), ...auditUser(user) },
  });
  return result;
}

/** The waiting PO mail becomes its own order "<PO> R1" on the earlier order's docket, held so no indent job runs twice. */
async function bookRevision(earlierId: number, intakeId: number, user: AuthUser): Promise<{ id: number; poNumber: string }> {
  const { confirmIntake } = await import('@/modules/poIntake/server/intake');
  const earlier = await prisma.order.findUnique({ where: { id: earlierId }, select: { poNumber: true, docketId: true } });
  if (!earlier) throw new UserError('Earlier order not found.');
  const it = await prisma.poIntake.findUnique({ where: { id: intakeId }, select: { status: true, extracted: true } });
  if (!it || it.status !== 'EXTRACTED') throw new UserError('The PO mail is no longer waiting (already booked or discarded).');
  const x = it.extracted as unknown as PoExtraction;
  const fields = Object.fromEntries(PO_FIELDS.map((fd) => [fd.key, x.fields[fd.key]?.value ?? null])) as Record<PoFieldKey, string | null>;
  const taken = await prisma.order.findMany({ where: { poNumber: { startsWith: earlier.poNumber.replace(/\s*R\d+$/i, '') } }, select: { poNumber: true } });
  fields.poNumber = revisionPoNumber(earlier.poNumber, taken.map((t) => t.poNumber));
  const reason = `Revision of PO ${earlier.poNumber} – open work moves from the earlier order (no new indent job).`;
  const r = await confirmIntake(intakeId, { docketId: earlier.docketId, fields, lines: x.lines, hold: { on: true, reason }, remarks: `Later copy of PO ${earlier.poNumber}, booked on Puja's confirmation; it supersedes the earlier order.` }, user);
  // The hold only kept the automatic indent job from running twice: lift it, logged.
  await prisma.order.update({ where: { id: r.id }, data: { onHold: false, holdReason: null, holdSince: null, holdByName: null } });
  await prisma.editLog.create({ data: { tableName: 'orders', recordId: r.id, fieldName: 'on_hold', oldValue: reason, newValue: 'released (revision booked)', ...auditUser(user) } });
  return { id: r.id, poNumber: fields.poNumber as string };
}

/**
 * n8n posts mail threads with their text: a thread of an open order whose subject or body says the PO is
 * rejected / cancelled / withdrawn raises a check (the text itself is not stored). Rules only, no AI.
 */
export async function watchFromThreadTexts(list: { threadId: string; subject?: string | null; text?: string | null }[]): Promise<number> {
  const hits = list
    .map((t) => ({ t, s: detectPoSignals([t.subject, String(t.text ?? '').slice(0, 20_000)]).find((x) => x.kind === 'CANCELLED' || x.kind === 'REJECTED') }))
    .filter((x) => x.s);
  if (!hits.length) return 0;
  const rows = await prisma.orderMailThread.findMany({
    where: { threadId: { in: hits.map((h) => h.t.threadId) }, removed: false, order: { cancelStatus: null } },
    select: { orderId: true, threadId: true, subject: true },
  });
  let n = 0;
  for (const r of rows) {
    const h = hits.find((x) => x.t.threadId === r.threadId)!;
    const ok = await raise({ kind: 'CANCEL_MAIL', orderId: r.orderId, threadId: r.threadId, signal: h.s!.kind, phrase: h.s!.phrase, evidence: `Mail "${r.subject ?? h.t.subject ?? ''}" says: "${h.s!.phrase}"` }).catch(() => false);
    if (ok) n++;
  }
  return n;
}
