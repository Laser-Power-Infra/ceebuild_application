import 'server-only';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { prisma } from '@/lib/prisma';
import { boolSetting } from '@/lib/orderExec/settings';

/**
 * Dispatch intimation – auto send (Puja 20-12-2026: "ye system app m inbuilt krdo, auto send ka provision"). Job
 * `dispatch-intimation` (every 30 min): a DI with a dispatch (dated on / after exec_settings DISPATCH_INTIMATION_FROM)
 * that no SENT intimation covers gets one mail – "Final" once every DI line is dispatched, else part with the balance –
 * from Puja's Laser mailbox through n8n ceebuild-send-mail-laser, with the documents of the new dispatches (challan +
 * packing list + guarantee certificate, logo inside) as attachments. Recipients: the DI's intimation To / Cc, else the
 * people on the order's mail thread that names the DI, else exec_settings DISPATCH_INTIMATION_TO. Auto-send off or no
 * recipient = one DRAFT row per DI (refreshed), shown on the DI's Intimation page. Never from tests.
 */
export async function runDispatchIntimations(by = 'Scheduler (automatic)') {
  const out = { sent: 0, drafts: 0, failed: 0, notes: [] as string[] };
  const { execSettings } = await import('@/modules/orderExec/server/common');
  const s = await execSettings();
  const auto = boolSetting(s, 'DISPATCH_INTIMATION_AUTO_SEND');
  const from = new Date(`${String(s.DISPATCH_INTIMATION_FROM ?? '2026-12-20').trim() || '2026-12-20'}T00:00:00Z`);
  const fallbackTo = String(s.DISPATCH_INTIMATION_TO ?? '').trim();
  const dis = await prisma.dispatchInstruction.findMany({
    where: { dispatches: { some: { dispatchDate: { gte: from } } } },
    select: { id: true, diNo: true, orderId: true, intimationTo: true, intimationCc: true, intimations: { select: { id: true, status: true, dispatchIds: true } }, dispatches: { select: { id: true, challanNo: true } } },
  });
  const { diIntimationData, deliveryChallanData } = await import('./dispatchLines');
  const { deliveryChallanHtml } = await import('@/lib/dispatch/challanHtml');
  const logo = await readFile(path.join(process.cwd(), 'public', 'ceebuild-logo.png')).then((b) => `data:image/png;base64,${b.toString('base64')}`).catch(() => null);
  const testRun = !!(process.env.NODE_TEST_CONTEXT || process.env.NODE_ENV === 'test');
  for (const di of dis) {
    const covered = new Set(di.intimations.filter((i) => i.status === 'SENT').flatMap((i) => i.dispatchIds));
    const fresh = di.dispatches.filter((d) => !covered.has(d.id));
    if (!fresh.length) continue;
    const m = await diIntimationData(di.id);
    let to = (di.intimationTo ?? '').trim();
    let cc = (di.intimationCc ?? '').trim();
    if (!to) {
      const th = await prisma.orderMailThread.findFirst({ where: { orderId: di.orderId, removed: false, subject: { contains: di.diNo, mode: 'insensitive' } }, orderBy: { lastDate: 'desc' }, select: { participants: true } });
      const own = /@(ceebuildcompany\.com|gmdalui|thepptsolution\.com)|puja\.agarwal@/i;
      const list = (th?.participants ?? '').split(/[,;\s]+/).filter((a) => a.includes('@') && !own.test(a));
      if (list.length) {
        to = list[0];
        cc = list.slice(1).join(', ');
      }
    }
    if (!to) to = fallbackTo;
    const draft = di.intimations.find((i) => i.status === 'DRAFT');
    if (!auto || !to || testRun) {
      const why = !to ? 'no recipient – add To on the DI or DISPATCH_INTIMATION_TO' : !auto ? 'DISPATCH_INTIMATION_AUTO_SEND is off' : 'test run';
      const data = { kind: m.final ? 'FINAL' : 'PART', dispatchIds: m.dispatchIds, subject: m.subject, body: m.body, sentTo: [to, cc].filter(Boolean).join(' | cc: ') || null, status: 'DRAFT', createdBy: `${by} – ${why}` };
      if (draft) await prisma.dispatchIntimation.update({ where: { id: draft.id }, data });
      else await prisma.dispatchIntimation.create({ data: { diId: di.id, ...data } });
      out.drafts++;
      out.notes.push(`${di.diNo}: draft (${why})`);
      continue;
    }
    try {
      const attachments: { fileName: string; mimeType: string; base64: string }[] = [];
      for (const d of fresh) {
        const html = deliveryChallanHtml({ ...(await deliveryChallanData(d.id)), logoUrl: logo }, { withDocs: true });
        attachments.push({ fileName: `Dispatch_documents_${String(d.challanNo ?? d.id).replace(/[^A-Za-z0-9-]+/g, '_')}.html`, mimeType: 'text/html', base64: Buffer.from(html).toString('base64') });
      }
      const body = `${m.body}\n\nWarm regards,\nPuja Agarwal\nfor Ceebuild Company Private Limited`;
      const { callN8n, n8nConfigured } = await import('@/lib/n8n');
      if (!n8nConfigured()) throw new Error('n8n not set up on this server');
      const res = await callN8n<{ ok?: boolean; messageId?: string; threadId?: string; error?: string }>(
        'ceebuild-send-mail-laser',
        { from: 'puja.agarwal@laserpowerinfra.com', mailbox: 'laser', to: to.split(/[,;\s]+/).filter(Boolean), cc, subject: m.subject, body, attachments, ref: { kind: 'DISPATCH_INTIMATION', diId: di.id, diNo: di.diNo } },
        AbortSignal.timeout(120_000),
      );
      if (!res || res.ok === false) throw new Error(res?.error || 'n8n did not send');
      const row = await prisma.dispatchIntimation.create({ data: { diId: di.id, kind: m.final ? 'FINAL' : 'PART', dispatchIds: m.dispatchIds, subject: m.subject, body, sentTo: [to, cc].filter(Boolean).join(' | cc: '), mailThread: res.threadId ?? null, status: 'SENT', sentAt: new Date(), createdBy: by } });
      if (draft) await prisma.dispatchIntimation.delete({ where: { id: draft.id } });
      await prisma.editLog.create({ data: { tableName: 'dispatch_intimations', recordId: row.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: `${row.kind} intimation for DI ${di.diNo} mailed to ${to} (auto)`, userName: by } });
      out.sent++;
      out.notes.push(`${di.diNo} → ${to}`);
    } catch (e) {
      await prisma.dispatchIntimation.create({ data: { diId: di.id, kind: m.final ? 'FINAL' : 'PART', dispatchIds: m.dispatchIds, subject: m.subject, body: m.body, sentTo: to, status: 'FAILED', createdBy: `${by} – ${(e as Error).message.slice(0, 200)}` } });
      out.failed++;
      out.notes.push(`${di.diNo}: not sent – ${(e as Error).message.slice(0, 200)}`);
    }
  }
  return out;
}
