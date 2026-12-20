import 'server-only';
import { prisma } from '@/lib/prisma';
import { waNumber } from '@/lib/whatsappText';

// Central WhatsApp trigger (Puja 20-12-2026: all WhatsApp triggers inside the app). Every module queues here instead
// of sending directly; the scheduler job `wa-outbox` (and Admin › WhatsApp "Send now") sends by the outbox rules
// (src/lib/wa/outboxRules.ts): staff hours, never to the sending number, one combined message per person with the
// earlier items still pending. Callers keep their own on / off switches – a call here means "send".

export interface WaQueued { to: string; ok: boolean; id?: string; error?: string; queued?: boolean }

export async function waQueue(
  to: (string | null | undefined)[],
  text: string,
  o: { kind: string; toName?: string | null; refTable?: string | null; refId?: number | null; by?: string | null; urgent?: boolean } = { kind: 'ALERT' },
): Promise<WaQueued[]> {
  const out: WaQueued[] = [];
  const seen = new Set<string>();
  for (const raw of to) {
    const n = waNumber(String(raw ?? ''));
    if (!n) {
      out.push({ to: String(raw ?? ''), ok: false, error: 'not a mobile number' });
      continue;
    }
    if (seen.has(n)) continue;
    seen.add(n);
    try {
      const row = await prisma.waOutbox.create({
        data: { kind: o.kind.slice(0, 60), toNumber: n, toName: o.toName ?? null, body: text.slice(0, 3800), refTable: o.refTable ?? null, refId: o.refId ?? null, status: o.urgent ? 'QUEUED_URGENT' : 'QUEUED', createdByName: o.by ?? 'system' },
      });
      await (await import('./events')).waEvent([row.id], 'QUEUED', { detail: o.kind, sentTo: n, by: o.by ?? 'system' });
      out.push({ to: n, ok: true, id: `outbox#${row.id}`, queued: true });
    } catch (e) {
      out.push({ to: n, ok: false, error: (e as Error).message.slice(0, 200) });
    }
  }
  return out;
}
