/**
 * Order name for office logins (16-12-2026): "WO-29" says nothing to the office, so an office login reads the project
 * name and PO no. in its place ("Badarpur · OZ26D08-001"; no PO no. -> the project only). Factory / QC logins keep
 * WO-<id> (rule 241). Display only: links, filters, stored text and print-outs keep the works order no.
 * Pure (tests/orderNames.test.ts), client-safe.
 */
import { projectRef, type OrderRefInput } from './clientRef';

export interface OrderNameInput extends OrderRefInput {
  id: number;
  poNumber?: string | null;
}

const NAME_MAX = 45;
const clean = (s: string | null | undefined) => String(s ?? '').replace(/\s+/g, ' ').trim();
const short = (s: string) => (s.length > NAME_MAX ? `${s.slice(0, NAME_MAX - 1).trimEnd()}…` : s);

/** "Project · PO no."; without a project its end client / scheme, else the client. Null when the order has none of them. */
export function orderName(o: OrderNameInput): string | null {
  const name = short(clean(o.project) || clean(projectRef(o)) || clean(o.client));
  const po = clean(o.poNumber);
  return [name, po].filter(Boolean).join(' · ') || null;
}

/** orders.id -> name. */
export type OrderNames = Record<number, string>;

// Not inside a longer reference ("KESCO/WO-29", "WO-29-1", "WO-29/A").
const WO_RE = /(?<![\w/-])WO-(\d+)(?![\w]|[-/]\w)/g;

/** Every "WO-<id>" of a known order in `text` replaced by its name; unknown ids and other text unchanged. */
export function nameWorksOrders(text: string, names: OrderNames): string {
  return text.includes('WO-') ? text.replace(WO_RE, (wo, id: string) => names[Number(id)] ?? wo) : text;
}
