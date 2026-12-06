import type { HubScreen } from './hub';
import { BILLING_KEYS, EXECUTION_KEYS, REGISTER_LABELS } from '@/modules/registers/columns';

/**
 * Left-panel functions nested under each subhead (user 04-12-2026: "show all functions nested under each subhead in
 * the left panel itself so each function opens on the right panel directly"). Client-safe.
 *
 * Puja 06-12-2026: no tab bars inside pages – every page tab is a sub-item of its menu item (PAGE_TABS, nested
 * under the item, opened by its first sub-item, own URL each). On phones the left panel is the menu drawer with the
 * same nesting.
 */
export interface NavLeaf { en: string; hi: string; href?: string; head?: boolean; /** Admin / Management only. */ admin?: boolean; /** Page tabs nested under this item (filled by railLayout from PAGE_TABS). */ tabs?: NavLeaf[] }
export interface NavNode { en: string; hi: string; href?: string; kids?: NavLeaf[]; tabs?: NavLeaf[] }

const T = (en: string, href?: string, extra: Partial<NavLeaf> = {}): NavLeaf => ({ en, hi: en, href, ...extra });
const H = (en: string): NavLeaf => ({ en, hi: en, head: true });

/**
 * The tabs of each page, as sub-items of the menu item with the same href (Puja 06-12-2026). The first sub-item is the
 * page's default (its href = the page itself), so clicking the head opens it. Long lists have small sub-headings.
 */
export const PAGE_TABS: Record<string, NavLeaf[]> = {
  '/accounts': [
    T('Dashboard', '/accounts'),
    H('Payables & receivables'),
    T('Payables & payment plan', '/accounts/payments'),
    T('Receivables – short payments', '/accounts/receivables'),
    T('Galv / job-work / contractor bills', '/accounts/bill-match'),
    T('Order cost mapping', '/accounts/mapping'),
    T('Tally sales ↔ orders', '/accounts/sales-map'),
    H('Bank & cash'),
    T('Banking', '/accounts/banking'),
    T('LC / BG for banker', '/accounts/lc-bg'),
    T('13-week cash flow', '/accounts/cashflow'),
    T('Budget', '/accounts/budget'),
    H('Statutory'),
    T('Statutory & insurance', '/accounts/statutory'),
    T('GST / TDS checks', '/accounts/statutory-checks'),
    H('Other'),
    T('Inter-company', '/accounts/group'),
    T('Tally reconciliation', '/finance/reconciliation'),
    T('Tally party names', '/accounts/party-map'),
    T('Settings', '/accounts/settings'),
  ],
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

export const SUB_NAV: Partial<Record<HubScreen, NavNode[]>> = {
  // User 04-12-2026: the factory left panel = these 8 main functions only, each with its sub-functions.
  receive: [
    { en: '1 · Production entry', hi: 'उत्पादन एंट्री', kids: [
      { en: 'Today on the floor (machines)', hi: 'आज फ़्लोर पर', href: '/plan' },
      { en: 'Release cards (daily plan)', hi: 'कार्ड जारी', href: '/production/plan' },
      { en: 'Planning', hi: 'प्लानिंग', head: true },
      { en: 'Master Production Plan', hi: 'मास्टर प्लान', href: '/planning/master-plan' },
      { en: 'Machine Plan', hi: 'मशीन प्लान', href: '/planning/production' },
      { en: 'Part Validation', hi: 'पार्ट वैलिडेशन', href: '/planning/validation' },
      { en: 'RM Receipt & Cutting Plan', hi: 'RM रसीद और कटिंग प्लान', href: '/planning/receipt' },
      { en: 'Production Entries list', hi: 'एंट्री लिस्ट', href: '/production/daily/list' },
      { en: 'In-house', hi: 'इन-हाउस', head: true },
      { en: 'Cutting', hi: 'कटिंग', href: '/receive?home=production&stage=cut' },
      { en: 'Holing / punching', hi: 'होल / पंचिंग', href: '/receive?home=production&stage=hole' },
      { en: 'Bending', hi: 'बेंडिंग', href: '/receive?home=production&stage=bend' },
      { en: 'Welding / assembly', hi: 'वेल्डिंग', href: '/receive?home=production&stage=weld' },
      { en: 'Annealing', hi: 'एनीलिंग', href: '/receive?home=production&stage=anneal' },
      { en: 'Marking', hi: 'मार्किंग', href: '/receive?home=production&stage=mark' },
      { en: 'Rework', hi: 'रीवर्क', href: '/factory/rework' },
      { en: 'Job work', hi: 'जॉब वर्क', head: true },
      { en: 'Fabrication job work', hi: 'फैब्रिकेशन जॉब वर्क', href: '/production/outside' },
      { en: 'Galvanising job work', hi: 'गैल्वनाइजिंग जॉब वर्क', href: '/factory/galvanising' },
    ] },
    { en: '2 · Stock', hi: 'स्टॉक', kids: [
      { en: 'Material inwards pending', hi: 'माल आना बाकी', href: '/receive?home=purchase&tab=enter' },
      { en: 'Offcuts', hi: 'ऑफकट', href: '/purchase?t=of' },
      { en: 'Assigned', hi: 'ऑर्डर पर', href: '/purchase?t=as' },
      { en: 'Unassigned', hi: 'फ्री', href: '/purchase?t=un' },
      { en: 'Ready', hi: 'तैयार', href: '/purchase?t=rd' },
      { en: 'Semi-finished', hi: 'अधूरा', href: '/purchase?t=sf' },
      { en: 'Checks', hi: 'जाँच', head: true },
      { en: 'Indent lines to approve', hi: 'इंडेंट लाइन', href: '/receive?home=indent' },
      { en: 'Physical stock check', hi: 'फिज़िकल जाँच', href: '/receive?home=stock' },
      { en: 'Store', hi: 'स्टोर', head: true },
      { en: 'RM Inward', hi: 'RM इनवर्ड', href: '/factory/rm-inward' },
      { en: 'Offcut Stock', hi: 'ऑफकट स्टॉक', href: '/planning/store-stock' },
      { en: 'Stores', hi: 'स्टोर्स', href: '/factory/stores' },
      { en: 'Scrap', hi: 'स्क्रैप', href: '/factory/scrap' },
      { en: 'Start from Stock', hi: 'स्टॉक से शुरू', href: '/factory/from-stock' },
      { en: 'Traceability', hi: 'ट्रेसबिलिटी', href: '/stores/traceability' },
      { en: 'Stock at job workers', hi: 'जॉब वर्कर के पास स्टॉक', href: '/factory/job-worker-stock' },
    ] },
    { en: '3 · Inspection', hi: 'इंस्पेक्शन', kids: [
      { en: 'Internal TC', hi: 'इंटरनल TC', href: '/inspection?view=tc' },
      { en: 'QAP', hi: 'QAP', href: '/inspection?view=qap' },
      { en: 'Drawings (production drawing approval)', hi: 'ड्रॉइंग', href: '/factory/drawing-validation' },
      { en: 'Production & Approved Drawings', hi: 'पार्ट और अप्रूव्ड ड्रॉइंग', href: '/production/drawings' },
      { en: 'Inspection offer', hi: 'इंस्पेक्शन ऑफर', href: '/inspection?view=offer' },
      { en: 'Inspection report · signed copy', hi: 'रिपोर्ट · साइन कॉपी', href: '/inspection?view=report' },
      { en: 'Chemical tests', hi: 'केमिकल टेस्ट', href: '/inspection?view=chem' },
      { en: 'Mechanical tests', hi: 'मैकेनिकल टेस्ट', href: '/inspection?view=mech' },
      { en: 'Mill TCs', hi: 'मिल TC', href: '/quality/tc' },
      { en: 'Instruments', hi: 'इंस्ट्रूमेंट', href: '/quality/lab' },
      { en: 'Calibration reports', hi: 'कैलिब्रेशन रिपोर्ट', href: '/inspection?view=calibration' },
    ] },
    { en: '4 · Others (consumables)', hi: 'अन्य (कंज़्यूमेबल)', kids: [
      { en: 'Stock other than RM', hi: 'RM के अलावा स्टॉक', href: '/factory/stores?tab=items' },
      { en: 'Common consumables · MOQ', hi: 'कंज़्यूमेबल · MOQ', href: '/factory/stores?tab=reorder' },
      { en: 'Common spares (from purchases)', hi: 'कॉमन स्पेयर्स', href: '/factory/stores?tab=spares' },
      { en: 'Indents for consumables', hi: 'कंज़्यूमेबल इंडेंट', href: '/factory/stores?tab=indents' },
      { en: 'Issue', hi: 'इश्यू', href: '/factory/stores?tab=issue' },
      { en: 'Purchase / fasteners inward', hi: 'फास्टनर इनवर्ड', href: '/factory/stores?tab=inward' },
      { en: 'Semi-finished / finished (stores)', hi: 'अधूरा / तैयार', href: '/factory/stores?tab=wip' },
      { en: 'Physical count', hi: 'फिज़िकल काउंट', href: '/factory/stores?tab=count' },
      { en: 'Complaints register', hi: 'शिकायत रजिस्टर', href: '/factory/stores?tab=complaints' },
      { en: 'Tally book stock', hi: 'टैली बुक स्टॉक', href: '/factory/stores?tab=tally' },
      { en: 'Stores settings & WhatsApp outbox', hi: 'स्टोर सेटिंग', href: '/factory/stores?tab=settings', admin: true },
    ] },
    { en: '5 · Maintenance', hi: 'मेंटेनेंस', kids: [
      { en: 'Machines & job card', hi: 'मशीन और जॉब कार्ड', href: '/receive?home=maint' },
      { en: 'Print job card', hi: 'जॉब कार्ड प्रिंट', href: '/maintenance-print' },
      { en: 'Hourly Machine Entry', hi: 'घंटेवार मशीन एंट्री', href: '/factory/entry' },
      { en: 'Machine Capacity', hi: 'मशीन क्षमता', href: '/factory/capacity' },
      { en: 'Machine stages (workflow order)', hi: 'मशीन स्टेज क्रम', href: '/factory/machine-stages' },
    ] },
    { en: '6 · Attendance & overtime', hi: 'हाज़िरी और ओवरटाइम', href: '/attendance' },
    { en: '7 · Summary', hi: 'सारांश', kids: [
      { en: 'Orders progress (graphs)', hi: 'ऑर्डर प्रगति', href: '/receive?home=summary' },
      { en: 'Who does what', hi: 'कौन क्या करेगा', href: '/receive?home=people' },
      { en: 'Who entered what', hi: 'किसने क्या भरा', href: '/receive?home=audit' },
      { en: 'Factory Summary', hi: 'फैक्ट्री सारांश', href: '/factory/summary' },
      { en: 'Stage-wise Production', hi: 'स्टेज-वार उत्पादन', href: '/factory/production' },
    ] },
    { en: '8 · My pending tasks', hi: 'मेरे बाकी काम', href: '/my-tasks' },
  ],
  // Six roles (Puja 05-12-2026): each role's own menu under its screens. Admin sees all, every link once (railLayout).
  review: [
    { en: 'Management', hi: 'Management', kids: [
      { en: 'Control Tower', hi: 'Control Tower', href: '/overview' },
      { en: 'Pending Orders', hi: 'Pending Orders', href: '/home/pending-orders' },
      { en: 'Approval Queue', hi: 'Approval Queue', href: '/approvals' },
      { en: 'MIS Dashboard', hi: 'MIS Dashboard', href: '/management' },
      { en: 'EBITDA, stock & order profit', hi: 'EBITDA, stock & order profit', href: '/finance/review' },
      { en: 'Profitability', hi: 'Profitability', href: '/finance' },
    ] },
    // Management login (Puja) – masters and rules inside the Management tab; the Admin section stays Minmoy's.
    { en: 'Masters & rules', hi: 'मास्टर और नियम', kids: [
      { en: 'Masters & access', hi: 'मास्टर और एक्सेस', href: '/masters' },
      { en: 'Rule book', hi: 'नियम', href: '/rules' },
    ] },
  ],
  // Accounts (Puja 06-12-2026: "accounts m only phle tally entries dif types jo bhi h aur unka gap from execution sirf
  // utna hi chahie"): one screen – Tally entries by type with their gap from execution, tax portals and bank statement.
  // Puja 06-12-2026: Accounts = accounts pages only – Tally entries & gaps, billing, payments, receivables, Tally figures.
  money: [
    { en: 'Tally entries & gaps', hi: 'टैली एंट्री और गैप', href: '/accounts/tally' },
    { en: 'Accounts', hi: 'अकाउंट्स', href: '/accounts' },
    { en: 'Billing', hi: 'बिलिंग', kids: [
      { en: 'Billing & collection (invoices)', hi: 'बिल और वसूली', href: '/billing' },
      { en: 'Dispatch & billing register', hi: 'डिस्पैच और बिल रजिस्टर', href: '/dispatch' },
      { en: 'Credit control & LD', hi: 'क्रेडिट कंट्रोल', href: '/billing/credit' },
    ] },
    { en: 'Payments & receivables', hi: 'भुगतान और प्राप्य', kids: [
      { en: 'Payment plan', hi: 'भुगतान योजना', href: '/accounts/payments' },
      { en: 'Receivables (Tally)', hi: 'प्राप्य (टैली)', href: '/finance/receivables' },
      { en: 'Payables (Tally)', hi: 'देय (टैली)', href: '/finance/payables' },
      { en: 'Short payments & deductions', hi: 'कम भुगतान और कटौती', href: '/accounts/receivables' },
    ] },
  ],
  // Puja 06-12-2026: Tally figures (imports, coverage) are Admin only, under Admin > Data imports.
  masters: [
    { en: 'Data imports', hi: 'डेटा इम्पोर्ट', kids: [
      { en: 'Tally data (imports)', hi: 'टैली डेटा', href: '/finance/tally' },
      { en: 'Tally coverage', hi: 'टैली कवरेज', href: '/finance/tally-coverage' },
      { en: 'Maintenance (migrations & legacy jobs)', hi: 'मेंटेनेंस (DB)', href: '/admin/maintenance' },
    ] },
    { en: 'Audit trail', hi: 'ऑडिट', href: '/admin/audit' },
    { en: 'Ask Ceebuild (admin)', hi: 'Ask Ceebuild', href: '/admin/assistant' },
  ],
  enquiry: [
    { en: 'Sales', hi: 'Sales', kids: [
      { en: 'Enquiries', hi: 'Enquiries', href: '/costing/enquiries' },
      { en: 'Costing & Offers', hi: 'Costing & Offers', href: '/?tab=dockets' },
      { en: 'Sales Pipeline', hi: 'Sales Pipeline', href: '/growth' },
      { en: 'Terms & Conditions', hi: 'Terms & Conditions', href: '/?tab=terms' },
      { en: 'Audit log (costing)', hi: 'Audit log', href: '/?tab=logs', admin: true },
      { en: 'Master dropdowns', hi: 'Master dropdowns', href: '/?tab=master', admin: true },
    ] },
  ],
  order: [
    { en: 'Orders', hi: 'Orders', kids: [
      { en: 'Orders', hi: 'Orders', href: '/orders' },
      { en: 'Order Set-up / Contract Review', hi: 'Order Set-up / Contract Review', href: '/orders/setup' },
      { en: 'Drawing & QAP Approvals', hi: 'Drawing & QAP Approvals', href: '/planning/approvals' },
      { en: 'Action plans', hi: 'Action plans', href: '/action-plans' },
      { en: 'Client execution reports', hi: 'Client execution reports', href: '/client-reports' },
      { en: 'Order trace', hi: 'Order trace', href: '/execution/order-trace' },
    ] },
  ],
  dispatch: [
    { en: 'Dispatch', hi: 'Dispatch', kids: [
      { en: 'Inspection, DI & Dispatch', hi: 'Inspection, DI & Dispatch', href: '/execution' },
      { en: 'Vehicle Indents', hi: 'Vehicle Indents', href: '/logistics' },
      { en: 'Packing & Weight Lists', hi: 'Packing & Weight Lists', href: '/execution/packing' },
    ] },
  ],
  quality: [
    { en: 'Lab', hi: 'Lab', kids: [
      { en: 'Lab Basics Checklist', hi: 'Lab Basics Checklist', href: '/factory/lab' },
      { en: 'Lot Test Manual', hi: 'Lot Test Manual', href: '/factory/lot-test-manual' },
      { en: 'QA Check Lines', hi: 'QA Check Lines', href: '/production/qa-checks' },
    ] },
    { en: 'Registers', hi: 'Registers', kids: [
      { en: 'Quality Registers', hi: 'Quality Registers', href: '/execution?view=quality' },
      { en: 'NCR Register (F-10)', hi: 'NCR Register (F-10)', href: '/production/ncr' },
      { en: 'Calibration (F-09)', hi: 'Calibration (F-09)', href: '/quality/lab' },
      { en: 'Inspector register', hi: 'Inspector register', href: '/quality/inspectors' },
    ] },
    { en: 'Inward & order-wise', hi: 'Inward & order-wise', kids: [
      { en: 'Mill TCs (RM inward)', hi: 'Mill TCs (RM inward)', href: '/quality/tc' },
      { en: 'QC (order-wise)', hi: 'QC (order-wise)', href: '/factory/qc' },
    ] },
  ],
  purchase: [
    { en: 'Purchase', hi: 'Purchase', kids: [
      { en: 'Purchase Desk', hi: 'Purchase Desk', href: '/purchase/section' },
      { en: 'RM Purchase Plan', hi: 'RM Purchase Plan', href: '/planning/purchase' },
      { en: 'RM Indent', hi: 'RM Indent', href: '/planning/indent' },
      { en: 'Indents & Stock', hi: 'Indents & Stock', href: '/purchase' },
      { en: 'Vendor Master', hi: 'Vendor Master', href: '/admin/vendors' },
    ] },
  ],
  plan: [
    { en: 'Today on the floor', hi: 'आज फ़्लोर पर', href: '/plan' },
    { en: 'Release cards', hi: 'कार्ड जारी', href: '/production/plan' },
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
export const RAIL_SECTIONS: { key: string; en: string; hi: string; screens: HubScreen[] }[] = [
  { key: 'admin', en: 'Admin', hi: 'एडमिन', screens: ['masters', 'rules'] },
  { key: 'mgt', en: 'Management', hi: 'मैनेजमेंट', screens: ['home', 'review', 'open'] },
  { key: 'purchase', en: 'Purchase', hi: 'ख़रीद', screens: ['purchase'] },
  { key: 'accounts', en: 'Accounts', hi: 'अकाउंट्स', screens: ['money'] },
  // Puja 06-12-2026: Order pages under Office, Dispatch under Factory; every page in one section only.
  { key: 'office', en: 'Office', hi: 'ऑफ़िस', screens: ['enquiry', 'order'] },
  { key: 'production', en: 'Factory', hi: 'फैक्ट्री', screens: ['receive', 'plan', 'quality', 'inspection', 'assets', 'dispatch'] },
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
export function railLayout(screens: HubScreen[], screenHref: (s: HubScreen) => string, subNav: Partial<Record<HubScreen, NavNode[]>> = SUB_NAV, opts: { admin?: boolean; pageTabs?: Record<string, NavLeaf[]> } = {}): RailSection[] {
  const seen = new Set<string>();
  const pageTabs = opts.pageTabs ?? PAGE_TABS;
  const isLink = (k: NavLeaf | undefined) => !!k && !k.head && !!k.href;
  // Page tabs of an item (recursive), each href once; the item's own href is its first tab.
  const withTabs = <X extends NavLeaf | NavNode>(item: X, depth = 0): X => {
    const list = item.href && depth < 3 ? pageTabs[item.href] : undefined;
    if (!list) return item;
    const kids: NavLeaf[] = [];
    for (const t of list) {
      if (t.admin && !opts.admin) continue;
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
        if (!n.kids) {
          if (n.href && !seen.has(n.href)) {
            seen.add(n.href);
            nodes.push(withTabs(n));
          }
          continue;
        }
        const kids: NavLeaf[] = [];
        for (const k of n.kids) {
          if (k.admin && !opts.admin) continue;
          if (k.head || !k.href) kids.push(k);
          // The screen's own page is listed again only when it has page tabs to nest (e.g. Dispatch registers).
          else if (!seen.has(k.href) || (k.href === own && !!pageTabs[own] && !ownListed)) {
            ownListed ||= k.href === own;
            seen.add(k.href);
            kids.push(withTabs(k));
          }
        }
        // Drop sub-heads with no link under them, then the group if no link is left.
        const kept = kids.filter((k, i) => isLink(k) || isLink(kids[i + 1]));
        if (kept.some((k) => !k.head && k.href)) nodes.push({ ...n, kids: kept });
      }
      if (ownDup && !nodes.length) continue;
      entries.push({ screen: s, nodes });
    }
    if (entries.length) out.push({ key: sec.key, en: sec.en, hi: sec.hi, entries });
  }
  return out;
}
