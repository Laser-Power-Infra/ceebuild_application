import type { LucideIcon } from 'lucide-react';
import {
  BookOpen,
  Clock,
  BarChart3,
  TrendingUp,
  Activity,
  Boxes,
  LayoutGrid,
  UserCog,
  FileCheck,
  Archive,
  Bot,
  Building,
  Calculator,
  ClipboardCheck,
  Cog,
  DraftingCompass,
  Library,
  Factory,
  FileSpreadsheet,
  FileText,
  Gauge,
  History,
  Home,
  IndianRupee,

  ListChecks,
  Layers,
  Package,
  PackageCheck,
  Ruler,
  Settings2,
  Smartphone,
  ClipboardList,
  Sliders,
  Truck,
  Wrench,
} from 'lucide-react';

/** Tabs of the quotation dashboard at `/` (switched in place, `?tab=`). */
export type QuotationTab = 'dockets' | 'terms' | 'logs' | 'master';

export type NavItem = {
  key: string;
  label: string;
  icon: LucideIcon;
  href: string;
  /** Set for quotation-dashboard tabs: they switch without a page load when already on `/`. */
  tab?: QuotationTab;
  /** Only these roles see the entry. Omit for everyone. */
  roles?: string[];
  /** Planned screen: shown greyed out with a "Soon" tag and not clickable. */
  soon?: boolean;
  /** Extra paths that should also mark this entry active. */
  match?: string[];
  /** Small sub-heading inside the section (e.g. "Finance" under Masters & Admin). */
  sub?: string;
};

export type NavGroup = {
  key: string;
  label: string;
  items: NavItem[];
};

/**
 * The app's whole navigation: six sections (Puja 01-12-2026, msg 9 §2 "simplify the app"):
 * Home, Enquiries & Offers, Orders, Factory (plan -> production cards -> entry), Quality, Masters & Admin.
 * Legacy, admin and finance pages sit under Masters & Admin with small sub-headings (`sub`).
 * To add a screen, add one entry to the right section; the sidebar, mobile drawer and collapsed rail
 * all pick it up. Which sections a role sees: navSectionsFor() in src/lib/auth/permissions.ts.
 */
export const NAV_GROUPS: NavGroup[] = [
  {
    key: 'home',
    label: 'Home',
    items: [
      { key: 'home', label: "Today's to-dos & flags", icon: Home, href: '/home' },
      { key: 'pending-orders', label: 'Pending Orders (as on date)', icon: ListChecks, href: '/home/pending-orders' },
      { key: 'approval-queue', label: 'Approval Queue', icon: FileCheck, href: '/approvals', match: ['/home/approvals'] },
      { key: 'pending-inputs', label: 'Pending Inputs', icon: ClipboardList, href: '/home/pending-inputs' },
      { key: 'overview', label: 'Control Tower', icon: Gauge, href: '/overview' },
      { key: 'management', label: 'Management & MIS', icon: BarChart3, href: '/management', roles: ['Admin'] },
    ],
  },
  {
    key: 'enquiries',
    label: 'Enquiries & Offers',
    items: [
      { key: 'growth', label: 'Growth', icon: TrendingUp, href: '/growth' },
      { key: 'enquiries', label: 'Enquiries', icon: History, href: '/costing/enquiries' },
      { key: 'dockets', label: 'Dockets & Offers', icon: Building, href: '/?tab=dockets', tab: 'dockets' },
      { key: 'terms', label: 'Terms & Conditions', icon: FileText, href: '/?tab=terms', tab: 'terms' },
    ],
  },
  {
    key: 'orders',
    label: 'Orders',
    items: [
      { key: 'orders', label: 'Orders', icon: Package, href: '/orders' },
      { key: 'order-setup', label: 'Order Set-up / Contract Review', icon: FileCheck, href: '/orders/setup' },
      { key: 'purchase', label: 'Purchase', icon: ListChecks, href: '/planning/purchase' },
      { key: 'purchase-section', label: 'Purchase section (enquiries, POs, pending)', icon: ListChecks, href: '/purchase/section' },
      { key: 'logistics', label: 'Logistics – vehicle indents', icon: Truck, href: '/logistics', match: ['/execution/logistics'] },
      { key: 'credit-control', label: 'Credit Control & LD', icon: IndianRupee, href: '/billing/credit' },
      { key: 'approvals', label: 'Documents for Approval', icon: FileCheck, href: '/planning/approvals' },
      { key: 'rm-indent', label: 'RM Indent', icon: Ruler, href: '/planning/indent' },
      { key: 'dormant-orders', label: 'Dormant Open Orders', icon: History, href: '/orders/dormant' },
      { key: 'execution', label: 'Inspection, DI & Dispatch', icon: Truck, href: '/execution' },
      { key: 'billing', label: 'Billing & Collection', icon: IndianRupee, href: '/billing' },
      // Accounts area (02-12-2026): the accountant's screens (Accounts role lands here); money roles only.
      { key: 'accounts', label: 'Accounts – due dates & dashboard', icon: Building, href: '/accounts', roles: ['Admin', 'User', 'Viewer', 'Accounts'], sub: 'Accounts' },
      { key: 'accounts-payments', label: 'Payables & payment plan', icon: IndianRupee, href: '/accounts/payments', roles: ['Admin', 'User', 'Viewer', 'Accounts'], sub: 'Accounts' },
      { key: 'accounts-banking', label: 'Banking (BG / LC / BOE, limits)', icon: Building, href: '/accounts/banking', roles: ['Admin', 'User', 'Viewer', 'Accounts'], sub: 'Accounts' },
      { key: 'accounts-lcbg', label: 'LC / BG documents for banker', icon: Building, href: '/accounts/lc-bg', roles: ['Admin', 'User', 'Viewer', 'Accounts'], sub: 'Accounts' },
      { key: 'accounts-cashflow', label: '13-week cash flow', icon: Gauge, href: '/accounts/cashflow', roles: ['Admin', 'User', 'Viewer', 'Accounts'], sub: 'Accounts' },
      { key: 'accounts-budget', label: 'Budget vs actual', icon: Calculator, href: '/accounts/budget', roles: ['Admin', 'User', 'Viewer', 'Accounts'], sub: 'Accounts' },
      { key: 'accounts-statutory', label: 'Statutory, licences & insurance', icon: ClipboardCheck, href: '/accounts/statutory', roles: ['Admin', 'User', 'Viewer', 'Accounts'], sub: 'Accounts' },
      { key: 'accounts-statchecks', label: 'GST / TDS checks, PF-ESI, ITC-04', icon: ClipboardCheck, href: '/accounts/statutory-checks', roles: ['Admin', 'User', 'Viewer', 'Accounts'], sub: 'Accounts' },
      { key: 'accounts-receivables', label: 'Receivables – short payments', icon: IndianRupee, href: '/accounts/receivables', roles: ['Admin', 'User', 'Viewer', 'Accounts'], sub: 'Accounts' },
      { key: 'accounts-billmatch', label: 'Galvaniser / job-work bills', icon: IndianRupee, href: '/accounts/bill-match', roles: ['Admin', 'User', 'Viewer', 'Accounts'], sub: 'Accounts' },
      { key: 'accounts-mapping', label: 'Order cost mapping (opening cost)', icon: Calculator, href: '/accounts/mapping', roles: ['Admin', 'User', 'Viewer', 'Accounts'], sub: 'Accounts' },
      { key: 'accounts-group', label: 'Inter-company (group)', icon: Building, href: '/accounts/group', roles: ['Admin', 'User', 'Viewer', 'Accounts'], sub: 'Accounts' },
      { key: 'accounts-settings', label: 'Accounts settings', icon: Settings2, href: '/accounts/settings', roles: ['Admin', 'User', 'Viewer', 'Accounts'], sub: 'Accounts' },
    ],
  },
  {
    key: 'factory',
    label: 'Factory',
    items: [
      // Satya's app (spec 7A, Puja 01-12-2026): Summary | Production | QC; Summary is the Production role's landing page.
      { key: 'satya-summary', label: 'Summary (stock & orders)', icon: Gauge, href: '/factory/summary', sub: "Satya's app" },
      { key: 'satya-stages', label: 'Production (stages)', icon: Factory, href: '/factory/production', sub: "Satya's app" },
      { key: 'satya-qc', label: 'QC (order-wise)', icon: ClipboardCheck, href: '/factory/qc', sub: "Satya's app" },
      { key: 'open-stock', label: 'Open stock – start now', icon: Layers, href: '/factory/from-stock', sub: "Satya's app" },
      { key: 'my-orders', label: 'My orders (in production)', icon: Package, href: '/orders', roles: ['Production'] },
      { key: 'master-plan', label: 'Master Production Plan', icon: Gauge, href: '/planning/master-plan', sub: 'Plan' },
      { key: 'production-plan', label: 'Machine Plan', icon: Cog, href: '/planning/production', sub: 'Plan' },
      { key: 'daily-plan', label: 'Daily Plan', icon: ClipboardList, href: '/production/plan', sub: 'Plan' },
      { key: 'part-validation', label: 'Part Validation', icon: ClipboardCheck, href: '/planning/validation', sub: 'Plan' },
      { key: 'approval-requests', label: 'Approval Requests (Admin)', icon: FileCheck, href: '/production/approval-requests', roles: ['Admin', 'User', 'Production'], sub: 'Plan' },
      { key: 'rm-receipt', label: 'RM Receipt (lengths) & Cutting Plan', icon: PackageCheck, href: '/planning/receipt', sub: 'Material' },
      { key: 'store-stock', label: 'Store Stock (offcuts)', icon: Layers, href: '/planning/store-stock', sub: 'Material' },
      { key: 'rm-inward', label: 'RM Inward (vendor → PO)', icon: PackageCheck, href: '/factory/rm-inward', sub: 'Material' },
      { key: 'stores', label: 'Stores (items, issue, fasteners, complaints)', icon: Archive, href: '/factory/stores', sub: 'Material' },
      { key: 'scrap', label: 'Scrap', icon: Archive, href: '/factory/scrap', sub: 'Material' },
      { key: 'stock-trace', label: 'Stock Traceability & Stock Take', icon: ListChecks, href: '/stores/traceability', sub: 'Material' },
      { key: 'part-drawings', label: 'Part & Approved Drawings', icon: DraftingCompass, href: '/production/drawings', sub: 'Production cards' },
      { key: 'drawing-validation', label: 'Drawing Validation (Satya)', icon: DraftingCompass, href: '/factory/drawing-validation', sub: 'Production cards' },
      { key: 'production-daily', label: 'Production Entry', icon: Smartphone, href: '/production/daily', sub: 'Entry' },
      { key: 'production-entries', label: 'Production Entry List & Excel', icon: ListChecks, href: '/production/daily/list', sub: 'Entry' },
      { key: 'production-map', label: 'Manual Entries – to be mapped', icon: ListChecks, href: '/production/daily/map', sub: 'Entry' },
      { key: 'production', label: 'Daily Production', icon: Factory, href: '/production', sub: 'Entry' },
      { key: 'outside-job', label: 'Outside Job Work (threading)', icon: Wrench, href: '/production/outside', sub: 'Entry' },
      { key: 'galv-lots', label: 'Galvanising Lots & Zinc', icon: Layers, href: '/factory/galvanising', sub: 'Entry' },
      { key: 'galv-challans', label: 'Galvanising Challans (zinc, weighbridge, receipt)', icon: Truck, href: '/factory/galvanising/challans', sub: 'Entry' },
      { key: 'rework', label: 'Rework (reassign, NCR, client return)', icon: Wrench, href: '/factory/rework', sub: 'Entry' },
      { key: 'packing-lists', label: 'Packing & Weight Lists', icon: PackageCheck, href: '/execution/packing', sub: 'Entry' },
      { key: 'machines', label: 'Machines', icon: Wrench, href: '/admin/machines', sub: 'Entry' },
      // Factory floor (spec 7B, 02-12-2026)
      { key: 'factory-hourly', label: 'Hourly Machine Entry', icon: Clock, href: '/factory/entry', sub: 'Floor' },
      { key: 'factory-capacity', label: 'Machine Capacity (section bands)', icon: Gauge, href: '/factory/capacity', sub: 'Floor' },
      { key: 'factory-dimension', label: 'Random Dimension Checks', icon: Ruler, href: '/factory/dimension-checks', sub: 'Floor' },
      { key: 'factory-maintenance', label: 'Maintenance (job card, breakdowns)', icon: Wrench, href: '/factory/maintenance', sub: 'Floor' },
      { key: 'factory-lab', label: 'Lab Basics Checklist', icon: ClipboardCheck, href: '/factory/lab', sub: 'Lab' },
      { key: 'factory-manual', label: 'Lot Test Manual (EN / বাং / हिं)', icon: BookOpen, href: '/factory/lot-test-manual', sub: 'Lab' },
      { key: 'factory-settings', label: 'Factory Settings', icon: Settings2, href: '/factory/settings', roles: ['Admin'], sub: 'Floor' },
    ],
  },
  {
    key: 'quality',
    label: 'Quality',
    items: [
      { key: 'quality-registers', label: 'Stage / Galv / Inspection registers', icon: ClipboardCheck, href: '/execution?view=quality' },
      { key: 'qa-instruments', label: 'Lab & Instruments – Calibration (F-09)', icon: Ruler, href: '/quality/lab' },
      { key: 'qa-ncr', label: 'NCR Register (F-10)', icon: Ruler, href: '/production/ncr' },
      { key: 'qa-checks', label: 'QA Check Lines (limits)', icon: Ruler, href: '/production/qa-checks' },
      { key: 'mill-tc', label: 'Mill TCs (RM inward)', icon: FileCheck, href: '/quality/tc' },
      { key: 'inspectors', label: 'Inspector register', icon: ClipboardCheck, href: '/quality/inspectors' },
    ],
  },
  {
    key: 'admin',
    label: 'Masters & Admin',
    items: [
      { key: 'admin-index', label: 'Admin panel – all masters & registers', icon: LayoutGrid, href: '/admin', sub: 'Admin' },
      { key: 'admin-users', label: 'Users, Roles & Access', icon: UserCog, href: '/admin/users', roles: ['Admin'], match: ['/admin/digital-assets', '/admin/integrations', '/admin/settings'], sub: 'Admin' },
      { key: 'admin-scheduler', label: 'Scheduler (app jobs)', icon: Activity, href: '/admin/scheduler', roles: ['Admin'], sub: 'Admin' },
      { key: 'admin-ai-guard', label: 'AI Spend Guard', icon: Gauge, href: '/admin/ai-guard', roles: ['Admin'], sub: 'Admin' },
      { key: 'admin-usage', label: 'Users Usage Report', icon: Activity, href: '/admin/usage', roles: ['Admin'], sub: 'Admin' },
      { key: 'admin-assets', label: 'Asset Register', icon: Boxes, href: '/admin/assets', roles: ['Admin', 'User', 'Viewer'], sub: 'Admin' },
      { key: 'admin-capex', label: 'Capex Proposals', icon: IndianRupee, href: '/admin/capex', roles: ['Admin'], sub: 'Admin' },
      { key: 'costing-master', label: 'Costing Master', icon: Calculator, href: '/admin/costing', sub: 'Masters' },
      { key: 'freight-review', label: 'Freight Master Review', icon: Truck, href: '/admin/freight-review', sub: 'Masters' },
      { key: 'drawings', label: 'Approved Drawings', icon: Library, href: '/admin/drawings', sub: 'Masters' },
      { key: 'item-master', label: 'Item / BOM Master', icon: Library, href: '/costing/items', sub: 'Masters' },
      { key: 'drawing-standards', label: 'Drawing Standards', icon: DraftingCompass, href: '/admin/drawing-standards', roles: ['Admin'], sub: 'Masters' },
      { key: 'sections', label: 'GTP Sections', icon: Layers, href: '/admin/sections', sub: 'Masters' },
      { key: 'testParams', label: 'Test parameters (chem / mech)', icon: Layers, href: '/admin/test-params', sub: 'Masters' },
      { key: 'actionPlans', label: 'Action plans (per order)', icon: Layers, href: '/action-plans', sub: 'Orders' },
      { key: 'clientReports', label: 'Client execution reports', icon: Layers, href: '/client-reports', sub: 'Orders' },
      { key: 'orderTrace', label: 'Order trace (BOM → dispatch, supplier invoices)', icon: Layers, href: '/execution/order-trace', sub: 'Orders' },
      { key: 'part-codes', label: 'Part Codes', icon: Layers, href: '/planning/part-codes', sub: 'Masters' },
      { key: 'vendors', label: 'Vendor Master', icon: Building, href: '/admin/vendors', sub: 'Masters' },
      { key: 'customers', label: 'Customer Master', icon: Building, href: '/admin/customers', sub: 'Masters' },
      { key: 'contractor-quality', label: 'Contractor Quality (scrap / rework)', icon: ClipboardCheck, href: '/admin/contractor-quality', sub: 'Masters' },
      { key: 'setup-items', label: 'Pending setup (M-list)', icon: ListChecks, href: '/admin/setup', sub: 'Masters' },
      { key: 'exec-settings', label: 'Execution Settings (LD, credit, logistics, plan)', icon: Sliders, href: '/admin/exec-settings', sub: 'Masters' },
      { key: 'plan-settings', label: 'Planning Settings', icon: Settings2, href: '/admin/planning', sub: 'Masters' },
      { key: 'master', label: 'Master Dropdowns', icon: Sliders, href: '/?tab=master', tab: 'master', roles: ['Admin'], sub: 'Masters' },
      { key: 'finance-profit', label: 'Profit (orders / projects / clients)', icon: Gauge, href: '/finance', roles: ['Admin', 'User', 'Viewer', 'Accounts'], match: ['/finance/orders'], sub: 'Finance' },
      { key: 'finance-review', label: 'Management review (EBITDA, stock, order profit)', icon: Gauge, href: '/finance/review', roles: ['Admin', 'User', 'Viewer', 'Accounts'], sub: 'Finance' },
      { key: 'finance-receivables', label: 'Receivables', icon: IndianRupee, href: '/finance/receivables', roles: ['Admin', 'User', 'Viewer', 'Accounts'], sub: 'Finance' },
      { key: 'finance-payables', label: 'Payables', icon: IndianRupee, href: '/finance/payables', roles: ['Admin', 'User', 'Viewer', 'Accounts'], sub: 'Finance' },
      { key: 'finance-recon', label: 'Reconciliation (Tally ↔ app)', icon: FileSpreadsheet, href: '/finance/reconciliation', roles: ['Admin', 'User', 'Viewer', 'Accounts'], sub: 'Finance' },
      { key: 'finance-tally', label: 'Tally Data', icon: FileSpreadsheet, href: '/finance/tally', roles: ['Admin', 'User', 'Viewer', 'Accounts'], sub: 'Finance' },
      { key: 'finance-tally-coverage', label: 'Tally data coverage', icon: FileSpreadsheet, href: '/finance/tally-coverage', roles: ['Admin', 'User', 'Viewer', 'Accounts'], sub: 'Finance' },
      { key: 'planning-register', label: 'Planning Register (migrated)', icon: FileSpreadsheet, href: '/planning/register', sub: 'Legacy & logs' },
      { key: 'legacy-files', label: 'Legacy Drawings & Job Cards', icon: FileText, href: '/planning/legacy-files', sub: 'Legacy & logs' },
      { key: 'legacy', label: 'Legacy Data (past sheets)', icon: Archive, href: '/admin/legacy', sub: 'Legacy & logs' },
      { key: 'legacy-dispatch-po', label: 'Legacy Dispatch – Confirm PO', icon: FileCheck, href: '/admin/legacy/dispatch-po', sub: 'Legacy & logs' },
      { key: 'logs', label: 'Audit Log', icon: History, href: '/?tab=logs', tab: 'logs', sub: 'Legacy & logs' },
      { key: 'approval-matrix', label: 'Approval Matrix (authority)', icon: FileCheck, href: '/admin/approval-matrix', sub: 'Controls' },
      { key: 'audit', label: 'Audit Trail & Protection', icon: History, href: '/admin/audit', sub: 'Controls' },
      { key: 'leakage', label: 'Leakage & Control Checks', icon: Gauge, href: '/admin/leakage', sub: 'Controls' },
      // Ask Ceebuild assistant (spec 7D, 02-12-2026): admin queue / FAQ / AI access / usage, Minmoy's backlog, release notes.
      { key: 'assistant-admin', label: 'Ask Ceebuild – queue, FAQ, AI', icon: Bot, href: '/admin/assistant', roles: ['Admin'], sub: 'Assistant' },
      { key: 'assistant-backlog', label: 'Development Backlog (feedback)', icon: ListChecks, href: '/admin/assistant?tab=backlog', roles: ['Admin'], sub: 'Assistant' },
      { key: 'whats-new', label: "What's new (release notes)", icon: FileText, href: '/assistant/whats-new', sub: 'Assistant' },
    ],
  },
];

/** Every href in the navigation (tests: every existing screen stays reachable). */
export const NAV_HREFS = NAV_GROUPS.flatMap((g) => g.items.map((i) => i.href));
