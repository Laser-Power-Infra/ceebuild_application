/**
 * Orders from Tally – supply history (Puja 06-12-2026). Pure rules for the maintenance job TALLY_HISTORY and the
 * "Create order from Tally" screen; tests in tests/tallyHistory.test.ts.
 *
 *  - A Tally order ref decides its app order; one order per ref, never one whose PO no. (normalised: no spaces or
 *    symbols, case ignored, a leading "PO NO-" dropped) is already an app order or appears earlier in the list.
 *  - Created orders hang on the docket "No offer – supply history (old PO)" and are tagged "Supply history (from
 *    Tally)" (cancel_status SUPPLY_HISTORY): never in live pending orders, delivery risk, pipeline or flags.
 *  - Sheet status "PO copy pending…" = the order shows "PO copy pending – upload gradually" with an upload slot
 *    until a PO copy is attached.
 */
import { poNoKey } from '../orders/poNumber';

export const HISTORY_STATUS = 'SUPPLY_HISTORY';
export const HISTORY_LABEL = 'Supply history (from Tally)';
export const HISTORY_DOCKET_NO = 'NO-OFFER-HISTORY';
export const HISTORY_DOCKET_LABEL = 'No offer – supply history (old PO)';
export const PO_COPY_PENDING_LABEL = 'PO copy pending – upload gradually';

/**
 * PO no. key = poNoKey (src/lib/orders/poNumber.ts, fix list 3): upper case, letters and digits only, a leading
 * "PO NO-" / "P.O. No." / "PO Number" / "PO #" label dropped; a bare "PO-1234" is kept. One key for booking, the
 * duplicate check and the Tally matching.
 */
export const poKeyOf = (ref: string | null | undefined): string => poNoKey(ref);

const MON: Record<string, string> = { JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06', JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12' };

/** "8-Dec-2025" / "08-12-2025" -> "2025-12-08"; the first date of "a; b"; null when none. */
export function sheetDate(s: string | null | undefined): string | null {
  const t = String(s ?? '').split(';')[0].trim();
  let m = t.match(/^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/);
  if (m && MON[m[2].toUpperCase()]) return `${m[3]}-${MON[m[2].toUpperCase()]}-${m[1].padStart(2, '0')}`;
  m = t.match(/^(\d{1,2})-(\d{1,2})-(\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
}

/** "WEST BENGAL" / "west bengal" -> "West Bengal". */
export const titleState = (s: string | null | undefined) =>
  String(s ?? '')
    .trim()
    .toLowerCase()
    .replace(/\b([a-z])/g, (c) => c.toUpperCase())
    .replace(/\bAnd\b/g, 'and');

/** Sheet column "Party / state in Tally": a state, or "<party> (party)" (state then from the GSTIN only). */
export const sheetState = (s: string) => (/\(party\)\s*$/i.test(s.trim()) || !s.trim() ? null : titleState(s));

export const poCopyPending = (status: string) => /po copy pending|po date \+ po copy pending/i.test(status);

export interface HistoryRow {
  ref: string;
  key: string;
  sheetState: string | null;
  sheetVouchers: number | null;
  sheetTaxable: number | null;
  sheetKg: number | null;
  poDate: string | null;
  project: string | null;
  tallySoNo: string | null;
  mcNo: string | null;
  mcDate: string | null;
  status: string;
  note: string | null;
  poCopyPending: boolean;
}

export function historyRows(rows: [string, string, number | null, number | null, number | null, string, string, string, string, string, string, string?][]): HistoryRow[] {
  const s = (x: string | undefined) => (x && x.trim() ? x.trim() : null);
  return rows.map(([ref, st, v, tx, kg, poDate, project, so, mcNo, mcDate, status, note]) => ({
    ref,
    key: poKeyOf(ref),
    sheetState: sheetState(st),
    sheetVouchers: v,
    sheetTaxable: tx,
    sheetKg: kg,
    poDate: sheetDate(poDate),
    project: s(project),
    tallySoNo: s(so),
    mcNo: s(mcNo),
    mcDate: s(mcDate),
    status,
    note: s(note),
    poCopyPending: poCopyPending(status),
  }));
}

export type HistoryPlan =
  | { kind: 'CREATE'; row: HistoryRow }
  | { kind: 'DUP_ORDER'; row: HistoryRow; orderId: number; po: string }
  | { kind: 'DUP_SHEET'; row: HistoryRow; sameAs: string }
  | { kind: 'ALIAS_ON_ORDER'; row: HistoryRow; orderId: number; po: string }
  | { kind: 'OWN_SO'; row: HistoryRow };

/**
 * One order per ref: skipped when the PO no. is already an app order, earlier in the sheet, or saved as a Tally ref on
 * another order (other than the wrong orders being cleared now). A ref that is only our own Tally SO no. ("CB-SO/…")
 * is never an order (fix list 4): its vouchers go to the client PO or to Fix.
 */
export function planHistory(rows: HistoryRow[], orders: { id: number; po: string }[], aliases: { key: string; orderId: number }[], clearedOrderIds: Set<number>): HistoryPlan[] {
  const byKey = new Map(orders.map((o) => [poKeyOf(o.po), o]));
  const poOf = new Map(orders.map((o) => [o.id, o.po]));
  const aliasBy = new Map(aliases.filter((a) => !clearedOrderIds.has(a.orderId)).map((a) => [poKeyOf(a.key), a.orderId]));
  const seen = new Map<string, string>();
  return rows.map((row): HistoryPlan => {
    if (isOwnSoOnly(row.ref)) return { kind: 'OWN_SO', row };
    const o = byKey.get(row.key);
    if (o) return { kind: 'DUP_ORDER', row, orderId: o.id, po: o.po };
    const first = seen.get(row.key);
    if (first) return { kind: 'DUP_SHEET', row, sameAs: first };
    seen.set(row.key, row.ref);
    const a = aliasBy.get(row.key);
    if (a) return { kind: 'ALIAS_ON_ORDER', row, orderId: a, po: poOf.get(a) ?? `#${a}` };
    return { kind: 'CREATE', row };
  });
}

// ---- Ceebuild's own Tally SO nos. (fix list 4, Puja 06-12-2026)
// "CB-SO/34/2025-26" is our sales-order no. in Tally, not the client's PO no.: never an order named after it. The
// voucher links to the client PO (another ref on the same voucher, a ref saved on an order, or the order's Tally SO
// no.), else it goes to Fix.
// "CB-SO/34/2025-26", "CB-SO/25-26/117", "CB SO 12": the SO label + digits joined by - or /.
const OWN_SO = /\bC\s*\.?\s*B\s*[-/.]?\s*S\s*\.?\s*O\b\s*[-/.:#]*\s*\d+(?:\s*[-/]\s*\d+)*/gi;

/** Our own Tally SO no. ("CB-SO/34/2025-26") inside a ref. */
export const hasOwnSoRef = (ref: string | null | undefined) => new RegExp(OWN_SO.source, 'i').test(String(ref ?? ''));

/** The ref without our own SO nos. (the client's part, e.g. "PF25Y-00267" of "PF25Y-00267 / CB-SO/5/2025-26"); null when nothing else. */
export function clientRefOf(ref: string | null | undefined): string | null {
  const rest = String(ref ?? '')
    .replace(OWN_SO, ' ')
    .replace(/^[\s,;&|/@.:#-]+|[\s,;&|/@.:#-]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return /[A-Z0-9]{3,}/i.test(rest.replace(/[^A-Z0-9]/gi, '')) ? rest : null;
}

/** The ref is only our own Tally SO no(s). – no client PO no. in it. */
export const isOwnSoOnly = (ref: string | null | undefined) => hasOwnSoRef(ref) && clientRefOf(ref) === null;

/** SO no. key ("CB-SO/34/2025-26" -> "CBSO34202526") for comparing SO nos. */
export const soKeyOf = (s: string | null | undefined) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

// ---- Docket on "Create order from Tally" (fix list 2, Puja 06-12-2026)
/**
 * The docket the form opens with: the latest docket of the party made on or before the PO date (an offer comes before
 * its PO); none = "No offer – supply history (old PO)". Never simply the latest docket (CEE-000543 for a PO of 2025).
 */
export function defaultTallyDocket(partyDockets: { id: number; date: string }[], historyId: number | null, poDate: string | null): number | null {
  const ok = poDate ? partyDockets.filter((d) => d.date.slice(0, 10) <= poDate) : [];
  const best = ok.sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id)[0];
  return best?.id ?? historyId ?? partyDockets[0]?.id ?? null;
}

/** Most frequent non-empty value ("" when none). */
export function mostCommon(values: (string | null | undefined)[]): string {
  const n = new Map<string, number>();
  for (const v of values) if (v && v.trim()) n.set(v.trim(), (n.get(v.trim()) ?? 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
}
