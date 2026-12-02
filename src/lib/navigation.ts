import type { LucideIcon } from 'lucide-react';
import {
  FileCheck,
  Archive,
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
};

export type NavGroup = {
  key: string;
  label: string;
  items: NavItem[];
};

/**
 * The app's whole navigation, in business-process order. To add a screen, add one entry to the
 * right group (or a new group); the sidebar, mobile drawer and collapsed rail all pick it up.
 */
export const NAV_GROUPS: NavGroup[] = [
  {
    key: 'overview',
    label: 'Overview',
    items: [
      { key: 'home', label: 'Home', icon: Home, href: '/home' },
      { key: 'pending-orders', label: 'Pending Orders (as on date)', icon: ListChecks, href: '/home/pending-orders' },
      { key: 'overview', label: 'Control Tower', icon: Gauge, href: '/overview' },
    ],
  },
  {
    key: 'quotation',
    label: 'Quotation',
    items: [
      { key: 'dockets', label: 'Dockets', icon: Building, href: '/?tab=dockets', tab: 'dockets' },
      { key: 'enquiries', label: 'Enquiries', icon: History, href: '/costing/enquiries' },
      { key: 'terms', label: 'Terms & Conditions', icon: FileText, href: '/?tab=terms', tab: 'terms' },
    ],
  },
  {
    key: 'planning',
    label: 'Orders & Planning',
    items: [
      { key: 'orders', label: 'Orders', icon: Package, href: '/orders' },
      { key: 'dormant-orders', label: 'Dormant Open Orders', icon: History, href: '/orders/dormant' },
      { key: 'part-validation', label: 'Part Validation', icon: ClipboardCheck, href: '/planning/validation' },
      { key: 'approvals', label: 'Approvals Pending', icon: FileCheck, href: '/planning/approvals' },
      { key: 'rm-indent', label: 'RM Indent', icon: Ruler, href: '/planning/indent' },
      { key: 'rm-receipt', label: 'RM Receipt (lengths) & Cutting Plan', icon: PackageCheck, href: '/planning/receipt' },
      { key: 'store-stock', label: 'Store Stock (offcuts)', icon: Layers, href: '/planning/store-stock' },
      { key: 'production-plan', label: 'Machine Plan', icon: Cog, href: '/planning/production' },
      { key: 'part-codes', label: 'Part Codes', icon: Layers, href: '/planning/part-codes' },
      { key: 'planning-register', label: 'Planning Register (migrated)', icon: FileSpreadsheet, href: '/planning/register' },
      { key: 'legacy-files', label: 'Legacy Drawings & Job Cards', icon: FileText, href: '/planning/legacy-files' },
    ],
  },
  {
    key: 'execution',
    label: 'Execution',
    items: [
      { key: 'daily-plan', label: 'Daily Plan', icon: ClipboardList, href: '/production/plan' },
      { key: 'production-daily', label: 'Production Entry', icon: Smartphone, href: '/production/daily' },
      { key: 'part-drawings', label: 'Part & Approved Drawings', icon: DraftingCompass, href: '/production/drawings' },
      { key: 'production', label: 'Daily Production', icon: Factory, href: '/production' },
      { key: 'outside-job', label: 'Outside Job Work (threading)', icon: Wrench, href: '/production/outside' },
      { key: 'execution', label: 'Inspection & Dispatch', icon: Truck, href: '/execution' },
      { key: 'galv-lots', label: 'Galvanising Lots & Zinc', icon: Layers, href: '/execution/galvanising' },
      { key: 'qa-instruments', label: 'Calibration Register (F-09)', icon: Ruler, href: '/production/instruments' },
    ],
  },
  {
    key: 'finance',
    label: 'Finance',
    items: [
      { key: 'finance-profit', label: 'Profit (orders / projects / clients)', icon: Gauge, href: '/finance', roles: ['Admin', 'User', 'Viewer'], match: ['/finance/orders'] },
      { key: 'finance-receivables', label: 'Receivables', icon: IndianRupee, href: '/finance/receivables', roles: ['Admin', 'User', 'Viewer'] },
      { key: 'finance-payables', label: 'Payables', icon: IndianRupee, href: '/finance/payables', roles: ['Admin', 'User', 'Viewer'] },
      { key: 'billing', label: 'Billing & Collection', icon: IndianRupee, href: '/billing' },
      { key: 'finance-tally', label: 'Tally Data', icon: FileSpreadsheet, href: '/finance/tally', roles: ['Admin', 'User', 'Viewer'] },
    ],
  },
  {
    key: 'admin',
    label: 'Administration',
    items: [
      { key: 'costing-master', label: 'Costing Master', icon: Calculator, href: '/admin/costing' },
      { key: 'drawings', label: 'Approved Drawings', icon: Library, href: '/admin/drawings' },
      { key: 'drawing-standards', label: 'Drawing Standards', icon: DraftingCompass, href: '/admin/drawing-standards', roles: ['Admin'] },
      { key: 'sections', label: 'GTP Sections', icon: Layers, href: '/admin/sections' },
      { key: 'machines', label: 'Machines', icon: Wrench, href: '/admin/machines' },
      { key: 'vendors', label: 'Vendor Master', icon: Building, href: '/admin/vendors' },
      { key: 'customers', label: 'Customer Master', icon: Building, href: '/admin/customers' },
      { key: 'contractor-quality', label: 'Contractor Quality (scrap / rework)', icon: ClipboardCheck, href: '/admin/contractor-quality' },
      { key: 'plan-settings', label: 'Planning Settings', icon: Settings2, href: '/admin/planning' },
      { key: 'legacy', label: 'Legacy Data (past sheets)', icon: Archive, href: '/admin/legacy' },
      { key: 'legacy-dispatch-po', label: 'Legacy Dispatch – Confirm PO', icon: FileCheck, href: '/admin/legacy/dispatch-po' },
      { key: 'master', label: 'Master Dropdowns', icon: Sliders, href: '/?tab=master', tab: 'master', roles: ['Admin'] },
      { key: 'logs', label: 'Audit Log', icon: History, href: '/?tab=logs', tab: 'logs' },
    ],
  },
];

