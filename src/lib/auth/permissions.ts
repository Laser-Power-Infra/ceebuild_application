/**
 * Who may see and do what: the one place for role rules (GM Puja Agarwal, 28-11-2026: Production role).
 *
 * Pure module (no server imports): used by proxy.ts, server actions, pages, client components and tests.
 *
 *  - Admin       everything.
 *  - User        view everything, edit everything except Admin-only masters / approvals.
 *  - Viewer      view everything (read-only).
 *  - Production  production in-charge (Satya Nayak): edits the shop-floor records only, sees orders
 *                without money, no quotation / costing / billing / audit log / users.
 *  - Accounts    the accountant (02-12-2026): views everything an office user sees, edits billing and the
 *                Accounts area (banking, payment plan as maker, statutory, cash flow); Puja (Admin) approves.
 *  - Purchase    the purchaser (05-12-2026): the Purchase section only – indents to order, enquiries to vendors, quotes,
 *                Tally PO no. + PO annexure, alternate sizes, close requests, delivery follow-up; stock and vendors read-only.
 *                No client money, client PO copies, dockets, costing or billing.
 *  - FactoryView factory pages, view only (Puja 25-12-2026: Satya): sees what Production sees in the Factory section, no entry,
 *                no approval, no other section. Never combined with another role; write() refuses it.
 *  - Guest       not signed in: only the paths in src/lib/auth/publicPaths.ts open (src/proxy.ts).
 *
 * Writes default to Admin + User (write() in src/lib/actionResult.ts): an action opens to Production
 * only when it passes `roles: rolesWith('<capability>')`.
 */
import { roleParts, type Role } from './session';

export type AppRole = Role | 'Guest';

// Six roles (Puja 05-12-2026): Management = view all + management pages; Execution = office editor (like User);
// QC = quality records on the shop floor (no money); Production = Factory.
const ALL: readonly AppRole[] = ['Admin', 'User', 'Viewer', 'Production', 'Accounts', 'Purchase', 'Management', 'Execution', 'QC', 'Guest'];
const NOT_PRODUCTION: readonly AppRole[] = ['Admin', 'User', 'Viewer', 'Accounts', 'Management', 'Execution', 'Guest'];
const EDITORS: readonly AppRole[] = ['Admin', 'User', 'Execution'];
const SHOP_FLOOR: readonly AppRole[] = ['Admin', 'User', 'Production', 'Execution'];
const COSTING: readonly AppRole[] = ['Admin', 'Management', 'Costing'];
const COSTING_EDITORS: readonly AppRole[] = ['Admin', 'Costing'];
// Quality records: the floor + QC.
const QC_EDIT: readonly AppRole[] = ['Admin', 'User', 'Production', 'Execution', 'QC'];
// Production entries are made on the shop floor only – not at office level (user 05-12-2026).
const FLOOR_ENTRY: readonly AppRole[] = ['Admin', 'Production'];
const ADMIN: readonly AppRole[] = ['Admin'];
// Approvals (Puja 06-12-2026: "approval accesses with puja will also be available on mgt login"): Admin + Management.
const APPROVERS: readonly AppRole[] = ['Admin', 'Management'];
const SIGNED_IN: readonly AppRole[] = ['Admin', 'User', 'Viewer', 'Production', 'Accounts', 'Purchase', 'Management', 'Execution', 'QC'];
const PURCHASE_VIEW: readonly AppRole[] = ['Admin', 'User', 'Viewer', 'Purchase', 'Management', 'Execution', 'Guest']; // viewing is public, as for every .view
const PURCHASE_EDIT: readonly AppRole[] = ['Admin', 'User', 'Purchase'];
const ACCOUNTS_EDITORS: readonly AppRole[] = ['Admin', 'User', 'Accounts'];
const VALIDATORS: readonly AppRole[] = ['Admin', 'Production'];
const OFFICE_SIGNED_IN: readonly AppRole[] = ['Admin', 'User', 'Viewer', 'Management', 'Execution'];

export const CAPABILITIES = {
  // ---- viewing
  'overview.view': ALL, // Control Tower (money columns follow money.view)
  'orders.view': ALL, // order summary, BOM, drawings, delivery dates
  'bom.view': ALL,
  'drawings.view': ALL, // Approved Drawing Library
  'drawings.file': SIGNED_IN, // open a drawing file (signed in only, /api/drawings/open)
  'sections.view': ALL, // GTP sections
  'indent.view': ALL, // RM indent
  'receipt.view': ALL,
  'stock.view': ALL,
  'production.view': ALL, // machine plan, daily production
  'machines.view': ALL,
  'registers.view': ALL, // stage, galvanising, inspection / MC, DI, dispatch
  'settings.view': ALL, // planning settings
  'money.view': NOT_PRODUCTION, // PO value, rates, prices, billed / collected / outstanding
  'po.view': NOT_PRODUCTION, // PO details tab, PO intake, received POs (values and rates)
  'dockets.view': NOT_PRODUCTION, // dockets, items, enquiries, offers, quotation lines, terms & conditions
  // Puja 07-12-2026: cost calculation only for Admin / Management and the logins with "Costing access" (Tanmay, Arpan).
  'costing.view': COSTING, // costing master, item / docket costing, rates, offer working
  'billing.view': NOT_PRODUCTION, // billing & collection (invoices, collections, PBG / LC)
  'logs.view': NOT_PRODUCTION, // audit log
  'vendors.view': SIGNED_IN, // vendor master (contacts; rates follow money.view – Production read-only, no rates)
  'approvals.view': NOT_PRODUCTION, // approval queue + approval matrix (deciding is checked against the matrix)
  'controls.view': ALL, // leakage & control checks (Satya gives reasons / counts)

  // ---- shop floor (Production may do these)
  'production.edit': SHOP_FLOOR, // routing, machine plan, job cards, start production
  'productionEntry.edit': FLOOR_ENTRY, // production entries (daily / card / other / stage from stock) – shop floor only, never office
  'stock.edit': SHOP_FLOOR, // store stock: add, correct, return remnants, mark short
  'receipt.edit': SHOP_FLOOR, // RM receipt: enter lots, re-plan on received RM
  // Puja 16-12-2026: mill TC upload also for the purchaser (Avirup gets the TC from the supplier and uploads it –
  // also for old / legacy receipts), besides the factory.
  'receipt.tc': [...SHOP_FLOOR, 'Purchase'] as readonly AppRole[],
  'stage.edit': QC_EDIT, // stage inspection
  'galv.edit': SHOP_FLOOR, // galvanising register (send / receive)
  'inspectionCall.raise': QC_EDIT, // raise an inspection call
  'inspection.edit': QC_EDIT, // inspection / MC results
  'packing.edit': SHOP_FLOOR, // packing / weight lists per inspection lot / DI / dispatch (Production can prepare them)
  'qa.edit': QC_EDIT, // QA records (F-formats, TC / NABL uploads) and the F-09 calibration register
  'machines.status': SHOP_FLOOR, // machine status / availability (not rates)
  'vehicle.indent': SHOP_FLOOR, // vehicle indent for a movement (RM inward, galvanising, job work, dispatch, scrap, GMD) – no quotes / amounts
  'bundle.tick': SHOP_FLOOR, // supervisor ticks loaded bundles on the packing list (no QR process)
  'parts.validate': VALIDATORS, // part list validation before an indent is issued (Satya, MD review 28-11)
  // Puja 06-12-2026: indents are released from HO – the indent-line approval queue is Office / Purchase's (Satya keeps it).
  'indent.approve': ['Admin', 'User', 'Execution', 'Purchase', 'Production'] as readonly AppRole[],
  'drawingBom.validate': SHOP_FLOOR, // validate a drawing-captured BOM + auto drawings (Satya)

  // ---- office editors
  'lot.decide': EDITORS, // lot accept / reject / debit note (Production can only request)
  'indent.order': PURCHASE_EDIT, // "Ordered to" on indent lines: supplier, order ref, rate (purchase)
  'orders.edit': EDITORS,
  'po.edit': EDITORS,
  'bom.edit': EDITORS,
  // "✓ Correct BOM" (validate the BOM): office editors + Satya (Production) – "the BOM stays a draft until Satya
  // validates it"; rows with issues still need an Admin with a note (confirmBom). Puja 09-12-2026: the button showed
  // only for Admin / Management / a plain "User" login – not for Factory, Office (Execution) or combined logins.
  'bom.validate': ['Admin', 'User', 'Execution', 'Production'],
  'indent.edit': EDITORS, // generate / issue / cancel indents
  'drawings.edit': EDITORS,
  // Drawing approvals (user 07-12-2026: drawings are approved by Satya – Production): drawing for approval generate /
  // submit / client comments / client approval, and the approval register (QAP / drawing / AD sent – approved).
  'drawings.approve': ['Admin', 'User', 'Execution', 'Production'] as readonly AppRole[],
  'drawingBom.edit': EDITORS, // upload drawing / GTP, AI capture, enter dimensions, BOM draft, release
  'di.edit': EDITORS,
  'dispatch.edit': SHOP_FLOOR, // Puja 18-12-2026: the factory enters loading / dispatch mark-wise (invoice / e-way stay optional)
  'dockets.edit': EDITORS,
  'costing.edit': COSTING_EDITORS,
  'billing.edit': ACCOUNTS_EDITORS, // invoices, collections, PBG / LC (Accounts role too)
  'accounts.edit': ACCOUNTS_EDITORS, // Accounts area: banking registers, payment plan (maker), statutory, budget, cash flow, group recon
  'accounts.approve': APPROVERS, // weekly payment plan / budget approval (checker = Puja), Accounts settings
  'setup.edit': EDITORS, // order set-up / contract review rows, order settings, Drive folders (spec 7C)
  'logistics.edit': EDITORS, // transporter quotes, dispatch tracking, vehicle details
  'credit.edit': EDITORS, // client credit master, credit checks, collection reminders, LD events
  'purchase.propose': PURCHASE_EDIT, // purchase PO proposals (checklist), delivery follow-up

  // ---- Admin only (approvals Production can only request)
  'machines.edit': ADMIN, // machine master incl. rates
  'settings.edit': ADMIN,
  'vendors.edit': ADMIN, // vendor master, rate contracts, vendor notification settings
  'sections.edit': ADMIN,
  'users.manage': ADMIN,
  'orders.cancel': ADMIN, // cancellation / qty reduction
  'sections.substitute': ADMIN,
  'reservedBars.use': ADMIN, // "Not to be cut" bars, re-plan of reserved bars
  'finish.confirm': APPROVERS, // confirm an offer line's finish (MS / painted / HDG) not stated in the enquiry or differing from it
  'setup.approve': APPROVERS, // Puja approves the contract review, locks / unlocks order settings, sets master-plan priority
  'logistics.approve': APPROVERS, // Puja approves the transporter quote
  'credit.approve': APPROVERS, // Puja decides credit holds (offer / acceptance / dispatch)
  'purchase.approve': APPROVERS, // every PO proposed for Puja's approval; alternate sizes; purchase closes outside Puja's rules
  // ---- Purchase section (05-12-2026)
  'purchase.view': PURCHASE_VIEW, // Purchase section: indent groups, enquiries, comparatives, target prices, pending, follow-up
  'purchase.edit': PURCHASE_EDIT, // record Tally PO no., make / send PO annexure + enquiries, enter quotes, propose alternate size, request close
  // RM purchase plan (/planning/purchase: section tiles, PO proposals, deliveries, small cash, vendor rating, purchase
  // MIS). Was po.view (02-12-2026, before the Purchase role): the Purchase login's Indents › RM purchase plan sent it
  // home (backlog 3.2 menu check, 10-12-2026). Office + the purchaser; client PO money stays behind money.view.
  'purchasePlan.view': [...NOT_PRODUCTION, 'Purchase'] as readonly AppRole[],
  'indent.gateOverride': ADMIN, // issue an indent whose BOM lines lack drawing mapping / have mismatches (remark, audited)

  // ---- Growth + management (Puja 01-12-2026, 7D)
  'growth.view': NOT_PRODUCTION, // Growth tab: pipeline, prospects, registrations, credentials, social, tenders, pricing
  'growth.edit': EDITORS, // prospects, registrations, follow-ups, drafts, campaigns
  'growth.approve': APPROVERS, // approve social posts / posters, Growth settings, lock MIS (Puja; backup Devesh Goel)
  'management.open': ['Admin', 'Management'], // Management page + monthly MIS (admin users only)
  // ---- admin panel (02-12-2026, src/lib/admin/registry.ts)
  'admin.view': OFFICE_SIGNED_IN, // admin / master panel index (each linked page checks its own capability)
  'people.view': SHOP_FLOOR, // employee master (mobiles, emails); Production = Satya maintains it (r3 WP3)
  'people.maintain': SHOP_FLOOR, // add / edit people; new people + role / authority changes wait for an Admin (Puja)
  'people.edit': ADMIN, // add / edit people, record a staff exit
  'usage.view': ADMIN, // users usage report
  'assets.view': OFFICE_SIGNED_IN, // asset register (costs: not Production)
  'assets.edit': ADMIN, // asset register entries, verification, disposal requests
  'capex.view': ADMIN, // capex proposals and budget
} as const satisfies Record<string, readonly AppRole[]>;

export type Capability = keyof typeof CAPABILITIES;

/** A login with several roles ("Accounts+Execution") may do what any of its roles may do. */
/** Factory view only (Puja 25-12-2026): the viewing rights of Production, never a right to enter, edit or approve. */
const factoryViewCan = (cap: Capability) => (cap.endsWith('.view') || cap === 'drawings.file') && cap !== 'people.view' && (CAPABILITIES[cap] as readonly string[]).includes('Production');

export function can(role: string | null | undefined, cap: Capability): boolean {
  const parts = roleParts(role);
  if (parts.includes('FactoryView')) return factoryViewCan(cap);
  // Management holds every Admin right (Puja 06-12-2026).
  if (parts.includes('Management') && !parts.includes('Admin')) parts.push('Admin');
  return (parts.length ? parts : ['Guest']).some((r) => (CAPABILITIES[cap] as readonly string[]).includes(r));
}

/** Signed-in roles holding `cap`, for write(fn, { roles }) / requireUser(roles). */
export function rolesWith(cap: Capability): Role[] {
  // FactoryView only for reads (PDF / file routes); write() refuses it whatever the list says.
  return [...(CAPABILITIES[cap] as readonly AppRole[]).filter((r) => r !== 'Guest'), ...(factoryViewCan(cap) ? ['FactoryView'] : [])] as Role[];
}

// ---- registers (keys of src/modules/registers/columns.ts)
const REGISTER_CAPS: Record<string, { view: Capability; edit: Capability }> = {
  stage: { view: 'registers.view', edit: 'stage.edit' },
  galv: { view: 'registers.view', edit: 'galv.edit' },
  inspection: { view: 'registers.view', edit: 'inspection.edit' },
  di: { view: 'registers.view', edit: 'di.edit' },
  dispatch: { view: 'registers.view', edit: 'dispatch.edit' },
  invoice: { view: 'billing.view', edit: 'billing.edit' },
  collection: { view: 'billing.view', edit: 'billing.edit' },
  security: { view: 'billing.view', edit: 'billing.edit' },
};
export const registerViewCap = (key: string): Capability => REGISTER_CAPS[key]?.view ?? 'billing.view';
export const registerEditCap = (key: string): Capability => REGISTER_CAPS[key]?.edit ?? 'billing.edit';
export const canViewRegister = (role: string | null | undefined, key: string) => can(role, registerViewCap(key));
export const canEditRegister = (role: string | null | undefined, key: string) => can(role, registerEditCap(key));

// ---- order page tabs (OrderTab in src/lib/opsSlice.ts)
const ORDER_TAB_CAPS: Record<string, Capability> = {
  po: 'po.view',
  billing: 'billing.view',
  // Copies of shared pages in a second section (six views, 05-12-2026) carry the same capability.
  'acc-billing': 'billing.view',
  'acc-credit-control': 'billing.view',
  'admin-vendors': 'vendors.view',
  'purchase-rm-inward': 'receipt.view',
  'exec-quality-registers': 'registers.view',
  'purchase-stock': 'stock.view',
  quotation: 'dockets.view',
  financial: 'money.view', // Overview → Financial status (cost, profit, LD exposure)
  ldcredit: 'money.view', // Dispatch & Billing → LD & credit
  setup: 'po.view', // Overview → Order set-up / contract review (PO terms)
  invoice: 'billing.view',
  collection: 'billing.view',
  security: 'billing.view',
};
export const canViewOrderTab = (role: string | null | undefined, tab: string) => can(role, ORDER_TAB_CAPS[tab] ?? 'orders.view');

// ---- sidebar (NavItem.key in src/lib/navigation.ts)
const NAV_CAPS: Record<string, Capability> = {
  'acc-order-ledger': 'money.view', // order cost-centre ledger (Tally transactions per order)
  home: 'overview.view',
  'pending-orders': 'overview.view',
  overview: 'overview.view',
  dockets: 'dockets.view',
  enquiries: 'dockets.view',
  terms: 'dockets.view',
  orders: 'orders.view',
  'part-validation': 'orders.view',
  approvals: 'orders.view',
  'rm-indent': 'indent.view',
  'rm-receipt': 'receipt.view',
  'store-stock': 'stock.view',
  'production-plan': 'production.view',
  production: 'production.view',
  'production-daily': 'production.view',
  'production-entries': 'production.view',
  'production-map': 'production.view',
  'daily-plan': 'production.view',
  'part-drawings': 'production.view',
  'outside-job': 'production.view',
  'part-codes': 'orders.view',
  'my-orders': 'production.view',
  'satya-summary': 'production.view',
  'satya-stages': 'production.view',
  'satya-qc': 'production.view',
  'open-stock': 'stock.view',
  'quality-registers': 'registers.view',
  execution: 'registers.view',
  'galv-lots': 'registers.view',
  'dormant-orders': 'orders.view',
  customers: 'dockets.view',
  'contractor-quality': 'vendors.view',
  'legacy-dispatch-po': 'logs.view',
  'qa-instruments': 'production.view',
  'qa-ncr': 'production.view',
  'qa-checks': 'production.view',
  'rm-inward': 'receipt.view',
  stores: 'stock.view',
  scrap: 'stock.view',
  'stock-trace': 'stock.view',
  'galv-challans': 'registers.view',
  rework: 'production.view',
  'mill-tc': 'receipt.view',
  'factory-hourly': 'production.view',
  'factory-capacity': 'machines.view',
  'factory-dimension': 'production.view',
  'factory-maintenance': 'machines.view',
  'factory-lab': 'production.view',
  'factory-manual': 'production.view',
  'factory-settings': 'settings.edit',
  billing: 'billing.view',
  accounts: 'billing.view',
  'accounts-payments': 'billing.view',
  'accounts-banking': 'billing.view',
  'accounts-lcbg': 'billing.view',
  'accounts-cashflow': 'billing.view',
  'accounts-budget': 'billing.view',
  'accounts-statutory': 'billing.view',
  'accounts-group': 'billing.view',
  'accounts-settings': 'billing.view',
  'order-setup': 'po.view',
  'master-plan': 'production.view',
  logistics: 'registers.view',
  'credit-control': 'billing.view',
  purchase: 'po.view',
  'exec-settings': 'settings.view',
  'costing-master': 'costing.view',
  'item-master': 'costing.view', // item / BOM master (r3, 02-12-2026)
  drawings: 'drawings.view',
  'legacy-files': 'drawings.view',
  sections: 'sections.view',
  machines: 'machines.view',
  vendors: 'vendors.view',
  'plan-settings': 'settings.view',
  'setup-items': 'logs.view',
  legacy: 'logs.view',
  logs: 'logs.view',
  'approval-queue': 'approvals.view',
  'pending-inputs': 'overview.view',
  'approval-matrix': 'approvals.view',
  audit: 'logs.view',
  leakage: 'controls.view',
  growth: 'growth.view',
  management: 'management.open',
  'admin-index': 'admin.view',
  'admin-users': 'users.manage',
  'admin-usage': 'usage.view',
  'admin-assets': 'assets.view',
  'admin-capex': 'capex.view',
};
export const canSeeNav = (role: string | null | undefined, key: string) => (NAV_CAPS[key] ? can(role, NAV_CAPS[key]) : true);

// ---- role views (Puja 01-12-2026, msg 9 §2): which sidebar sections a role works in.
//  - Production (Satya): only Factory and Quality, and only "his" orders (production activity / open plan).
//    Strict: the other sections are not shown, and their landing pages (Home cockpit, Control Tower)
//    redirect to PRODUCTION_HOME. Every capability rule above still applies on top.
//  - Office staff (User / Viewer): Orders (incl. inspection, DI, dispatch, billing) first; the other
//    sections stay one click away under "More sections" (nothing they could open before is taken away).
//  - Admin (Puja runs Ceebuild single-handed, msg 10): every section, open.
export type RoleView = { sections: string[] | null; strict: boolean };
// Six views (Puja 05-12-2026): admin, mgt, purchase, accounts, execution (marketing / execution), production.
const ROLE_VIEWS: Record<string, RoleView> = {
  Production: { sections: ['production'], strict: true },
  FactoryView: { sections: ['production'], strict: true },
  User: { sections: ['execution', 'mgt'], strict: false },
  Viewer: { sections: ['execution', 'mgt'], strict: false },
  // Accounts (02-12-2026): the Accounts view first, the rest under "More sections".
  Accounts: { sections: ['accounts'], strict: false },
  // Purchase (05-12-2026): its own section only.
  Purchase: { sections: ['purchase'], strict: true },
  Management: { sections: ['mgt'], strict: false },
  Execution: { sections: ['execution'], strict: false },
  QC: { sections: ['production'], strict: true },
};
/** Sidebar sections (NavGroup.key) `role` works in; sections null = all. */
export function navSectionsFor(role: string | null | undefined): RoleView {
  const parts = roleParts(role);
  if (parts.length > 1) {
    // Several roles: their sections together; strict only when every role is strict.
    const vs = parts.map((p) => ROLE_VIEWS[p] ?? { sections: null, strict: false });
    if (vs.some((v) => !v.sections)) return { sections: null, strict: false };
    return { sections: [...new Set(vs.flatMap((v) => v.sections!))], strict: vs.every((v) => v.strict) };
  }
  return ROLE_VIEWS[role || ''] ?? { sections: null, strict: false };
}
/** Split sidebar sections into the role's main ones and the "More sections" rest (empty when strict). */
export function splitNavSections<T extends { key: string }>(role: string | null | undefined, groups: T[]): { main: T[]; more: T[] } {
  const v = navSectionsFor(role);
  if (!v.sections) return { main: groups, more: [] };
  const inView = (g: T) => v.sections!.includes(g.key);
  return { main: groups.filter(inView), more: v.strict ? [] : groups.filter((g) => !inView(g)) };
}
/**
 * Factory / QC login (Puja 11-12-2026, rule 241: "the factory view will not show anything related to the party except at
 * the inspection stage"): every role of the login is Production (Factory) or QC. Such a login sees an order by its works
 * order no. (WO-<id>, src/lib/orders/worksOrder.ts) – no party, client PO, docket or project – except on the Client
 * inspection and Dispatch tabs. Admin / Management / Office (also combined with Factory) see the order as before.
 */
export function isFactoryLogin(role: string | null | undefined): boolean {
  const parts = roleParts(role);
  return parts.length > 0 && parts.every((r) => r === 'Production' || r === 'QC' || r === 'FactoryView');
}
/**
 * Order-page sections a factory / QC login does not open (rule 241): client mail threads, the document folders and Drive
 * (client PO copy, client letters) – besides those its capabilities already hide (PO details, quotation, billing, money).
 * The Client inspection (Inspection plan / Inspection / MC) and Dispatch (DI / Dispatch / Logistics) tabs stay, with the party.
 */
export const FACTORY_HIDDEN_ORDER_TABS: readonly string[] = ['mails', 'repository', 'drive', 'po', 'quotation', 'setup', 'billing', 'financial', 'ldcredit'];
/** Order-page tabs that keep the party for a factory / QC login (inspection stage and dispatch). */
export const FACTORY_PARTY_ORDER_TABS: readonly string[] = ['inspplan', 'inspection', 'di', 'dispatch', 'logistics'];
/** An order-page tab for `role`: its capability, and for a factory / QC login not one of FACTORY_HIDDEN_ORDER_TABS. */
export const canOpenOrderTab = (role: string | null | undefined, tab: string) => canViewOrderTab(role, tab) && !(isFactoryLogin(role) && FACTORY_HIDDEN_ORDER_TABS.includes(tab));
/** Orders list scope: Production sees only orders with production activity or an open plan ("his orders"). */
export const ordersScopeFor = (role: string | null | undefined): 'production' | 'all' => (roleParts(role).every((r) => r === 'Production' || r === 'QC' || r === 'FactoryView') && roleParts(role).length ? 'production' : 'all');
/** Pages outside a strict role view (Production): the Home cockpit and the Control Tower. */
// Puja 06-12-2026: Purchase follows "Material inwards pending" (/receive?home=purchase) – the menu rule
// (src/lib/ui/menuAccess.ts) keeps every role to its own pages.
const ROLE_HIDDEN_PAGES: Record<string, string[]> = { Production: ['/home', '/overview'], FactoryView: ['/home', '/overview'], Purchase: ['/home', '/overview', '/plan'], QC: ['/home', '/overview'] };
/** False when `pathname` lies outside the role's view (proxy.ts redirects to PRODUCTION_HOME). */
export function pageInRoleView(role: string | null | undefined, pathname: string): boolean {
  // Several roles: a page is hidden only when every role hides it.
  const parts = roleParts(role);
  const lists = parts.map((p) => ROLE_HIDDEN_PAGES[p] ?? []);
  const hidden = lists.length ? lists.reduce((a, b) => a.filter((x) => b.includes(x))) : [];
  return !hidden.some((p) => pathname === p || pathname.startsWith(p + '/'));
}

// ---- pages (checked in src/proxy.ts; API GETs answer 403, pages redirect to PRODUCTION_HOME)
const PAGE_CAPS: [prefix: string, cap: Capability][] = [
  ['/receive', 'receipt.edit'], // material received, order first (Satya's first tab)
  ['/quotation', 'dockets.view'],
  ['/dockets', 'dockets.view'],
  ['/items', 'dockets.view'],
  ['/iteam-table', 'dockets.view'],
  ['/terms', 'dockets.view'],
  ['/logs', 'logs.view'],
  ['/costing', 'costing.view'], // enquiries, item / docket costing, draft offers
  ['/admin/costing', 'costing.view'],
  ['/admin/legacy', 'logs.view'], // legacy sheets incl. customer / dispatch data
  ['/admin/vendors', 'vendors.view'],
  ['/admin/customers', 'dockets.view'], // customer master: GST, addresses, contacts
  ['/admin/contractor-quality', 'vendors.view'],
  ['/home/approvals', 'approvals.view'],
  ['/approvals', 'approvals.view'], // APR-01 route (UI templates rev 1)
  ['/admin/approval-matrix', 'approvals.view'],
  ['/admin/audit', 'logs.view'],
  ['/admin/leakage', 'controls.view'],
  // admin panel (02-12-2026); /admin/digital-assets also needs the vault owner (checked in the page)
  ['/admin/users', 'users.manage'],
  ['/dev/access', 'users.manage'],
  ['/admin/settings', 'users.manage'],
  ['/admin/integrations', 'users.manage'],
  ['/admin/scheduler', 'users.manage'], // in-app scheduler (02-12-2026 r2)
  ['/admin/ai-guard', 'users.manage'], // AI spend guard (02-12-2026 r2)
  ['/admin/digital-assets', 'users.manage'],
  ['/admin/usage', 'usage.view'],
  ['/admin/people', 'people.view'],
  ['/admin/assets', 'assets.view'],
  ['/admin/capex', 'capex.view'],
  ['/admin/vendor-approval', 'vendors.view'],
  ['/api/vendor-notices', 'money.view'], // debit note PDFs
  ['/billing', 'billing.view'],
  ['/accounts', 'billing.view'], // Accounts area (02-12-2026); money pages, never Production
  ['/finance', 'billing.view'], // profit pages also check money.view
  ['/orders/new', 'po.view'],
  ['/orders/setup', 'po.view'], // contract review of all open orders (PO terms)
  ['/planning/purchase', 'purchasePlan.view'], // purchase proposals with values (office + the Purchase role)
  ['/purchase/section', 'purchase.view'], // Purchase section (05-12-2026)
  ['/api/purchase', 'purchase.view'], // PO annexure / enquiry PDFs
  ['/api/dockets', 'dockets.view'],
  ['/api/items', 'dockets.view'],
  ['/api/quotation', 'dockets.view'],
  ['/api/terms', 'dockets.view'],
  ['/api/costing', 'costing.view'], // costing sheet PDFs (the route also refuses guests)
  ['/api/logs', 'logs.view'],
  ['/growth', 'growth.view'],
  ['/api/growth', 'growth.view'],
  ['/management', 'management.open'],
  // Rule 245 (Puja 11-12-2026): Laser's project purchase history – values in crore and party names, Admin / Management only.
  ['/sales/laser-purchases', 'management.open'],
  // Ceebuild UI screens (App Preview 03-12-2026); Production's own screens (/plan, /quality, /assets, /purchase, /open) stay open.
  ['/review', 'management.open'],
  ['/money', 'billing.view'],
  ['/dispatch', 'billing.view'],
  ['/enquiry', 'dockets.view'],
  ['/expense', 'dockets.view'], // office expenses (Puja 19-12-2026): office roles only
  ['/dispatch-docs', 'dockets.view'], // challan / packing list / guarantee per dispatch (Puja 21-12-2026): office roles
  ['/masters', 'approvals.view'],
  ['/rules', 'approvals.view'],
  ['/api/management', 'management.open'],
];
/** Capability a page / API path needs, or null. `/` (the quotation dashboard) needs dockets.view. */
export function pathCapability(pathname: string, search?: URLSearchParams | null): Capability | null {
  if (pathname === '/') return 'dockets.view';
  // Material inwards pending (/receive?home=purchase): Purchase follows it (Puja 06-12-2026); entry stays shop-floor.
  if (pathname === '/receive' && search?.get('home') === 'purchase') return 'stock.view';
  // The enquiry list stays with the office (the offer / costing pages under it need costing.view).
  if (pathname === '/costing/enquiries') return 'dockets.view';
  for (const [prefix, cap] of PAGE_CAPS) {
    if (pathname === prefix || pathname.startsWith(prefix + '/')) return cap;
  }
  return null;
}
/** Where a Production user lands instead of a page they may not open. */
// Satya's app Summary (spec 7A): the landing page of the Production role.
export const PRODUCTION_HOME = '/receive'; // user 04-12-2026: Satya's first tab = material received entry (was /plan)
/** Landing page of a role that cannot open a page (proxy redirect). Puja 06-12-2026: the Purchase home tiles. */
export const PURCHASE_HOME = '/purchase/home';
/** Landing page of a role that cannot open a page (proxy redirect); several roles = the first one's. */
export const homeForRole = (role: string | null | undefined): string => {
  const r = roleParts(role)[0] ?? '';
  // Seven roles (Puja 06-12-2026): Office (User / Viewer / the merged Marketing / Execution) and Management open Today.
  return r === 'Purchase' ? PURCHASE_HOME : r === 'QC' ? '/quality' : r === 'Accounts' ? '/accounts' /* Puja 06-12-2026: Accounts dashboard at the top */ : r === 'Production' || r === 'FactoryView' ? PRODUCTION_HOME : '/home';
};
/** First screen after sign-in ("My work" of the role). */
export const landingFor = (role: string | null | undefined): string => {
  if (roleParts(role).includes('Pending')) return '/access-pending';
  const r = roleParts(role)[0] ?? '';
  return homeForRole(r);
};

// ---- machines: fields Production may change (status / availability; rates stay read-only)
export const MACHINE_STATUS_FIELDS = ['active', 'shiftsPerDay', 'hoursPerShift', 'utilisationPct', 'remarks'] as const;
/** The machine fields `role` may change: all for machines.edit, status fields for machines.status, else none. */
export function machineFieldsFor(role: string | null | undefined): 'all' | readonly string[] {
  if (can(role, 'machines.edit')) return 'all';
  return can(role, 'machines.status') ? MACHINE_STATUS_FIELDS : [];
}

// ---- money
const MONEY_KEYS = new Set([
  'contractValue',
  'price',
  'rate',
  'amount',
  'taxableAmount',
  'totalAmount',
  'billed',
  'collected',
  'outstanding',
  'overdue',
  'retention',
  'activeAmount',
  'totalValue',
  'poValue',
]);
/** True for money fields / columns (PO value, rates, Rs amounts). */
export function isMoneyKey(key: string): boolean {
  return MONEY_KEYS.has(key) || /Rs$/.test(key) || /(Value|Rate|Price|Amount)$/.test(key);
}
/** Copy of `obj` with every money field set to null (server-side redaction for roles without money.view). */
export function redactMoney<T extends object>(obj: T): T {
  const out: Record<string, unknown> = { ...(obj as Record<string, unknown>) };
  for (const k of Object.keys(out)) if (isMoneyKey(k)) out[k] = null;
  return out as T;
}

/** Admin or Management (Puja 06-12-2026): may decide the approvals that were Puja's (approval queue, matrix tiers). */
export function isApprover(role: string | null | undefined): boolean {
  return roleParts(role).some((r) => r === 'Admin' || r === 'Management');
}
