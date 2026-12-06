import type { HubRole, HubScreen } from './hub';
import { BILLING_KEYS, EXECUTION_KEYS, REGISTER_LABELS } from '@/modules/registers/columns';

/**
 * Left-panel functions nested under each subhead (user 04-12-2026: "show all functions nested under each subhead in
 * the left panel itself so each function opens on the right panel directly"). Client-safe.
 *
 * Puja 06-12-2026: no tab bars inside pages – every page tab is a sub-item of its menu item (PAGE_TABS, nested
 * under the item, opened by its first sub-item, own URL each). On phones the left panel is the menu drawer with the
 * same nesting.
 */
export interface NavLeaf { en: string; hi: string; href?: string; head?: boolean; /** Old names (still found by page search). */ aka?: string[]; /** Shown only when the role does not have this screen (its own head). */ unless?: HubScreen; /** Admin / Management only. */ admin?: boolean; /** Admin only (not Management). */ adminOnly?: boolean; /** Shown only to these shell roles (Admin / Management always see it). */ only?: HubRole[]; /** Page tabs nested under this item (filled by railLayout from PAGE_TABS). */ tabs?: NavLeaf[] }
export interface NavNode { en: string; hi: string; href?: string; kids?: NavLeaf[]; tabs?: NavLeaf[]; aka?: string[] }

const T = (en: string, href?: string, extra: Partial<NavLeaf> = {}): NavLeaf => ({ en, hi: en, href, ...extra });
const H = (en: string): NavLeaf => ({ en, hi: en, head: true });

/**
 * The tabs of each page, as sub-items of the menu item with the same href (Puja 06-12-2026). The first sub-item is the
 * page's default (its href = the page itself), so clicking the head opens it. Long lists have small sub-headings.
 */
export const PAGE_TABS: Record<string, NavLeaf[]> = {
  '/accounts/lc-bg': [
    T('LCs', '/accounts/lc-bg'),
    T('LC bills', '/accounts/lc-bg?tab=bills'),
    T('BG requests', '/accounts/lc-bg?tab=bg'),
    T('BG register', '/accounts/lc-bg?tab=register'),
    T('Banker contacts', '/accounts/lc-bg?tab=contacts'),
    T('Submissions log', '/accounts/lc-bg?tab=log'),
  ],
  '/billing': BILLING_KEYS.map((k, i) => T(REGISTER_LABELS[k], i === 0 ? '/billing' : `/billing?reg=${k}`)),
  '/execution': EXECUTION_KEYS.map((k, i) => T(REGISTER_LABELS[k], i === 0 ? '/execution' : `/execution?reg=${k}`)),
  '/execution?view=quality': (['stage', 'galv', 'inspection'] as const).map((k, i) => T(REGISTER_LABELS[k], i === 0 ? '/execution?view=quality' : `/execution?view=quality&reg=${k}`)),
  '/growth': [
    T('Home', '/growth'),
    H('Pipeline'),
    T('Prospects', '/growth/prospects'),
    T('Follow-ups', '/growth/followups'),
    T('Lost by reason', '/growth/lost'),
    T('Tenders', '/growth/tenders'),
    H('Marketing'),
    T('Leads (portals, website)', '/growth/leads'),
    T('Social, posters, campaigns', '/growth/social'),
    T('Vendor registrations', '/growth/registrations'),
    T('Credentials', '/growth/credentials'),
    H('Pricing & settings'),
    T('Pricing intelligence', '/growth/pricing'),
    T('Settings', '/growth/settings'),
  ],
  '/receive?home=stock': [
    T('Physical check (opening stock)', '/receive?home=stock'),
    T('Add found stock', '/receive?home=stock&stage=found'),
    T('Scrap / not available', '/receive?home=stock&stage=out'),
    T('Bars used by entries', '/receive?home=stock&stage=used'),
  ],
  '/factory/rm-inward': [
    T('Inward entry', '/factory/rm-inward'),
    T('Receipts & notes', '/factory/rm-inward?tab=receipts'),
    T('Puja decides (lots)', '/factory/rm-inward?tab=reviews'),
    T('Incoming checklist (IS)', '/factory/rm-inward?tab=checklist'),
  ],
  '/factory/rework': [
    T('Reassign · modify', '/factory/rework'),
    T('Internal NCR rework', '/factory/rework?tab=INTERNAL_NCR'),
    T('Client return', '/factory/rework?tab=CLIENT_RETURN'),
  ],
  '/stores/traceability': [
    T('Stock grades', '/stores/traceability'),
    T('Purchase reference (old indent × PO)', '/stores/traceability?tab=refs'),
    T('Stock take', '/stores/traceability?tab=take'),
  ],
  '/planning/purchase': [
    T('RM purchase plan', '/planning/purchase'),
    H('Purchase extras'),
    T('Deliveries – committed / revised', '/planning/purchase?x=deliveries'),
    T('Emergency & small cash', '/planning/purchase?x=cash'),
    T('Vendor rating A–D', '/planning/purchase?x=rating'),
    T('Acceptance rules', '/planning/purchase?x=rules'),
    T('Monthly purchase MIS', '/planning/purchase?x=mis'),
    T('New vendors (AI)', '/planning/purchase?x=suggest'),
  ],
  '/admin/audit': [
    T('Change log', '/admin/audit'),
    T('Record timeline', '/admin/audit?view=timeline'),
    T('Locks & unlock requests', '/admin/audit?view=locks'),
    T('Maker-checker', '/admin/audit?view=maker-checker'),
    T('Back-dated entries', '/admin/audit?view=backdated'),
    T('Sync alerts', '/admin/audit?view=alerts'),
  ],
  '/admin/assistant': [
    T('Ask-admin queue', '/admin/assistant'),
    T('FAQ', '/admin/assistant?tab=faq'),
    T('Feedback approval', '/admin/assistant?tab=feedback'),
    T('Development backlog', '/admin/assistant?tab=backlog'),
    T('Users & AI access', '/admin/assistant?tab=users'),
    T('AI settings & spend', '/admin/assistant?tab=settings'),
    T('Usage report', '/admin/assistant?tab=usage'),
  ],
};

// Left panel regrouped (Puja 06-12-2026, approved old -> new list): HOME · SALES · ORDERS · PURCHASE · FACTORY ·
// QUALITY · DISPATCH · ACCOUNTS · ADMIN, each page under ONE head only. `aka` = the old names, still found by search.
const L = (en: string, href: string, aka: string[] = [], extra: Partial<NavLeaf> = {}): NavLeaf => ({ en, hi: en, href, ...(aka.length ? { aka } : {}), ...extra });
const G = (en: string, kids: NavLeaf[], aka: string[] = []): NavNode => ({ en, hi: en, kids, ...(aka.length ? { aka } : {}) });

// Puja 06-12-2026: the workflow explainer for every role – under Home; roles without Home see it at the end of their
// own section (`unless: 'home'`, shown once).
const WORKFLOW = L('How the app works (workflow)', '/workflow', ['How the app works', 'Workflow', 'Work flow', 'Process flow', 'How Ceebuild works']);
const WORKFLOW_ELSE = { ...WORKFLOW, unless: 'home' as HubScreen };

export const SUB_NAV: Partial<Record<HubScreen, NavNode[]>> = {
  // HOME – screen button "Today" (/home)
  // Seven roles (Puja 06-12-2026): Office "Today" = My tasks + Approvals; Purchase "Today" = My tasks.
  home: [
    L('My tasks', '/my-tasks', ['My pending tasks']),
    L('Approvals', '/approvals', ['Approval Queue'], { only: ['office'] }),
    L('Orders overview', '/overview', ['Control Tower'], { only: [] }),
    L('Things to fix', '/home/gaps', ['Fix lists', 'Gaps to fix'], { only: [] }),
    WORKFLOW,
  ],
  // HOME – screen button "Business review" (/review)
  review: [
    L('MIS dashboard', '/management', ['MIS Dashboard']),
    L('EBITDA, stock & order profit', '/finance/review'),
    L('Profitability', '/finance'),
    // Management login (no Admin section – that stays Minmoy's): masters and rules here; Admin sees them under Admin.
    L('Users & masters', '/masters', ['Masters & access'], { unless: 'masters' }),
    L('Rule book', '/rules', [], { unless: 'rules' }),
  ],
  // SALES – screen button "Enquiry & offer"
  enquiry: [
    G('Sales', [
      L('Enquiries', '/costing/enquiries'),
      L('Costing & offers', '/?tab=dockets', ['Costing & Offers']),
      L('Sales pipeline', '/growth', ['Sales Pipeline']),
      // Puja 06-12-2026: Admin only.
      L('Terms & conditions', '/?tab=terms', ['Terms & Conditions'], { adminOnly: true }),
      L('Audit log (costing)', '/?tab=logs', [], { adminOnly: true }),
      L('Master dropdowns', '/?tab=master', [], { adminOnly: true }),
    ]),
  ],
  // ORDERS (Office) – screen button "Orders" (/orders)
  // Office (Puja 06-12-2026): Orders · New order · Drawing & QAP approvals · Pending orders · Order trace · Client reports.
  order: [
    L('New order', '/orders/setup', ['Order Set-up', 'Contract Review', 'Order Set-up / Contract Review']),
    L('Drawing & QAP approvals', '/planning/approvals', ['Drawing & QAP Approvals', 'Drawings & QAP']),
    L('Pending orders', '/home/pending-orders', ['Pending Orders', 'Order status']),
    L('Order trace', '/execution/order-trace'),
    L('Client reports', '/client-reports', ['Client execution reports']),
    L('Action plans', '/action-plans', [], { only: [] }),
  ],
  // PURCHASE – screen button "Purchase" (/purchase = indents & stock)
  // Purchase (Puja 06-12-2026): Indents · Purchase orders · Inward follow-up; the screen opens on /purchase/home.
  purchase: [
    G('Indents', [
      L('RM indent', '/planning/indent', ['RM Indent']),
      L('RM purchase plan', '/planning/purchase', ['RM Purchase Plan']),
      L('Indents for consumables', '/factory/stores?tab=indents'),
    ]),
    G('Purchase orders', [
      L('Purchase orders', '/purchase/section', ['Purchase Desk', 'Tally PO link']),
      L('Suppliers & rates', '/admin/vendors', ['Vendor Master']),
    ]),
    G('Inward follow-up', [
      L('Material inwards pending', '/receive?home=purchase&tab=enter'),
      L('Purchase / fasteners inward', '/factory/stores?tab=inward'),
    ]),
  ],
  // FACTORY – screen button "Factory entry" (/receive)
  // Factory menu restructure (Puja 06-12-2026): starts with Today; the 7 stage items are one "Stage entry" (stage
  // picker, lot by lot with sampling); the 6 stock views are one Stock page with filters; Part validation + Part
  // drawings (validation) + Production & approved drawings are one "Section release"; Stores = Issue · Inward ·
  // Physical count. Moved out (Indent lines to approve -> Purchase / Office; Who entered what, Attendance, Tally book
  // stock -> Management / Admin; other stores pages) stay under "Factory records (Admin)" – only Admin / Management
  // see it, everyone finds them by search (old names in `aka`).
  receive: [
    G('Today', [
      L('My tasks', '/my-tasks', ['My pending tasks', 'Today']),
      L('Today on the floor (machines)', '/plan', ['Daily plan & production']),
    ]),
    G('Production entry', [
      L('Stage entry', '/receive?home=production', ['Production entry', 'Cutting', 'Holing / punching', 'Punching', 'Drilling', 'Bending', 'Welding / assembly', 'Annealing', 'Marking', 'Rework', 'Lot entry', 'Sample check']),
      L('Production entries list', '/production/daily/list', ['Production Entries list']),
      L('Stage-wise production', '/factory/production', ['Stage-wise Production']),
    ]),
    G('Plan & job cards', [
      L('Release cards (daily plan)', '/production/plan', ['Release cards']),
      L('Master production plan', '/planning/master-plan', ['Master Production Plan']),
      L('Machine plan', '/planning/production', ['Machine Plan']),
      L('Section release', '/factory/section-release', ['Part validation', 'Part Validation', 'Part drawings (validation)', 'Drawings (production drawing approval)', 'Drawing validation', 'Production & approved drawings', 'Production & Approved Drawings', 'Bar lengths']),
      L('RM receipt & cutting plan', '/planning/receipt', ['RM Receipt & Cutting Plan']),
      H('Summary & people'),
      L('Orders progress (graphs)', '/receive?home=summary'),
      L('Factory summary', '/factory/summary', ['Factory Summary']),
      L('Who does what', '/receive?home=people'),
    ]),
    G('Material in', [
      L('RM inward', '/factory/rm-inward', ['RM Inward', 'Weighbridge slip', 'Challan photo']),
      // Material inwards pending: under Purchase › Inward follow-up (Puja 06-12-2026, one head per page).
    ], ['RM inward']),
    G('Stock', [
      L('Stock', '/factory/stock', ['Assigned', 'Unassigned (free)', 'Unassigned', 'Offcuts', 'Ready', 'Semi-finished', 'Offcut stock (store)', 'Offcut Stock']),
      L('Physical stock check', '/receive?home=stock'),
      L('Start from stock', '/factory/from-stock', ['Start from Stock']),
      L('Traceability', '/stores/traceability'),
      L('Stock at job workers', '/factory/job-worker-stock'),
    ], ['Purchase & stock']),
    G('Stores', [
      L('Issue', '/factory/stores?tab=issue'),
      // Shown here for the Factory login; Admin / Management see it once, under Purchase › Inward follow-up.
      L('Inward', '/factory/stores?tab=inward', ['Purchase / fasteners inward', 'Stores inward']),
      L('Physical count', '/factory/stores?tab=count', ['Physical count (stores)']),
    ], ['Consumables & stores', 'Others (consumables)']),
    G('Machines & maintenance', [
      L('Machines & job card', '/receive?home=maint'),
      L('Print job card', '/maintenance-print'),
      L('Hourly machine entry', '/factory/entry', ['Hourly Machine Entry']),
      L('Machine capacity', '/factory/capacity', ['Machine Capacity']),
      L('Machine stages (workflow order)', '/factory/machine-stages'),
    ], ['Maintenance']),
    L('Scrap', '/factory/scrap'),
    G('Job work & galvanising', [
      L('Fabrication job work', '/production/outside'),
      L('Galvanising job work', '/factory/galvanising', ['Galvanising challans', 'Galvanising OUT / IN']),
    ]),
    // Out of the Factory menu (Puja 06-12-2026) – nothing deleted: Admin / Management see these, everyone finds them by
    // search. Indent lines to approve belongs to Purchase / Office (indents are released from HO).
    G('Factory records (Admin)', [
      L('Indent lines to approve', '/planning/indent/approve', ['Approve indent lines', 'Indent lines', 'Approve'], { only: [] }),
      L('Who entered what', '/receive?home=audit', [], { only: [] }),
      L('Attendance & overtime', '/attendance', ['Attendance', 'Overtime'], { only: [] }),
      L('Tally book stock', '/factory/stores?tab=tally', [], { only: [] }),
      L('Stores (all tabs)', '/factory/stores', ['Stores'], { only: [] }),
      L('Stock other than RM', '/factory/stores?tab=items', [], { only: [] }),
      L('Common consumables · MOQ', '/factory/stores?tab=reorder', [], { only: [] }),
      L('Common spares (from purchases)', '/factory/stores?tab=spares', [], { only: [] }),
      L('Semi-finished / finished (stores)', '/factory/stores?tab=wip', [], { only: [] }),
      L('Complaints register', '/factory/stores?tab=complaints', [], { only: [] }),
      L('Stores settings & WhatsApp outbox', '/factory/stores?tab=settings', [], { only: [], adminOnly: true }),
    ]),
    WORKFLOW_ELSE,
  ],
  // QUALITY (QC) – screen buttons "Tests & lab" (/quality) and "Inspections" (/inspection)
  quality: [
    L('Chemical tests', '/inspection?view=chem'),
    L('Mechanical tests', '/inspection?view=mech'),
    L('Mill TCs (RM inward)', '/quality/tc', ['Mill TCs']),
    L('Instruments & calibration (F-09)', '/quality/lab', ['Instruments', 'Calibration (F-09)']),
    L('Calibration reports', '/inspection?view=calibration'),
    L('Lab basics checklist', '/factory/lab', ['Lab Basics Checklist']),
    L('Lot test manual', '/factory/lot-test-manual', ['Lot Test Manual']),
    L('QA check lines', '/production/qa-checks', ['QA Check Lines']),
    L('NCR register (F-10)', '/production/ncr', ['NCR Register (F-10)']),
    WORKFLOW_ELSE,
  ],
  inspection: [
    L('Inspection offer', '/inspection?view=offer'),
    L('Inspection report · signed copy', '/inspection?view=report'),
    L('Internal TC', '/inspection?view=tc'),
    // Office sees only the three above ("Client inspection"); the rest is the floor's / QC's.
    L('QC (order-wise)', '/factory/qc', [], { only: ['production', 'qc'] }),
    L('Quality registers', '/execution?view=quality', ['Quality Registers'], { only: ['production', 'qc'] }),
    L('Inspector register', '/quality/inspectors', [], { only: ['production', 'qc'] }),
    L('QAP', '/inspection?view=qap', [], { only: ['production', 'qc'] }),
  ],
  // DISPATCH – screen button "Dispatch & documents" (/execution)
  dispatch: [
    // Puja 06-12-2026: "Dispatch & documents" once – the screen button; its registers are listed under it.
    G('Registers', EXECUTION_KEYS.map((k, i) => L(REGISTER_LABELS[k], i === 0 ? '/execution' : `/execution?reg=${k}`, i === 0 ? ['Inspection, DI & Dispatch'] : []))),
    L('Vehicles', '/logistics', ['Vehicle Indents']),
    L('Packing & weight lists', '/execution/packing', ['Packing & Weight Lists']),
    // Puja 06-12-2026: material out vs Tally invoices / returns (owner Accounts + Dispatch; Accounts finds it under Tally checks).
    L('Unbilled dispatch', '/dispatch/unbilled', ['Dispatch not billed', 'Material out without invoice', 'Awaiting bill'], { only: ['office'] }),
  ],
  // ACCOUNTS – screen button "Accounts" (/accounts/tally)
  money: [
    G('Bills to clients', [
      L('Billing & collection (invoices)', '/billing', ['Billing']),
      L('Dispatch & billing register', '/dispatch'),
      L('Credit control & LD', '/billing/credit'),
    ]),
    G('Money to collect', [
      L('Receivables (Tally)', '/finance/receivables', ['Receivables']),
      L('Short payments & deductions', '/accounts/receivables', ['Receivables – short payments']),
    ]),
    G('Money to pay', [
      L('Payables (Tally)', '/finance/payables', ['Payables']),
      L('Payment plan', '/accounts/payments', ['Payables & payment plan']),
      H('Bank & cash'),
      L('Banking', '/accounts/banking'),
      L('LC / BG for banker', '/accounts/lc-bg'),
      L('13-week cash flow', '/accounts/cashflow'),
      L('Inter-company', '/accounts/group'),
      L('Order cost mapping', '/accounts/mapping'),
    ]),
    G('Tally checks', [
      L('Tally entries & gaps', '/accounts/tally'),
      L('Job-work bill check', '/accounts/bill-match', ['Galv / job-work / contractor bills', 'Job-work Bill Check']),
      L('Job-work bills → orders', '/accounts/jw-orders', ['Galvanising bills to orders', 'Galvaniser rate / zinc %', 'Job-work cost per order']),
      L('Sales not mapped (Tally sales ↔ orders)', '/accounts/sales-map', ['Tally sales ↔ orders']),
      L('Unbilled dispatch', '/dispatch/unbilled', ['Dispatch not billed', 'Material out without invoice'], { unless: 'dispatch' }),
      L('Tally receipts → orders (collections)', '/accounts/receipts-map', ['Collections from Tally', 'Receipts to orders', 'Tally receipts']),
      L('Tally reconciliation', '/finance/reconciliation'),
      L('Tally party names', '/accounts/party-map'),
      L('Accounts dashboard', '/accounts', ['Accounts']),
      L('Accounts settings', '/accounts/settings', ['Settings']),
    ]),
    G('GST / TDS & statutory', [
      L('Statutory & insurance', '/accounts/statutory'),
      L('GST / TDS checks', '/accounts/statutory-checks'),
    ]),
    L('Budget', '/accounts/budget'),
    WORKFLOW_ELSE,
  ],
  // ADMIN – screen buttons "Users & masters" (/masters) and "Rule book" (/rules)
  masters: [
    G('Data imports', [
      L('Tally data (imports)', '/finance/tally'),
      L('Tally coverage', '/finance/tally-coverage'),
    ]),
    L('Audit trail', '/admin/audit'),
    L('Maintenance (migrations & legacy jobs)', '/admin/maintenance'),
    L('Tiles without a list', '/admin/tiles', ['Tile inventory', 'Drill-down']),
    L('Ask Ceebuild (admin)', '/admin/assistant'),
  ],
};

/** The leaf whose href best matches the current URL (path + query); exact query match wins over path-only. */
export function activeSubHref(pathname: string, search: string, nodes: NavNode[]): string | null {
  const url = pathname + (search && search !== '?' ? search : '');
  const params = new URLSearchParams(search);
  let best: { href: string; score: number } | null = null;
  const flat = (ls: NavLeaf[]): NavLeaf[] => ls.flatMap((l) => [l, ...flat(l.tabs ?? [])]);
  for (const n of nodes) {
    for (const l of flat(n.kids ?? (n.href ? [{ ...n, href: n.href }] : []))) {
      if (!l.href) continue;
      const [p, q] = l.href.split('?');
      if (!(pathname === p || pathname.startsWith(p + '/'))) continue;
      const want = new URLSearchParams(q ?? '');
      let ok = true;
      let score = p.length;
      want.forEach((v, k) => { if (params.get(k) === v) score += 100; else ok = false; });
      if (!ok) continue;
      if (url === l.href) score += 1000;
      // A bare path ("/receive") only wins when the URL has no home / tab of its own.
      if (!q && (params.get('home') || params.get('tab'))) continue;
      if (!best || score > best.score) best = { href: l.href, score };
    }
  }
  return best?.href ?? null;
}

/**
 * The left panel in the six sections (Puja 05-12-2026: "admin, mgt, purchase, accounts, marketing/execution and
 * production" – 6 views; "admin sidebar mein bhi duplicates check kro"). Each role sees only its own screens; a section
 * header shows when the role sees more than one section.
 */
export const RAIL_SECTIONS: { key: string; en: string; hi: string; screens: HubScreen[]; /** Heading for a role (Puja 06-12-2026 seven roles). */ roleEn?: Partial<Record<HubRole, string>> }[] = [
  // Puja 06-12-2026: one head per page.
  { key: 'mgt', en: 'Home', hi: 'होम', screens: ['home', 'review', 'open'], roleEn: { office: 'Today', purchase: 'Today' } },
  { key: 'sales', en: 'Sales', hi: 'सेल्स', screens: ['enquiry'] },
  { key: 'office', en: 'Orders', hi: 'ऑर्डर', screens: ['order'] },
  { key: 'purchase', en: 'Purchase', hi: 'ख़रीद', screens: ['purchase'] },
  { key: 'production', en: 'Factory', hi: 'फैक्ट्री', screens: ['receive', 'plan', 'assets'] },
  { key: 'quality', en: 'Quality (QC)', hi: 'क्वालिटी', screens: ['quality', 'inspection'], roleEn: { office: 'Client inspection' } },
  { key: 'dispatch', en: 'Dispatch', hi: 'डिस्पैच', screens: ['dispatch'] },
  { key: 'accounts', en: 'Accounts', hi: 'अकाउंट्स', screens: ['money'] },
  { key: 'admin', en: 'Admin', hi: 'एडमिन', screens: ['masters', 'rules'] },
];

export interface RailEntry {
  screen: HubScreen;
  nodes: NavNode[];
}
export interface RailSection {
  key: string;
  en: string;
  hi: string;
  entries: RailEntry[];
}

/**
 * Sections of a role's screens with every link once (same href = shown once, first wins): a sub-link already shown is
 * dropped, a group left without links is dropped, and a screen whose own link is already shown and has nothing left
 * is dropped (Admin: "Daily plan & production" repeats Factory entry's first links).
 */
export function railLayout(screens: HubScreen[], screenHref: (s: HubScreen) => string, subNav: Partial<Record<HubScreen, NavNode[]>> = SUB_NAV, opts: { admin?: boolean; adminOnly?: boolean; roles?: HubRole[]; pageTabs?: Record<string, NavLeaf[]> } = {}): RailSection[] {
  const seen = new Set<string>();
  // Per-role items (seven roles, Puja 06-12-2026): `only` lists the roles that see an item; Admin / Management see all.
  // Without roles (old callers) every item shows.
  const roles = opts.roles;
  const allItems = !roles || roles.includes('admin') || roles.includes('management');
  const shown = (k: NavLeaf | NavNode) => {
    const l = k as NavLeaf;
    if (l.adminOnly && !opts.adminOnly) return false;
    return !l.only || allItems || l.only.some((r) => roles!.includes(r));
  };
  const pageTabs = opts.pageTabs ?? PAGE_TABS;
  const isLink = (k: NavLeaf | undefined) => !!k && !k.head && !!k.href;
  // Page tabs of an item (recursive), each href once; the item's own href is its first tab.
  const withTabs = <X extends NavLeaf | NavNode>(item: X, depth = 0): X => {
    const list = item.href && depth < 3 ? pageTabs[item.href] : undefined;
    if (!list) return item;
    const kids: NavLeaf[] = [];
    for (const t of list) {
      if ((t.admin && !opts.admin) || !shown(t)) continue;
      if (t.head || !t.href) kids.push(t);
      else if (t.href === item.href) kids.push(t);
      else if (!seen.has(t.href)) {
        seen.add(t.href);
        kids.push(withTabs(t, depth + 1));
      }
    }
    const kept = kids.filter((k, i) => isLink(k) || isLink(kids[i + 1]));
    return kept.filter(isLink).length > 1 ? { ...item, tabs: kept } : item;
  };
  const out: RailSection[] = [];
  const listed = new Set(RAIL_SECTIONS.flatMap((s) => s.screens));
  const sections = [...RAIL_SECTIONS, { key: 'other', en: 'Other', hi: 'अन्य', screens: screens.filter((s) => !listed.has(s)) }];
  for (const sec of sections) {
    const entries: RailEntry[] = [];
    for (const s of sec.screens.filter((x) => screens.includes(x))) {
      const own = screenHref(s);
      const ownDup = seen.has(own);
      seen.add(own);
      let ownListed = ownDup;
      const nodes: NavNode[] = [];
      for (const n of subNav[s] ?? []) {
        if ((n as NavLeaf).unless && screens.includes((n as NavLeaf).unless!)) continue;
        if (!shown(n)) continue;
        if (!n.kids) {
          // The screen's own page again only when it has page tabs to nest (Dispatch & documents registers).
          if (n.href && (!seen.has(n.href) || (n.href === own && !!pageTabs[own] && !ownListed))) {
            ownListed ||= n.href === own;
            seen.add(n.href);
            nodes.push(withTabs(n));
          }
          continue;
        }
        const kids: NavLeaf[] = [];
        for (const k of n.kids) {
          if ((k.admin && !opts.admin) || !shown(k)) continue;
          if (k.head || !k.href) kids.push(k);
          // The screen's own page is listed again only when it has page tabs to nest (e.g. Dispatch registers).
          else if (!seen.has(k.href) || (k.href === own && !!pageTabs[own] && !ownListed)) {
            ownListed ||= k.href === own;
            seen.add(k.href);
            // The screen's own page inside its registers group: listed plainly (its tabs are the group).
            kids.push(k.href === own ? k : withTabs(k));
          }
        }
        // Drop sub-heads with no link under them, then the group if no link is left.
        const kept = kids.filter((k, i) => isLink(k) || isLink(kids[i + 1]));
        if (kept.some((k) => !k.head && k.href)) nodes.push({ ...n, kids: kept });
      }
      if (ownDup && !nodes.length) continue;
      entries.push({ screen: s, nodes });
    }
    const roleEn = roles?.map((r) => sec.roleEn?.[r]).find(Boolean);
    if (entries.length) out.push({ key: sec.key, en: roleEn ?? sec.en, hi: roleEn ?? sec.hi, entries });
  }
  return out;
}

/** Old screen names (Puja 06-12-2026 regroup), still found by page search. */
export const SCREEN_AKA: Partial<Record<HubScreen, string[]>> = {
  home: ['Home', 'What needs you today'],
  order: ['Order'],
  purchase: ['Purchase & stock', 'Indents & Stock'],
  quality: ['Quality (QC)', 'Lab'],
  inspection: ['Inspection'],
  dispatch: ['Dispatch'],
  review: ['Management review', 'Management'],
  masters: ['Masters & access', 'Masters & rules'],
  receive: ['Factory'],
};

export interface PageHit { label: string; path: string; href: string; matchedOld: string | null }

/** Page search (Puja 06-12-2026): menu items by their new or old names (aka), each page once. */
export function searchMenu(q: string, screens: Partial<Record<HubScreen, { en: string; href: string }>> = {}): PageHit[] {
  const screenLabel = (s: HubScreen) => screens[s]?.en ?? s;
  const t = q.trim().toLowerCase();
  if (t.length < 2) return [];
  const out: PageHit[] = [];
  const seen = new Set<string>();
  const sec = (s: HubScreen) => RAIL_SECTIONS.find((r) => r.screens.includes(s))?.en ?? '';
  const visit = (l: NavLeaf | NavNode, path: string) => {
    const old = (l.aka ?? []).find((a) => a.toLowerCase().includes(t)) ?? null;
    if (l.href && !seen.has(l.href) && (l.en.toLowerCase().includes(t) || old)) {
      seen.add(l.href);
      out.push({ label: l.en, path, href: l.href, matchedOld: old });
    }
    for (const k of [...(('kids' in l && l.kids) || []), ...(l.tabs ?? [])]) visit(k, `${path} › ${l.en}`);
    for (const k of (l.href ? PAGE_TABS[l.href] ?? [] : [])) if (k.href !== l.href) visit(k, `${path} › ${l.en}`);
  };
  for (const [s, m] of Object.entries(screens) as [HubScreen, { en: string; href: string }][]) visit({ en: m.en, hi: m.en, href: m.href, aka: SCREEN_AKA[s] }, sec(s));
  for (const [s, nodes] of Object.entries(SUB_NAV) as [HubScreen, NavNode[]][]) for (const n of nodes) visit(n, `${sec(s)} › ${screenLabel(s)}`);
  return out;
}
