/**
 * Work flow of the Ceebuild system and where each step lives in the app (Puja 06-12-2026: "a page explaining the
 * complete work flow … and how the same is mapped on the app"). Page: /workflow.
 * Client-safe: no server imports. Rules are short forms of CLAUDE.md; links are taken only from hubNav (SUB_NAV /
 * PAGE_TABS) and hub (SCREENS) – tests/workflowPage.test.ts checks every href.
 */
import type { HubRole } from '@/lib/ui/hub';

export interface FlowLink { label: string; href: string }
export interface FlowWho { role: HubRole; person?: string }
export interface FlowStage {
  id: string;
  title: string;
  who: FlowWho[];
  /** Plain short English, 2–3 lines. */
  what: string;
  rules: string[];
  links: FlowLink[];
  /** Sub-steps shown as a small flow inside the box (production stages). */
  steps?: string[];
}
export interface SideInput {
  id: string;
  title: string;
  what: string;
  /** Stage ids this input feeds. */
  feeds: string[];
  links: FlowLink[];
}

export const STAGES: FlowStage[] = [
  {
    id: 'enquiry',
    title: 'Enquiry',
    who: [{ role: 'office' }],
    what: 'Enquiry mails are read by n8n and come in as enquiries. Office checks the party, items, finish, unit and quantity. Every enquiry gets an offer.',
    rules: [
      'Every enquiry gets an offer.',
      'Finish (black, painted, galvanised) is taken from the enquiry wording – never defaulted to galvanised.',
      'Finish not stated in the enquiry nor the records = assumed hot-dip galvanised, written in the item remark and printed on the offer (Puja 25-12-2026).',
    ],
    links: [
      { label: 'Enquiries', href: '/costing/enquiries' },
      { label: 'Sales pipeline', href: '/growth' },
    ],
  },
  {
    id: 'costing',
    title: 'Costing / offer',
    who: [{ role: 'office' }, { role: 'admin', person: 'Puja' }],
    what: 'Each line is costed from its BOM with the rates of the day from the masters (steel, zinc, galvanising, freight, bolts). The offer is checked against the enquiry, then sent.',
    rules: [
      'Unit of quote = unit of the enquiry (set / no. / kg / MT / m); missing conversion blocks the offer.',
      'VA 12 % default on total cost incl. zinc, minimum 8 %; VA % shown on every line.',
      'Rates, zinc %, freight, tolerances come from master tables with dates – never typed constants.',
      'BOM check C1–C12 runs automatically; offer auto-send is OFF by default; manual lines need Admin approval.',
    ],
    links: [
      { label: 'Costing & offers', href: '/?tab=dockets' },
      { label: 'Enquiry & offer', href: '/enquiry' },
      { label: 'Approvals', href: '/approvals' },
    ],
  },
  {
    id: 'po',
    title: 'PO intake',
    who: [{ role: 'office' }],
    what: 'PO mails are read by n8n and the PO copy is attached. Office books the order against its docket and checks the state, items and rates.',
    rules: [
      'State is mandatory on every PO, from the PO / delivery address.',
      'Client name from the master ("Laser Power & Infra Limited"), with (State – project ref.).',
      'Rejected / revised / repeated POs raise a "PO check" – an order is never deleted.',
    ],
    links: [
      { label: 'New order', href: '/orders/setup' },
      { label: 'Pending orders', href: '/home/pending-orders' },
    ],
  },
  {
    id: 'order',
    title: 'Order',
    who: [{ role: 'office' }, { role: 'management' }],
    what: 'The order page holds everything of one PO: documents, BOM, indents, production, dispatch and bills. The Home page forecasts when each order will finish.',
    rules: [
      'Forecast after the due date = red, within 3 days = amber; red ones become actions.',
      'Every change to business data is written to the change log.',
      'Mail threads of the order are listed with "awaiting our reply" / "awaiting their reply".',
    ],
    links: [
      { label: 'Orders', href: '/orders' },
      { label: 'Order trace', href: '/execution/order-trace' },
      { label: 'Today', href: '/home' },
    ],
  },
  {
    id: 'drawings',
    title: 'Drawings / BOM / approvals',
    who: [{ role: 'office' }, { role: 'production', person: 'Tanmay' }, { role: 'admin', person: 'Puja' }],
    what: 'Uploaded drawings and GTPs are read automatically and the BOM, part drawings and assembly drawings are made. The app checks them against the approved drawing; drawings and QAP go to the client for approval.',
    rules: [
      'The BOM stays a draft until the app has checked it against the approved drawing.',
      'BOM check C1–C12 on every BOM change: all pass = "Approved – auto", any fail = "Pending – Puja".',
      'No indent for a BOM line without its drawing mapping.',
      'Pending client approvals over 3 working days are flagged.',
    ],
    links: [
      { label: 'Drawing & QAP approvals', href: '/planning/approvals' },
      { label: 'Section release (part list, bar lengths, both drawings)', href: '/factory/production-plan?tab=bom' },
    ],
  },
  {
    id: 'indent',
    title: 'Indent / purchase',
    who: [{ role: 'purchase' }, { role: 'production', person: 'Tanmay' }],
    what: 'The BOM gives the RM indent by section and length. Lines are approved, then purchase places the order with the right supplier.',
    rules: [
      'Indent lengths rounded up to the nearest 10 mm; maximum bar 7 m (standard 6 m).',
      'Sections Aanchal has quoted go to Aanchal; others are local purchase through Avirup.',
      'A section below 2 MT on an indent is held until the total crosses 2 MT.',
      'Supplier copies never show our client names.',
    ],
    links: [
      { label: 'RM indent', href: '/planning/indent' },
      { label: 'RM purchase plan', href: '/planning/purchase' },
      { label: 'Purchase orders', href: '/purchase/section' },
      { label: 'Indent lines to approve', href: '/planning/indent/approve' },
    ],
  },
  {
    id: 'rm',
    title: 'RM receipt',
    who: [{ role: 'production', person: 'Tanmay' }, { role: 'purchase' }, { role: 'qc' }],
    what: 'Bars received are entered as lots (section, length, nos). The app maps them to the pieces needed and reserves them against the BOM. Mill TCs are attached.',
    rules: [
      'No negative tolerance on any size.',
      'Rejection is per size lot in total, never single bars.',
      'Scrap limit for accepting a re-planned short lot is 2 %.',
      'Bars not in a plan show "Not to be cut".',
    ],
    links: [
      { label: 'RM inward', href: '/factory/rm-inward' },
      { label: 'RM receipt & cutting plan', href: '/factory/production-plan?tab=rm' },
      { label: 'Material inwards pending', href: '/receive?home=purchase&tab=enter' },
      { label: 'Mill TCs (RM inward)', href: '/quality/tc' },
    ],
  },
  {
    id: 'production',
    title: 'Production stages',
    who: [{ role: 'production', person: 'Tanmay' }],
    what: 'Cards are released on the daily plan. Each mark follows its route from the drawing; a stage takes only the pieces done at the stage before. Threading is done outside.',
    steps: ['Cutting', 'Punching / drilling', 'Notching', 'Bending', 'Welding', 'Threading (outside, G.M. Dalui)', 'Marking / numbering'],
    rules: [
      'Entry needs only machine, section, cut length and pieces; nothing outside the cutting plan.',
      'Cutting to bending is planned by part code; from marking on, by mark and PO.',
      'Cut lengths are the exact BOM lengths; first piece per setup is inspected first.',
      'Square bar cut pieces are never scrap – they go to G.M. Dalui on a challan.',
    ],
    links: [
      { label: 'Release cards (daily plan)', href: '/factory/production-plan' },
      { label: 'Stage entry (cutting, holing, bending …)', href: '/receive?home=production' },
      { label: 'Stage entry (entries per section)', href: '/receive?home=production' },
      { label: 'Fabrication job work', href: '/production/outside' },
    ],
  },
  {
    id: 'galv',
    title: 'Galvanising',
    who: [{ role: 'production', person: 'Tanmay' }, { role: 'qc' }],
    what: 'Marks for galvanised finish go out on an OUT challan (a lot) and come back on IN challans. The app tracks black kg sent, returned and zinc picked up.',
    rules: [
      'Galvanising applies only when the finish is galvanised.',
      'Hold point 4.1: the lot must be released before it goes out.',
      'Zinc % actual = (galv kg − black kg) / black kg on linked trips.',
    ],
    links: [
      { label: 'Galvanising job work', href: '/factory/galvanising' },
      { label: 'Galvanising', href: '/execution?reg=galv' },
    ],
  },
  {
    id: 'qc',
    title: 'QC / inspection',
    who: [{ role: 'qc' }, { role: 'office' }],
    what: 'QA readings are checked against the QAP check lines. When the order is ready, the inspection call goes to the client with the BOM; the report and signed copy are kept.',
    rules: [
      'Only two hold points: 4.1 (galvanising out) and 7.1 (dispatch).',
      'Inspection call needs 3 working days notice (Sundays off); less = red, Admin override only.',
      'Out-of-limit reading = automatic NCR; open NCRs and "To be arranged" flags block the call.',
    ],
    links: [
      { label: 'Inspection offer', href: '/inspection?view=offer' },
      { label: 'QAP', href: '/inspection?view=qap' },
      { label: 'NCR register (F-10)', href: '/production/ncr' },
      { label: 'Quality registers', href: '/execution?view=quality' },
    ],
  },
  {
    id: 'dispatch',
    title: 'Packing / dispatch',
    who: [{ role: 'office' }, { role: 'production', person: 'Tanmay' }],
    what: 'A mark-wise packing / weight list is made per lot, DI or dispatch. Vehicles are arranged and the dispatch is recorded against the order.',
    rules: [
      'Hold point 7.1: dispatch and invoice need the release + the purchaser\'s DCC on file (not for orders where no QAP is required: Bihar, KESCo, Assam).',
      'Lines on hold for client confirmation are not dispatched.',
      'A packing list made for an inspection call ticks its "Packing list" check.',
    ],
    links: [
      { label: 'Packing & weight lists', href: '/execution/packing' },
      { label: 'Vehicles', href: '/logistics' },
      { label: 'Dispatch', href: '/execution?reg=dispatch' },
    ],
  },
  {
    id: 'billing',
    title: 'Billing / Tally',
    who: [{ role: 'accounts' }],
    what: 'Invoices are made in Tally. Tally data is loaded into the app as-is and every sales voucher is linked to its order.',
    rules: [
      'Tally is read only – the app never writes to Tally; entries stay in Tally.',
      'A voucher with an order ref links only to that order; unclear ones go to the Fix list.',
      'A figure whose Tally report is not loaded shows "–", never an estimate.',
    ],
    links: [
      { label: 'Billing & collection (invoices)', href: '/billing' },
      { label: 'Tally entries & gaps', href: '/accounts/tally' },
      { label: 'Sales not mapped (Tally sales ↔ orders)', href: '/accounts/sales-map' },
    ],
  },
  {
    id: 'collections',
    title: 'Collections',
    who: [{ role: 'accounts' }, { role: 'management' }],
    what: 'Receivables and receipts come from Tally and are linked to the bills. Short payments, LC / BG and follow-ups are tracked; accounts get one daily mail.',
    rules: [
      'Tally receipts link to orders by rules (invoice ref, order ref, party + amount); one fit links itself, unclear ones go to Fix.',
      'Short payments and deductions are explained, never deleted.',
      'One combined accounts mail a day; auto-send is OFF by default.',
    ],
    links: [
      { label: 'Receivables (Tally)', href: '/finance/receivables' },
      { label: 'Tally receipts → orders (collections)', href: '/accounts/receipts-map' },
      { label: 'Collection', href: '/billing?reg=collection' },
      { label: 'Short payments & deductions', href: '/accounts/receivables' },
    ],
  },
];

export const SIDE_INPUTS: SideInput[] = [
  {
    id: 'n8n',
    title: 'Mail reader (n8n)',
    what: 'Reads enquiry, PO and order mails from the mail archive and posts them into the app.',
    feeds: ['enquiry', 'po'],
    links: [],
  },
  {
    id: 'masters',
    title: 'Masters',
    what: 'Costing Master, plan settings and rates with effective dates: steel, zinc, galvaniser, freight, VA, tolerances.',
    feeds: ['costing', 'indent'],
    links: [{ label: 'Users & masters', href: '/masters' }],
  },
  {
    id: 'tally',
    title: 'Tally data',
    what: 'Sales, purchases, job work, receivables and payables loaded as-is from Tally exports (read only).',
    feeds: ['billing', 'collections'],
    links: [{ label: 'Tally data (imports)', href: '/finance/tally' }],
  },
];

export const stageNo = (id: string): number => STAGES.findIndex((s) => s.id === id) + 1;
