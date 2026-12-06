/**
 * Enquiry & offer tiles (/enquiry) and the lists behind them (Puja 06-12-2026 tile rule): the page and the drill-down
 * lists filter the enquiry tracker with these same functions, so a list always adds up to its tile. Pure.
 */

export interface EnquiryTileRow {
  ordered: boolean;
  outcome: string | null;
  items: number;
  bomReady: number;
  quoted: string | null;
  sentOn: string | null;
  daysToDue: number | null;
}

/** Closed enquiry: ordered, PO, lost or regret. */
export const enquiryDone = (r: EnquiryTileRow) => r.ordered || r.outcome === 'PO' || r.outcome === 'LOST' || r.outcome === 'REGRET';

export type EnquiryTileKey = 'open' | 'bom' | 'tosend' | 'sent' | 'won';

export const ENQUIRY_TILES: Record<EnquiryTileKey, { tile: string; filter: string; whyZero: string }> = {
  open: { tile: 'Open enquiries', filter: 'not ordered, lost or regret', whyZero: 'every enquiry in the tracker is ordered, lost or regretted.' },
  bom: { tile: 'BOM required', filter: 'open enquiries with a line still without a BOM', whyZero: 'every line of every open enquiry has its BOM.' },
  tosend: { tile: 'Approved, not sent', filter: 'open enquiries with an approved offer not yet sent', whyZero: 'no approved offer is waiting to be sent.' },
  sent: { tile: 'Offers out (waiting)', filter: 'offer sent, no PO / lost / regret yet', whyZero: 'no sent offer is waiting for the party’s answer.' },
  won: { tile: 'Converted (all)', filter: 'enquiries that became an order (PO)', whyZero: 'no enquiry in the tracker has become an order yet.' },
};

/** Rows of one tile, in the page's order (open ones by due date first). */
export function enquiryTileRows<R extends EnquiryTileRow>(rows: R[], key: EnquiryTileKey): R[] {
  const open = rows.filter((r) => !enquiryDone(r)).sort((a, b) => (a.daysToDue ?? 999) - (b.daysToDue ?? 999));
  if (key === 'open') return open;
  if (key === 'bom') return open.filter((r) => r.items > 0 && r.bomReady < r.items);
  if (key === 'tosend') return open.filter((r) => !!r.quoted && !r.sentOn);
  if (key === 'sent') return rows.filter((r) => !!r.sentOn && !enquiryDone(r));
  return rows.filter((r) => r.ordered || r.outcome === 'PO');
}
