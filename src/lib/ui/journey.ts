/**
 * The order journey of the App Preview: 10 steps from enquiry to money collected.
 * stepsDone(status) = how many steps an order in that status has finished (the next one is "now").
 */
export const STAGES: [en: string, hi: string][] = [
  ['Enquiry', 'पूछताछ'], ['Quoted', 'कोटेशन'], ['Ordered', 'ऑर्डर'], ['Material in', 'माल आया'], ['Cut & made', 'कटिंग/बनाना'],
  ['Galvanised', 'गैल्वनाइज़'], ['Inspected', 'निरीक्षण'], ['Dispatched', 'डिस्पैच'], ['Billed', 'बिल'], ['Collected', 'भुगतान'],
];

const DONE: Record<string, number> = {
  'PO received': 3, 'BOM uploaded': 3, 'BOM correct': 3, 'RM indented': 3, 'BOM/drawing on hold – awaiting client confirmation': 3,
  'RM received': 4, 'In production': 4, 'Stage inspected': 4,
  'At galvanising': 5, Galvanised: 6,
  Inspected: 7, 'DI issued': 7, 'Part dispatched': 7,
  Dispatched: 8, Billed: 9, Closed: 10,
  // Old PO made from the Tally sales (fix list 1, Puja 06-12-2026): fully supplied and billed.
  'Supply history (from Tally)': 9,
};
export function stepsDone(status: string | null | undefined): number {
  if (!status) return 2;
  if (status in DONE) return DONE[status];
  if (status.startsWith('Rework')) return 4;
  return 3;
}
