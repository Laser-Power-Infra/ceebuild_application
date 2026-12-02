/**
 * "Help (how-to for this page)" – common_ui.every_page of Puja's UI templates rev 1 (02-12-2026).
 * One entry per route pattern (`:id` = any number); the Help button in the ops shell shows the entry for
 * the current path, else the generic how-to. Other builders add their screens' entries here (one line each).
 */

export interface PageHelpEntry {
  /** Route pattern, e.g. "/orders/:id/setup". */
  route: string;
  /** Template screen id (docs/ui-templates/*.json), when there is one. */
  screen?: string;
  title: string;
  steps: string[];
}

export const PAGE_HELP: PageHelpEntry[] = [
  {
    route: '/orders/:id',
    screen: 'ORD-01',
    title: 'Order page',
    steps: [
      'Tabs: Overview | Financial status | Documents | Indents | Production | Inspection plan | Dispatch & billing | Pending | Mail threads.',
      'Overview shows the stage line with the next action (one button), progress % with MT, expected completion date, LD exposure and the approval register (documents pending client approval).',
      'Documents: the Google Drive folder of the order (11 fixed sub-folders, anyone with the link can edit) and the locked final PDFs in the app.',
      'Deep links open a sub-section with ?tab=<key> (e.g. ?tab=setup).',
    ],
  },
  {
    route: '/orders/:id/setup',
    screen: 'ORD-02',
    title: 'Order set-up / contract review',
    steps: [
      'Run contract review: the PO already read by AI becomes one row per parameter (Parameter, PO says, Our standard, AI check).',
      'Decide each row Accept / Reject / Deviation; the AI deviation comment is used unless you write the Final comment.',
      'Add non-standard clauses as Other term 1, 2 …; set LD clause, QAP required Yes/No and Our drawings need client approval Yes/No.',
      'Compile deviation letter (PDF) → Submit → Puja approves → settings lock → record the kick-off.',
    ],
  },
  {
    route: '/orders/setup',
    screen: 'ORD-02',
    title: 'Order set-up – all open orders',
    steps: ['Status of the contract review of every open order. Click a PO to open its set-up.', '"Run once for all open orders" builds the review rows for orders that have none (no new AI call).'],
  },
  {
    route: '/logistics',
    screen: 'LOG-01',
    title: 'Logistics – vehicle indents',
    steps: [
      'Raise a vehicle indent for every movement: RM inward, galvanising out / in, job work, dispatch, scrap, G.M. Dalui.',
      'Enter From / To, weight and the longest length – the vehicle type is chosen automatically (no trailers).',
      'Add transporter quotes; each is compared with the freight master. Puja approves the quote.',
      'Dispatch: no dispatch without invoice; packing list by mark (supervisor ticks bundles); tracking mail to the consignee; packages count must match invoice / challan / LR / e-way.',
    ],
  },
  {
    route: '/accounts',
    screen: 'ACC-01',
    title: 'Accounts dashboard',
    steps: [
      'Opens with the Due dates strip: GST, TDS, PF/ESI, e-way, LC/BOE, BG expiry, loan EMI (red = overdue, amber = due within 3 days).',
      'Tabs: To bill, Receivables (ageing), Payables (3-way match), Weekly payment plan → Puja approval, Tally reconciliation, Statutory, Banking (no account numbers).',
      'Tally is the book of record – the app reads Tally exports only.',
    ],
  },
  {
    route: '/home/pending-inputs',
    screen: 'PIN-01',
    title: 'Pending inputs',
    steps: [
      'One line per missing detail / decision / action / awaited reply.',
      'Puja sets the owner and due date; the owner answers in the thread (comment + attachment).',
      'Puja accepts or returns the answer; an accepted value updates the linked setting.',
      'Reminders: WhatsApp + app task to the owner every 2 working days while open.',
    ],
  },
  {
    route: '/approvals',
    screen: 'APR-01',
    title: 'Approval queue',
    steps: [
      'Single queue of everything needing approval, oldest first.',
      'Approve / Return in the row (a remark is needed to return); the WhatsApp link lets the approver decide from the phone.',
      'Escalates at = when the item moves to the backup (approval powers: type, value limit, approver, backup, escalation time; "Puja away" mode).',
    ],
  },
  {
    route: '/growth',
    screen: 'GRO-01',
    title: 'Growth home',
    steps: ['Horizontal tiles; each opens its list.', 'Free capacity 30/60/90 days, utilisation, pipeline, target vs actual, states, registrations, AI prospects, follow-ups, dormant clients, certificates, campaigns, posts, lost enquiries.'],
  },
  {
    route: '/management',
    screen: 'MGT-01',
    title: 'Management page',
    steps: [
      'Admin users only. Strip: Sales MTD/YTD, Contribution, EBITDA, Net profit, Cash, Order book MT / Rs / months.',
      'Sections: working capital days (6-month trend), profitability, operations KPIs, risk, growth, people / usage, budget vs actual, 13-week cash flow, leakage flags.',
      'MIS: auto PDF on the 5th after the Tally sync; the month is then locked.',
    ],
  },
  {
    route: '/admin',
    screen: 'ADM-00',
    title: 'Admin index',
    steps: ['One page linking to every master and register. Grey "coming" entries are not built yet.'],
  },
  {
    route: '/admin/usage',
    screen: 'ADM-01',
    title: 'Usage report',
    steps: [
      'Per user: logins, active vs idle, actions, pages, tasks, response time, last seen, device; AI questions and cost.',
      'Rule: auto logout after 30 min idle for non-admin users (warning at 25 min, drafts kept).',
    ],
  },
];

export const GENERIC_HELP: PageHelpEntry = {
  route: '*',
  title: 'How to use this page',
  steps: [
    'Tiles: click to filter the list below; Back resets.',
    'Tables: search box, column filters, sort by clicking a heading, Export Excel.',
    'Right-click any figure or row: Read aloud / Ask about this / Explain this figure / Copy with source.',
    'Ask Ceebuild (chat button, bottom right) answers questions about this page; Report issue sends a bug or a change request to admin.',
  ],
};

const toRegex = (route: string) => new RegExp(`^${route.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/:id/g, '\\d+')}/?$`);

/** Help entry for a pathname (exact pattern match), else the generic how-to. */
export function helpFor(pathname: string): PageHelpEntry {
  const p = pathname.split('?')[0].split('#')[0];
  return PAGE_HELP.find((h) => toRegex(h.route).test(p)) ?? GENERIC_HELP;
}
