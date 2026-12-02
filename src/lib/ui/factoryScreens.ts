// Factory / quality template screens (Puja's UI templates rev 1, 02-12-2026): template route, the old routes that
// now redirect to it, title and the "Help" how-to shown on the page. tests/uiTemplate.test.ts checks the routes
// against docs/ui-templates/*_rev1.json and that every page / redirect file exists.

export interface ScreenDef {
  id: string;
  route: string;
  title: string;
  /** Earlier routes of the same module – kept working as redirects to `route`. */
  oldRoutes: string[];
  help: string[];
  notes?: string[];
}

export const FACTORY_SCREENS = {
  'SAT-01': {
    id: 'SAT-01',
    route: '/factory/summary',
    title: 'Summary',
    oldRoutes: ['/production/summary'],
    help: [
      'Total stock tile = all steel in kg / MT (and Rs lakh at the lot purchase rate for money roles).',
      'Click a group tile (Uncut free, Uncut assigned, Cut assigned, Ready, For modification, Cut not assigned) – party tiles open under it; click a party – its order tiles open (one order opens directly).',
      'The section list below follows the tiles; the breadcrumb shows the path and Back goes one level up.',
      'Use Divertible / Locked and the search box to narrow the list; Export Excel downloads what you see.',
      'Row end: Request reassign (goes to Puja for approval) and the part drawing of the mark.',
      'Order progress shows % and MT total / fabricated / galvanised / dispatched; every 20 MT ready and not offered raises an inspection notice to Arpan (logged in the order execution plan).',
    ],
  },
  'SAT-02': {
    id: 'SAT-02',
    route: '/factory/production',
    title: 'Production – plan a stage',
    oldRoutes: ['/production/stages'],
    help: [
      'Stage tiles show kg waiting and the number of open cards at each stage.',
      'Click a stage tile: the list shows ONLY what is ready for that stage (cutting: uncut assigned stock + From open stock first).',
      'Tick rows → Add to production card → choose the machine (capacity bar: amber above 85 %, red above 100 %) → In-house or Contractor + name → Create card. A card cannot be made without machine and operator.',
      'Record qty on a card moves the pieces to the next stage; a contractor card builds the running bill.',
      'Machines today: plan vs made kg, red below 70 %. Needs attention lists unvalidated drawings, open flags, reassign requests awaiting Puja and machines behind plan.',
    ],
  },
  'SAT-03': {
    id: 'SAT-03',
    route: '/factory/entry',
    title: 'Hourly production entry',
    oldRoutes: ['/factory/hourly'],
    help: [
      'One row per machine, one cell per hour. Tap the cell of the hour.',
      'Running: pick the card no. (open cards of that machine) and enter pcs done this hour. Idle: pick the idle reason (other needs text).',
      'No production at all this hour? Use "No ongoing production" and give the reason – every machine without an entry is marked idle.',
      'After the qty, the app shows how many sample pieces to check (IS 2500 Pt 1 level II, QAP overrides): enter the readings on Random dimension checks and put a marker dot on each sampled piece.',
      'WhatsApp reminder every hour with this link; no entry by +15 min goes to Satya, +60 min to Puja.',
    ],
  },
  'SAT-04': {
    id: 'SAT-04',
    route: '/factory/qc',
    title: 'QC',
    oldRoutes: ['/production/qc'],
    help: [
      'Tiles: checks due / done, NCRs open, TO BE ARRANGED flags, lots awaiting 4.1 release, ready for inspection offer.',
      'Pick an order to see its compliance view (flags lot-wise, hold points 4.1 / 7.1, fab-lot release, records) and its RM lots with TC route and grade.',
      'Raise NCR, Release 4.1 and Raise inspection call are on the order compliance view; an inspection call is blocked while any flag is open (QAP orders only after the client approved the QAP).',
      'Prints: Internal Test Report, Client Internal TC (IS-conforming only, flags never printed), F-13 inspection report – then Email PDF.',
    ],
  },
  'SAT-05': {
    id: 'SAT-05',
    route: '/factory/from-stock',
    title: 'Can start now from stock',
    oldRoutes: ['/production/open-stock'],
    help: [
      'Free bars, offcuts and unassigned cut pieces are matched to open orders\' uncovered BOM pieces: same section and grade, length ≥ cut + 3 mm per cut, best fit, common part codes first.',
      'The list is re-computed on every visit (after inward, new order, BOM revision, production entry).',
      'Approve allocation goes to Puja (whole order or line-wise); approved stock becomes Uncut assigned and the indent line shows From stock.',
      'Send to cutting plan opens the Production tab on Cutting with these pieces first.',
    ],
    notes: ['Until the stock take is done: Stock as per app – physical verification pending.'],
  },
  'SAT-06': {
    id: 'SAT-06',
    route: '/factory/rework',
    title: 'Rework / modification',
    oldRoutes: ['/production/rework'],
    help: [
      'Three lists: Reassign-modify, Internal NCR rework, Client return.',
      'Add an item with order, mark, reason, qty and kg; book its cost (labour, transport …) – the cost goes to the order.',
      'Move the status along (open → in progress → done); Puja approves where needed.',
    ],
  },
  'FAC-01': {
    id: 'FAC-01',
    route: '/factory/galvanising',
    title: 'Galvanising out / in',
    oldRoutes: ['/execution/galvanising'],
    help: [
      'Out: a lot (OUT challan) is made from items cleared at hold point 4.1 – orders, items, pcs, black weight (weighbridge slip), zinc issued (zinc norm by thickness), vehicle; the challan prints material + zinc together.',
      'In: select the lot, then section type → size → length or search by mark; enter pcs received (sent vs received shown) and the galvanised weight.',
      'Sampled DFT / adhesion / visual on the auto sample size; marker dot on sampled pieces. Received pieces are segregated by order automatically.',
      'Flags: piece short, weight outside the pick-up band, zinc vs norm above 0.5 %.',
    ],
  },
  'FAC-02': {
    id: 'FAC-02',
    route: '/factory/rm-inward',
    title: 'RM inward',
    oldRoutes: ['/stores/inward'],
    help: [
      'Pick the vendor, then the open PO, then enter section / length rows: pcs and the weighbridge weight.',
      'Upload the TC: the heat no. is read from it. Tick the incoming checklist (IS check boxes).',
      'No rejection at the factory – Puja decides. The vendor gets a WhatsApp of indented vs received lengths (no client names).',
      'TC flags stay internal; a corrected mill TC auto-approves if only clerical fields changed. Open-market purchase: option to arrange a NABL TC for the order.',
    ],
  },
  'FAC-03': {
    id: 'FAC-03',
    route: '/factory/stores',
    title: 'Stores and issue',
    oldRoutes: ['/stores'],
    help: [
      'Tiles: items below min stock, issued today, pending indents (reorder list).',
      'Items: Satya proposes the min stock, Puja approves.',
      'Issue: item, qty, machine, card and issued to.',
    ],
  },
  'FAC-04': {
    id: 'FAC-04',
    route: '/factory/maintenance',
    title: 'Maintenance',
    oldRoutes: [],
    help: [
      'Daily job card for the maintenance person, made from the PM templates of each machine type.',
      'For each task: start, end (time taken vs planned = efficiency), Done / Not done with a remark and a photo.',
      'Breakdown tickets: raise, assign, close with the action / root cause.',
    ],
  },
  'FAC-05': {
    id: 'FAC-05',
    route: '/factory/scrap',
    title: 'Scrap',
    oldRoutes: ['/stores/scrap'],
    help: [
      'Scrap is booked automatically from cuts (remnant below 300 mm). Square bar pieces are never scrap – they go to the G.M. Dalui keyway bin.',
      'Weekly, or when 1.5 MT is ready, a Hindi WhatsApp voice note goes to Rakhi ma\'am: "X kg ready for sale".',
      'Record the sale against the lot.',
    ],
  },
  'QA-01': {
    id: 'QA-01',
    route: '/quality/lab',
    title: 'Lab and instruments',
    oldRoutes: ['/production/instruments'],
    help: [
      'Instrument master with calibration: Ceebuild Sl. No., make, maker serial, range / least count, last calibrated, next due, certificate (validated against the spec), status.',
      'Due dates raise a reminder with lead time; an expired instrument cannot be selected in any test.',
      'Adding an instrument needs Puja\'s approval. The calibrated instrument list prints in every test report.',
      'Lot-wise test manual (EN / HI / BN, read aloud) is linked from this page.',
    ],
  },
} satisfies Record<string, ScreenDef>;

export type FactoryScreenId = keyof typeof FACTORY_SCREENS;
export const screenOf = (id: FactoryScreenId): ScreenDef => FACTORY_SCREENS[id];

/** Target of an old route (with its query string kept), or null when the path is not an old factory route. */
export function templateRedirect(path: string, search = ''): string | null {
  for (const s of Object.values(FACTORY_SCREENS) as ScreenDef[]) {
    if (s.oldRoutes.includes(path)) return s.route + (search && !search.startsWith('?') ? `?${search}` : search);
  }
  return null;
}

/** Query string of Next searchParams (string / string[] values) – for redirects that keep the filters. */
export function queryOf(sp: Record<string, string | string[] | undefined>): string {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    if (Array.isArray(v)) v.forEach((x) => u.append(k, x));
    else if (v !== undefined) u.set(k, v);
  }
  const s = u.toString();
  return s ? `?${s}` : '';
}
