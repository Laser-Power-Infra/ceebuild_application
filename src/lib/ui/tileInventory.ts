/**
 * Inventory of every tile / count on the app's pages (Puja 06-12-2026 tile rule). Pure data, kept by hand: when a tile
 * is added or converted, update its line here. Admin → "Tiles without a list" (/admin/tiles) shows every line whose
 * drill is not `list` / `filter`.
 *
 * drill:
 *  - list   : opens exactly the records behind the number (shared DrillHead: tile + figure + filter, Back, why 0).
 *  - filter : filters / scrolls to the list on the same page (the totals of that list are the tile).
 *  - page   : opens a related page, but not yet a list whose total equals the tile.
 *  - none   : no drill-down yet.
 */

export type TileDrill = 'list' | 'filter' | 'page' | 'none';

export interface TileEntry {
  /** Page path the tile is on (":id" = a record page). */
  page: string;
  /** Page name as in the menu. */
  pageName: string;
  tile: string;
  /** Where the tile goes; null = nowhere. */
  href: string | null;
  drill: TileDrill;
  /** Source file of the tile (for the developer). */
  file: string;
  note?: string;
}

const T = (page: string, pageName: string, file: string, rows: [string, string | null, TileDrill, string?][]): TileEntry[] =>
  rows.map(([tile, href, drill, note]) => ({ page, pageName, file, tile, href, drill, note }));

export const TILE_INVENTORY: TileEntry[] = [
  ...T('/home', 'Home', 'src/app/(ops)/home/page.tsx', [
    ['Order book', '/drill/orderbook', 'list'],
    ['Dispatched this month', '/drill/dispatched-month', 'list'],
    ['Steel stock', '/drill/steel-stock', 'list'],
    ['Production', '/drill/production-today', 'list'],
    ['Collected (month)', '/drill/collected-month', 'list'],
    ['Receivable', '/drill/receivable', 'list'],
    ['Payables due this week', '/drill/payables-week', 'list'],
    ['Gaps to fix', '/home/gaps', 'list'],
    ['Approvals waiting', '/drill/approve', 'list'],
    ['VA vs floor – open orders', '/money/va-floor', 'page', 'VA page lists the orders, but without the shared list heading / total check'],
    ['Data-health chips (Tally, gate sheet, mail, stock count)', '/accounts/tally …', 'page', 'status chips, not counts'],
  ]),
  ...T('/overview', 'Control Tower', 'src/modules/overview/ui/OverviewPage.tsx', [
    ['Open orders', '#ct-orders', 'filter', 'clears the filters of the table below = the open orders'],
    ['Balance MT in pipeline', '#ct-orders', 'filter', 'table line repeats ordered / dispatched / balance MT'],
    ['MT dispatched this month', '/drill/dispatched-month', 'list'],
    ['Billed (Rs)', '/drill/billed', 'list'],
    ['Collected (Rs)', '/drill/collected', 'list'],
    ['Outstanding (Rs)', '/drill/receivable?by=order', 'list'],
    ['Overdue (Rs)', '/drill/overdue?by=order', 'list'],
    ['Red flags', null, 'filter', 'filters the table to orders with flags'],
    ['Production entries to map', '/production/daily/map', 'page'],
    ['Drawings awaiting client approval > 7 d', '/drill/drawings-awaiting', 'list'],
    ['Orders by stage (one tile per stage)', null, 'filter', 'filters the table to the stage; check line "Stages total = Open orders"'],
  ]),
  ...T('/overview', 'Control Tower – PO profit (Admin)', 'src/modules/overview/ui/PoProfitPanel.tsx', [
    ['Open POs', null, 'none'],
    ['PO value (Rs)', null, 'none'],
    ['Cost to date (Rs)', null, 'none'],
    ['Projected net (Rs)', null, 'none'],
    ['Loss / below margin', null, 'filter'],
  ]),
  ...T('/review', 'Management review', 'src/app/(ops)/review/page.tsx', [
    ['Sales MTD / YTD', null, 'none'],
    ['Contribution', null, 'none'],
    ['EBITDA', null, 'none'],
    ['Net profit', null, 'none'],
    ['Cash', null, 'none'],
    ['Order book (MT / Rs / months)', null, 'none', 'MIS order book; not the same basis as Home "Order book"'],
  ]),
  ...T('/management', 'Management (MIS strip)', 'src/app/(ops)/management/page.tsx', [
    ['Sales MTD/YTD', '/finance/tally?table=tl_sales', 'page'],
    ['Contribution', null, 'none'],
    ['EBITDA', null, 'none'],
    ['Net profit', null, 'none'],
    ['Cash', '/accounts/banking', 'page'],
    ['Order book MT/Rs/months', null, 'none'],
  ]),
  ...T('/accounts', 'Accounts dashboard', 'src/app/(ops)/accounts/page.tsx', [
    ['Due dates chips (per kind)', '/accounts?strip=…', 'filter'],
    ['To bill (dispatched, no invoice)', '/drill/to-bill', 'list'],
    ['Receivables', '/drill/receivable', 'list'],
    ['Payables', '/drill/payables', 'list'],
    ['Bank position', '/accounts/banking', 'page'],
    ['Cash – red weeks (13)', '/accounts/cashflow', 'page'],
    ['BG / LC / BOE alerts', '/accounts/banking#instruments', 'page'],
    ['Licences / insurance expired', '/accounts/statutory', 'page'],
    ['Payment plan (this week)', '/accounts/payments', 'page', 'status, not a count'],
  ]),
  ...T('/money', 'Money', 'src/app/(ops)/money/page.tsx', [
    ['Billed (FY)', '/finance', 'page'],
    ['Collected (month)', '/drill/collected-month', 'list'],
    ['Receivable', '/drill/receivable', 'list'],
    ['Overdue', '/drill/overdue', 'list'],
  ]),
  ...T('/purchase/home', 'Purchase home', 'src/app/(ops)/purchase/home/page.tsx', [
    ['Indents to place', '/purchase/section?v=lines&s=toorder', 'list', 'own list page with Back (same count)'],
    ['Open POs', '/purchase/section?v=pending', 'list', 'own list page with Back (same count)'],
  ]),
  ...T('/factory/summary', 'Factory summary', 'src/modules/satya/ui/SummaryPage.tsx', [['Stock tile tree (total → group → party → order)', null, 'filter', 'filters the stock list below']]),
  ...T('/factory/stores', 'Stock other than RM', 'src/app/(ops)/factory/stores/page.tsx', [['Store tiles', null, 'filter']]),
  ...T('/factory/scrap', 'Scrap', 'src/app/(ops)/factory/scrap/page.tsx', [['Scrap tiles', null, 'none']]),
  ...T('/factory/entry', 'Hourly entry', 'src/modules/factory/ui/HourlyEntryPage.tsx', [['Hourly tiles', null, 'filter']]),
  ...T('/factory/qc', 'QC (Satya)', 'src/modules/satya/ui/QcPage.tsx', [['QC tiles', null, 'filter']]),
  ...T('/factory/production', 'Production stages', 'src/modules/satya/ui/ProductionStagesPage.tsx', [['Stage tiles', null, 'filter']]),
  ...T('/quality', 'Quality', 'src/app/(ops)/quality/page.tsx', [
    ['Checks due today', '/factory/qc', 'page'],
    ['Checks done', '/factory/qc', 'page'],
    ['NCRs open', '/production/ncr', 'page'],
    ['TO BE ARRANGED', '/factory/qc', 'page'],
    ['Waiting release 4.1', '/factory/qc', 'page'],
    ['Ready to offer', '/factory/qc', 'page'],
  ]),
  ...T('/assets', 'Assets & maintenance', 'src/app/(ops)/assets/page.tsx', [
    ['Machines', '#assets', 'filter'],
    ['Down', '#breakdowns', 'filter'],
    ['Instruments overdue', '#calib', 'filter'],
    ['Open breakdown tickets', '#breakdowns', 'filter'],
  ]),
  ...T('/stores/traceability', 'Stock grades', 'src/app/(ops)/stores/traceability/page.tsx', [
    ['Grade tiles (per grade)', null, 'none'],
    ['Physical verification pending', null, 'none'],
  ]),
  ...T('/enquiry', 'Sales – enquiries', 'src/app/(ops)/enquiry/page.tsx', [
    ['Open enquiries', '/costing/enquiries', 'page'],
    ['BOM required', '/costing/enquiries', 'page'],
    ['Approved, not sent', '/costing/enquiries', 'page'],
    ['Offers out (waiting)', '/growth', 'page'],
    ['Converted (all)', '/growth', 'page'],
  ]),
  ...T('/growth', 'Growth', 'src/app/(ops)/growth/page.tsx', [['Growth tiles (13)', '/growth/…', 'page', 'each opens its own page, not a list with the tile total']]),
  ...T('/approvals', 'Approval queue', 'src/modules/controls/ui/ApprovalQueuePage.tsx', [['Queue tiles', null, 'filter']]),
  ...T('/home/pending-inputs', 'Pending inputs', 'src/modules/controls/ui/PendingInputsPage.tsx', [['Pending-input tiles', null, 'filter']]),
  ...T('/accounts/bill-match', 'Galv / job-work bills', 'src/app/(ops)/accounts/bill-match/page.tsx', [
    ['Matched', null, 'filter'],
    ['Difference – debit note', null, 'filter'],
    ['No receipt', null, 'filter'],
    ['Open (no action yet)', null, 'none'],
    ['Rate increased (party + process)', null, 'filter'],
    ['Legacy receipts – linked / to fix', null, 'none'],
  ]),
  ...T('/accounts/jw-orders', 'Job-work bills → orders', 'src/app/(ops)/accounts/jw-orders/page.tsx', [
    ['Bills', null, 'none'],
    ['Linked / Auto-linked / Pending fix / No order', null, 'filter'],
  ]),
  ...T('/accounts/sales-map', 'Tally sales ↔ orders', 'src/app/(ops)/accounts/sales-map/page.tsx', [['Mapped / Auto-linked / Pending fix / No order / Orders pending but billed', null, 'filter']]),
  ...T('/accounts/party-map', 'Party map', 'src/app/(ops)/accounts/party-map/page.tsx', [['Map status tiles', null, 'filter']]),
  ...T('/accounts/lc-bg', 'LC / BG', 'src/app/(ops)/accounts/lc-bg/page.tsx', [
    ['Active LCs', null, 'none'],
    ['LC orders – dispatch blocked', null, 'filter'],
    ['LC bills open', null, 'none'],
    ['BG requests in progress', null, 'none'],
    ['BG actions due', null, 'none'],
    ['No bank response', null, 'none'],
  ]),
  ...T('/accounts/mapping', 'Order cost mapping', 'src/app/(ops)/accounts/mapping/page.tsx', [
    ['Open orders', null, 'none'],
    ['Opening cost (app)', null, 'none'],
    ['Orders frozen', null, 'none'],
    ['Cost centres not created in Tally', null, 'none'],
    ['Vouchers not tagged', null, 'none'],
  ]),
  ...T('/accounts/receivables', 'Receivables – short payments', 'src/app/(ops)/accounts/receivables/page.tsx', [
    ['Bills with short payment', null, 'none'],
    ['Not explained', null, 'none'],
    ['Reason tiles', null, 'none'],
  ]),
  ...T('/accounts/statutory-checks', 'GST / TDS checks', 'src/app/(ops)/accounts/statutory-checks/page.tsx', [
    ['Exceptions per check (sales, 2B, GST-TDS, TDS, ITC-04)', '#…', 'filter'],
    ['Contractor bills blocked', null, 'none'],
  ]),
  ...T('/finance', 'Finance overview', 'src/modules/finance/ui/FinanceOverviewPage.tsx', [
    ['PO value (open + closed)', null, 'none'],
    ['Billed (Tally T01)', null, 'none'],
    ['Collected (Tally T09)', null, 'none'],
    ['Earned profit', null, 'none'],
    ['VA % achieved', null, 'none'],
  ]),
  ...T('/finance/receivables', 'Receivables / payables (Tally)', 'src/modules/finance/ui/OutstandingPages.tsx', [
    ['Total', null, 'filter', 'totals of the bill list below'],
    ['Overdue', null, 'none'],
    ['Age buckets', null, 'none'],
  ]),
  ...T('/orders', 'Orders', 'src/modules/orders/ui/OrdersPage.tsx', [['Orders / Quoted MT / BOM MT / Dispatched MT / Billed / Outstanding', null, 'filter', 'totals of the table below']]),
  ...T('/orders/:id', 'Order production entries', 'src/modules/production/ui/EntriesTable.tsx', [['Entries / Pieces / MT cut', null, 'filter', 'totals of the table below']]),
  ...T('/planning/indent', 'RM indents / receipts (all orders)', 'src/modules/rm/ui/CrossOrderPages.tsx', [
    ['Indents / Drafts / Issued MT / All open MT / Lots / Bars / Usable wt / Bars rejected', null, 'filter', 'totals of the table below'],
    ['Short lots', null, 'filter'],
  ]),
  ...T('/orders/:id', 'Order registers (billing tab)', 'src/modules/registers/ui/RegisterTable.tsx', [['Entries / register totals', null, 'filter', 'totals of the table below']]),
  ...T('/admin/vendors', 'Vendors', 'src/modules/vendor/ui/VendorsPage.tsx', [['Vendors / per type / On hold', null, 'none']]),
  ...T('/admin/sections', 'Sections', 'src/modules/sections/ui/SectionsPage.tsx', [['Sections', null, 'filter']]),
  ...T('/admin/machines', 'Machines', 'src/modules/production/ui/MachinesPage.tsx', [['Machines / Active / Rates to confirm', null, 'none']]),
  ...T('/admin/assets', 'Assets register', 'src/modules/admin/ui/AssetPages.tsx', [['Assets / Verification due / Repair or replace / Disposal pending / Machines not tagged', null, 'none']]),
  ...T('/admin/usage', 'Usage', 'src/modules/admin/ui/UsagePage.tsx', [['Active users / Logged in / Flagged / Actions / Working days', null, 'none']]),
  ...T('/admin/legacy', 'Legacy data – Power BI (S11)', 'src/modules/powerbi/ui/S11PowerBiPanel.tsx', [['Access / Tables / Rows / Last run / Last refresh', null, 'none']]),
  ...T('/admin/legacy', 'Legacy data', 'src/modules/legacy/ui/LegacyPage.tsx', [['Rows / items / parties / differences / past orders / dispatch lines / JW opening', null, 'none']]),
  ...T('/admin/legacy/dispatch-po', 'Legacy dispatch PO confirm', 'src/modules/legacy/ui/LegacyPoConfirmPage.tsx', [['Lines without PO / Confirmed / Still to confirm', null, 'none']]),
  // Record pages: figures of one record (order, vendor, challan …); the record's own tabs hold the detail.
  ...T('/orders/:id', 'Order page', 'src/modules/orders/ui/OrderPage.tsx', [
    ['Quoted MT / BOM MT / Dispatched MT', null, 'none'],
    ['Order tabs: delivery, LD, priority, QAP, inspection, status (OrderTabs)', null, 'none'],
    ['Order summary: billed / collected / retention / outstanding (OrderSummaryTab)', null, 'none'],
    ['BOM tab: pieces / weight / quoted / rows with issues', null, 'filter', 'issue tiles filter the BOM rows'],
    ['Drawing mapping: missing / mismatch / validated', null, 'filter'],
    ['Indent tab: bars / weight / yield', null, 'none'],
    ['Receipt tab: receipts / bars / short lots / pieces', null, 'none'],
    ['Production plan / progress / plan result', null, 'none'],
    ['Order profit (OrderProfitView)', null, 'none'],
    ['Legacy history (OrderLegacyHistory)', null, 'none'],
  ]),
  ...T('/admin/vendors/:id', 'Vendor page', 'src/modules/vendor/ui/VendorDetailPage.tsx', [['Score / receipts / discrepancy / rejected / delay / debit / response', null, 'none']]),
  ...T('/factory/galvanising/challans', 'Galvanising challan', 'src/app/(ops)/factory/galvanising/challans/page.tsx', [['Challan kg / weighbridge / zinc tiles', null, 'none']]),
  ...T('/finance/review/order', 'Order profit review', 'src/app/(ops)/finance/review/order/page.tsx', [['Sales / Cost / Profit / VA / Direct cost / Out / Gaps', null, 'none']]),
];

/** Tiles that do not open their list yet (drill = page / none), page by page. */
export function tilesWithoutList(list: TileEntry[] = TILE_INVENTORY): TileEntry[] {
  return list.filter((t) => t.drill === 'page' || t.drill === 'none');
}

/** Counts per drill kind (Admin page header). */
export function tileCounts(list: TileEntry[] = TILE_INVENTORY): Record<TileDrill, number> {
  const c: Record<TileDrill, number> = { list: 0, filter: 0, page: 0, none: 0 };
  for (const t of list) c[t.drill]++;
  return c;
}
