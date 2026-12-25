import 'server-only';
import { prisma } from '@/lib/prisma';
import { DUPLICATE_HOURS, sourceStop, waKey } from './preSendRules';

// The one gate before a WhatsApp leaves the app (rules: ./preSendRules.ts). Used by src/lib/whatsapp.ts (every text, also
// the direct senders) and by the outbox right before a row is claimed.

/** The same text went to this chat in the last DUPLICATE_HOURS (message record wa_messages). Read fails = not a duplicate. */
export async function duplicateInChat(chat: string, text: string): Promise<string | null> {
  if (process.env.NODE_ENV === 'test' || process.env.NODE_TEST_CONTEXT) return null;
  const jid = chat.includes('@') ? chat : `${chat.replace(/^(\d{10})$/, '91$1')}@s.whatsapp.net`;
  const key = waKey(text);
  const rows = await prisma
    .$queryRaw<{ body: string | null; at: string }[]>`SELECT body, to_char(sent_at AT TIME ZONE 'Asia/Kolkata', 'DD-MM HH24:MI') AS at FROM wa_messages WHERE chat_jid = ${jid} AND from_me AND sent_at > now() - make_interval(hours => ${DUPLICATE_HOURS}::int) ORDER BY sent_at DESC LIMIT 200`
    .catch(() => []);
  const hit = rows.find((r) => waKey(r.body) === key || (key.length > 3900 && key.startsWith(waKey(r.body))));
  return hit ? `DUPLICATE – the same message went to this chat on ${hit.at}, not sent again` : null;
}

export interface OutboxFacts { id: number; kind: string; toNumber: string | null; groupName: string | null; body: string; refTable: string | null; refId: number | null; createdAt: Date; sentAt?: Date | null }

async function sourceStatus(r: OutboxFacts): Promise<{ status: string | null | undefined; orderClosed?: boolean }> {
  const id = r.refId ?? 0;
  const dead = async (orderId: number | null | undefined) => (orderId ? !!(await prisma.order.findUnique({ where: { id: orderId }, select: { cancelStatus: true } }))?.cancelStatus : false);
  if (r.refTable?.startsWith('approval_queue:')) {
    const { loadApprovalQueue } = await import('@/modules/controls/server/approvalQueue');
    const key = r.refTable.slice('approval_queue:'.length);
    return { status: (await loadApprovalQueue()).items.some((i) => i.key === key) ? 'PENDING' : null };
  }
  if (!id) return { status: undefined };
  switch (r.refTable) {
    case 'approval_requests':
      return { status: (await prisma.approvalRequest.findUnique({ where: { id }, select: { status: true } }))?.status ?? null };
    case 'admin_tasks':
      return { status: (await prisma.adminTask.findUnique({ where: { id }, select: { status: true } }))?.status ?? null };
    case 'stock_allocations': {
      const a = await prisma.stockAllocation.findUnique({ where: { id }, select: { status: true, orderId: true } });
      return { status: a?.status ?? null, orderClosed: await dead(a?.orderId) };
    }
    case 'pending_inputs': {
      const p = await prisma.pendingInput.findUnique({ where: { id }, select: { status: true, deletedAt: true } });
      return { status: p && !p.deletedAt ? p.status : null };
    }
    case 'vendor_notices':
      return { status: (await prisma.vendorNotice.findUnique({ where: { id }, select: { status: true } }))?.status ?? null };
    case 'dispatch_instructions': {
      const d = await prisma.dispatchInstruction.findUnique({ where: { id }, select: { orderId: true } });
      return { status: d ? 'OPEN' : null, orderClosed: await dead(d?.orderId) };
    }
    case 'puja_msgs_2112': {
      // "Load the Tally data from 17-12-2026": done once the app holds a voucher of that date or later.
      if (r.kind !== 'TALLY_LOAD') return { status: undefined };
      const { to } = await (await import('@/modules/finance/server/tallyFreshness')).tallyFreshness();
      return { status: to && to >= '2026-12-17' ? 'DONE' : 'OPEN' };
    }
    default:
      return { status: undefined };
  }
}

/** Outbox row right before it is sent: the record behind it is read again; the same text is not sent twice. null = send, wait = the record could not be read now, try at the next run. */
export async function outboxStop(r: OutboxFacts): Promise<{ why: string; duplicate: boolean; wait?: boolean } | null> {
  const s = await sourceStatus(r).catch(() => null);
  if (!s) return { why: 'record not readable now', duplicate: false, wait: true };
  const why = sourceStop({ refTable: r.refTable?.split(':')[0] ?? null, status: s.status, orderClosed: s.orderClosed, createdAt: r.createdAt, sentBefore: !!r.sentAt }, new Date());
  if (why) return { why: `Not sent – checked before sending: ${why}`, duplicate: false };
  const same = await prisma.waOutbox.findMany({ where: { id: { not: r.id }, kind: r.kind, toNumber: r.toNumber, groupName: r.groupName, sentAt: { gt: new Date(Date.now() - DUPLICATE_HOURS * 3600_000) }, status: { in: ['SENT', 'DONE', 'REPLIED'] } }, select: { id: true, body: true } }).catch(() => []);
  const dup = same.find((x) => waKey(x.body) === waKey(r.body));
  return dup ? { why: `Not sent – the same message went as #${dup.id}`, duplicate: true } : null;
}
