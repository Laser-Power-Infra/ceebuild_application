import { partyKey } from './classify';

// A mail from a party that already has an open order and asks for items on THAT order ("we want these four items
// very fast") is not a new enquiry: no new docket (user 05-12-2026; LCC "Requirement of Embedded Materials ...
// Chelligada" made CEE-000543 although order PO 42008150 / CEE-000523 is open). Pure (tests/orderRequest.test.ts).

export interface OpenOrderRef {
  id: number;
  poNumber: string;
  client: string | null;
  project: string | null;
  docketNo: string | null;
}

export interface MailFacts {
  party: string | null;
  project: string | null;
  enquiryNo: string | null;
  subject: string | null;
  text: string | null;
  /** Items asked for; qty null = not given. */
  items: { qty: unknown }[];
}

const STOP = new Set(['PROJECT', 'WORK', 'WORKS', 'SUPPLY', 'CONSTRUCTION', 'OF', 'THE', 'AND', 'FOR', 'AT', 'TO', 'IN', 'KV', 'LINE', 'LINES', 'SUB', 'STATION', 'NEW']);
const words = (s: string | null) =>
  String(s ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !STOP.has(w) && !/^\d+$/.test(w));
const digits = (s: string | null) => String(s ?? '').replace(/[^0-9A-Z]/gi, '').toUpperCase();

/**
 * The open order this mail is a request on, with the reason; null = treat as an enquiry.
 * Same party (party key) AND one of: the order's PO no. or docket no. is in the mail, the project names share a
 * word (e.g. CHELLIGADA), or no quantity is given for any item (a real enquiry states quantities) and the party has
 * exactly one open order.
 */
export function orderRequestMatch(m: MailFacts, orders: OpenOrderRef[]): { order: OpenOrderRef; reason: string } | null {
  const pk = partyKey(m.party);
  if (!pk) return null;
  const mine = orders.filter((o) => partyKey(o.client) === pk);
  if (!mine.length) return null;
  const hay = digits(`${m.subject ?? ''} ${m.text ?? ''} ${m.enquiryNo ?? ''}`);
  for (const o of mine) {
    const po = digits(o.poNumber);
    if (po.length >= 5 && hay.includes(po)) return { order: o, reason: `PO ${o.poNumber} named in the mail` };
    const dk = digits(o.docketNo);
    if (dk.length >= 6 && hay.includes(dk)) return { order: o, reason: `docket ${o.docketNo} named in the mail` };
  }
  const mw = new Set([...words(m.project), ...words(m.subject)]);
  for (const o of mine) {
    const shared = words(o.project).find((w) => mw.has(w));
    if (shared) return { order: o, reason: `same project (${shared}) as order ${o.poNumber}` };
  }
  const noQty = m.items.length > 0 && m.items.every((i) => i.qty === null || i.qty === undefined || i.qty === '' || Number(i.qty) === 0);
  if (noQty && mine.length === 1) return { order: mine[0], reason: `no quantities given and ${m.party} has one open order (${mine[0].poNumber})` };
  return null;
}
