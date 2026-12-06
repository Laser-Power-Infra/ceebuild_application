import 'server-only';
import { prisma } from '@/lib/prisma';
import { daysSince, renderDailyMail, type MailSection } from '@/lib/accounts/dailyMail';
import { allFlowGaps } from '@/modules/finance/server/flowGaps';
import { steelReconView } from '@/modules/finance/server/steelRecon';
import { cashAlert } from './cashflow';
import { lcBgActionsDue } from './lcbg';
import { listReminders } from '@/modules/orderExec/server/credit';

// Accounts daily mailer (Puja 06-12-2026): "material received at factory – arrange to collect the bill and book it to
// accounts, on email daily until booked; once a day club all accounts mails into one combined mail". Read only: the
// lists are rebuilt from the data every day, so an item leaves the mail when it is booked / entered.

const today = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
const kg = (n: number | null | undefined) => (n == null ? '' : `${Math.round(n).toLocaleString('en-IN')} kg`);
const rs = (n: number | null | undefined) => (n == null ? '' : `₹${Math.round(n).toLocaleString('en-IN')}`);

async function safe<T>(what: string, p: Promise<T>, warnings: string[]): Promise<T | null> {
  try {
    return await p;
  } catch (e) {
    warnings.push(`${what}: ${(e as Error).message.slice(0, 160)}`);
    return null;
  }
}

export async function accountsDailyMail(baseUrl: string) {
  const t = today();
  const url = (h: string) => `${baseUrl.replace(/\/$/, '')}${h}`;
  const warnings: string[] = [];
  const [steel, flows, cash, lcbg, rem, settings] = await Promise.all([
    safe('Steel stock check', steelReconView(), warnings),
    safe('Tally ↔ app check', allFlowGaps(), warnings),
    safe('Cash flow', cashAlert(), warnings),
    safe('LC / BG', lcBgActionsDue(), warnings),
    safe('Collections', listReminders({ open: true }), warnings),
    prisma.accSetting.findMany({ where: { key: { in: ['ACCOUNTS_DAILY_MAIL_TO', 'ACCOUNTS_DAILY_MAIL_CC', 'ACCOUNTS_DAILY_AUTO_SEND'] } } }).catch(() => []),
  ]);
  const sections: MailSection[] = [];

  // 1. Material received at the factory, purchase not booked in Tally (e.g. Aanchal) – every day until booked.
  const open = (steel?.lines ?? []).filter((l) => !l.closed && !l.autoOk && !l.beforeApp);
  sections.push({
    key: 'grn',
    title: 'Material received at factory, bill not booked in Tally',
    action: 'Collect the supplier bill and book the purchase in Tally. Stays on this mail every day until it is booked.',
    items: open
      .filter((l) => l.kind === 'PURCHASE_NOT_IN_TALLY' && !/Billing differs/.test(l.note))
      .sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''))
      .map((l) => ({ date: l.date, title: `${l.doc} · ${l.party ?? 'supplier not given'}`, detail: [kg(l.kg), l.note].filter(Boolean).join(' · '), days: daysSince(l.date, t), href: url('/accounts/tally?t=steel') })),
  });

  // 2. App entries not in Tally, per step of the flow (material receipts are in 1).
  for (const f of flows ?? []) {
    if (f.def.key === 'grn' || !f.r.appOnly.length) continue;
    sections.push({
      key: f.def.key,
      title: `${f.def.title} in the app, not in Tally`,
      action: `Book the ${f.def.tallyName} in Tally.`,
      items: f.r.appOnly
        .slice()
        .sort((a, b) => a.date.localeCompare(b.date))
        .map((a) => ({
          date: a.date,
          title: `${a.label}${a.party ? ` · ${a.party}` : ''}`,
          detail: [a.detail, a.kg != null ? (f.def.unit === '₹' ? rs(a.kg) : kg(a.kg)) : null, a.waiting ? 'within the wait days' : null].filter(Boolean).join(' · '),
          days: daysSince(a.date, t),
          href: url(f.def.appHref),
        })),
    });
  }

  // 3. Billing differences above the limit (sales / scrap / purchase kg billed vs actual).
  sections.push({
    key: 'billdiff',
    title: 'Billing differs from the actual weight',
    action: 'Check the bill / weighment and correct the bill or the app entry.',
    items: open.filter((l) => /Billing differs/.test(l.note)).map((l) => ({ date: l.date, title: `${l.doc} · ${l.party ?? ''}`, detail: l.note, days: daysSince(l.date, t), href: url('/accounts/tally?t=steel') })),
  });

  // 4. Collections due (reminder drafts), 5. LC / BG actions, 6. cash alert.
  sections.push({
    key: 'collections',
    title: 'Collection reminders due',
    action: 'Send the reminder from Billing → Credit control and log the reply.',
    items: (rem ?? []).map((r) => ({
      date: r.dueOn,
      title: `${r.client} · invoice ${r.invoiceNo} (PO ${r.poNumber})`,
      detail: `${rs(r.balance)} · ${r.stage}${r.escalateTo ? ` · escalate to ${r.escalateTo}` : ''}`,
      days: daysSince(r.dueOn, t),
      href: url(`/orders/${r.orderId}?tab=billing`),
    })),
  });
  sections.push({ key: 'lcbg', title: 'LC / BG actions', action: 'Act on the LC bills / BGs below (Accounts → LC / BG).', items: (lcbg?.lines ?? []).map((x) => ({ date: null, title: x, href: url('/accounts') })) });
  sections.push({ key: 'cash', title: 'Cash flow alert', action: 'Plan the payments / collections for the red weeks.', items: [], summary: cash?.alert ? cash.message : null });

  const mail = renderDailyMail(t, sections);
  const text = (k: string) => settings.find((s) => s.key === k)?.textValue?.trim() || null;
  const to = text('ACCOUNTS_DAILY_MAIL_TO');
  const autoSend = Number(settings.find((s) => s.key === 'ACCOUNTS_DAILY_AUTO_SEND')?.numValue ?? 0) === 1;
  return {
    date: t,
    to,
    cc: text('ACCOUNTS_DAILY_MAIL_CC'),
    ...mail,
    sections: sections.map((s) => ({ key: s.key, title: s.title, count: s.items.length || (s.summary ? 1 : 0) })),
    send: autoSend && !!to && mail.count > 0,
    wouldSend: !autoSend && mail.count > 0,
    note: !to ? 'ACCOUNTS_DAILY_MAIL_TO is not set (Accounts settings).' : null,
    warnings,
  };
}
