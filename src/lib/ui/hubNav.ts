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
    ] },
    { en: '3 · Inspection', hi: 'इंस्पेक्शन', kids: [
      { en: 'Internal TC', hi: 'इंटरनल TC', href: '/inspection?view=tc' },
      { en: 'QAP', hi: 'QAP', href: '/inspection?view=qap' },
      { en: 'Drawings (part drawing approval)', hi: 'ड्रॉइंग', href: '/factory/drawing-validation' },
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
      { en: 'Indents for consumables', hi: 'कंज़्यूमेबल इंडेंट', href: '/factory/stores?tab=indents' },
      { en: 'Issue', hi: 'इश्यू', href: '/factory/stores?tab=issue' },
    ] },
    { en: '5 · Maintenance', hi: 'मेंटेनेंस', kids: [
      { en: 'Machines & job card', hi: 'मशीन और जॉब कार्ड', href: '/receive?home=maint' },
      { en: 'Print job card', hi: 'जॉब कार्ड प्रिंट', href: '/maintenance-print' },
    ] },
    { en: '6 · Attendance & overtime', hi: 'हाज़िरी और ओवरटाइम', href: '/attendance' },
    { en: '7 · Summary', hi: 'सारांश', kids: [
      { en: 'Orders progress (graphs)', hi: 'ऑर्डर प्रगति', href: '/receive?home=summary' },
      { en: 'Who does what', hi: 'कौन क्या करेगा', href: '/receive?home=people' },
      { en: 'Who entered what', hi: 'किसने क्या भरा', href: '/receive?home=audit' },
    ] },
    { en: '8 · My pending tasks', hi: 'मेरे बाकी काम', href: '/my-tasks' },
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
