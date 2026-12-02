/**
 * Office screens of Puja's UI templates rev 1 (02-12-2026): ORD-01, ORD-02, LOG-01, ACC-01, PIN-01,
 * APR-01, GRO-01, MGT-01, ADM-00, ADM-01, BOT-01. Pure helpers for the template wording and the
 * small derivations the screens need (tested in tests/officeTemplates.test.ts). No React, no DB.
 */

// ------------------------------------------------------------------ APR-01 approval queue

/** "Escalates at" (ISO) = requested + the tier's escalation hours; null when no matrix tier covers it. */
export function escalatesAt(requestedAtIso: string, escalationHours: number | null | undefined): string | null {
  if (escalationHours === null || escalationHours === undefined || !Number.isFinite(escalationHours)) return null;
  const t = Date.parse(requestedAtIso);
  if (!Number.isFinite(t)) return null;
  return new Date(t + escalationHours * 3_600_000).toISOString();
}

/** "Age" of a queue item in words: "5 h" under 2 days, else "3 d 4 h". */
export function ageText(hours: number): string {
  const h = Math.max(0, Math.floor(hours));
  if (h < 48) return `${h} h`;
  return `${Math.floor(h / 24)} d ${h % 24} h`;
}

/** "What is held up" while an approval of this type / source waits. */
const HELD_UP: [RegExp, string][] = [
  [/bom.?check|bom_check/i, 'Offer to the party (BOM check)'],
  [/manual.?price/i, 'Offer – manual price lines'],
  [/held.?offer|offer/i, 'Offer mail to the party'],
  [/unlock/i, 'Edit of a locked record'],
  [/maker.?checker/i, 'Master / setting change'],
  [/approval.?request|production/i, 'Production change requested by the floor'],
  [/payment/i, 'Weekly payments to vendors'],
  [/credit/i, 'Order acceptance / dispatch (credit hold)'],
  [/reassign/i, 'Material reassignment between orders'],
  [/social|post/i, 'Post publishing'],
  [/capex/i, 'Capex purchase'],
  [/vehicle|freight|transport|logistic/i, 'Vehicle placement (transporter quote)'],
  [/contract|setup|review/i, 'Order kick-off (contract review)'],
  [/\bpo\b|purchase/i, 'Purchase order release'],
];
export function heldUpFor(approvalType: string, sourceLabel = ''): string {
  for (const [re, text] of HELD_UP) if (re.test(approvalType) || re.test(sourceLabel)) return text;
  return 'The requested change';
}

// ------------------------------------------------------------------ PIN-01 pending inputs

export const PIN_COLUMNS = ['#', 'Type', 'Question', 'Needed for', 'Owner (set by Puja)', 'Due', 'Status', 'Comment + attachment thread', 'Accept / Return'] as const;

/** Row colour of a pending input: accepted green, overdue red, answered (to review) blue, open amber. */
export function pendingInputTone(p: { status: string; dueDate: string | null }, today: string): 'green' | 'red' | 'blue' | 'amber' {
  if (p.status === 'ACCEPTED') return 'green';
  if (p.dueDate && p.dueDate < today && (p.status === 'OPEN' || p.status === 'RETURNED')) return 'red';
  if (p.status === 'ANSWERED') return 'blue';
  return 'amber';
}

// ------------------------------------------------------------------ ORD-01 order page overview

/** Progress % with MT: dispatched (else produced) MT against the order MT (quoted, else BOM). */
export function orderProgress(o: { quotedMt: number | null; bomMt: number | null; dispatchedMt: number | null; producedMt?: number | null }): { pct: number | null; doneMt: number; totalMt: number | null; basis: string } {
  const total = o.quotedMt && o.quotedMt > 0 ? o.quotedMt : o.bomMt && o.bomMt > 0 ? o.bomMt : null;
  const disp = o.dispatchedMt ?? 0;
  const prod = o.producedMt ?? 0;
  const done = disp > 0 ? disp : prod;
  const basis = disp > 0 ? 'dispatched' : prod > 0 ? 'produced' : 'dispatched';
  if (!total) return { pct: null, doneMt: done, totalMt: null, basis };
  return { pct: Math.min(100, Math.round((done / total) * 1000) / 10), doneMt: done, totalMt: total, basis };
}

// ------------------------------------------------------------------ ACC-01 due dates strip

export const ACC_STRIP = ['GST', 'TDS', 'PF/ESI', 'e-way', 'LC/BOE', 'BG expiry', 'loan EMI'] as const;
export type AccStripKey = (typeof ACC_STRIP)[number];

/** Which strip chip a due-date item belongs to (from its kind + title), or null (shown under "Other"). */
export function accStripKey(i: { kind: string; title: string }): AccStripKey | null {
  const t = `${i.kind} ${i.title}`;
  if (/\bGST|GSTR/i.test(t)) return 'GST';
  if (/\bTDS|TCS/i.test(t)) return 'TDS';
  if (/\bPF\b|\bESI|provident|EPF/i.test(t)) return 'PF/ESI';
  if (/e-?way/i.test(t)) return 'e-way';
  if (/\bBG\b|bank guarantee/i.test(t)) return 'BG expiry';
  if (/\bLC\b|BOE|letter of credit|bill of exchange/i.test(t)) return 'LC/BOE';
  if (/loan|EMI/i.test(t) || i.kind === 'LOAN') return 'loan EMI';
  return null;
}

export const ACC_TABS: { label: string; href: string }[] = [
  { label: 'To bill', href: '/billing' },
  { label: 'Receivables (ageing)', href: '/finance/receivables' },
  { label: 'Payables (3-way match)', href: '/finance/payables' },
  { label: 'Weekly payment plan → Puja approval', href: '/accounts/payments' },
  { label: 'Tally reconciliation', href: '/finance/reconciliation' },
  { label: 'Statutory', href: '/accounts/statutory' },
  { label: 'Banking (no account numbers)', href: '/accounts/banking' },
];

// ------------------------------------------------------------------ ADM-00 admin index

/** The template's 24 admin links, in its order, with the route each opens (all built). */
export const ADMIN_TEMPLATE_LINKS: { label: string; href: string }[] = [
  { label: 'Company profile', href: '/admin/company' },
  { label: 'Employees', href: '/admin/people' },
  { label: 'Users & roles', href: '/admin/users' },
  { label: 'Approval powers', href: '/admin/approval-matrix' },
  { label: 'Customers & credit limits', href: '/admin/customers' },
  { label: 'Vendors (approval)', href: '/admin/vendor-approval' },
  { label: 'Group companies', href: '/accounts/group' },
  { label: 'Items/BOM', href: '/planning/part-codes' },
  { label: 'Drawings library', href: '/admin/drawings' },
  { label: 'Sections', href: '/admin/sections' },
  { label: 'Machines & capacity', href: '/admin/machines' },
  { label: 'Stores', href: '/stores' },
  { label: 'Lab instruments', href: '/production/instruments' },
  { label: 'Costing', href: '/admin/costing' },
  { label: 'Freight', href: '/admin/freight-review' },
  { label: 'Budget', href: '/accounts/budget' },
  { label: 'Licences & compliance calendar', href: '/accounts/statutory' },
  { label: 'Insurance', href: '/accounts/statutory#insurance' },
  { label: 'Asset register', href: '/admin/assets' },
  { label: 'Digital assets & access', href: '/admin/digital-assets' },
  { label: 'Integrations (API keys)', href: '/admin/integrations' },
  { label: 'Brand template', href: '/growth/settings' },
  { label: 'Quick-question master', href: '/admin/assistant?tab=faq' },
  { label: 'Usage report', href: '/admin/usage' },
];

// ------------------------------------------------------------------ ADM-01 usage report

/** Template columns of the usage report. */
export const USAGE_COLUMNS = ['User', 'Logins', 'Active vs idle', 'Actions', 'Pages', 'Tasks', 'Response time', 'Last seen', 'Device', 'AI questions', 'AI cost'] as const;

/** AI cost for the usage report: "$0.42" (USD, the API bills in USD); 0 / null = "–". */
export function fmtUsd(v: number | null | undefined): string {
  if (!v) return '–';
  return `$${v.toFixed(v < 1 ? 3 : 2)}`;
}

// ------------------------------------------------------------------ MGT-01 management strip

export const MGT_STRIP = ['Sales MTD/YTD', 'Contribution', 'EBITDA', 'Net profit', 'Cash', 'Order book MT/Rs/months'] as const;
export const MGT_SECTIONS = [
  'Working capital days (6-month trend)',
  'Profitability by order/client/product/state',
  'Operations KPIs',
  'Risk: LD, overdue 60/90, NCRs, expiries',
  'Growth',
  'People/usage',
  'Budget vs actual',
  '13-week cash flow',
  'Leakage flags',
] as const;
