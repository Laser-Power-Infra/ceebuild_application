import 'server-only';
import { prisma } from '@/lib/prisma';
import { callN8n } from '@/lib/n8n';
import { waQueue } from '@/lib/wa/outbox';
import { mailGuard } from '@/modules/bomCheck/server/mail';
import { MAIL_FROM } from '@/modules/inspection/server/calls';
import { executeDelivery, isDeliverable, planDelivery, recipientList, type DeliverySenders } from '@/lib/scheduler/delivery';

/**
 * Sends a scheduled job's result from the app (mail through the app's send-mail helper, WhatsApp
 * through the office Evolution API, key from env EVOLUTION_API_KEY). Behind the job's own auto_send
 * (default OFF); never sends in tests.
 */

const testRun = () => process.env.NODE_ENV === 'test' || !!process.env.NODE_TEST_CONTEXT;

async function expandMail(list: string[]): Promise<string[]> {
  const out = new Set<string>();
  for (const x of list) {
    if (x.toUpperCase() === 'ADMINS') {
      const admins = await prisma.user.findMany({ where: { isActive: true, OR: [{ role: 'Admin' }, { role: { contains: 'Management' } }] }, select: { email: true, username: true } });
      admins.forEach((a) => {
        const e = (a.email ?? a.username ?? '').toLowerCase();
        if (/@/.test(e)) out.add(e);
      });
    } else if (/@/.test(x)) out.add(x.toLowerCase());
  }
  return [...out];
}

export const appSenders: DeliverySenders = {
  async mail(to, subject, body) {
    if (testRun()) return { ok: false, error: 'test run – mail blocked' };
    const guard = mailGuard();
    if (guard) return { ok: false, error: guard };
    const res = await callN8n<{ ok?: boolean; error?: string }>('ceebuild-send-mail', { from: MAIL_FROM, to, cc: [], subject, body, attachments: [], ref: { kind: 'SCHEDULED_JOB', subject } }, AbortSignal.timeout(60_000));
    return res && res.ok !== false ? { ok: true } : { ok: false, error: res?.error ?? 'mail refused' };
  },
  async whatsapp(to, text) {
    if (testRun()) return { ok: false, error: 'test run – WhatsApp blocked' };
    const r = await waQueue(to, text, { kind: 'SCHEDULED_JOB' });
    const bad = r.filter((x) => !x.ok);
    return bad.length ? { ok: false, error: bad.map((b) => `${b.to}: ${b.error}`).join('; ') } : { ok: true };
  },
};

/** Deliver the result of a job (no-op for jobs that deliver nothing themselves). */
export async function deliverJobResult(jobKey: string, result: unknown, senders: DeliverySenders = appSenders) {
  if (!isDeliverable(jobKey)) return null;
  const j = await prisma.scheduledJob.findUnique({ where: { jobKey }, select: { autoSend: true, mailTo: true, whatsappTo: true } });
  const plan = planDelivery(jobKey, result, { autoSend: j?.autoSend ?? false, mailTo: await expandMail(recipientList(j?.mailTo)), whatsappTo: recipientList(j?.whatsappTo) });
  return executeDelivery(plan, senders);
}
