import type { HubScreen } from './hub';

/**
 * Left-panel functions nested under each subhead (user 04-12-2026: "show all functions nested under each subhead in
 * the left panel itself so each function opens on the right panel directly"). Client-safe. On phones the rail is a
 * bottom bar, so the pages keep their own tab rows there (class cb-pagetabs, shown only on small screens).
 */
export interface NavLeaf { en: string; hi: string; href?: string; head?: boolean }
export interface NavNode { en: string; hi: string; href?: string; kids?: NavLeaf[] }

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
      { en: 'Store', hi: 'स्टोर', head: true },
      { en: 'RM Inward', hi: 'RM इनवर्ड', href: '/factory/rm-inward' },
      { en: 'Offcut Stock', hi: 'ऑफकट स्टॉक', href: '/planning/store-stock' },
      { en: 'Stores', hi: 'स्टोर्स', href: '/factory/stores' },
      { en: 'Scrap', hi: 'स्क्रैप', href: '/factory/scrap' },
      { en: 'Start from Stock', hi: 'स्टॉक से शुरू', href: '/factory/from-stock' },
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
      { en: 'Management Review', hi: 'Management Review', href: '/finance/review' },
      { en: 'Profitability', hi: 'Profitability', href: '/finance' },
    ] },
  ],
  money: [
    { en: 'Accounts', hi: 'Accounts', kids: [
      { en: 'Accounts Dashboard', hi: 'Accounts Dashboard', href: '/accounts' },
      { en: 'Payment Plan', hi: 'Payment Plan', href: '/accounts/payments' },
      { en: 'Banking (BG / LC / BOE)', hi: 'Banking (BG / LC / BOE)', href: '/accounts/banking' },
      { en: 'LC / BG documents', hi: 'LC / BG documents', href: '/accounts/lc-bg' },
      { en: '13-week cash flow', hi: '13-week cash flow', href: '/accounts/cashflow' },
      { en: 'Budget vs actual', hi: 'Budget vs actual', href: '/accounts/budget' },
      { en: 'Billing & Collection', hi: 'Billing & Collection', href: '/billing' },
      { en: 'Credit Control & LD', hi: 'Credit Control & LD', href: '/billing/credit' },
      { en: 'Short Payments & Deductions', hi: 'Short Payments & Deductions', href: '/accounts/receivables' },
      { en: 'Job-work Bill Check', hi: 'Job-work Bill Check', href: '/accounts/bill-match' },
      { en: 'Order Cost Mapping', hi: 'Order Cost Mapping', href: '/accounts/mapping' },
      { en: 'Order Cost Ledger', hi: 'Order Cost Ledger', href: '/finance/review/order' },
      { en: 'Inter-company', hi: 'Inter-company', href: '/accounts/group' },
    ] },
    { en: 'Tally', hi: 'Tally', kids: [
      { en: 'Receivables (Tally)', hi: 'Receivables (Tally)', href: '/finance/receivables' },
      { en: 'Payables (Tally)', hi: 'Payables (Tally)', href: '/finance/payables' },
      { en: 'Reconciliation', hi: 'Reconciliation', href: '/finance/reconciliation' },
      { en: 'Tally Imports', hi: 'Tally Imports', href: '/finance/tally' },
    ] },
    { en: 'Statutory', hi: 'Statutory', kids: [
      { en: 'GST / TDS / PF-ESI / ITC-04', hi: 'GST / TDS / PF-ESI / ITC-04', href: '/accounts/statutory-checks' },
      { en: 'Licences & insurance', hi: 'Licences & insurance', href: '/accounts/statutory' },
    ] },
  ],
  enquiry: [
    { en: 'Sales', hi: 'Sales', kids: [
      { en: 'Enquiries', hi: 'Enquiries', href: '/costing/enquiries' },
      { en: 'Costing & Offers', hi: 'Costing & Offers', href: '/?tab=dockets' },
      { en: 'Sales Pipeline', hi: 'Sales Pipeline', href: '/growth' },
      { en: 'Terms & Conditions', hi: 'Terms & Conditions', href: '/?tab=terms' },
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
  for (const n of nodes) {
    for (const l of n.kids ?? (n.href ? [{ ...n, href: n.href }] : [])) {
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
  { key: 'execution', en: 'Sales & Execution', hi: 'सेल्स और एक्ज़ीक्यूशन', screens: ['enquiry', 'order', 'inspection', 'dispatch'] },
  { key: 'production', en: 'Production', hi: 'प्रोडक्शन', screens: ['receive', 'plan', 'quality', 'assets'] },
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
export function railLayout(screens: HubScreen[], screenHref: (s: HubScreen) => string, subNav: Partial<Record<HubScreen, NavNode[]>> = SUB_NAV): RailSection[] {
  const seen = new Set<string>();
  const out: RailSection[] = [];
  const listed = new Set(RAIL_SECTIONS.flatMap((s) => s.screens));
  const sections = [...RAIL_SECTIONS, { key: 'other', en: 'Other', hi: 'अन्य', screens: screens.filter((s) => !listed.has(s)) }];
  for (const sec of sections) {
    const entries: RailEntry[] = [];
    for (const s of sec.screens.filter((x) => screens.includes(x))) {
      const own = screenHref(s);
      const ownDup = seen.has(own);
      seen.add(own);
      const nodes: NavNode[] = [];
      for (const n of subNav[s] ?? []) {
        if (!n.kids) {
          if (n.href && !seen.has(n.href)) {
            seen.add(n.href);
            nodes.push(n);
          }
          continue;
        }
        const kids: NavLeaf[] = [];
        for (const k of n.kids) {
          if (k.head || !k.href) kids.push(k);
          else if (!seen.has(k.href)) {
            seen.add(k.href);
            kids.push(k);
          }
        }
        // Drop sub-heads with no link under them, then the group if no link is left.
        const isLink = (k: NavLeaf | undefined) => !!k && !k.head && !!k.href;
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
