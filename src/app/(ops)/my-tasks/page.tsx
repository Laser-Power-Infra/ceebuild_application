import { getSessionUser } from '@/lib/auth/server';
import { hubContext } from '@/lib/ui/hubServer';
import { tr } from '@/lib/ui/hub';
import { prisma } from '@/lib/prisma';
import { factoryPeople, missingEntries } from '@/modules/satya/server/access';
import type { EntryRight } from '@/lib/factory/entryRights';
import { Screen, PageHead, Card, Tbl, Chip, Lnk } from '@/components/hub/ui';

export const metadata = { title: 'My pending tasks · Ceebuild' };
export const dynamic = 'force-dynamic';

/** Where each entry type is updated (one link per task). */
const WHERE: Partial<Record<EntryRight, string>> = {
  INDENT_APPROVAL: '/receive?home=indent',
  PART_DRAWING_APPROVAL: '/factory/drawing-validation',
  PURCHASE_ENTRY: '/receive?home=purchase&tab=enter',
  TC_UPLOAD: '/receive?home=purchase&tab=tc',
  STAGE_CUTTING: '/receive?home=production&stage=cut',
  STAGE_HOLING: '/receive?home=production&stage=hole',
  STAGE_BENDING: '/receive?home=production&stage=bend',
  STAGE_WELDING: '/receive?home=production&stage=weld',
  STAGE_MARKING: '/receive?home=production&stage=mark',
  INSPECTION_CALL: '/inspection?view=offer',
  GALV_OUT: '/factory/galvanising',
  GALV_IN: '/factory/galvanising',
  STOCK_COUNT: '/receive?home=stock',
  STOCK_ADD: '/receive?home=stock&stage=found',
  STOCK_OUT: '/receive?home=stock&stage=out',
  MAINTENANCE: '/receive?home=maint',
  MACHINE_CHECKS: '/receive?home=maint',
  LAB_STATUS: '/quality/lab',
};

/**
 * My pending tasks (user 04-12-2026, main function 8): the missing entries the logged-in person is responsible for
 * (Who does what; nothing assigned yet = every missing entry), plus their own approval requests still waiting –
 * each with the link where it is updated.
 */
export default async function Page() {
  const user = await getSessionUser().catch(() => null);
  const { lang } = await hubContext(user);
  const ppl = user ? await factoryPeople(user).catch(() => null) : null;
  const missing = ppl ? await missingEntries(ppl.people).catch(() => []) : [];
  const me = ppl?.people.find((p) => p.login && p.login === user?.username) ?? null;
  const mine = missing.filter((m) => m.missing > 0 && (!me?.duties || me.duties.includes(m.key)));
  const requests = user
    ? await prisma.approvalRequest.findMany({ where: { status: 'PENDING', requestedById: user.id }, orderBy: { requestedAt: 'desc' }, take: 100, select: { id: true, type: true, summary: true, requestedAt: true } }).catch(() => [])
    : [];
  return (
    <Screen>
      <PageHead eyebrow={tr(lang, 'My pending tasks', 'मेरे बाकी काम')} title={`${user?.name ?? ''} · ${mine.length + requests.length} ${tr(lang, 'pending', 'बाकी')}`} />
      <Card icon="review" title={`${tr(lang, 'Entries to update', 'अपडेट करने वाली एंट्री')} · ${mine.length}`}>
        <Tbl
          head={[tr(lang, 'Task', 'काम'), tr(lang, 'Pending', 'बाकी'), tr(lang, 'What', 'क्या'), '']}
          rows={mine.map((m) => [<b key="l">{m.label}</b>, <b key="n" style={{ color: 'var(--bad)' }}>{m.missing}</b>, m.what, WHERE[m.key] ? <Lnk key="u" href={WHERE[m.key]!}>{tr(lang, 'Update', 'अपडेट करें')} →</Lnk> : '–'])}
          empty={tr(lang, 'Nothing pending for you.', 'आपका कुछ बाकी नहीं।')}
        />
        {!me?.duties && <p className="small muted" style={{ margin: '8px 0 0' }}>{tr(lang, 'No duties ticked for you yet in "Who does what" – all missing entries are shown.', '"कौन क्या करेगा" में आपकी एंट्री तय नहीं – सब दिख रही हैं।')}</p>}
      </Card>
      <Card icon="review" title={`${tr(lang, 'My requests waiting for approval', 'मंज़ूरी के लिए मेरी रिक्वेस्ट')} · ${requests.length}`} style={{ marginTop: 14 }}>
        <Tbl
          head={[tr(lang, 'Request', 'रिक्वेस्ट'), tr(lang, 'Detail', 'विवरण'), tr(lang, 'Asked on', 'कब'), '']}
          rows={requests.map((r) => [<Chip key="t" s="amber">{r.type}</Chip>, r.summary ?? '–', r.requestedAt.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' }), <Lnk key="o" href="/production/approval-requests">{tr(lang, 'Open', 'खोलें')} →</Lnk>])}
          empty={tr(lang, 'No request waiting.', 'कोई रिक्वेस्ट बाकी नहीं।')}
        />
      </Card>
    </Screen>
  );
}
