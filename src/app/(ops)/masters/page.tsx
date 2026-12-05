import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import { pageRequires } from '@/lib/useCanEdit';
import { hubRoleOf, hubRolesOf, screensOfRoles, SCREENS } from '@/lib/ui/hub';
import { daysTo, shortDate } from '@/lib/ui/format';
import { Screen, PageHead, Card, Chip, Tbl, Lnk, RuleTag, Mod, type Status } from '@/components/hub/ui';

export const metadata = { title: 'Masters & access · Ceebuild' };
export const dynamic = 'force-dynamic';

const safe = <T,>(p: Promise<T>, fb: T) => p.catch((e) => { console.error('[masters]', e); return fb; });
const ROLE_COL: Record<string, string> = { admin: 'var(--admin)', office: 'var(--office)', production: 'var(--production)', accounts: 'var(--accounts)' };
const ROLE_SEES: Record<string, string> = {
  admin: 'Everything. Approves prices, BOMs, drawings, overrides, new people and role changes',
  office: 'Home, Enquiry, Orders (incl. inspection, DI, dispatch, billing), Purchase',
  production: 'Factory and Quality only, his orders only. No rates or money. Validates production drawings',
  accounts: 'Money, billing, Tally mapping, banking. Own login',
  purchase: 'Purchase Desk, indents, RM purchase plan, vendors. Stores / offcuts view only',
  management: 'To-dos, approvals, pending orders, control tower, MIS, management review, profitability. Everything else view only',
  execution: 'Enquiries, offers, orders, approvals of drawings / QAP, dispatch, vehicle indents, packing lists',
  qc: 'Lab, quality registers, NCR, calibration, mill TCs, QC order-wise, inspection. No money',
};

/** Masters & access (App Preview, Admin): users and what each sees, documents, drawing gallery, every master in one place. */
export default async function Page() {
  await pageRequires('approvals.view');
  const [users, langs, licences, drawings] = await Promise.all([
    safe(prisma.user.findMany({ where: { isActive: true }, orderBy: [{ role: 'asc' }, { name: 'asc' }], select: { id: true, name: true, role: true, lastLoginAt: true } }), []),
    safe(prisma.$queryRawUnsafe<{ user_id: number; lang: string }[]>('SELECT user_id, lang FROM user_ui_prefs'), []),
    safe(prisma.accLicence.findMany({ where: { deletedAt: null }, orderBy: [{ expiryDate: 'asc' }], select: { id: true, name: true, category: true, expiryDate: true, owner: true, fileKey: true } }), []),
    safe(prisma.approvedDrawing.groupBy({ by: ['utility', 'status'], _count: { _all: true } }), []),
  ]);
  const langBy = new Map(langs.map((l) => [l.user_id, l.lang]));
  const docSt = (exp: Date | null, file: string | null): [Status, string] => {
    if (!file) return ['grey', 'To upload'];
    const n = daysTo(exp);
    if (n == null) return ['green', 'Valid · no expiry'];
    return n < 0 ? ['red', `Expired ${-n} d ago`] : n <= 30 ? ['amber', `Expires in ${n} d`] : ['green', 'Valid'];
  };
  const util = new Map<string, { approved: number; other: number }>();
  for (const d of drawings) {
    const u = util.get(d.utility) ?? { approved: 0, other: 0 };
    if (d.status === 'APPROVED') u.approved += d._count._all; else u.other += d._count._all;
    util.set(d.utility, u);
  }
  const totalApproved = [...util.values()].reduce((t, u) => t + u.approved, 0);
  return (
    <Screen>
      <PageHead eyebrow="Masters & access · Admin" title="Set once, used everywhere" />
      <Card id="masters-all" title="All masters" icon="users" right={<RuleTag n={56} />}>
        <div className="modules">
          <Mod href="/admin/users" icon="users">Users & roles</Mod>
          <Mod href="/admin/customers" icon="order">Clients</Mod>
          <Mod href="/admin/vendors" icon="purchase">Suppliers</Mod>
          <Mod href="/costing/items" icon="card">Items & standard BOMs</Mod>
          <Mod href="/admin/sections" icon="stock">Sections & weights</Mod>
          <Mod href="/admin/machines" icon="plan">Machines & capacity</Mod>
          <Mod href="/factory/machine-stages" icon="plan">Machine stages (workflow order)</Mod>
          <Mod href="/admin/costing" icon="money">Costing master (rates)</Mod>
          <Mod href="/factory/settings" icon="plan">Shifts & rota</Mod>
          <Mod href="/admin/approval-matrix" icon="rules">Approval matrix</Mod>
          <Mod href="/quality/lab" icon="qc">Instruments</Mod>
          <Mod href="/accounts/statutory" icon="tc">Documents</Mod>
          <Mod href="/admin/drawings" icon="drawing">Drawing gallery</Mod>
          <Mod href="/admin" icon="rules">Admin panel (all registers)</Mod>
        </div>
        <p className="small muted" style={{ margin: '8px 0 0' }}>Every change is logged with who, when, old and new value. Rates, VA and the approval matrix change only by Admin and only from a date, so old quotes keep their old rates.</p>
      </Card>

      <Card id="masters-access" title="Users and what each one sees" icon="users" right={<span className="small muted">Approval matrix decides who approves what</span>} style={{ marginTop: 14 }}>
        <Tbl
          head={['Person', 'Role', 'Menu', 'Language', 'Last login']}
          rows={users.map((u) => {
            const hr = hubRoleOf(u.role);
            return [
              <span key="p"><span className="avatar" style={{ background: ROLE_COL[hr], width: 28, height: 28, display: 'inline-grid', fontSize: '.7rem', verticalAlign: 'middle', marginRight: 6 }}>{u.name.slice(0, 2).toUpperCase()}</span>{u.name}</span>,
              u.role,
              <span key="m" className="small" title={ROLE_SEES[hr]}>{screensOfRoles(hubRolesOf(u.role)).map((s) => SCREENS[s].en).join(' · ')}</span>,
              langBy.get(u.id) ?? <span key="l" className="muted small">not set</span>,
              u.lastLoginAt ? shortDate(u.lastLoginAt) : '–',
            ];
          })}
        />
      </Card>

      <div className="grid two" style={{ marginTop: 14 }}>
        <Card id="docs" title="Documents · statutory and company" icon="rules" right={<RuleTag n={55} />}>
          <div className="pill-row" style={{ marginBottom: 8 }}>
            {(['red', 'amber', 'grey', 'green'] as Status[]).map((s) => {
              const n = licences.filter((l) => docSt(l.expiryDate, l.fileKey)[0] === s).length;
              return <Chip key={s} s={s}>{n} {s === 'red' ? 'expired' : s === 'amber' ? 'expiring in 30 days' : s === 'grey' ? 'to upload' : 'valid'}</Chip>;
            })}
          </div>
          <Tbl
            head={['Document', 'Category', 'Who renews', 'Valid till', 'Status']}
            rows={licences.slice(0, 20).map((l) => {
              const s = docSt(l.expiryDate, l.fileKey);
              return [<b key="n">{l.name}</b>, <span key="c" className="small">{l.category}</span>, l.owner ?? '–', shortDate(l.expiryDate), <Chip key="s" s={s[0]}>{s[1]}</Chip>];
            })}
            empty="No documents entered."
          />
          <p className="small" style={{ margin: '8px 0 0' }}><Lnk href="/accounts/statutory">All documents, insurance and filings →</Lnk></p>
        </Card>
        <Card id="gallery" title="Drawing gallery" icon="drawing" right={<><RuleTag n={29} /><RuleTag n={42} /></>}>
          <div className="grid tiles" style={{ gridTemplateColumns: 'repeat(2,minmax(0,1fr))' }}>
            <div><div className="small muted">Approved drawings</div><b className="num" style={{ fontSize: '1.4rem' }}>{totalApproved}</b></div>
            <div><div className="small muted">Utilities</div><b className="num" style={{ fontSize: '1.4rem' }}>{util.size}</b></div>
          </div>
          <Tbl head={['Utility', 'Approved', 'Pending / superseded']} rows={[...util].map(([u, c]) => [u, c.approved, c.other])} empty="No drawings in the gallery." />
          <p className="small muted" style={{ margin: '8px 0 0' }}>Lookup order: this enquiry's mails → gallery → AI draft for approval. A drawing is stored once and linked everywhere. <Link className="lnk" href="/admin/drawings">Open gallery →</Link></p>
        </Card>
      </div>
    </Screen>
  );
}
