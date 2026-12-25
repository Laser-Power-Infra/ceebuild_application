/**
 * Ceebuild app shell (App Preview, Puja 03-12-2026): 13 screens, each role sees only its own list,
 * in this order. Labels in English + the user's language (Hindi / Bengali / Odia).
 * Client-safe: no server imports.
 */

export type HubScreen =
  | 'home' | 'enquiry' | 'order' | 'receive' | 'purchase' | 'plan' | 'quality' | 'assets'
  | 'dispatch' | 'money' | 'review' | 'masters' | 'open' | 'rules' | 'inspection';

// Keep it very simple (Puja): about 6 screens per role, one per job – each role sees only its own screens.
// Seven roles (Puja 06-12-2026): Marketing / Execution merged into Office (stored "Execution" = Office).
export type HubRole = 'admin' | 'office' | 'production' | 'qc' | 'purchase' | 'accounts' | 'management' | 'factoryView';
export type Lang = 'en' | 'hi' | 'bn' | 'or';
export const LANGS: Record<Lang, string> = { en: 'English', hi: 'हिन्दी Hindi', bn: 'বাংলা Bengali', or: 'ଓଡ଼ିଆ Odia' };
export const isLang = (x: unknown): x is Lang => x === 'en' || x === 'hi' || x === 'bn' || x === 'or';
export const LANG_COOKIE = 'cb_lang';
/** Admin only: preview another role's menu and colour (permissions are not changed). */
export const VIEW_AS_COOKIE = 'cb_view_as';

export type IconKey =
  | 'home' | 'enquiry' | 'order' | 'drawing' | 'purchase' | 'plan' | 'qc' | 'dispatch' | 'money'
  | 'review' | 'rules' | 'stock' | 'tc' | 'invoice' | 'galv' | 'card' | 'bolt' | 'scan' | 'users' | 'ask' | 'mail';

export const SCREENS: Record<HubScreen, { en: string; hi: string; ic: IconKey; href: string; match?: string[] }> = {
  // Names per the left-panel regroup (Puja 06-12-2026); old names in hubNav SCREEN_AKA (page search).
  home: { en: 'Today', hi: 'आज', ic: 'home', href: '/home', match: ['/overview'] },
  enquiry: { en: 'Enquiry & offer', hi: 'पूछताछ और ऑफ़र', ic: 'enquiry', href: '/enquiry', match: ['/costing', '/growth'] },
  order: { en: 'Orders', hi: 'ऑर्डर', ic: 'order', href: '/orders' },
  // User 04-12-2026: Satya's first tab – only the entry of received material (order -> section dropdown).
  receive: { en: 'Factory entry', hi: 'फैक्ट्री एंट्री', ic: 'stock', href: '/receive' },
  // Puja 06-12-2026: Purchase opens on its home tiles "Indents to place" and "Open POs" (not on Stock).
  purchase: { en: 'Purchase', hi: 'ख़रीद', ic: 'purchase', href: '/purchase/home', match: ['/purchase', '/planning/purchase', '/planning/indent', '/planning/store-stock', '/stores'] },
  plan: { en: 'Daily plan & production', hi: 'दैनिक योजना और उत्पादन', ic: 'plan', href: '/plan', match: ['/production', '/factory', '/planning/production', '/planning/master-plan'] },
  quality: { en: 'Tests & lab', hi: 'टेस्ट और लैब', ic: 'qc', href: '/quality' },
  assets: { en: 'Assets, maintenance & calibration', hi: 'मशीन, मेंटेनेंस और कैलिब्रेशन', ic: 'card', href: '/assets', match: ['/admin/machines', '/admin/assets', '/factory/maintenance'] },
  // Puja 06-12-2026: Dispatch lives under Factory (no money); billing / the dispatch & billing register under Accounts.
  dispatch: { en: 'Dispatch & documents', hi: 'डिस्पैच और दस्तावेज़', ic: 'dispatch', href: '/execution', match: ['/logistics'] },
  // Puja 06-12-2026: the Accounts button opens the Accounts dashboard (top of the Accounts menu).
  money: { en: 'Accounts', hi: 'अकाउंट्स', ic: 'money', href: '/accounts', match: ['/finance', '/accounts', '/money', '/billing', '/dispatch'] },
  review: { en: 'Business review', hi: 'बिज़नेस समीक्षा', ic: 'review', href: '/review', match: ['/management'] },
  masters: { en: 'Users & masters', hi: 'यूज़र और मास्टर', ic: 'users', href: '/masters', match: ['/admin'] },
  open: { en: 'Open items · data pending', hi: 'बाकी डेटा', ic: 'rules', href: '/open', match: ['/home/pending-inputs'] },
  rules: { en: 'Rule book', hi: 'नियम', ic: 'rules', href: '/rules' },
  // User 04-12-2026: orders ready for an inspection offer (Internal TC annexed).
  inspection: { en: 'Inspections', hi: 'इंस्पेक्शन', ic: 'qc', href: '/inspection' },
};

export const ROLES: Record<HubRole, { label: string; screens: HubScreen[]; home: HubScreen; /** Short main menu; the other screens under "More (view only)" (Puja 06-12-2026). */ main?: HubScreen[] }> = {
  // Puja 06-12-2026: "Open items · data pending" also in Admin's ADMIN block.
  admin: { label: 'Admin', screens: ['home', 'enquiry', 'order', 'receive', 'purchase', 'plan', 'quality', 'inspection', 'assets', 'dispatch', 'money', 'review', 'masters', 'open', 'rules'], home: 'home' },
  // Seven roles (Puja 06-12-2026): Office = Today · Sales · Orders · Client inspection · Dispatch (Marketing / Execution
  // merged in); purchase pages are the Purchase role's.
  office: { label: 'Office', screens: ['home', 'enquiry', 'order', 'inspection', 'dispatch'], home: 'home' },
  // User 04-12-2026: every function once for Production – stock, maintenance, indents, drawings live in Factory entry.
  // User 04-12-2026: the left panel shows only the 8 main functions (nested under Factory entry, src/lib/ui/hubNav.ts).
  // Puja 06-12-2026: Production sees Factory + Quality (QC) (+ Dispatch); QC pages moved out of Factory entry.
  // Puja 06-12-2026 Factory menu: the QC lab section (Tests & lab) is the QC role's – Factory keeps the floor QC pages
  // (Inspections: QC order-wise, quality registers, inspector register, QAP).
  production: { label: 'Factory', screens: ['receive', 'inspection', 'dispatch'], home: 'receive' },
  // Puja 25-12-2026 (Satya): the Factory section only, view only.
  factoryView: { label: 'Factory (view only)', screens: ['receive'], home: 'receive' },
  // Puja 06-12-2026: the Accounts tab shows accounts pages only (Tally, billing, payments, receivables).
  // Puja 06-12-2026: starts with Today (My tasks); the Accounts button = the Accounts dashboard.
  accounts: { label: 'Accounts', screens: ['home', 'money'], home: 'money' },
  // Purchase role (Puja 05-12-2026): the Purchase section only.
  // Puja 06-12-2026: Today (My tasks) + Indents · Purchase orders · Inward follow-up.
  purchase: { label: 'Purchase', screens: ['home', 'purchase'], home: 'purchase' },
  // Six roles (Puja 05-12-2026): each opens on its own work, sees only its own menu; the rest via More (view only).
  // Puja 06-12-2026: management pages grouped first, then every other section with its own information (view; approvals as Admin).
  management: { label: 'Management', screens: ['home', 'review', 'enquiry', 'order', 'purchase', 'receive', 'plan', 'quality', 'inspection', 'assets', 'dispatch', 'money', 'open'], home: 'home', main: ['home', 'review', 'open'] },
  // Puja 06-12-2026: Management keeps about 10 review items (main); every other screen sits under the collapsible
  // "More (view only)" – Management still opens every page. QC starts with Today (My tasks).
  qc: { label: 'QC', screens: ['home', 'quality', 'inspection'], home: 'quality' },
};

/**
 * Href of a screen button for the login's shell roles: "Today" opens the Home cockpit for Admin / Office / Management;
 * for a role without the cockpit (Purchase, Puja 06-12-2026) it opens My tasks.
 */
export function screenHrefFor(roles: HubRole[], s: HubScreen): string {
  if (s === 'home' && !roles.some((r) => r === 'admin' || r === 'office' || r === 'management')) return '/my-tasks';
  return SCREENS[s].href;
}

/** Main-menu screens of a login (Management's short list); undefined = every screen in the main menu. */
export function mainScreensFor(roles: HubRole[]): HubScreen[] | undefined {
  return roles.length === 1 ? ROLES[roles[0]].main : undefined;
}

/** App role (users.role) -> shell role. User / Viewer are the office team. */
export function hubRoleOf(role: string | null | undefined): HubRole {
  return hubRolesOf(role)[0];
}

// Puja 06-12-2026: a stored "Execution" (Marketing / Execution, merged) is Office.
const HUB_OF: Record<string, HubRole> = { Admin: 'admin', Production: 'production', FactoryView: 'factoryView', Accounts: 'accounts', Purchase: 'purchase', Management: 'management', Execution: 'office', QC: 'qc' };
/** Shell roles of a login (several roles "Accounts+Execution" -> both); User / Viewer = office. */
export function hubRolesOf(role: string | null | undefined): HubRole[] {
  const parts = String(role ?? '').split('+').map((r) => r.trim()).filter(Boolean);
  // "Costing" is an add-on right, not a department: it adds no menu of its own.
  const out = [...new Set(parts.filter((p) => p !== 'Costing').map((p) => HUB_OF[p] ?? 'office'))];
  return out.length ? out : ['office'];
}
/** Screens of several shell roles together (each once, in the six-section order of the left panel). */
export function screensOfRoles(roles: HubRole[]): HubScreen[] {
  return [...new Set(roles.flatMap((r) => ROLES[r].screens))];
}

/** Screen whose href (or match prefix) owns `pathname`; null for pages outside the 13 screens. */
export function screenOf(pathname: string, screens: HubScreen[]): HubScreen | null {
  // The dockets dashboard ("/?tab=dockets" …) belongs to Enquiry & offer.
  if (pathname === '/') return screens.includes('enquiry') ? 'enquiry' : null;
  const hit = (p: string) => pathname === p || pathname.startsWith(p + '/');
  let best: { s: HubScreen; len: number } | null = null;
  for (const s of screens) {
    for (const p of [SCREENS[s].href, ...(SCREENS[s].match ?? [])]) {
      if (hit(p) && (!best || p.length > best.len)) best = { s, len: p.length };
    }
  }
  return best?.s ?? null;
}

/** Bengali / Odia labels (Hindi is given inline with each label). */
const TR: Record<'bn' | 'or', Record<string, string>> = {
  bn: { Home: 'হোম', 'Factory entry': 'ফ্যাক্টরি এন্ট্রি', 'Enquiry & offer': 'জিজ্ঞাসা ও অফার', Order: 'অর্ডার', 'Purchase & stock': 'কেনাকাটা ও স্টক', 'Daily plan & production': 'দৈনিক পরিকল্পনা ও উৎপাদন', Dispatch: 'ডিসপ্যাচ', Money: 'টাকা', 'Quality (QC)': 'কোয়ালিটি (QC)', 'Assets, maintenance & calibration': 'মেশিন, রক্ষণাবেক্ষণ ও ক্যালিব্রেশন', 'Management review': 'ব্যবস্থাপনা পর্যালোচনা', 'Masters & access': 'মাস্টার ও অ্যাক্সেস', 'Rule book': 'নিয়ম বই', 'Open items · data pending': 'বাকি ডেটা', Running: 'চালু', Idle: 'বন্ধ', Done: 'সম্পূর্ণ', 'Not started': 'শুরু হয়নি', 'Checks due today': 'আজকের পরীক্ষা', Machines: 'মেশিন', 'Expected completion': 'সম্ভাব্য শেষের তারিখ', Due: 'শেষ তারিখ', 'of this order is done': 'অর্ডার সম্পূর্ণ', Name: 'নাম', Status: 'অবস্থা', Machine: 'মেশিন', Priority: 'অগ্রাধিকার', Open: 'খুলুন', 'What needs you today': 'আজ আপনার কাজ', Orders: 'অর্ডার', Modules: 'মডিউল' },
  or: { Home: 'ହୋମ', 'Factory entry': 'ଫ୍ୟାକ୍ଟ୍ରି ଏଣ୍ଟ୍ରି', 'Enquiry & offer': 'ପଚରାଉଚରା ଓ ଅଫର', Order: 'ଅର୍ଡର', 'Purchase & stock': 'କ୍ରୟ ଓ ଷ୍ଟକ', 'Daily plan & production': 'ଦୈନିକ ଯୋଜନା ଓ ଉତ୍ପାଦନ', Dispatch: 'ଡିସପ୍ୟାଚ', Money: 'ଟଙ୍କା', 'Quality (QC)': 'ଗୁଣବତ୍ତା (QC)', 'Assets, maintenance & calibration': 'ମେସିନ, ରକ୍ଷଣାବେକ୍ଷଣ ଓ କାଲିବ୍ରେସନ', 'Management review': 'ପରିଚାଳନା ସମୀକ୍ଷା', 'Masters & access': 'ମାଷ୍ଟର ଓ ଆକ୍ସେସ', 'Rule book': 'ନିୟମ ବହି', 'Open items · data pending': 'ବାକି ଡାଟା', Running: 'ଚାଲୁ', Idle: 'ବନ୍ଦ', Done: 'ସମ୍ପୂର୍ଣ୍ଣ', 'Not started': 'ଆରମ୍ଭ ହୋଇନି', 'Checks due today': 'ଆଜିର ଯାଞ୍ଚ', Machines: 'ମେସିନ', 'Expected completion': 'ସମ୍ଭାବ୍ୟ ଶେଷ ତାରିଖ', Due: 'ଶେଷ ତାରିଖ', 'of this order is done': 'ଅର୍ଡର ସମ୍ପୂର୍ଣ୍ଣ', Name: 'ନାମ', Status: 'ସ୍ଥିତି', Machine: 'ମେସିନ', Priority: 'ପ୍ରାଥମିକତା', Open: 'ଖୋଲନ୍ତୁ', 'What needs you today': 'ଆଜି ଆପଣଙ୍କ କାମ', Orders: 'ଅର୍ଡର', Modules: 'ମଡ୍ୟୁଲ' },
};

/** "हिन्दी / English" style label for the user's language; English alone when no translation. */
export function tr(lang: Lang, en: string, hi?: string): string {
  if (lang === 'en') return en;
  if (lang === 'hi') return hi ? `${hi} / ${en}` : en;
  const t = TR[lang][en];
  return t ? `${t} / ${en}` : en;
}
/** Second line under a menu label in the user's language ('' for English). */
export function navSub(lang: Lang, s: HubScreen): string {
  if (lang === 'en') return '';
  if (lang === 'hi') return SCREENS[s].hi;
  return TR[lang][SCREENS[s].en] ?? '';
}
