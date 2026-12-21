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
    ['Exceptions to clear', '/home/exceptions', 'list', 'HO / Admin: list total = tile (management 11-12-2026)'],
    ['Mails to confirm', '/orders/mails-to-confirm', 'list', 'rule 232 (Puja 11-12-2026): mail threads not clearly one order – list total = tile; "–" until migration 20261219100000_order_mail_sync'],
    ['Approvals waiting', '/drill/approve', 'list'],
    ['RM due this week', '/purchase/rolling?f=week', 'filter', 'rolling plan rows still planned with arrival by Sunday (overdue included): figure = sections · MT of those rows (Puja 08-12-2026)'],
    ['VA vs floor – open orders', '/drill/va-floor', 'list', 'ratio: opens its parts – net (numerator) per counted order; basis line explains'],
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
    ['Open POs', '/drill/po-profit?v=count', 'list'],
    ['PO value (Rs)', '/drill/po-profit?v=poValue', 'list'],
    ['Cost to date (Rs)', '/drill/po-profit?v=costToDate', 'list'],
    ['Projected net (Rs)', '/drill/po-profit?v=net', 'list'],
    ['Loss / below margin', '/drill/po-profit?v=bad', 'list'],
  ]),
  ...T('/review', 'Management review', 'src/app/(ops)/review/page.tsx', [
    ['Sales MTD / YTD', '/drill/mis?f=sales-mtd', 'list', 'MTD vouchers (YTD list: f=sales-ytd)'],
    ['Contribution', '/drill/mis?f=contribution', 'list', 'parts: sales + / RM, freight, job work −'],
    ['EBITDA', '/drill/mis?f=ebitda', 'list', 'source not imported (Tally P&L excluded): opens with the not-loaded line'],
    ['Net profit', '/drill/mis?f=net', 'list', 'source not imported (Tally P&L excluded): opens with the not-loaded line'],
    ['Cash', '/drill/mis?f=cash', 'list', 'bank balances not imported: opens with the not-loaded line'],
    ['Order book (MT / Rs / months)', '/drill/mis?f=orderbook', 'list', 'MIS order book (pending orders, app + legacy); not the same basis as Home "Order book"'],
  ]),
  ...T('/management', 'Management (MIS strip)', 'src/app/(ops)/management/page.tsx', [
    ['Sales MTD/YTD', '/drill/mis?f=sales-mtd', 'list'],
    ['Contribution', '/drill/mis?f=contribution', 'list', 'parts'],
    ['EBITDA', '/drill/mis?f=ebitda', 'list', 'not-loaded line'],
    ['Net profit', '/drill/mis?f=net', 'list', 'not-loaded line'],
    ['Cash', '/drill/mis?f=cash', 'list', 'not-loaded line'],
    ['Order book MT/Rs/months', '/drill/mis?f=orderbook', 'list'],
  ]),
  ...T('/accounts', 'Accounts dashboard', 'src/app/(ops)/accounts/page.tsx', [
    ['Due dates chips (per kind)', '/accounts?strip=…', 'filter'],
    ['To bill (dispatched, no invoice)', '/drill/to-bill', 'list'],
    ['Receivables', '/drill/receivable', 'list'],
    ['Payables', '/drill/payables', 'list'],
    ['Bank position', '/drill/bank-position', 'list'],
    ['Cash – red weeks (13)', '/drill/cash-red-weeks', 'list'],
    ['BG / LC / BOE alerts', '/drill/instrument-alerts', 'list'],
    ['Licences / insurance expired', '/drill/licences-expired', 'list'],
    ['Payment plan (this week)', '/drill/payment-plan', 'list', 'status of one record: the list is that week’s plan (0 or 1 row)'],
  ]),
  ...T('/money', 'Money', 'src/app/(ops)/money/page.tsx', [
    ['Billed (FY)', '/drill/billed-fy', 'list'],
    ['Collected (month)', '/drill/collected-month', 'list'],
    ['Receivable', '/drill/receivable', 'list'],
    ['Overdue', '/drill/overdue', 'list'],
  ]),
  ...T('/purchase/home', 'Purchase home', 'src/app/(ops)/purchase/home/page.tsx', [
    ['Indents to place', '/purchase/section?v=lines&s=toorder', 'list', 'own list page with Back (same count)'],
    ['Open POs', '/purchase/section?v=pending', 'list', 'own list page with Back (same count)'],
    ['Inwards pending', '/purchase/home#inwards-pending', 'filter', 'table on the same page lists the same lines (Fix 19)'],
    // Puja 11-12-2026 (rule 240): Purchase screens track the client side by the indent no. only – rows by indent + section.
    ['Raw material on indents (MT)', '/purchase#pend-ind', 'list', 'purchase position card: section roll-up + indent × section rows (not indented = one row per section), totals row = tile (Puja 06-12-2026 / 11-12-2026)'],
    ['RM to order (MT)', '/purchase?pos=toorder#pend-ind-orders', 'list', 'indent × section rows with To order (the order × section figure split over its indents); heading shows the list total next to the tile figure'],
  ]),
  // Monthly purchase MIS (Puja 11-12-2026): Tally T05 basis + app receipts not yet booked (bill pending).
  ...T('/planning/purchase?x=mis', 'Monthly purchase MIS', 'src/modules/purchaseExtras/ui/PurchaseMis.tsx', [
    ['Booked in Tally', '#mis-supplier', 'filter', 'supplier table below (Total row = tile); a row opens its Tally voucher lines; "–" + Tally T05 not loaded when the month is not loaded'],
    ['Bill pending – not yet booked', '#mis-bill-pending', 'filter', 'bill-pending list (app receipts / cash buys with no Tally voucher) – list total = tile'],
    ['Total (booked + bill pending)', '#mis-category', 'filter', 'category table below, Total row = tile'],
    ['Lines without a qty', '#mis-category', 'filter', 'category rows open their lines (kg "–")'],
    ['POs placed / RM ordered / Bought-out ordered', '#mis-pos-list', 'filter', 'supplier rows open the PO lines (indent no. → RM indent register, rule 240)'],
    ['Received / On time / lot decisions', '#mis-grn-list', 'filter', 'supplier table + receipts list (receipt → its indent on the RM indent register, rule 240)'],
    ['POs pending / Overdue / Balance value', '/purchase/section?v=pending&asOf=<date>', 'list', 'same function (pendingAsOn) as Purchase orders › Pending as on date'],
    ['Emergency / Small cash / Bill pending', '#mis-cash', 'filter', 'cash buy list of the month'],
  ]),
  ...T('/factory/summary', 'Factory summary', 'src/modules/satya/ui/SummaryPage.tsx', [['Stock tile tree (total → group → party → order)', null, 'filter', 'filters the stock list below']]),
  ...T('/factory/production-plan', 'Production plan & machines', 'src/modules/production/ui/MachineTypeBoard.tsx', [['Machine type tiles (machines · production orders · pcs open · load next 5 days)', '/factory/production-plan?tab=orders&type=<type>#machine-types', 'filter', 'lists the open card lines of the type below the tiles']]),
  ...T('/factory/stores', 'Stock other than RM', 'src/app/(ops)/factory/stores/page.tsx', [['Store tiles', null, 'filter']]),
  ...T('/factory/scrap', 'Scrap', 'src/app/(ops)/factory/scrap/page.tsx', [
    ['Scrap ready (yard)', '/drill/scrap-yard', 'list', 'entries (+) less sales (−) = yard kg'],
    ['Booked', '/drill/scrap-booked', 'list'],
    ['Auto from entries', '/drill/scrap-auto', 'list'],
    ['Scrap % of input', '#scrap-totals', 'filter', 'ratio – opens its parts: totals by stage / section / order / machine / date with input kg'],
    ['Size missing', '#scrap-entries', 'filter', 'count of entries whose hole / notch size or thickness is not on the drawing – Size missing chip in the list'],
    ['Sold', '/drill/scrap-sold', 'list'],
    ["Voice note to Rakhi ma'am", '#scrap-voice', 'filter', 'status, not a count – opens the voice-note log'],
  ]),
  ...T('/factory/entry', 'Hourly entry', 'src/modules/factory/ui/HourlyEntryPage.tsx', [['Hourly tiles', null, 'filter']]),
  ...T('/factory/qc', 'QC (Satya)', 'src/modules/satya/ui/QcPage.tsx', [['Checks due / done / NCRs / TO BE ARRANGED / 4.1 / Ready for offer', '/drill/qc-*', 'list', 'same lists as /quality; ?order= narrows to the picked order']]),
  ...T('/factory/production', 'Production stages', 'src/modules/satya/ui/ProductionStagesPage.tsx', [['Stage tiles', null, 'filter']]),
  ...T('/quality', 'Quality', 'src/app/(ops)/quality/page.tsx', [
    ['Checks due today', '/drill/qc-due', 'list'],
    ['Checks done', '/drill/qc-done', 'list'],
    ['NCRs open', '/drill/qc-ncr', 'list'],
    ['TO BE ARRANGED', '/drill/qc-flags', 'list'],
    ['Waiting release 4.1', '/drill/qc-hold41', 'list'],
    ['Ready to offer', '/drill/qc-ready', 'list'],
  ]),
  ...T('/assets', 'Assets & maintenance', 'src/app/(ops)/assets/page.tsx', [
    ['Machines', '/drill/assets-machines', 'list'],
    ['Down', '/drill/assets-down', 'list'],
    ['Instruments overdue', '/drill/assets-inst', 'list'],
    ['Open breakdown tickets', '/drill/assets-tickets', 'list'],
  ]),
  ...T('/stores/traceability', 'Stock grades', 'src/app/(ops)/stores/traceability/page.tsx', [
    ['Grade tiles (per grade)', '?grade=A|B|C#grades-list', 'filter'],
    ['Physical verification pending', '?grade=PV#grades-list', 'filter'],
  ]),
  ...T('/enquiry', 'Sales – enquiries', 'src/app/(ops)/enquiry/page.tsx', [
    ['Open enquiries', '/drill/enq-open', 'list'],
    ['BOM required', '/drill/enq-bom', 'list'],
    ['Approved, not sent', '/drill/enq-tosend', 'list'],
    ['Offers out (waiting)', '/drill/enq-sent', 'list'],
    ['Converted (all)', '/drill/enq-won', 'list'],
  ]),
  ...T('/growth', 'Growth', 'src/app/(ops)/growth/page.tsx', [
    ['Vendor registrations', '/drill/growth-regs', 'list'],
    ['New prospects (AI)', '/drill/growth-prospects', 'list'],
    ['Quote follow-ups due', '/drill/growth-followups', 'list'],
    ['Dormant clients', '/drill/growth-dormant', 'list'],
    ['Performance certs', '/drill/growth-certs', 'list'],
    ['Campaigns', '/drill/growth-campaigns', 'list'],
    ['Posts awaiting approval', '/drill/growth-posts', 'list'],
    ['Lost enquiries by reason', '/drill/growth-lost', 'list'],
    ['Free capacity 30/60/90 days', '/home/pending-orders', 'page', 'computed capacity (MT/day × days − order book), not a sum of records'],
    ['Utilisation', '/planning/master-plan', 'page', 'a percentage, not a sum of records'],
    ['Pipeline prospects→enquiries→quoted→converted', '/costing/enquiries', 'page', 'a funnel of four counts in one tile'],
    ['Target vs actual', '/growth/settings', 'page', 'a percentage of the target'],
    ['Active states', '/costing/enquiries', 'page', 'state names, not records'],
  ]),
  ...T('/approvals', 'Approval queue', 'src/modules/controls/ui/ApprovalQueuePage.tsx', [['Queue tiles', '/approvals?view=…', 'filter', 'heading line repeats tile + count + ₹']]),
  ...T('/home/pending-inputs', 'Pending inputs', 'src/modules/controls/ui/PendingInputsPage.tsx', [['Pending-input tiles', '/home/pending-inputs?status=…', 'filter', 'heading line repeats tile + count']]),
  ...T('/accounts/bill-match', 'Galv / job-work bills', 'src/app/(ops)/accounts/bill-match/page.tsx', [
    ['Matched', '?status=MATCHED#bills', 'filter'],
    ['Difference – debit note', '?status=DIFFERENCE#bills', 'filter'],
    ['No receipt', '?status=NO_RECEIPT#bills', 'filter'],
    ['Open (no action yet)', '?open=1#bills', 'filter'],
    ['Rate increased (party + process)', '?show=rates', 'filter'],
    ['Above GI contract', '?above=1#bills', 'filter'],
    ['Legacy receipts – linked / to fix', '?legacy=fix#bills', 'filter', 'opens "to fix" (linked when none to fix)'],
  ]),
  ...T('/accounts/jw-orders', 'Job-work bills → orders', 'src/app/(ops)/accounts/jw-orders/page.tsx', [
    ['Bills', '?s=ALL#bills', 'filter'],
    ['Linked / Auto-linked / Pending fix / No order', '?s=…#bills', 'filter'],
  ]),
  ...T('/accounts/contractor-bills', 'Contractor bills → orders', 'src/app/(ops)/accounts/contractor-bills/page.tsx', [
    ['Fix / Auto-linked / Linked on Fix / Not in any BOM / No order / All lines', '?s=…#lines', 'filter'],
  ]),
  ...T('/accounts/dn-orders', 'Tally delivery notes → orders', 'src/app/(ops)/accounts/dn-orders/page.tsx', [
    ['Not in the app / kg differs from the app', '?s=NOT_IN_APP|KG_DIFF#notes', 'filter'],
    ['Linked / Auto-linked / Pending fix / No order', '?s=…#notes', 'filter'],
  ]),
  ...T('/accounts/sales-map', 'Tally sales ↔ orders', 'src/app/(ops)/accounts/sales-map/page.tsx', [['Mapped / Auto-linked / Pending fix / No order / Orders pending but billed', '?s=…#vouchers', 'filter']]),
  ...T('/accounts/party-map', 'Party map', 'src/app/(ops)/accounts/party-map/page.tsx', [['Map status tiles', '?status=…#names', 'filter']]),
  ...T('/accounts/lc-bg', 'LC / BG', 'src/app/(ops)/accounts/lc-bg/page.tsx', [
    ['Active LCs', '?tab=lcs&f=active#list', 'filter'],
    ['LC orders – dispatch blocked', '?tab=lcs&f=blocked#list', 'filter'],
    ['LC bills open', '?tab=bills&f=open#list', 'filter'],
    ['BG requests in progress', '?tab=bg&f=progress#list', 'filter'],
    ['BG actions due', '?tab=register&f=due#list', 'filter'],
    ['No bank response', '?tab=log&f=noresp#list', 'filter'],
  ]),
  ...T('/accounts/mapping', 'Order cost mapping', 'src/app/(ops)/accounts/mapping/page.tsx', [
    ['Open orders', '?oc=all#opening', 'filter'],
    ['Opening cost (app)', '?oc=cost#opening', 'filter'],
    ['Orders frozen', '?oc=frozen#opening', 'filter'],
    ['Cost centres not created in Tally', '?oc=cc#opening', 'filter'],
    ['Vouchers not tagged', '?state=NOT_TAGGED#tags', 'filter', 'list capped at 300 rows (heading says so)'],
  ]),
  ...T('/accounts/receivables', 'Receivables – short payments', 'src/app/(ops)/accounts/receivables/page.tsx', [
    ['Bills with short payment', '?f=all#split', 'filter'],
    ['Not explained', '?f=unexplained#split', 'filter'],
    ['Reason tiles', '?f=part:…#split', 'filter', 'heading checks the part total = tile'],
  ]),
  ...T('/accounts/statutory-checks', 'GST / TDS checks', 'src/app/(ops)/accounts/statutory-checks/page.tsx', [
    ['Exceptions per check (sales, 2B, GST-TDS, TDS, ITC-04)', '#…', 'filter'],
    ['Contractor bills blocked', '?cb=blocked#contractor', 'filter'],
  ]),
  ...T('/finance', 'Finance overview', 'src/modules/finance/ui/FinanceOverviewPage.tsx', [
    ['PO value (open + closed)', '/drill/fin-orders?v=poValue', 'list'],
    ['Billed (Tally T01)', '/drill/fin-orders?v=billed', 'list'],
    ['Collected (Tally T09)', '/drill/fin-orders?v=collected', 'list'],
    ['Earned profit', '/drill/fin-orders?v=profit', 'list'],
    ['VA % achieved', '/drill/fin-orders?v=va', 'list', 'ratio: opens its parts – earned profit per order, cost column = denominator'],
  ]),
  ...T('/finance/receivables', 'Receivables / payables (Tally)', 'src/modules/finance/ui/OutstandingPages.tsx', [
    ['Total', '/drill/outstanding?side=rec&f=total', 'list'],
    ['Overdue', '/drill/outstanding?side=rec&f=overdue', 'list'],
    ['Age buckets', '/drill/outstanding?side=rec&f=0-30 …', 'list', 'same tiles on Payables (side=pay)'],
  ]),
  ...T('/orders', 'Orders', 'src/modules/orders/ui/OrdersPage.tsx', [['Orders / Quoted MT / BOM MT / Dispatched MT / Billed / Outstanding', null, 'filter', 'totals of the table below']]),
  ...T('/orders/:id', 'Order production entries', 'src/modules/production/ui/EntriesTable.tsx', [['Entries / Pieces / MT cut', null, 'filter', 'totals of the table below']]),
  // Puja 11-12-2026 (rule 230): every indent line of every order; the tab chips switch the one table below.
  ...T('/planning/indent', 'RM indent – every line (all orders)', 'src/modules/rm/ui/IndentRegister.tsx', [
    ['All / To buy / Ordered / Received / Met from stock / Part from stock / Already cut / Hold', null, 'filter', 'tab counts = rows of the table below; required = from stock + already cut + to buy of the rows shown (rule 233)'],
  ]),
  ...T('/orders/:id', 'Order registers (billing tab)', 'src/modules/registers/ui/RegisterTable.tsx', [['Entries / register totals', null, 'filter', 'totals of the table below']]),
  ...T('/admin/vendors', 'Vendors', 'src/modules/vendor/ui/VendorsPage.tsx', [['Vendors / per type / On hold / Missing mobile / WhatsApp / GSTIN', '?type=…', 'filter', 'filters the vendor list (URL), heading tile + count']]),
  ...T('/admin/sections', 'Sections', 'src/modules/sections/ui/SectionsPage.tsx', [['Sections', null, 'filter']]),
  ...T('/admin/machines', 'Machines', 'src/modules/production/ui/MachinesPage.tsx', [['Machines / Active / Rates to confirm', '?show=…', 'filter', 'filters the machine table (URL), heading tile + count']]),
  ...T('/admin/assets', 'Assets register', 'src/modules/admin/ui/AssetPages.tsx', [['Assets / Verification due / Repair or replace / Disposal pending / Machines not tagged', '?show=…', 'filter']]),
  ...T('/admin/usage', 'Usage', 'src/modules/admin/ui/UsagePage.tsx', [
    ['Active users / Logged in / Flagged / Actions', '?show=…', 'filter'],
    ['Working days', null, 'none', 'calendar days of the period, not records'],
  ]),
  ...T('/admin/legacy', 'Legacy data – Power BI (S11)', 'src/modules/powerbi/ui/S11PowerBiPanel.tsx', [
    ['Tables / Rows in Power BI', '#pbi-tables', 'filter'],
    ['Access / Last run / Last refresh', null, 'none', 'status, not a count'],
  ]),
  ...T('/admin/legacy', 'Legacy data', 'src/modules/legacy/ui/LegacyPage.tsx', [
    ['Rows in files / Rows loaded / Items / Open differences / Past orders / JW opening', '?tab=…', 'filter', 'opens the tab that lists the rows (URL)'],
    ['Dispatch lines – PO to be updated', '/admin/legacy/dispatch-po', 'filter'],
    ['Parties / aliases', null, 'none', 'master counts; no party list on this page yet'],
  ]),
  // Rule 245 (Puja 11-12-2026): tiles of the selected inner tab (sheet table) of the snapshot shown.
  ...T('/sales/laser-purchases', 'Project purchase history (Laser)', 'src/app/(ops)/sales/laser-purchases/page.tsx', [
    ['Rows / POs / Items / Parties', '#lp-rows', 'filter', 'the whole tab below; heading = tile + rows, list = tile check (distinct POs / rows)'],
    ['Value columns (ORDER VALUE, BAL … VALUE, Investment in Pipeline – Rs Cr)', '?f=v:<column>#lp-rows', 'filter', 'rows with a value in that column; total line = tile (sum as exported, crore)'],
    ['Ceebuild orders', '?f=ceebuild#lp-rows', 'filter', 'rows of POs mapped to exactly one app order; distinct POs = tile; order value under it'],
    // Rule 63 (Puja 21-12-2026): sub-tabs ?view=gap / ?view=grn of the same page.
    ['Price gap: Market purchases – target items / one tile per target item', '?view=gap&who=market&cat=…#gap-rows', 'filter', 'market PO lines of the target items; list total (order value) = tile'],
    ['GRN check: Ceebuild POs in Power BI / one tile per result', '?view=grn&v=…#grn-rows', 'filter', 'Ceebuild orders with that GRN result; count = tile'],
  ]),
  ...T('/admin/legacy/dispatch-po', 'Legacy dispatch PO confirm', 'src/modules/legacy/ui/LegacyPoConfirmPage.tsx', [['Lines without PO / Confirmed / Still to confirm', '?show=…', 'filter']]),
  // Record pages: figures of one record (order, vendor, challan …); the record's own tabs hold the detail.
  ...T('/orders/:id', 'Order page', 'src/modules/orders/ui/OrderPage.tsx', [
    ['Quoted MT / BOM MT / Dispatched MT', '?tab=quotation|bom|dispatch', 'filter', 'opens the tab whose lines add up to the figure'],
    ['Order tabs: production cards / BOM MT / inspection calls (OrderTabs)', '?tab=production|bom|inspection', 'filter'],
    ['Order tabs: delivery status, dates, forecast delay, LD, rank, priority, QAP status (OrderTabs)', null, 'none', 'fields of the order (dates / status / LD formula), not sums of records'],
    ['Order summary: billed / collected / retention / outstanding (OrderSummaryTab)', '?tab=invoice|collection|security|billing', 'filter'],
    ['Order summary: billed vs contract %', null, 'none', 'a percentage'],
    ['BOM tab: pieces / weight / quoted / rows with issues', null, 'filter', 'issue tiles filter the BOM rows'],
    ['Drawing mapping: missing / mismatch / validated', null, 'filter'],
    ['Indent tab: bars / weight / yield', null, 'none', 'totals of the indent lines right below (no link / heading yet); yield and saving are ratios'],
    ['Receipt tab: receipts / bars / short lots / pieces', null, 'none', 'totals of the receipt lots right below (no link / heading yet)'],
    ['Production plan / progress / plan result', null, 'none', 'not converted yet'],
    ['Order profit (OrderProfitView)', null, 'none', 'money figures – left to the money / finance tile work'],
    ['Legacy history (OrderLegacyHistory)', null, 'none', 'not converted yet'],
  ]),
  ...T('/admin/vendors/:id', 'Vendor page', 'src/modules/vendor/ui/VendorDetailPage.tsx', [
    ['Receipts / With discrepancy / Lots rejected / Debit value', '/drill/vendor-*?vendor=<id>', 'list', 'Back returns to the vendor'],
    ['Score / Avg delay / Avg response', null, 'none', 'a score / averages, not sums of records'],
  ]),
  ...T('/factory/galvanising/challans', 'Galvanising challans', 'src/app/(ops)/factory/galvanising/challans/page.tsx', [
    ['Challan list: Out / In / Weighbridge not entered / Own vehicle', null, 'filter', 'shared table tiles: heading tile + kg + rows, why 0'],
    ['Challan: Black kg / Zinc required', '#challan-items / #zinc-lines', 'filter', 'OUT challan: black kg opens its items; IN galv kg has no item list on the page'],
    ['Challan: weighbridge / zinc lying / zinc sent / own vehicle / sample', null, 'none', 'fields of the one challan, not counts'],
  ]),
  ...T('/finance/review/order', 'Order profit review', 'src/app/(ops)/finance/review/order/page.tsx', [
    ['Sales / Cost / Direct cost', '&show=SALE|COST|DIRECT#ledger', 'filter'],
    ['Profit / VA %', '&show=ALL#ledger', 'filter', 'ratio / difference: opens all ledger lines (sales +, cost −)'],
    ['Gaps', '#gaps', 'filter'],
    ['Out (MT)', null, 'none', 'kg of the lots that went out (backward profit); the ledger has no per-lot rows yet'],
  ]),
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
