import 'server-only';
import { prisma } from '@/lib/prisma';
import { callN8n } from '@/lib/n8n';
import { offerDailySummary, type SummaryRow } from '@/lib/offer/autoSend';
import { mailGuard } from '@/modules/bomCheck/server/mail';
import { MAIL_FROM } from '@/modules/inspection/server/calls';
import { offerAutoSendOn } from './send';

// Puja's daily summary of the offers sent automatically (n8n daily schedule → /api/n8n/offer-daily-summary).
// While OFFER_AUTO_SEND is OFF it lists the offers that WOULD have been sent. Internal mail to Puja only.

const todayIst = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

export async function buildOfferSummary(dateIst?: string) {
  const date = dateIst && /^\d{4}-\d{2}-\d{2}$/.test(dateIst) ? dateIst : todayIst();
  // IST day = [date 00:00 +05:30, next day 00:00 +05:30).
  const from = new Date(Date.parse(`${date}T00:00:00+05:30`));
  const to = new Date(from.getTime() + 86_400_000);
  const rows = await prisma.offerSend.findMany({ where: { createdAt: { gte: from, lt: to } }, orderBy: { id: 'asc' } });
  const list: SummaryRow[] = rows.map((r) => {
    const rep = r.checkReport as { counts?: { pass: number; fail: number; na: number } } | null;
    return {
      id: r.id,
      docketId: r.docketId,
      docketNo: r.docketNo,
      partyName: r.partyName,
      mode: r.mode,
      status: r.status,
      reason: r.reason,
      toEmails: r.toEmails,
      offerValue: r.offerValue?.toNumber() ?? null,
      createdAt: r.createdAt.toISOString(),
      sentAt: r.sentAt?.toISOString() ?? null,
      runId: r.bomCheckRunId,
      checks: rep?.counts ? `${rep.counts.pass} pass, ${rep.counts.fail} fail, ${rep.counts.na} N/A` : null,
      pdfUrl: r.s3Key ? `/api/attachments/${encodeURIComponent(r.s3Key)}` : null,
    };
  });
  const base = (process.env.NEXTAUTH_URL ?? '').replace(/\/+$/, '');
  const globalOn = await offerAutoSendOn();
  return { date, globalOn, rows: list.length, ...offerDailySummary(list, date, globalOn, base) };
}

/** Build and mail the summary to Puja (approver mail in plan settings). dryRun: build only. */
export async function sendOfferSummary(opts: { date?: string; dryRun?: boolean } = {}) {
  const s = await buildOfferSummary(opts.date);
  if (opts.dryRun) return { ...s, mail: 'dry run – not mailed' };
  const guard = mailGuard();
  if (guard) return { ...s, mail: `not mailed: ${guard}` };
  const ps = await prisma.planSettings.findUnique({ where: { id: 1 }, select: { bomCheckApproverEmail: true } });
  const to = (ps?.bomCheckApproverEmail ?? '').split(/[;,\s]+/).filter((x) => /@/.test(x));
  if (!to.length) return { ...s, mail: 'not mailed: no approver mail in plan settings' };
  const res = await callN8n<{ ok?: boolean; messageId?: string; error?: string }>(
    'ceebuild-send-mail',
    { from: MAIL_FROM, to, cc: [], subject: s.subject, body: s.body, attachments: [], ref: { kind: 'OFFER_DAILY_SUMMARY', date: s.date } },
    AbortSignal.timeout(60_000),
  );
  if (!res || res.ok === false) return { ...s, mail: `failed: ${res?.error ?? 'n8n refused'}` };
  await prisma.editLog.create({ data: { tableName: 'offer_sends', recordId: 0, fieldName: 'daily_summary', oldValue: null, newValue: `${s.date}: mailed to ${to.join(', ')} (${JSON.stringify(s.counts)})`, userName: 'Offer auto-send (daily summary)' } });
  return { ...s, mail: `mailed to ${to.join(', ')}` };
}
