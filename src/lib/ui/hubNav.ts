import { SCREENS, type HubRole, type HubScreen } from './hub';
import { BILLING_KEYS, EXECUTION_KEYS, REGISTER_LABELS } from '@/modules/registers/columns';

/**
 * Left-panel functions nested under each subhead (user 04-12-2026: "show all functions nested under each subhead in
 * the left panel itself so each function opens on the right panel directly"). Client-safe.
 *
 * Puja 06-12-2026: no tab bars inside pages – every page tab is a sub-item of its menu item (PAGE_TABS, nested
 * under the item, opened by its first sub-item, own URL each). On phones the left panel is the menu drawer with the
 * same nesting.
 */
export interface NavLeaf { en: string; hi: string; href?: string; head?: boolean; /** Old names (still found by page search). */ aka?: string[]; /** Shown only when the role does not have this screen (its own head). */ unless?: HubScreen; /** Admin / Management only. */ admin?: boolean; /** Admin only (not Management). */ adminOnly?: boolean; /** Shown only to these shell roles (Admin / Management always see it). */ only?: HubRole[]; /** Shown only to exactly these shell roles (Admin / Management only when listed; Puja 06-12-2026 Management review list). */ roleOnly?: HubRole[]; /** For a role with a short main menu (Management): listed under "More (view only)" instead. */ more?: boolean; /** Page tabs nested under this item (filled by railLayout from PAGE_TABS). */ tabs?: NavLeaf[]; /** Hidden while this data set is empty (railLayout `empty`, Fix 25: Stores items before the master has items). */ ifData?: MenuData; /** Shown only while this data set is empty (the set-up link that replaces the hidden items). */ whenEmpty?: MenuData }

/** Data sets whose menu items depend on having data (Fix 25, Puja 06-12-2026). */
export type MenuData = 'stores';
export interface NavNode { en: string; hi: string; href?: string; kids?: NavLeaf[]; tabs?: NavLeaf[]; aka?: string[]; more?: boolean; roleOnly?: HubRole[] }

const T = (en: string, href?: string, extra: Partial<NavLeaf> = {}): NavLeaf => ({ en, hi: en, href, ...extra });
const H = (en: string): NavLeaf => ({ en, hi: en, head: true });

/**
 * The tabs of each page, as sub-items of the menu item with the same href (Puja 06-12-2026). The first sub-item is the
 * page's default (its href = the page itself), so clicking the head opens it. Long lists have small sub-headings.
 */
export const PAGE_TABS: Record<string, NavLeaf[]> = {
  // Production plan & machines (Puja 08-12-2026): the seven former plan pages are its tabs.
  '/factory/production-plan': [
    T('Orders on machines', '/factory/production-plan'),
    T('Master plan', '/factory/production-plan?tab=master'),
    T('Next 5 days', '/factory/production-plan?tab=next5'),
    T('BOM & drawings', '/factory/production-plan?tab=bom'),
    T('RM receipt & cutting plan', '/factory/production-plan?tab=rm'),
    T('6 am cutting review', '/factory/production-plan?tab=review'),
  ],
  // Salary & wages (Puja 24-12-2026, rule 307): Accounts opens it from Payments & bank; the factory login has the register only.
  '/attendance': [
    T('Daily register', '/attendance'),
    T('Salary & wages', '/attendance?tab=salary', { only: ['accounts'] }),
    T('Employee master (salary)', '/attendance?tab=people', { only: ['accounts'] }),
    T('Check with HR', '/attendance?tab=hrcheck', { only: ['accounts'] }),
    T('Salary settings', '/attendance?tab=payset', { only: ['accounts'] }),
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
    // Backlog 3.2 (Puja 08/09-12-2026): heat no. / RM lot / mark / PO -> receipt -> bars -> stages -> galv -> inspection -> dispatch.
    T('Material trail (heat no. / lot / mark / PO)', '/stores/traceability?tab=trail', { aka: ['Heat no.', 'Heat number', 'Material trail', 'Lot trace', 'Mark trace'] }),
  ],
  '/planning/purchase': [
    T('RM purchase plan', '/planning/purchase'),
    // Puja 12-12-2026: every section with a To order (PO not yet placed), by indent no.
    T('PO pending', '/planning/purchase?t=po', { aka: ['PO pending', 'To order', 'Sections to order'] }),
    H('Purchase extras'),
    T('Deliveries – committed / revised', '/planning/purchase?x=deliveries'),
    T('Emergency & small cash', '/planning/purchase?x=cash'),
    T('Vendor rating A–D', '/planning/purchase?x=rating'),
    T('Acceptance rules', '/planning/purchase?x=rules', { admin: true }), // Admin / approvers only, not Purchase (Minmoy 11-12-2026)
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
  // Puja 06-12-2026 menu fixes: every role starts with "My tasks / Today" (Today = My tasks for roles without the
  // cockpit – Purchase, Accounts, QC). Management keeps a short main list; `more` items go under "More (view only)".
  home: [
    L('My tasks', '/my-tasks', ['My pending tasks']),
    L('Approvals', '/approvals', ['Approval Queue'], { only: ['office'] }),
    L('Orders overview', '/overview', ['Control Tower'], { only: [], more: true }),
    L('Things to fix', '/home/gaps', ['Fix lists', 'Gaps to fix'], { only: [], more: true }),
    // Management 11-12-2026: blocks with a resolution path (late entry, store-lot NABL, supply hold, interim, restore).
    L('Exceptions to clear', '/home/exceptions', ['Exceptions', 'Late entry approvals', 'Restore requests'], { only: [], more: true }),
    { ...WORKFLOW, more: true },
  ],
  // HOME – screen button "Business review" (/review = Management review)
  // Management (Puja 06-12-2026): about 10 items – Today, Approvals, Management review, MIS, EBITDA & profit, Order trace,
  // Client reports, Receivables / payables summary, 13-week cash flow, Budget; everything else under More (view only).
  review: [
    L('MIS dashboard', '/management', ['MIS Dashboard', 'MIS']),
    L('EBITDA, stock & order profit', '/finance/review', ['EBITDA & profit']),
    L('Profitability', '/finance', [], { more: true }),
    L('Order trace', '/execution/order-trace', [], { roleOnly: ['management'] }),
    L('Client reports', '/client-reports', ['Client execution reports'], { roleOnly: ['management'] }),
    L('Receivables / payables summary', '/accounts', ['Accounts dashboard', 'Receivables', 'Payables'], { roleOnly: ['management'] }),
    L('13-week cash flow', '/accounts/cashflow', ['Cash flow'], { roleOnly: ['management'] }),
    L('Budget', '/accounts/budget', [], { roleOnly: ['management'] }),
    // Puja 06-12-2026: Order cost mapping and Inter-company fit Management (moved out of the Accounts menu).
    L('Order cost mapping', '/accounts/mapping', [], { roleOnly: ['management', 'admin'], more: true }),
    L('Inter-company', '/accounts/group', ['Group companies'], { roleOnly: ['management', 'admin'], more: true }),
    // Management login (no Admin section – that stays Minmoy's): masters and rules under More; Admin sees them under Admin.
    L('Users & masters', '/masters', ['Masters & access'], { unless: 'masters', more: true }),
    L('Rule book', '/rules', [], { unless: 'rules', more: true }),
    L('Rule book by process', '/rules/process', ['Process wise rules', 'Rule process'], { unless: 'rules', more: true }),
  ],
  // SALES – screen button "Enquiry & offer" (no "Sales" heading inside the Sales section, Puja 06-12-2026)
  enquiry: [
    L('Enquiries', '/costing/enquiries'),
    L('Offers & costing', '/?tab=dockets', ['Costing & Offers', 'Costing & offers']),
    // Puja 19-12-2026: office expenses (item name + amount), right after Enquiry and Costing.
    L('Expense', '/expense', ['Office expense', 'Expenses']),
    L('Follow-ups & pipeline', '/growth', ['Sales Pipeline', 'Sales pipeline']),
    // Rule 245 (Puja 11-12-2026): Laser's Power BI purchase data (values in crore, party names) – Admin / Management only.
    L('Project purchase history (Laser)', '/sales/laser-purchases', ['Project purchase review', 'Historical purchase', 'Power BI purchase', 'Laser purchases', 'Project purchase execution tracking'], { roleOnly: ['admin', 'management'] }),
    // Terms & conditions, costing audit log, master dropdowns: Admin only, in the ADMIN block (masters).
  ],
  // ORDERS (Office) – screen button "Orders" (/orders)
  // Office (Puja 06-12-2026): Orders · New order · Drawing & QAP approvals · Pending orders · Order trace · Client reports.
  order: [
    L('New order', '/orders/setup', ['Order Set-up', 'Contract Review', 'Order Set-up / Contract Review']),
    L('Drawing & QAP approvals', '/planning/approvals', ['Drawing & QAP Approvals', 'Drawings & QAP']),
    // Puja 10-12-2026: daily follow-up mails to the client – approved drawings not available / drawings to confirm.
    L('Drawing follow-ups', '/orders/drawing-followups', ['Approved drawing follow-ups', 'Drawing reminders', 'Drawings to confirm']),
    // Puja 21-12-2026: client points pending reply, reminded in the client's WhatsApp group every 3 h till answered.
    L('Client query follow-ups', '/orders/client-followups', ['Client follow-ups', 'Client reminders', 'WhatsApp follow-ups', 'Pending client replies', 'LCC follow-up']),
    L('Order Rebuild', '/orders/rebuild', ['Re-BOM', 'Rebuild order', 'Fix order data', 'Recreate drawings']),
    // Rule 232 (Puja 11-12-2026): mail threads not clearly one order's – Confirm / Choose order / Not an order mail.
    L('Mails to confirm', '/orders/mails-to-confirm', ['Order mails to confirm', 'Mail threads to confirm', 'Unlinked order mails', 'Mail → order']),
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
      L('Merged plan (all indents)', '/planning/indent/merged', ['Merged indent plan', 'Club indents', 'Reshuffle lengths']),
      L('Purchase plan', '/planning/purchase', ['RM Purchase Plan', 'RM purchase plan']),
      L('Indent lines to approve', '/planning/indent/approve', ['Approve indent lines']),
      L('Indents for consumables', '/factory/stores?tab=indents'),
    ]),
    G('Purchase orders', [
      L('Purchase orders', '/purchase/section', ['Purchase Desk', 'Tally PO link']),
      L('PO placed by mail', '/purchase/mail-po', ['Record PO placed by mail', 'Mail PO', 'R-PO amendment']),
      // Puja 08-12-2026: the mill's expected rolling of placed RM orders -> RM expected / earliest start / ready for inspection.
      L('Rolling, delivery & unloading plan', '/purchase/rolling', ['Rolling schedule', 'Mill rolling schedule', 'Delivery plan', 'Unloading plan', 'RM due this week']),
      L('Suppliers & rates', '/admin/vendors', ['Vendor Master']),
    ]),
    G('Inward follow-up', [
      L('Material inwards pending', '/receive?home=purchase&tab=enter'),
      L('Purchase / fasteners inward', '/factory/stores?tab=inward'),
      // Puja 16-12-2026: Avirup uploads the mill TCs he gets from suppliers (new and old receipts).
      L('Mill TCs – upload', '/quality/tc', ['TC upload', 'Upload TC']),
    ]),
  ],
  // FACTORY – screen button "Factory entry" (/receive)
  // Factory menu restructure (Puja 06-12-2026): starts with Today; the 7 stage items are one "Stage entry" (stage
  // picker, lot by lot with sampling); the 6 stock views are one Stock page with filters; Part validation + Part
  // drawings (validation) + Production & approved drawings are one "Section release"; Stores = Issue · Inward ·
  // Physical count. Moved out (Indent lines to approve -> Purchase / Office; Who entered what, Attendance, Tally book
  // stock -> Management / Admin; other stores pages) stay under "Factory records" (Factory too since 07-12-2026)
  // see it, everyone finds them by search (old names in `aka`).
  receive: [
    G('Today', [
      L('My tasks', '/my-tasks', ['My pending tasks', 'Today']),
      L('Today on the floor (machines)', '/plan', ['Daily plan & production']),
    ]),
    G('Production entry', [
      L('Stage entry', '/receive?home=production', ['Production entry', 'Cutting', 'Holing / punching', 'Punching', 'Drilling', 'Bending', 'Welding / assembly', 'Annealing', 'Marking / numbering', 'Marking', 'Numbering', 'Stamping', 'Notching', 'Rework', 'Sample check', 'Production entries list', 'Production Entries list', 'Stage-wise production', 'Stage-wise Production']),
      // Puja 08-12-2026: scrap is made by the stage entries (cutting, holing, notching, rejects) – listed right after them.
      L('Scrap', '/factory/scrap', ['Scrap stock', 'Scrap sale']),
      L('Late entry (older than 60 days)', '/production/late-entry', ['Late entry', 'Back entry']),
      // Puja 20-12-2026: cash expenses at the factory; attendance register checked against biometric punches.
      L('Cash voucher', '/factory/cash-voucher', ['Cash expense', 'Petty cash', 'Factory cash']),
      L('Attendance (register + biometric)', '/attendance', ['Biometric', 'Punch report', 'Manual entry register']),
    ]),
    G('Plan & job cards', [
      // Puja 08-12-2026: one page with tabs instead of Release cards, Master production plan, Machine plan – next 5 days,
      // Machine plan, Section release, BOM & drawings (orders) and RM receipt & cutting plan (old routes redirect to the tab).
      L('Production plan & machines', '/factory/production-plan', [
        'Release cards', 'Release cards (daily plan)', 'Master production plan', 'Master Production Plan', 'Machine plan – next 5 days', 'capacity', '5 day plan', 'Capacity assessment',
        'Machine-wise plan', 'Daily capacity', 'Machine plan', 'Machine Plan', 'Section release', 'Part validation', 'Part Validation', 'Part drawings (validation)',
        'Drawings (production drawing approval)', 'Drawing validation', 'Production & approved drawings', 'Production & Approved Drawings', 'Bar lengths',
        'BOM & drawings (orders)', 'BOM', 'Full mapping', 'Drawings & mapping', 'Order drawings', 'Approved drawings', 'RM receipt & cutting plan', 'RM Receipt & Cutting Plan',
      ]),
      // Puja 20-12-2026: one cutting plan sheet, updated every time it is opened, section / bar wise, print view.
      L('Cutting plan – one sheet (print)', '/cutting-sheet', ['Cutting sheet', 'Daily cutting plan', 'Cutting plan print', 'Single sheet cutting plan']),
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
      L('Stock', '/factory/stock', ['Assigned', 'Unassigned (free)', 'Unassigned', 'Offcuts', 'Ready', 'Semi-finished', 'Offcut stock (store)', 'Offcut Stock', 'Old stock – work done', 'Stock taking', 'Clamp stock']),
      L('Stock count', '/receive?home=stock', ['Physical stock check', 'Stock take']),
      L('Start from stock', '/factory/from-stock', ['Start from Stock']),
      L('Deleted stock entries', '/factory/stock/deleted', ['Restore stock entry', 'Deleted entries']),
      L('Traceability', '/stores/traceability'),
      L('Cut pieces register', '/factory/cut-register', ['Cut list', 'Cutting register', 'Mark list', 'Sections cut']),
      L('Stock at job workers', '/factory/job-worker-stock'),
    ], ['Purchase & stock']),
    // Fix 25 (Puja 06-12-2026): Issue / Inward / Physical count are hidden while the stores item master is empty; the
    // set-up link (Items tab with "Add items from all indents") is shown instead.
    G('Stores (consumables)', [
      L('Issue', '/factory/stores?tab=issue', [], { ifData: 'stores' }),
      // Shown here for the Factory login; Admin / Management see it once, under Purchase › Inward follow-up.
      L('Inward', '/factory/stores?tab=inward', ['Purchase / fasteners inward', 'Stores inward'], { ifData: 'stores' }),
      L('Physical count', '/factory/stores?tab=count', ['Physical count (stores)'], { ifData: 'stores' }),
      L('Set up stores items', '/factory/stores?tab=items', ['Add items from all indents', 'Stores items'], { whenEmpty: 'stores' }),
    ], ['Consumables & stores', 'Others (consumables)']),
    G('Machines & maintenance', [
      L('Machines & job card', '/receive?home=maint'),
      L('Print job card', '/maintenance-print'),
      L('Hourly machine entry', '/factory/entry', ['Hourly Machine Entry']),
      L('Machine capacity', '/factory/capacity', ['Machine Capacity']),
      L('Machine stages (workflow order)', '/factory/machine-stages'),
    ], ['Maintenance']),
    G('Job work & galvanising', [
      L('Fabrication job work', '/production/outside'),
      L('Galvanising job work', '/factory/galvanising', ['Galvanising challans', 'Galvanising OUT / IN']),
    ]),
    // Out of the Factory menu (Puja 06-12-2026) – nothing deleted: Admin / Management see these, everyone finds them by
    // search. Indent lines to approve belongs to Purchase / Office (indents are released from HO).
    // Puja 07-12-2026 ("practically Satya should get what Puja got on the factory page"): the Factory login sees these
    // records too (Admin / Management only from 06-12 to 07-12-2026). Store settings stay Admin only.
    G('Factory records', [
      // Puja 20-12-2026 ("kuch cheezein multiple jagah h jo user ko confuse kr rha h"): only for a login without Purchase.
      L('Indent lines to approve', '/planning/indent/approve', ['Approve indent lines', 'Indent lines', 'Approve'], { unless: 'purchase' }),
      L('Who entered what', '/receive?home=audit', []),
      L('Tally book stock', '/factory/stores?tab=tally', []),
      L('Stores (all tabs)', '/factory/stores', ['Stores']),
      L('Stock other than RM', '/factory/stores?tab=items', []),
      L('Common consumables · MOQ', '/factory/stores?tab=reorder', []),
      L('Common spares (from purchases)', '/factory/stores?tab=spares', []),
      L('Semi-finished / finished (stores)', '/factory/stores?tab=wip', []),
      L('Complaints register', '/factory/stores?tab=complaints', []),
    ]),
    WORKFLOW_ELSE,
  ],
  // QUALITY (QC) – screen buttons "Tests & lab" (/quality) and "Inspections" (/inspection)
  // QC (Puja 06-12-2026): "Lot sampling / stage inspection" first – QC logs against the same lots the factory enters
  // (stage entry sample checks, first piece, F-02/03/04 per order + stage); the registers lower down.
  quality: [
    G('Tests', [
      L('Lot sampling / stage inspection', '/factory/qc', ['QC (order-wise)', 'Stage inspection', 'First piece', 'Sample check', 'Lot sampling']),
      L('Chemical tests', '/inspection?view=chem'),
      L('Mechanical tests', '/inspection?view=mech'),
      L('Mill TCs (RM inward)', '/quality/tc', ['Mill TCs'], { unless: 'purchase' }),
      L('Lot test manual', '/factory/lot-test-manual', ['Lot Test Manual']),
      L('QA check lines', '/production/qa-checks', ['QA Check Lines']),
    ]),
    G('Registers', [
      L('NCR (faults)', '/production/ncr', ['NCR Register (F-10)', 'NCR register (F-10)']),
      L('Instruments & calibration (F-09)', '/quality/lab', ['Instruments', 'Calibration (F-09)']),
      L('Calibration reports', '/inspection?view=calibration'),
      L('Lab basics checklist', '/factory/lab', ['Lab Basics Checklist']),
    ]),
    WORKFLOW_ELSE,
  ],
  inspection: [
    L('Inspection offer', '/inspection?view=offer'),
    L('Inspection report · signed copy', '/inspection?view=report'),
    L('Internal TC', '/inspection?view=tc'),
    // Office sees only the three above ("Client inspection"); the rest is the floor's / QC's.
    // QC (order-wise) = "Lot sampling / stage inspection" at the top of Tests & lab (Puja 06-12-2026).
    L('Quality registers', '/execution?view=quality', ['Quality Registers'], { only: ['production', 'qc'] }),
    L('Inspector register', '/quality/inspectors', [], { only: ['production', 'qc'] }),
    L('QAP', '/inspection?view=qap', [], { only: ['production', 'qc'] }),
  ],
  // DISPATCH – screen button "Dispatch & documents" (/execution)
  dispatch: [
    // Puja 06-12-2026: "Dispatch & documents" once – the screen button; its registers are listed under it.
    G('Registers', EXECUTION_KEYS.map((k, i) => L(REGISTER_LABELS[k], i === 0 ? '/execution' : `/execution?reg=${k}`, i === 0 ? ['Inspection, DI & Dispatch'] : []))),
    // Rule 277 (Puja 20-12-2026): DI → items with DI balance → pieces per vehicle → one challan per vehicle, one entry no.
    L('Dispatch by DI', '/execution/by-di', ['DI dispatch entry', 'Dispatch entry', 'Multiple challans', 'Load by DI']),
    L('Vehicles', '/logistics', ['Vehicle Indents']),
    L('Packing & weight lists', '/execution/packing', ['Packing & Weight Lists']),
    // Puja 06-12-2026: material out vs Tally invoices / returns (owner Accounts + Dispatch; Accounts finds it under Tally checks).
    L('Unbilled dispatch', '/dispatch/unbilled', ['Dispatch not billed', 'Material out without invoice', 'Awaiting bill'], { only: ['office'] }),
  ],
  // ACCOUNTS – screen button "Accounts" (/accounts/tally)
  // Accounts (Puja 06-12-2026): the screen button is the Accounts dashboard (top); the rest in 4 groups – Billing,
  // Collections, Payments & bank, Tally checks. Order cost mapping / Inter-company moved to Management (review);
  // Accounts settings to Admin.
  money: [
    G('Billing', [
      L('Billing & collection (invoices)', '/billing', ['Billing']),
      L('Dispatch & billing register', '/dispatch', ['Dispatch Docs', 'Dispatch documents', 'Delivery challan', 'Packing list', 'Guarantee certificate']),
      L('Credit control & LD', '/billing/credit'),
      L('Unbilled dispatch', '/dispatch/unbilled', ['Dispatch not billed', 'Material out without invoice'], { unless: 'dispatch' }),
    ], ['Bills to clients']),
    G('Collections', [
      L('Receivables (Tally)', '/finance/receivables', ['Receivables']),
      L('Short payments & deductions', '/accounts/receivables', ['Receivables – short payments']),
      L('Tally receipts → orders', '/accounts/receipts-map', ['Collections from Tally', 'Receipts to orders', 'Tally receipts', 'Tally receipts → orders (collections)']),
    ], ['Money to collect']),
    G('Payments & bank', [
      L('Factory cash vouchers', '/factory/cash-voucher', ['Cash vouchers (factory)']),
      L('Salary & wages (factory)', '/attendance?tab=salary', ['Payroll', 'Wages', 'Labour wages'], { only: ['accounts'] }),
      L('Payables (Tally)', '/finance/payables', ['Payables']),
      L('Payment plan', '/accounts/payments', ['Payables & payment plan']),
      L('Banking', '/accounts/banking'),
      L('LC / BG for banker', '/accounts/lc-bg'),
      L('13-week cash flow', '/accounts/cashflow'),
      L('Budget', '/accounts/budget'),
      H('GST / TDS & statutory'),
      L('Statutory & insurance', '/accounts/statutory'),
      L('GST / TDS checks', '/accounts/statutory-checks'),
    ], ['Money to pay', 'Bank & cash']),
    G('Tally checks', [
      L('Tally entries & gaps', '/accounts/tally'),
      L('Tally sales ↔ orders', '/accounts/sales-map', ['Sales not mapped', 'Sales not mapped (Tally sales ↔ orders)']),
      L('Job-work bill check', '/accounts/bill-match', ['Galv / job-work / contractor bills', 'Job-work Bill Check']),
      L('Contractor bills → orders', '/accounts/contractor-bills', ['Maa Bhagabati bills', 'Fabrication contractor bill check', 'TM bills']),
      L('Job-work bills → orders', '/accounts/jw-orders', ['Galvanising bills to orders', 'Galvaniser rate / zinc %', 'Job-work cost per order']),
      L('Tally delivery notes → orders', '/accounts/dn-orders', ['Delivery notes not in the app', 'Tally delivery notes', 'Delivery note kg difference']),
      L('Tally reconciliation', '/finance/reconciliation'),
      L('Tally party names', '/accounts/party-map'),
    ]),
    WORKFLOW_ELSE,
  ],
  // ADMIN – screen buttons "Users & masters" (/masters), "Open items · data pending" (/open) and "Rule book" (/rules).
  // Puja 06-12-2026: every setting, master and import in the ADMIN block (Admin only).
  masters: [
    G('Settings', [
      L('Costing Master (rates, VA, zinc)', '/admin/costing', ['Costing Master', 'Rates master']),
      L('Planning settings', '/admin/planning', ['Planning Settings', 'Plan settings']),
      L('Execution settings', '/admin/exec-settings'),
      L('Accounts settings', '/accounts/settings', ['Settings (accounts)']),
      L('Factory settings', '/factory/settings'),
      L('Interim values', '/admin/interim-values', ['Interim settings', 'Summary settings']),
      L('Stores settings & WhatsApp outbox', '/factory/stores?tab=settings'),
      L('Freight master review', '/admin/freight-review', ['Freight review']),
      L('Scheduler (server jobs)', '/admin/scheduler', ['Scheduler']),
      // Puja 20-12-2026: one outbox for every WhatsApp trigger of the app.
      L('WhatsApp outbox', '/admin/whatsapp', ['WhatsApp', 'WhatsApp triggers', 'Messages sent']),
      L('Integrations', '/admin/integrations'),
      L('Admin settings', '/admin/settings'),
      L('Terms & conditions', '/?tab=terms', ['Terms & Conditions'], { adminOnly: true }),
      L('Audit log (costing)', '/?tab=logs', [], { adminOnly: true }),
      L('Master dropdowns', '/?tab=master', [], { adminOnly: true }),
    ]),
    G('Masters', [
      L('Users, roles & access', '/admin/users', ['Users']),
      L('Customer master', '/admin/customers', ['Customers', 'Parties']),
      L('GTP sections', '/admin/sections', ['Section master']),
      L('Machines', '/admin/machines', ['Machine master']),
      L('Approved drawing library', '/admin/drawings', ['Approved Drawing Library']),
      L('Sale items master', '/admin/sale-items', ['Sale item categories', 'GI pipe / stay set / danger board'], { adminOnly: true }),
      L('Approval matrix', '/admin/approval-matrix'),
      L('Test parameter master', '/admin/test-params', ['Test parameters']),
    ]),
    G('Data imports', [
      L('Tally data (imports)', '/finance/tally'),
      L('Tally coverage', '/finance/tally-coverage'),
      L('Legacy data', '/admin/legacy', ['Legacy imports']),
    ]),
    L('Audit trail', '/admin/audit'),
    L('Tiles without a list', '/admin/tiles', ['Tile inventory', 'Drill-down']),
    L('Ask Ceebuild settings', '/admin/assistant', ['Ask Ceebuild (admin)']),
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
  // Puja 06-12-2026: every role starts with "My tasks / Today".
  { key: 'mgt', en: 'Home', hi: 'होम', screens: ['home', 'review'], roleEn: { office: 'Today', purchase: 'Today', accounts: 'Today', qc: 'Today', management: 'Today' } },
  { key: 'sales', en: 'Sales', hi: 'सेल्स', screens: ['enquiry'] },
  { key: 'office', en: 'Orders', hi: 'ऑर्डर', screens: ['order'] },
  { key: 'purchase', en: 'Purchase', hi: 'ख़रीद', screens: ['purchase'] },
  { key: 'production', en: 'Factory', hi: 'फैक्ट्री', screens: ['receive', 'plan', 'assets'] },
  { key: 'quality', en: 'Quality (QC)', hi: 'क्वालिटी', screens: ['quality', 'inspection'], roleEn: { office: 'Client inspection' } },
  { key: 'dispatch', en: 'Dispatch', hi: 'डिस्पैच', screens: ['dispatch'] },
  { key: 'accounts', en: 'Accounts', hi: 'अकाउंट्स', screens: ['money'] },
  // Puja 06-12-2026: "Open items · data pending" in the ADMIN block too (Management sees it as "Data pending").
  { key: 'admin', en: 'Admin', hi: 'एडमिन', screens: ['masters', 'open', 'rules'], roleEn: { management: 'Data pending' } },
];

export interface RailEntry {
  screen: HubScreen;
  nodes: NavNode[];
  /** The screen's own page is already listed above (e.g. Management's summary): no screen button, only its items. */
  headless?: boolean;
}
export interface RailSection {
  key: string;
  en: string;
  hi: string;
  entries: RailEntry[];
  /** Inside the collapsible "More (view only)" group (Management, Puja 06-12-2026). */
  more?: boolean;
  /** One screen whose name is the section name: no separate section heading (no "Accounts" over "Accounts"). */
  hideHead?: boolean;
}

/**
 * Sections of a role's screens with every link once (same href = shown once, first wins): a sub-link already shown is
 * dropped, a group left without links is dropped, and a screen whose own link is already shown and has nothing left
 * is dropped (Admin: "Daily plan & production" repeats Factory entry's first links).
 */
export function railLayout(screens: HubScreen[], screenHref: (s: HubScreen) => string, subNav: Partial<Record<HubScreen, NavNode[]>> = SUB_NAV, opts: { admin?: boolean; adminOnly?: boolean; roles?: HubRole[]; pageTabs?: Record<string, NavLeaf[]>; /** Screens of the short main menu (others under More). */ main?: HubScreen[]; /** Data sets known to be empty (ifData items hidden, whenEmpty items shown). */ empty?: MenuData[] } = {}): RailSection[] {
  const seen = new Set<string>();
  // Per-role items (seven roles, Puja 06-12-2026): `only` lists the roles that see an item; Admin / Management see all.
  // Without roles (old callers) every item shows.
  const roles = opts.roles;
  const allItems = !roles || roles.includes('admin') || roles.includes('management');
  const shown = (k: NavLeaf | NavNode) => {
    const l = k as NavLeaf;
    if (l.adminOnly && !opts.adminOnly) return false;
    // Puja 20-12-2026: an item listed under another head too is shown only to a login without that head.
    if (l.unless && screens.includes(l.unless)) return false;
    if (l.ifData && opts.empty?.includes(l.ifData)) return false;
    if (l.whenEmpty && !opts.empty?.includes(l.whenEmpty)) return false;
    // Exact roles (Management review list): not implied for Admin / Management, hidden for callers without roles.
    if (l.roleOnly) return !!roles && l.roleOnly.some((r) => roles.includes(r));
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
  const sections = [...RAIL_SECTIONS, { key: 'other', en: 'Other', hi: 'अन्य', screens: screens.filter((s) => !listed.has(s)) } as (typeof RAIL_SECTIONS)[number]];
  // Short main menu (Management, Puja 06-12-2026): only the `main` screens without their `more` items first; then the
  // rest (other screens, and the `more` items of the main screens) in a "More (view only)" group.
  const main = opts.main;
  const passes: ('main' | 'more')[] = main ? ['main', 'more'] : ['main'];
  for (const pass of passes) {
    for (const sec of sections) {
      const entries: RailEntry[] = [];
      for (const s of sec.screens.filter((x) => screens.includes(x))) {
        const isMain = !main || main.includes(s);
        if (pass === 'main' && !isMain) continue;
        // Which items of this screen belong to this pass.
        const inPass = (more: boolean | undefined) => (!main ? true : pass === 'main' ? !more : isMain ? !!more : true);
        const own = screenHref(s);
        const ownDup = seen.has(own);
        seen.add(own);
        let ownListed = ownDup;
        const nodes: NavNode[] = [];
        for (const n of subNav[s] ?? []) {
          if ((n as NavLeaf).unless && screens.includes((n as NavLeaf).unless!)) continue;
          if (!shown(n)) continue;
          if (!n.kids) {
            if (!inPass(n.more)) continue;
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
            if (!inPass(k.more || n.more)) continue;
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
        // Own page already listed (e.g. Management's "Receivables / payables summary" = the Accounts dashboard): items only.
        entries.push(ownDup ? { screen: s, nodes, headless: true } : { screen: s, nodes });
      }
      if (!entries.length) continue;
      const roleEn = pass === 'main' ? roles?.map((r) => sec.roleEn?.[r]).find(Boolean) : undefined;
      const en = roleEn ?? sec.en;
      const one = entries.length === 1 && !entries[0].headless ? SCREENS[entries[0].screen].en : null;
      out.push({ key: pass === 'more' && sec.screens.some((x) => main!.includes(x)) ? `${sec.key}-more` : sec.key, en, hi: roleEn ?? sec.hi, entries, ...(pass === 'more' ? { more: true } : {}), ...(one && one.toLowerCase() === en.toLowerCase() ? { hideHead: true } : {}) });
    }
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
