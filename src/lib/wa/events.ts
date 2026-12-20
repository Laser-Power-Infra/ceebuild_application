import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';

// Follow-up record of every WhatsApp item (Puja 20-12-2026: "keep a track of all messages and follow-up records in the
// app"): QUEUED, SENT, REMINDER, HELD, FAILED, BLOCKED, REPLIED, CLOSED, DONE, CANCELLED, RELEASED – one row each,
// never changed. Guarded raw SQL (migration 20261228200000_wa_outbox_events) so sending never fails on it.

export async function waEvent(outboxIds: number[], event: string, o: { detail?: string | null; sentTo?: string | null; providerId?: string | null; by?: string | null } = {}) {
  if (!outboxIds.length) return;
  await prisma
    .$executeRaw(
      Prisma.sql`INSERT INTO wa_outbox_events (outbox_id, event, detail, sent_to, provider_id, by_name) VALUES ${Prisma.join(
        outboxIds.map((id) => Prisma.sql`(${id}, ${event}, ${o.detail?.slice(0, 2000) ?? null}, ${o.sentTo ?? null}, ${o.providerId ?? null}, ${o.by ?? 'system'})`),
      )}`,
    )
    .catch(() => null);
}

export interface WaEventRow { outboxId: number; event: string; detail: string | null; sentTo: string | null; by: string | null; at: string }

export async function waEvents(outboxIds: number[]): Promise<Map<number, WaEventRow[]>> {
  const out = new Map<number, WaEventRow[]>();
  if (!outboxIds.length) return out;
  const rows = await prisma
    .$queryRaw<{ outbox_id: number; event: string; detail: string | null; sent_to: string | null; by_name: string | null; at: string }[]>(
      Prisma.sql`SELECT outbox_id, event, detail, sent_to, by_name, to_char(created_at AT TIME ZONE 'Asia/Kolkata', 'DD-MM-YYYY HH24:MI') AS at FROM wa_outbox_events WHERE outbox_id IN (${Prisma.join(outboxIds)}) ORDER BY id`,
    )
    .catch(() => []);
  for (const r of rows) out.set(r.outbox_id, [...(out.get(r.outbox_id) ?? []), { outboxId: r.outbox_id, event: r.event, detail: r.detail, sentTo: r.sent_to, by: r.by_name, at: r.at }]);
  return out;
}
