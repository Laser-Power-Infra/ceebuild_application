/**
 * Admin / master panel index (spec 7C / 7D, Puja 01-12 / 02-12-2026): the single page with a link to every
 * master and register. Static registry: `live: false` = the route is not built yet ("coming" badge, not
 * clickable). When another module adds its page, flip `live` to true (tests/adminPanel.test.ts checks every
 * live href has a page under src/app). `cap` = capability needed to see the link (src/lib/auth/permissions.ts);
 * `vault` = only the vault owner (Puja).
 */
import type { Capability } from '@/lib/auth/permissions';

export type AdminGroup = 'Company & people' | 'Masters' | 'Vendors & clients' | 'Money & approvals' | 'Assets & compliance' | 'Access & usage' | 'Logs & legacy';

export interface AdminEntry {
  key: string;
  label: string;
  group: AdminGroup;
  href: string;
  live: boolean;
  note?: string;
  cap?: Capability;
  vault?: boolean;
}

export const ADMIN_GROUPS: AdminGroup[] = ['Company & people', 'Masters', 'Vendors & clients', 'Money & approvals', 'Assets & compliance', 'Access & usage', 'Logs & legacy'];

export const ADMIN_REGISTRY: AdminEntry[] = [
  // company & people
  { key: 'company', label: 'Company profile', group: 'Company & people', href: '/admin/company', live: true, note: 'Legal name, GSTIN, PAN, Udyam, IEC, addresses' },
  { key: 'people', label: 'Employee / people master', group: 'Company & people', href: '/admin/people', live: true, cap: 'people.view', note: 'Staff, login link, same-day exit' },
  { key: 'group-companies', label: 'Group companies (Laser, GMD, UIC, Dailmer)', group: 'Company & people', href: '/accounts/group', live: true, note: 'GSTIN and pricing basis' },
  { key: 'brand-template', label: 'Brand template', group: 'Company & people', href: '/growth/settings', live: true, note: 'Logo, name, contact, tagline for posters' },
  // masters
  { key: 'costing-master', label: 'Costing Master', group: 'Masters', href: '/admin/costing', live: true, cap: 'costing.view' },
  { key: 'freight-review', label: 'Freight Master Review', group: 'Masters', href: '/admin/freight-review', live: true, cap: 'costing.view' },
  { key: 'drawings', label: 'Approved Drawings Library (with state)', group: 'Masters', href: '/admin/drawings', live: true },
  { key: 'drawing-standards', label: 'Drawing Standards', group: 'Masters', href: '/admin/drawing-standards', live: true },
  { key: 'sections', label: 'GTP Sections', group: 'Masters', href: '/admin/sections', live: true },
  { key: 'part-codes', label: 'Part Codes', group: 'Masters', href: '/planning/part-codes', live: true },
  { key: 'machines', label: 'Machine master (capacity)', group: 'Masters', href: '/admin/machines', live: true },
  { key: 'capacity', label: 'Capacity / machine plan', group: 'Masters', href: '/planning/production', live: true },
  { key: 'plan-settings', label: 'Planning Settings', group: 'Masters', href: '/admin/planning', live: true },
  { key: 'qa-checks', label: 'QA Check Lines (limits)', group: 'Masters', href: '/production/qa-checks', live: true },
  { key: 'stores', label: 'Stores (stock, keyway bin)', group: 'Masters', href: '/planning/store-stock', live: true },
  { key: 'master-dropdowns', label: 'Master Dropdowns', group: 'Masters', href: '/?tab=master', live: true },
  { key: 'admin-settings', label: 'Admin settings (auto logout, vault owner, thresholds)', group: 'Masters', href: '/admin/settings', live: true, cap: 'users.manage' },
  // vendors & clients
  { key: 'vendors', label: 'Vendor Master', group: 'Vendors & clients', href: '/admin/vendors', live: true, cap: 'vendors.view' },
  { key: 'vendor-approval', label: 'Vendor approval (statutory documents, no PO without approval)', group: 'Vendors & clients', href: '/admin/vendor-approval', live: true, cap: 'vendors.view' },
  { key: 'contractor-quality', label: 'Contractor quality', group: 'Vendors & clients', href: '/admin/contractor-quality', live: true, cap: 'vendors.view' },
  { key: 'customers', label: 'Clients (customer master)', group: 'Vendors & clients', href: '/admin/customers', live: true, cap: 'dockets.view' },
  { key: 'credit-limits', label: 'Client credit limits & rating', group: 'Vendors & clients', href: '/billing/credit', live: true },
  { key: 'vendor-registrations', label: 'Vendor registrations (utilities / EPCs)', group: 'Vendors & clients', href: '/growth/registrations', live: true },
  // money & approvals
  { key: 'approval-matrix', label: 'Approval powers (delegation of authority)', group: 'Money & approvals', href: '/admin/approval-matrix', live: true, note: 'Proposed, under review' },
  { key: 'budget', label: 'Budget & 13-week cash flow', group: 'Money & approvals', href: '/accounts/cashflow', live: true },
  { key: 'capex', label: 'Capex proposals & budget', group: 'Money & approvals', href: '/admin/capex', live: true, cap: 'capex.view' },
  { key: 'approval-requests', label: 'Approval requests', group: 'Money & approvals', href: '/production/approval-requests', live: true },
  // assets & compliance
  { key: 'assets', label: 'Asset register', group: 'Assets & compliance', href: '/admin/assets', live: true, cap: 'assets.view' },
  { key: 'lab-instruments', label: 'Lab instruments / calibration (F-09)', group: 'Assets & compliance', href: '/quality/lab', live: true },
  // One page holds both (Puja 05-12-2026: no duplicated entries in the Admin panel).
  { key: 'licences', label: 'Statutory licences, compliance calendar & insurance', group: 'Assets & compliance', href: '/accounts/statutory', live: true },
  { key: 'maintenance', label: 'Maintenance (PM / breakdowns)', group: 'Assets & compliance', href: '/factory/maintenance', live: true },
  // access & usage
  { key: 'users', label: 'Users, roles & admin-exempt list', group: 'Access & usage', href: '/admin/users', live: true, cap: 'users.manage' },
  { key: 'usage', label: 'Users usage report', group: 'Access & usage', href: '/admin/usage', live: true, cap: 'usage.view' },
  { key: 'digital-assets', label: 'Digital assets & access (vault)', group: 'Access & usage', href: '/admin/digital-assets', live: true, vault: true, note: 'Puja only' },
  { key: 'integrations', label: 'Integrations (API keys, monthly caps)', group: 'Access & usage', href: '/admin/integrations', live: true, cap: 'users.manage' },
  { key: 'scheduler', label: 'Scheduler (app jobs, replaces n8n schedules)', group: 'Access & usage', href: '/admin/scheduler', live: true, cap: 'users.manage' },
  { key: 'wa-followup', label: 'WhatsApp Follow-up (numbered messages to Puja, replies, types)', group: 'Access & usage', href: '/admin/whatsapp-followup', live: true, cap: 'users.manage' },
  { key: 'ai-guard', label: 'AI spend guard (budget, ledger, alerts)', group: 'Access & usage', href: '/admin/ai-guard', live: true, cap: 'users.manage' },
  { key: 'two-step', label: 'My 2-step login', group: 'Access & usage', href: '/account/two-step', live: true },
  // logs & legacy
  { key: 'audit-log', label: 'Audit Log', group: 'Logs & legacy', href: '/?tab=logs', live: true, cap: 'logs.view' },
  { key: 'legacy', label: 'Legacy Data (past sheets)', group: 'Logs & legacy', href: '/admin/legacy', live: true, cap: 'logs.view' },
];

/** Entries a role can see (vault entries only for the vault owner). */
/** Admin-template links (ADM-00) that have no registry entry yet, placed in their group – so every link shows once. */
export const TEMPLATE_GROUP: Record<string, AdminGroup> = {
  '/costing/items': 'Masters',
  '/stores': 'Masters',
  '/production/instruments': 'Assets & compliance',
  '/accounts/budget': 'Money & approvals',
  '/admin/assistant': 'Access & usage',
};

/** Registry entries + template links not already in it; one entry per page (same path = shown once, first wins). */
export function mergedIndex(entries: AdminEntry[], templateLinks: { label: string; href: string }[]): AdminEntry[] {
  const base = (h: string) => h.split(/[?#]/)[0];
  const seen = new Set<string>();
  const out: AdminEntry[] = [];
  for (const e of entries) {
    if (seen.has(base(e.href))) continue;
    seen.add(base(e.href));
    out.push(e);
  }
  for (const l of templateLinks) {
    const b = base(l.href);
    if (seen.has(b)) continue;
    seen.add(b);
    out.push({ key: `tpl-${b}`, label: l.label, group: TEMPLATE_GROUP[b] ?? 'Masters', href: l.href, live: true });
  }
  return out;
}

export function visibleEntries(can: (cap: Capability) => boolean, isVaultOwner: boolean): AdminEntry[] {
  return ADMIN_REGISTRY.filter((e) => (e.vault ? isVaultOwner : !e.cap || can(e.cap)));
}
