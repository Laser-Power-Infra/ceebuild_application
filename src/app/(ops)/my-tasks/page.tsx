import { getSessionUser } from '@/lib/auth/server';
import { hubContext } from '@/lib/ui/hubServer';
import { tr } from '@/lib/ui/hub';
import { prisma } from '@/lib/prisma';
import { factoryPeople, missingEntries, peopleUnder, type MissingEntry } from '@/modules/satya/server/access';
import type { EntryRight } from '@/lib/factory/entryRights';
import { Screen, PageHead, Card, Tbl, Chip, Lnk } from '@/components/hub/ui';
import { FACTORY_TASK_SOURCES } from '@/lib/factory/taskSources';
import { pendingYardApprovals } from '@/modules/satya/server/yardApprovals';
import { yardApprovalForm } from '@/app/actions/stores';
import { can, isFactoryLogin } from '@/lib/auth/permissions';
import { hasAnyRole, isAdminRole } from '@/lib/auth/session';
import { maskOrderRefs } from '@/lib/orders/worksOrder';
import { approvedNotSentList } from '@/modules/enquiry/server/offerQueue';
import { offerAutoSendOn } from '@/modules/offer/server/send';
import { ApprovedNotSentPanel } from '@/modules/enquiry/ui/OfferQueuePanels';


/**
 * Where a to-do task is done: the order's BOM tab for a BOM task, the order's part drawings to validate for a part
 * drawing task (PART_DRAWINGS_1012), the order's Drawings & mapping tab (assembly drawings, rule 217) for an assembly
 * drawing task, the order page, else the task's own screen.
 */
function taskHref(t: { refTable: string | null; refId: number | null; source: string | null }): string | null {
  if (t.refTable === 'orders' && t.refId && t.source === 'PART_DRAWING_VALIDATE') return `/factory/drawing-validation?order=${t.refId}`;
  if (t.refTable === 'orders' && t.refId && t.source === 'ASSEMBLY_DRAWING_VALIDATE') return `/orders/${t.refId}?tab=mapping`;
  // Rule 244 (new MC): indent not released = the order's RM Indent tab; production order waiting = the cards to validate.
  if (t.refTable === 'orders' && t.refId && t.source === 'MC_INDENT_RELEASE') return `/orders/${t.refId}?tab=indent`;
  if (t.source === 'MC_PROD_RELEASE') return '/factory/production-plan';
  if (t.refTable === 'orders' && t.refId) return t.source === 'BOM_VALIDATE' ? `/orders/${t.refId}?tab=bom` : `/orders/${t.refId}`;
  if (t.refTable === 'approval_requests' && t.refId) return `#yard-${t.refId}`;
  if (t.refTable === 'rm_receipt_lots') return '/factory/rm-inward?tab=receipts';
  return null;
}

/**
 * Rule 241 (Puja 11-12-2026): a Factory / QC login sees stored task / request text without the party – the order's client
 * PO no., docket, project and client replaced by its works order no. (WO-<id>) when the task names its order; any other
 * order's PO / docket no. by that order's WO no.; client / project names of other orders by "client" / "site". Office,
 * Admin and Management logins see the text unchanged.
 */
async function factoryScrub(role: string | null | undefined): Promise<(text: string | null | undefined, orderId?: number | null) => string | null> {
  if (!isFactoryLogin(role)) return (text) => text ?? null;
  const orders = await prisma.order.findMany({ select: { id: true, poNumber: true, client: true, project: true, docketNo: true } }).catch(() => []);
  const byId = new Map(orders.map((o) => [o.id, o]));
  const has = (s: string, x: string | null) => !!x && x.trim().length >= 3 && s.toLowerCase().includes(x.trim().toLowerCase());
  const generic = (s: string, x: string, word: string) => s.replace(new RegExp(x.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), word);
  return (text, orderId) => {
    if (text === null || text === undefined) return null;
    let s = text;
    const own = orderId ? byId.get(orderId) : undefined;
    if (own) s = maskOrderRefs(s, own, own.id);
    for (const o of orders) {
      if (has(s, o.poNumber) || has(s, o.docketNo)) s = maskOrderRefs(s, { poNumber: o.poNumber, docketNo: o.docketNo }, o.id); // party-ok: masking for the factory login, not rendered
      if (o.client && has(s, o.client)) s = generic(s, o.client, 'client'); // party-ok: masking, not rendered
      if (o.project && has(s, o.project)) s = generic(s, o.project, 'site'); // party-ok: masking, not rendered
    }
    return s;
  };
}

export const metadata = { title: 'My pending tasks · Ceebuild' };
export const dynamic = 'force-dynamic';

/**
 * Where each entry type is updated (one link per task). Indent approval has none: a draft's lines are approved on its
 * order's RM Indent tab (Puja 11-12-2026, rule 230), so the task carries one link per order (`links`).
 */
const WHERE: Partial<Record<EntryRight, string>> = {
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

/** The task's own links (by PO no.), else its screen. */
function whereCell(m: MissingEntry, word: string) {
  if (m.links?.length) {
    const shown = m.links.slice(0, 8);
    return (
      <span key="u">
        {shown.map((l, i) => (
          <span key={l.href}>
            {i ? ' · ' : ''}
            <Lnk href={l.href}>{l.label} →</Lnk>
          </span>
        ))}
        {m.links.length > shown.length ? ` · +${m.links.length - shown.length}` : ''}
      </span>
    );
  }
  return WHERE[m.key] ? <Lnk key="u" href={WHERE[m.key]!}>{word} →</Lnk> : '–';
}

/**
 * My pending tasks (user 04-12-2026, main function 8): the missing entries the logged-in person is responsible for
 * (Who does what; nothing assigned yet = every missing entry), plus their own approval requests still waiting –
 * each with the link where it is updated.
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const { msg } = await searchParams;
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
    ? await prisma.approvalRequest.findMany({ where: { status: 'PENDING', requestedById: { in: [user.id, ...under.userIds] } }, orderBy: { requestedAt: 'desc' }, take: 200, select: { id: true, type: true, summary: true, requestedAt: true, requestedByName: true, orderId: true } }).catch(() => [])
    : [];
  // Fix 31 (Puja 06-12-2026): approved offers not yet sent to the party, with Send (Admin; auto-send off = "would send").
  const offerRole = can(user?.role, 'costing.view');
  const [notSent, autoSendOn] = offerRole ? await Promise.all([approvedNotSentList().catch(() => []), offerAutoSendOn().catch(() => false)]) : [[], false];
  // Open to-do tasks (admin_tasks) assigned to me or my team (e.g. Satya's "Validate the BOM", closed by itself on
  // ✓ Correct BOM); factory tasks not assigned to a login (the Flat 75x6 count of Aanchal inv 1340, a BOM task with no
  // Satya login – Puja 09-12-2026) show for the factory and Admin.
  const factory = hasAnyRole(user?.role, ['Production', 'Admin']);
  const todo = user
    ? await prisma.adminTask.findMany({ where: { status: 'OPEN', OR: [{ assignedToUserId: { in: [user.id, ...under.userIds] } }, ...(factory ? [{ assignedToUserId: null, source: { in: [...FACTORY_TASK_SOURCES] } }] : [])] }, orderBy: [{ dueDate: 'asc' }, { id: 'asc' }], take: 100 }).catch(() => [])
    : [];
  const scrub = await factoryScrub(user?.role);
  // Rule 258 (Puja 16-12-2026): stock against an indent – Satya sees the pieces and approves here.
  const yard = can(user?.role, 'stock.edit') ? await pendingYardApprovals().catch(() => []) : [];
  return (
    <Screen>
      <PageHead eyebrow={tr(lang, 'My pending tasks', 'मेरे बाकी काम')} title={`${user?.name ?? ''} · ${mine.length + requests.length + notSent.length + todo.length} ${tr(lang, 'pending', 'बाकी')}`} />
      {notSent.length > 0 && (
        <div style={{ marginBottom: 14 }}>
          <ApprovedNotSentPanel rows={notSent} isAdmin={isAdminRole(user?.role)} autoSendOn={autoSendOn} />
        </div>
      )}
      {msg && <p className="mb-3 rounded-lg border px-3 py-2 text-sm" style={{ color: msg.startsWith('ERR:') ? 'var(--bad)' : undefined }}>{msg.replace(/^ERR:/, '')}</p>}
      {yard.length > 0 && (
        <Card icon="stock" title={`${tr(lang, 'Stock for your approval (against the indent)', 'आपकी मंज़ूरी के लिए स्टॉक (इंडेंट के सामने)')} · ${yard.length}`} style={{ marginBottom: 14 }}>
          {yard.map((y) => (
            <div key={y.id} id={`yard-${y.id}`} className="mb-3">
              <Tbl
                head={[tr(lang, 'Order', 'ऑर्डर'), tr(lang, 'Mark', 'मार्क'), tr(lang, 'Section × length', 'सेक्शन × लंबाई'), tr(lang, 'Pcs', 'पीस')]}
                rows={y.lines.map((l) => [y.works, <span key="m"><b>{l.mark}</b>{l.drawingAwaited && <div className="small" style={{ color: 'var(--bad)' }}>{tr(lang, 'approved drawing awaited – holes to be checked when it comes', 'अप्रूव्ड ड्रॉइंग बाकी – आने पर होल चेक करें')}</div>}</span>, `${l.section} × ${l.lengthMm} mm`, <b key="p">{l.pcs}</b>])}
                empty=""
              />
              <form action={yardApprovalForm} className="mt-2 flex flex-wrap items-center gap-2">
                <input type="hidden" name="_back" value="/my-tasks" />
                <input type="hidden" name="id" value={y.id} />
                <input name="remark" placeholder={tr(lang, 'Remark (needed to reject)', 'रिमार्क (रिजेक्ट के लिए ज़रूरी)')} className="rounded border px-2 py-1 text-sm" style={{ minWidth: 260 }} />
                <button name="decision" value="APPROVE" className="rounded bg-emerald-700 px-3 py-1.5 text-sm font-semibold text-white">{tr(lang, 'Pieces seen – approve', 'पीस देखे – मंज़ूर')}</button>
                <button name="decision" value="REJECT" className="rounded border border-red-300 px-3 py-1.5 text-sm text-red-700">{tr(lang, 'Reject', 'रिजेक्ट')}</button>
              </form>
            </div>
          ))}
          <p className="small muted">{tr(lang, 'See count, length and holes in the yard first. Approved pieces are taken off the indent; rejected ones are bought.', 'पहले यार्ड में गिनती, लंबाई और होल देखें। मंज़ूर पीस इंडेंट से घटेंगे, रिजेक्ट हुए तो खरीदे जाएँगे।')}</p>
        </Card>
      )}
      {todo.length > 0 && (
        <Card icon="review" title={`${tr(lang, 'To do', 'करना है')} · ${todo.length}`} style={{ marginBottom: 14 }}>
          <Tbl
            head={[tr(lang, 'Task', 'काम'), tr(lang, 'Detail', 'विवरण'), tr(lang, 'For', 'किसके लिए'), tr(lang, 'Due', 'तारीख'), '']}
            rows={todo.map((t) => [<b key="t">{scrub(t.title, t.refTable === 'orders' ? t.refId : null)}</b>, scrub(t.details, t.refTable === 'orders' ? t.refId : null) ?? '–', t.assignedToName ?? '–', t.dueDate ? t.dueDate.toISOString().slice(0, 10).split('-').reverse().join('-') : '–', taskHref(t) ? <Lnk key="o" href={taskHref(t)!}>{tr(lang, 'Open', 'खोलें')} →</Lnk> : '–'])}
            empty=""
          />
        </Card>
      )}
      <Card icon="review" title={`${tr(lang, 'Entries to update', 'अपडेट करने वाली एंट्री')} · ${mine.length}`}>
        <Tbl
          head={[tr(lang, 'Task', 'काम'), tr(lang, 'Pending', 'बाकी'), tr(lang, 'What', 'क्या'), '']}
          rows={mine.map((m) => [<b key="l">{m.label}</b>, <b key="n" style={{ color: 'var(--bad)' }}>{m.missing}</b>, m.what, whereCell(m, tr(lang, 'Update', 'अपडेट करें'))])}
          empty={tr(lang, 'Nothing pending for you.', 'आपका कुछ बाकी नहीं।')}
        />
        {!me?.duties && <p className="small muted" style={{ margin: '8px 0 0' }}>{tr(lang, 'No duties ticked for you yet in "Who does what" – all missing entries are shown.', '"कौन क्या करेगा" में आपकी एंट्री तय नहीं – सब दिख रही हैं।')}</p>}
      </Card>
      {team.length > 0 && (
        <Card icon="users" title={`${tr(lang, 'Pending with people under me', 'मेरे अधीन लोगों के बाकी काम')} · ${teamTasks.length}`} style={{ marginTop: 14 }}>
          <Tbl
            head={[tr(lang, 'Person', 'व्यक्ति'), tr(lang, 'Task', 'काम'), tr(lang, 'Pending', 'बाकी'), tr(lang, 'What', 'क्या'), '']}
            rows={teamTasks.map(({ person, m }) => [person, <b key="l">{m.label}</b>, <b key="n" style={{ color: 'var(--bad)' }}>{m.missing}</b>, m.what, whereCell(m, tr(lang, 'Open', 'खोलें'))])}
            empty={tr(lang, 'Nothing pending with your team (duties set under Who does what).', 'टीम का कुछ बाकी नहीं।')}
          />
        </Card>
      )}
      <Card icon="review" title={`${tr(lang, 'Requests waiting for approval (mine and my team)', 'मंज़ूरी के लिए रिक्वेस्ट')} · ${requests.length}`} style={{ marginTop: 14 }}>
        <Tbl
          head={[tr(lang, 'Request', 'रिक्वेस्ट'), tr(lang, 'Detail', 'विवरण'), tr(lang, 'By', 'किसने'), tr(lang, 'Asked on', 'कब'), '']}
          rows={requests.map((r) => [<Chip key="t" s="amber">{r.type}</Chip>, scrub(r.summary, r.orderId) ?? '–', r.requestedByName ?? '–', r.requestedAt.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' }), <Lnk key="o" href="/production/approval-requests">{tr(lang, 'Open', 'खोलें')} →</Lnk>])}
          empty={tr(lang, 'No request waiting.', 'कोई रिक्वेस्ट बाकी नहीं।')}
        />
      </Card>
    </Screen>
  );
}
