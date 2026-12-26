import 'server-only';
import { createHash } from 'crypto';
import { prisma } from '@/lib/prisma';
import { Prisma } from '@prisma/client';
import { parseRoute } from '@/lib/wa/outboxRules';
import { waQueue } from '@/lib/wa/outbox';
import { execSettings } from '@/modules/orderExec/server/common';
import { createApprovalLink, loadApprovalQueue, RULE_BREAK_SOURCES } from './approvalQueue';

// Puja 25-12-2026 (voice, rule discussion): "jo cheezen mujhse approval karwani hai ek ek karke Arpan ke paas jaye, aur woh
// mere paas se approval lekar update kare" + "Arpan agar mere behalf pe kar raha hai to mere naam pe darj hoga".
// Every item of the approval queue that needs Puja goes ONE AT A TIME to the relay person (exec_settings
// WA_ROUTE_PUJA_APPROVALS, default Arpan Pal; number from the setting, else the employee master) on WhatsApp (outbox,
// office hours) with a one-tap link. The decision through that link – or in the app with "on behalf of Puja" – is recorded
// in Puja's name with the note "entered by <relay person>". The next item goes only once the previous one is decided.

export const PUJA_NAME = 'Puja Agarwal';
const sql = Prisma.sql;
const hash = (t: string) => createHash('sha256').update(t).digest('hex');

/** Approver name written on the relay token: "<Puja> [via <relay>]" – decideByToken records it in Puja's name. */
export const relayApproverName = (relay: string) => `${PUJA_NAME} [via ${relay}]`;
export function parseRelayApprover(name: string | null | undefined): { onBehalfOf: string; enteredBy: string } | null {
  const m = /^(.+?) \[via (.+)\]$/.exec(String(name ?? ''));
  return m ? { onBehalfOf: m[1], enteredBy: m[2] } : null;
}
/** Remark kept on an on-behalf decision. */
export const onBehalfRemark = (remark: string, enteredBy: string) => `${remark ? `${remark} – ` : ''}entered by ${enteredBy} (on behalf of ${PUJA_NAME})`.slice(0, 1000);

export async function relayPerson(): Promise<{ name: string; mobile: string | null; on: boolean }> {
  const ex = await execSettings();
  const on = String(ex.PUJA_APPROVAL_RELAY_ON ?? 'true').toLowerCase() !== 'false';
  const p = parseRoute(ex.WA_ROUTE_PUJA_APPROVALS || 'Arpan Pal:')[0] ?? { name: 'Arpan Pal', mobile: '' };
  let mobile = p.mobile || null;
  if (!mobile) {
    const first = p.name.split(/\s+/)[0];
    const per = await prisma.person.findFirst({ where: { name: { startsWith: first, mode: 'insensitive' }, status: 'ACTIVE' }, select: { whatsapp: true, mobile: true } }).catch(() => null);
    mobile = per?.whatsapp?.trim() || per?.mobile?.trim() || null;
  }
  // Puja 25-12-2026 ("Arpan ko itna message bhejte ho, number nahi hai?"): the same number the app already uses for
  // Arpan's inspection notices – Satya settings INSPECTION_NOTICE_MOBILE, else the inspection contact mobile.
  if (!mobile && /arpan/i.test(p.name)) {
    const { getSatyaSettings } = await import('@/modules/satya/server/settings');
    const s = await getSatyaSettings().catch(() => null);
    const insp = (await prisma.inspectionSettings.findUnique({ where: { id: 1 }, select: { contactMobile: true } }).catch(() => null))?.contactMobile?.trim();
    mobile = s?.noticeMobile?.trim() || insp || null;
  }
  return { name: p.name, mobile, on };
}

/** Is this token a relay token (Puja's approval entered by the relay person)? */
export async function relayForToken(token: string) {
  const rows = await prisma.$queryRaw<{ relay_name: string }[]>(sql`SELECT relay_name FROM puja_approval_relay WHERE token_hash = ${hash(token)} LIMIT 1`).catch(() => []);
  return rows[0]?.relay_name ?? null;
}

/** Job `puja-approval-relay`: close decided items, then send the next pending Puja approval (one at a time). */
export async function runPujaApprovalRelay(opts: { dryRun?: boolean } = {}) {
  const r = await relayPerson();
  const q = await loadApprovalQueue();
  const allPuja = q.items.filter((i) => (RULE_BREAK_SOURCES as readonly string[]).includes(i.source) || i.approvalType.startsWith('PUJA_') || /puja/i.test(i.approver ?? ''));
  // Puja 25-12-2026 ("ye to automated h fir kyun messages"): BOM checks are automatic – a hard fail cannot be approved
  // (only corrected: auto fix, else a My task for the BOM owner / party), and a soft fail goes to Arpan only after the
  // auto fix has had its try and left it. Those never reach Arpan / Puja (an open relay of one closes by itself).
  // Puja 26-12-2026 ("ye to already chala gaya"): a stock allocation whose stock is no longer in store is withdrawn first.
  await withdrawStaleStockAllocations().catch(() => null);
  const pujaItems = await withoutAutomaticBomChecks(allPuja);
  const pending = new Set(pujaItems.map((i) => i.key));
  const open = await prisma.$queryRaw<{ item_key: string; sent_at: Date }[]>(sql`SELECT item_key, sent_at FROM puja_approval_relay WHERE closed_at IS NULL`).catch(() => null);
  if (open === null) return { status: 'not migrated', sent: null };
  let closed = 0;
  for (const o of open) {
    if (pending.has(o.item_key)) continue;
    await prisma.$executeRaw(sql`UPDATE puja_approval_relay SET closed_at = now() WHERE item_key = ${o.item_key} AND closed_at IS NULL`);
    // Puja 26-12-2026 (#61 still in Arpan's "Pending with you"): the WhatsApp item closes with the relay.
    await prisma.waOutbox.updateMany({ where: { kind: 'PUJA_APPROVAL_RELAY', refTable: `approval_queue:${o.item_key}`, status: { notIn: ['DONE', 'CANCELLED', 'REPLIED'] } }, data: { status: 'DONE', error: 'Closed – no longer waiting for Puja (decided, automatic or withdrawn)' } }).catch(() => null);
    closed++;
  }
  const stillOpen = open.filter((o) => pending.has(o.item_key));
  if (stillOpen.length) return { status: `waiting – ${stillOpen[0].item_key} sent ${stillOpen[0].sent_at.toISOString().slice(0, 16)} not decided yet`, closed, sent: null, pending: pujaItems.length };
  if (!r.on) return { status: 'relay OFF (exec_settings PUJA_APPROVAL_RELAY_ON)', closed, sent: null, pending: pujaItems.length };
  const done = new Set((await prisma.$queryRaw<{ item_key: string }[]>(sql`SELECT item_key FROM puja_approval_relay`)).map((x) => x.item_key));
  const next = pujaItems.find((i) => !done.has(i.key));
  if (!next) return { status: 'nothing new to relay', closed, sent: null, pending: pujaItems.length };
  if (opts.dryRun) return { status: 'dry run', closed, sent: next.key, pending: pujaItems.length };
  if (!r.mobile) return { status: `no WhatsApp number for ${r.name} – set exec_settings WA_ROUTE_PUJA_APPROVALS "Name:mobile" or the employee master`, closed, sent: null, pending: pujaItems.length };
  const link = await createApprovalLink(next.key, relayApproverName(r.name), null, 7 * 24);
  const token = link.split('/approve/')[1] ?? '';
  const text = `Puja ma'am approval needed (1 of ${pujaItems.length} pending) – ${next.sourceLabel}\n${next.title}\n${next.detail}`.slice(0, 900) + `${next.amount !== null ? `\nValue: Rs ${next.amount.toLocaleString('en-IN')}` : ''}\nPlease take Puja ma'am's approval, then Approve / Return here (recorded in her name, entered by you): ${link}`;
  const res = await waQueue([r.mobile], text, { kind: 'PUJA_APPROVAL_RELAY', toName: r.name, refTable: `approval_queue:${next.key}` });
  await prisma.$executeRaw(sql`INSERT INTO puja_approval_relay (item_key, relay_name, relay_mobile, token_hash, outbox_ref, sent_at) VALUES (${next.key}, ${r.name}, ${r.mobile}, ${hash(token)}, ${res[0]?.id ?? null}, now()) ON CONFLICT (item_key) DO NOTHING`);
  await prisma.approvalAction.create({ data: { itemKey: next.key, source: next.source, approvalType: next.approvalType, action: 'LINK_SENT', via: 'APP', byName: 'Puja approval relay (automatic)', remark: `to ${r.name} ${r.mobile}: ${res.every((x) => x.ok) ? 'queued' : 'FAILED'}`, amount: next.amount, requestedAt: new Date(next.requestedAt) } });
  return { status: 'sent', closed, sent: next.key, to: r.name, pending: pujaItems.length };
}

/** Drop BOM-check items the automation handles: hard fails (send back only) and runs not yet tried by the auto fix. */
export async function withoutAutomaticBomChecks<T extends { source: string; key: string }>(items: T[]): Promise<T[]> {
  const ids = items.filter((i) => i.source === 'bomcheck').map((i) => Number(i.key.split(':')[1])).filter((n) => Number.isFinite(n));
  if (!ids.length && !items.some((i) => i.source === 'offer')) return items;
  const runs = await prisma.bomCheckRun.findMany({ where: { id: { in: ids } }, select: { id: true, hardFail: true, createdAt: true } }).catch(() => []);
  const hard = new Set(runs.filter((r) => r.hardFail).map((r) => r.id));
  // a run the auto fix never takes up (e.g. docket already has an order) still reaches Arpan after a day
  const old = new Set(runs.filter((r) => Date.now() - r.createdAt.getTime() > 26 * 3600_000).map((r) => r.id));
  const tried = new Set((await prisma.editLog.findMany({ where: { tableName: 'bom_check_runs', fieldName: 'auto_fix', recordId: { in: ids } }, select: { recordId: true } }).catch(() => [])).map((e) => e.recordId));
  // a held offer whose docket's BOM check is not approved yet is decided by the BOM check, not by a second approval
  const offerDockets = items.filter((i) => i.source === 'offer').map((i) => (i as unknown as { order?: string | null }).order).filter((d): d is string => !!d);
  const blocked = new Set<string>();
  if (offerDockets.length) {
    const latest = await prisma.$queryRaw<{ docket_no: string; status: string }[]>(sql`SELECT DISTINCT ON (docket_no) docket_no, status FROM bom_check_runs WHERE docket_no IN (${Prisma.join(offerDockets)}) AND superseded_by_id IS NULL ORDER BY docket_no, id DESC`).catch(() => []);
    for (const l of latest) if (!/^APPROVED/.test(l.status)) blocked.add(l.docket_no);
  }
  return items.filter((i) => {
    if (i.source === 'offer') return !blocked.has(String((i as unknown as { order?: string | null }).order ?? ''));
    if (i.source !== 'bomcheck') return true;
    const id = Number(i.key.split(':')[1]);
    return !hard.has(id) && (tried.has(id) || old.has(id));
  });
}

/**
 * Stock-allocation requests still pending whose stock row is no longer in store (inactive – dispatched / sent straight to
 * site / scrapped) or holds fewer pieces than asked are withdrawn with the reason; their allocations are cancelled. A
 * stale request never reaches Arpan / Puja.
 */
export async function withdrawStaleStockAllocations(): Promise<string[]> {
  const reqs = await prisma.approvalRequest.findMany({ where: { type: 'STOCK_ALLOCATION', status: 'PENDING' }, select: { id: true, payload: true } });
  const out: string[] = [];
  for (const r of reqs) {
    const ids = ((r.payload as { allocationIds?: unknown[] } | null)?.allocationIds ?? []).map(Number).filter((n) => n > 0);
    const allocs = ids.length ? await prisma.stockAllocation.findMany({ where: { id: { in: ids } }, select: { id: true, sourceKind: true, sourceId: true, bars: true, pcs: true } }) : [];
    const store = allocs.filter((a) => a.sourceKind !== 'CUT_PIECE');
    if (!store.length) continue;
    const rows = await prisma.rmStoreStock.findMany({ where: { id: { in: store.map((a) => a.sourceId) } }, select: { id: true, active: true, qty: true, note: true } });
    const gone = store.filter((a) => { const row = rows.find((x) => x.id === a.sourceId); return !row || !row.active || (row.qty ?? 0) <= 0; });
    if (!gone.length) continue;
    const why = rows.find((x) => !x.active)?.note?.split(' · ').pop()?.slice(0, 200) ?? 'stock row no longer in store';
    await prisma.approvalRequest.update({ where: { id: r.id }, data: { status: 'WITHDRAWN', decidedByName: 'system: stock no longer in store', decidedAt: new Date(), result: `Withdrawn – the stock is no longer in store: ${why}` } });
    await prisma.stockAllocation.updateMany({ where: { id: { in: allocs.map((a) => a.id) }, status: 'PENDING' }, data: { status: 'CANCELLED' } }).catch(() => null);
    await prisma.editLog.create({ data: { tableName: 'approval_requests', recordId: r.id, fieldName: 'status', oldValue: 'PENDING', newValue: `WITHDRAWN – stock no longer in store (${why})`, userName: 'system: stock no longer in store' } });
    out.push(`#${r.id}: ${why}`);
  }
  return out;
}
