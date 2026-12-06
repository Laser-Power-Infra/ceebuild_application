/**
 * "Ask Ceebuild" – departments and the role quick questions (spec 7D, two modes agreed 02-12-2026).
 *
 * Pure module (no server imports): used by the chat panel, the server answers, the AI tool list and tests.
 * Guided mode (every user, no AI): each quick question is answered by one fixed, parameterised database
 * query (src/modules/assistant/server/guided.ts). AI mode reuses exactly the same queries as Claude tools,
 * so the model never writes SQL and never sees more than the user's department / role may see.
 */
import { isAdminRole } from '@/lib/auth/session';
import { can } from '@/lib/auth/permissions';

export const DEPTS = ['PRODUCTION', 'ACCOUNTS', 'PURCHASE', 'OFFICE', 'ADMIN'] as const;
export type Dept = (typeof DEPTS)[number];
export const DEPT_LABEL: Record<Dept, string> = {
  PRODUCTION: 'Production',
  ACCOUNTS: 'Accounts',
  PURCHASE: 'Purchase',
  OFFICE: 'Office',
  ADMIN: 'Admin (all)',
};
export const isDept = (v: unknown): v is Dept => typeof v === 'string' && (DEPTS as readonly string[]).includes(v);

/**
 * Department the assistant answers for. Production role is always PRODUCTION (no money, Factory only);
 * otherwise the Admin-set profile department, else Admin = ADMIN (all questions), others = OFFICE.
 */
export function deptFor(role: string | null | undefined, profileDept?: string | null): Dept {
  if (role === 'Production') return 'PRODUCTION';
  if (isDept(profileDept)) return profileDept;
  return isAdminRole(role) ? 'ADMIN' : 'OFFICE';
}

/** AI mode: Admin users, or a user Admin switched on by name (no rebuild). Never guests. */
export function aiAllowed(role: string | null | undefined, profileAiEnabled?: boolean | null): boolean {
  if (!role || role === 'Guest') return false;
  return isAdminRole(role) || profileAiEnabled === true;
}

/** Kind of screen element an "Ask about this" selection is about. */
export type ItemType = 'order' | 'machine' | 'section' | 'card' | 'indent' | 'invoice' | 'vendor' | 'approval';

export type QuestionKey =
  | 'ready_for_cutting'
  | 'my_pending_cards'
  | 'machine_plan_vs_actual'
  | 'section_stock'
  | 'order_status'
  | 'bills_due'
  | 'invoices_pending'
  | 'due_dates'
  | 'open_indents'
  | 'pos_pending'
  | 'vendor_followups'
  | 'pending_approvals';

export interface QuickQuestion {
  key: QuestionKey;
  label: string;
  /** Departments that get the question (ADMIN gets every question). */
  depts: Dept[];
  /** Answer shows Rs amounts: only roles with money.view. */
  money: boolean;
  /** Keyword search words (EN + a few HI / BN words for speech-to-text). */
  keywords: string[];
  itemTypes: ItemType[];
  /** The question narrows by a typed term (PO no., client, section, machine, vendor). */
  takesSearch: boolean;
  /** One line for the AI tool description and the panel tooltip. */
  description: string;
  /** Screen where the full data lives (source link). */
  link: string;
}

export const QUESTIONS: QuickQuestion[] = [
  {
    key: 'ready_for_cutting',
    label: 'Ready for cutting',
    depts: ['PRODUCTION', 'OFFICE'],
    money: false,
    keywords: ['ready', 'cutting', 'cut', 'cards', 'today', 'released', 'कटिंग', 'काटना', 'কাটিং'],
    itemTypes: ['card', 'section', 'order'],
    takesSearch: true,
    description: 'Production cards of released daily plans that are still open (pieces to cut), optionally for a section / order / card no.',
    link: '/production/plan',
  },
  {
    key: 'my_pending_cards',
    label: 'My pending cards',
    depts: ['PRODUCTION'],
    money: false,
    keywords: ['pending', 'cards', 'card', 'job', 'open', 'balance', 'my', 'बाकी', 'कार्ड', 'বাকি', 'কার্ড'],
    itemTypes: ['card', 'order'],
    takesSearch: true,
    description: 'Open / in-progress production cards with planned vs made pieces per card line.',
    link: '/production/daily',
  },
  {
    key: 'machine_plan_vs_actual',
    label: 'Machine plan vs actual',
    depts: ['PRODUCTION', 'OFFICE'],
    money: false,
    keywords: ['machine', 'plan', 'actual', 'output', 'load', 'today', 'jobs', 'मशीन', 'মেশিন'],
    itemTypes: ['machine'],
    takesSearch: true,
    description: 'Per machine for today: pieces planned on open cards vs pieces entered today.',
    link: '/production/daily/list',
  },
  {
    key: 'section_stock',
    label: 'Section stock',
    depts: ['PRODUCTION', 'PURCHASE', 'OFFICE'],
    money: false,
    keywords: ['stock', 'section', 'offcut', 'bars', 'store', 'available', 'material', 'स्टॉक', 'माल', 'স্টক', 'মাল'],
    itemTypes: ['section'],
    takesSearch: true,
    description: 'Store stock (full bars and offcuts) by section and length; "Not to be cut" bars shown separately.',
    link: '/planning/store-stock',
  },
  {
    key: 'order_status',
    label: 'Order status',
    depts: ['PRODUCTION', 'ACCOUNTS', 'PURCHASE', 'OFFICE'],
    money: false,
    keywords: ['order', 'status', 'po', 'delivery', 'due', 'client', 'progress', 'hold', 'ऑर्डर', 'आर्डर', 'অর্ডার'],
    itemTypes: ['order'],
    takesSearch: true,
    description: 'Open orders: PO no., client, delivery due, hold, indent job status; search by PO no., client or project.',
    link: '/orders',
  },
  {
    key: 'bills_due',
    label: 'Bills due (payables)',
    depts: ['ACCOUNTS'],
    money: true,
    keywords: ['bills', 'bill', 'due', 'payable', 'payables', 'pay', 'supplier', 'vendor', 'भुगतान', 'बिल', 'বিল', 'পেমেন্ট'],
    itemTypes: ['vendor', 'invoice'],
    takesSearch: true,
    description: 'Supplier bills pending from the latest Tally payables (T11), due in the next 7 days or overdue.',
    link: '/finance/payables',
  },
  {
    key: 'invoices_pending',
    label: 'Invoices pending collection',
    depts: ['ACCOUNTS', 'OFFICE'],
    money: true,
    keywords: ['invoices', 'invoice', 'pending', 'collection', 'receivable', 'outstanding', 'unpaid', 'चालान', 'বকেয়া'],
    itemTypes: ['invoice', 'order'],
    takesSearch: true,
    description: 'App invoices whose collections are less than the invoice total (balance per invoice).',
    link: '/billing',
  },
  {
    key: 'due_dates',
    label: 'Receivable due dates',
    depts: ['ACCOUNTS'],
    money: true,
    keywords: ['due', 'dates', 'date', 'receivable', 'overdue', 'collect', 'customer', 'तारीख', 'তারিখ'],
    itemTypes: ['invoice', 'order'],
    takesSearch: true,
    description: 'Customer bills from the latest Tally receivables (T10) with due dates, overdue first.',
    link: '/finance/receivables',
  },
  {
    key: 'open_indents',
    label: 'Open indents',
    depts: ['PURCHASE', 'OFFICE'],
    money: false,
    keywords: ['open', 'indent', 'indents', 'not', 'ordered', 'rm', 'raw', 'material', 'इंडेंट', 'ইন্ডেন্ট'],
    itemTypes: ['indent', 'order', 'section'],
    takesSearch: true,
    description: 'Issued RM indents with lines not yet ordered (bars, kg per section).',
    link: '/planning/indent',
  },
  {
    key: 'pos_pending',
    label: 'POs pending (ERP)',
    depts: ['PURCHASE'],
    money: false,
    keywords: ['po', 'pos', 'pending', 'purchase', 'order', 'grn', 'erp', 'cind', 'balance', 'खरीद', 'ক্রয়'],
    itemTypes: ['indent', 'vendor'],
    takesSearch: true,
    description: 'ERP indent lines with balance to PO and ERP PO lines with balance to GRN.',
    link: '/planning/indent',
  },
  {
    key: 'vendor_followups',
    label: 'Vendor follow-ups',
    depts: ['PURCHASE'],
    money: false,
    keywords: ['vendor', 'supplier', 'follow', 'followup', 'notice', 'late', 'delivery', 'reminder', 'सप्लायर', 'সাপ্লায়ার'],
    itemTypes: ['vendor', 'indent'],
    takesSearch: true,
    description: 'Open vendor notices (rejected / debit lots) and ERP indent lines past their required date with a balance.',
    link: '/admin/vendors',
  },
  {
    key: 'pending_approvals',
    label: 'Pending approvals',
    depts: ['OFFICE'],
    money: false,
    keywords: ['pending', 'approvals', 'approval', 'approve', 'request', 'requests', 'admin', 'मंजूरी', 'অনুমোদন'],
    itemTypes: ['approval', 'order'],
    takesSearch: false,
    description: 'Pending approval requests (Production → Admin), Ask-admin questions and feedback waiting for Admin.',
    link: '/production/approval-requests',
  },
];

export const QUESTION_BY_KEY = Object.fromEntries(QUESTIONS.map((q) => [q.key, q])) as Record<QuestionKey, QuickQuestion>;
export const isQuestionKey = (v: unknown): v is QuestionKey => typeof v === 'string' && v in QUESTION_BY_KEY;

/** True when `q` is in `dept`'s list (ADMIN: all). Ignores money – see questionAllowed. */
export const inDept = (q: QuickQuestion, dept: Dept) => dept === 'ADMIN' || q.depts.includes(dept);

/** May this role / department ask this question? Money questions need money.view (never Production). */
export function questionAllowed(q: QuickQuestion, dept: Dept, role: string | null | undefined): boolean {
  if (!inDept(q, dept)) return false;
  return !q.money || can(role, 'money.view');
}

/** Quick-question buttons of a role / department, in catalogue order. */
export function questionsFor(dept: Dept, role: string | null | undefined): QuickQuestion[] {
  return QUESTIONS.filter((q) => questionAllowed(q, dept, role));
}

export const NOT_FOR_ROLE = 'Not available for your role';
