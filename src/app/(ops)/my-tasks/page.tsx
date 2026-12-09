import { getSessionUser } from '@/lib/auth/server';
import { hubContext } from '@/lib/ui/hubServer';
import { tr } from '@/lib/ui/hub';
import { prisma } from '@/lib/prisma';
import { factoryPeople, missingEntries, peopleUnder } from '@/modules/satya/server/access';
import type { EntryRight } from '@/lib/factory/entryRights';
import { Screen, PageHead, Card, Tbl, Chip, Lnk } from '@/components/hub/ui';
import { can } from '@/lib/auth/permissions';
import { isAdminRole } from '@/lib/auth/session';
import { approvedNotSentList } from '@/modules/enquiry/server/offerQueue';
import { offerAutoSendOn } from '@/modules/offer/server/send';
import { ApprovedNotSentPanel } from '@/modules/enquiry/ui/OfferQueuePanels';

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
  STAGE_ANNEALING: '/receive?home=production&stage=anneal',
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
  // User 05-12-2026: the pending tasks of the person and of those under him (people master reports-to chain).
  const under = user ? await peopleUnder(user.id).catch(() => ({ personIds: [] as number[], userIds: [] as number[], names: new Map<number, string>() })) : { personIds: [] as number[], userIds: [] as number[], names: new Map<number, string>() };
  const team = (ppl?.people ?? []).filter((p) => under.personIds.includes(p.id));
  const teamTasks = team.flatMap((p) => missing.filter((m) => m.missing > 0 && p.duties?.includes(m.key)).map((m) => ({ person: p.name, m })));
  const requests = user
    ? await prisma.approvalRequest.findMany({ where: { status: 'PENDING', requestedById: { in: [user.id, ...under.userIds] } }, orderBy: { requestedAt: 'desc' }, take: 200, select: { id: true, type: true, summary: true, requestedAt: true, requestedByName: true } }).catch(() => [])
    : [];
  // Tasks given to me / my team (admin_tasks, e.g. "Validate the BOM" – Puja 09-12-2026; closed by itself on ✓ Correct BOM).
  const given = user
    ? await prisma.adminTask.findMany({ where: { status: 'OPEN', assignedToUserId: { in: [user.id, ...under.userIds] } }, orderBy: [{ dueDate: 'asc' }, { id: 'asc' }], take: 200, select: { id: true, title: true, details: true, assignedToName: true, dueDate: true, refTable: true, refId: true, source: true } }).catch(() => [])
    : [];
  const taskHref = (t: (typeof given)[number]) => (t.refTable === 'orders' && t.refId ? (t.source === 'BOM_VALIDATE' ? `/orders/${t.refId}?tab=bom` : `/orders/${t.refId}`) : null);
  // Fix 31 (Puja 06-12-2026): approved offers not yet sent to the party, with Send (Admin; auto-send off = "would send").
  const offerRole = can(user?.role, 'costing.view');
  const [notSent, autoSendOn] = offerRole ? await Promise.all([approvedNotSentList().catch(() => []), offerAutoSendOn().catch(() => false)]) : [[], false];
  return (
    <Screen>
      <PageHead eyebrow={tr(lang, 'My pending tasks', 'मेरे बाकी काम')} title={`${user?.name ?? ''} · ${mine.length + requests.length + notSent.length + given.length} ${tr(lang, 'pending', 'बाकी')}`} />
      {given.length > 0 && (
        <Card icon="review" title={`${tr(lang, 'Tasks given to me', 'मुझे दिए गए काम')} · ${given.length}`} style={{ marginBottom: 14 }}>
          <Tbl
            head={[tr(lang, 'Task', 'काम'), tr(lang, 'Note', 'नोट'), tr(lang, 'For', 'किसके लिए'), tr(lang, 'Due', 'कब तक'), '']}
            rows={given.map((t) => [<b key="t">{t.title}</b>, t.details ?? '–', t.assignedToName ?? '–', t.dueDate ? t.dueDate.toISOString().slice(0, 10).split('-').reverse().join('-') : '–', taskHref(t) ? <Lnk key="o" href={taskHref(t)!}>{tr(lang, 'Open', 'खोलें')} →</Lnk> : '–'])}
            empty={tr(lang, 'No task given.', 'कोई काम नहीं।')}
          />
        </Card>
      )}
      {notSent.length > 0 && (
        <div style={{ marginBottom: 14 }}>
          <ApprovedNotSentPanel rows={notSent} isAdmin={isAdminRole(user?.role)} autoSendOn={autoSendOn} />
        </div>
      )}
      <Card icon="review" title={`${tr(lang, 'Entries to update', 'अपडेट करने वाली एंट्री')} · ${mine.length}`}>
        <Tbl
          head={[tr(lang, 'Task', 'काम'), tr(lang, 'Pending', 'बाकी'), tr(lang, 'What', 'क्या'), '']}
          rows={mine.map((m) => [<b key="l">{m.label}</b>, <b key="n" style={{ color: 'var(--bad)' }}>{m.missing}</b>, m.what, WHERE[m.key] ? <Lnk key="u" href={WHERE[m.key]!}>{tr(lang, 'Update', 'अपडेट करें')} →</Lnk> : '–'])}
          empty={tr(lang, 'Nothing pending for you.', 'आपका कुछ बाकी नहीं।')}
        />
        {!me?.duties && <p className="small muted" style={{ margin: '8px 0 0' }}>{tr(lang, 'No duties ticked for you yet in "Who does what" – all missing entries are shown.', '"कौन क्या करेगा" में आपकी एंट्री तय नहीं – सब दिख रही हैं।')}</p>}
      </Card>
      {team.length > 0 && (
        <Card icon="users" title={`${tr(lang, 'Pending with people under me', 'मेरे अधीन लोगों के बाकी काम')} · ${teamTasks.length}`} style={{ marginTop: 14 }}>
          <Tbl
            head={[tr(lang, 'Person', 'व्यक्ति'), tr(lang, 'Task', 'काम'), tr(lang, 'Pending', 'बाकी'), tr(lang, 'What', 'क्या'), '']}
            rows={teamTasks.map(({ person, m }) => [person, <b key="l">{m.label}</b>, <b key="n" style={{ color: 'var(--bad)' }}>{m.missing}</b>, m.what, WHERE[m.key] ? <Lnk key="u" href={WHERE[m.key]!}>{tr(lang, 'Open', 'खोलें')} →</Lnk> : '–'])}
            empty={tr(lang, 'Nothing pending with your team (duties set under Who does what).', 'टीम का कुछ बाकी नहीं।')}
          />
        </Card>
      )}
      <Card icon="review" title={`${tr(lang, 'Requests waiting for approval (mine and my team)', 'मंज़ूरी के लिए रिक्वेस्ट')} · ${requests.length}`} style={{ marginTop: 14 }}>
        <Tbl
          head={[tr(lang, 'Request', 'रिक्वेस्ट'), tr(lang, 'Detail', 'विवरण'), tr(lang, 'By', 'किसने'), tr(lang, 'Asked on', 'कब'), '']}
          rows={requests.map((r) => [<Chip key="t" s="amber">{r.type}</Chip>, r.summary ?? '–', r.requestedByName ?? '–', r.requestedAt.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' }), <Lnk key="o" href="/production/approval-requests">{tr(lang, 'Open', 'खोलें')} →</Lnk>])}
          empty={tr(lang, 'No request waiting.', 'कोई रिक्वेस्ट बाकी नहीं।')}
        />
      </Card>
    </Screen>
  );
}
