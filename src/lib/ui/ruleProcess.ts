/**
 * Rule book by process (Puja 23-12-2026: "app k code m ek aur page add kro rule book ka jo har process wise defined hoga
 * and interlinked hoga"). Page: /rules/process. The rules themselves live only in rules.ts – here is only which menu
 * pages (RULE_PAGES titles) belong to a process and what a process hands to the next one, so nothing is written twice.
 * tests/ruleProcess.test.ts: every rule page belongs to a process, every link points to a process.
 */
import { MERGED_INTO, RULES, RULE_IN_CODE, RULE_PAGES } from './rules';
import { STAGES } from '../workflow/stages';

export interface RuleProcess {
  id: string;
  title: string;
  /** One line: what the process does. */
  what: string;
  /** Titles of RULE_PAGES whose rules belong here. */
  pages: string[];
  /** What this process hands over, and to which process. */
  gives: { to: string; what: string }[];
}

const what = (id: string) => STAGES.find((s) => s.id === id)?.what ?? '';

export const PROCESSES: RuleProcess[] = [
  { id: 'enquiry', title: 'Enquiry', what: what('enquiry'), pages: ['Enquiries', 'Follow-ups & pipeline', 'Mails to confirm'],
    gives: [{ to: 'costing', what: 'Item, finish, unit, qty and drawing of each line' }] },
  { id: 'costing', title: 'Costing / offer', what: what('costing'), pages: ['Offers & costing', 'VA vs floor'],
    gives: [{ to: 'po', what: 'Offer (docket no.), quoted rate and BOM' }, { to: 'control', what: 'Lines that fail a check, for approval' }] },
  { id: 'po', title: 'PO intake', what: what('po'), pages: ['New order'],
    gives: [{ to: 'order', what: 'Booked order: party, state, items, qty, rate, due date' }] },
  { id: 'order', title: 'Order', what: what('order'), pages: ['Order page – other tabs', 'Project purchase history (Laser)'],
    gives: [{ to: 'drawings', what: 'PO items that need a BOM and a drawing' }, { to: 'dispatch', what: 'Delivery place, DI and balance qty' }] },
  { id: 'drawings', title: 'Drawings / BOM / approvals', what: 'Uploaded drawings and GTPs are read by the app; the BOM, part drawings and assembly drawings are made and checked against the approved drawing. A missing drawing is asked from the client by mail.',
    pages: ['Order page – BOM', 'Drawing & QAP approvals', 'Drawing follow-ups', 'Part drawings (section release / drawing validation)', 'Approved drawing library'],
    gives: [{ to: 'indent', what: 'BOM: section, cut length, pieces' }, { to: 'production', what: 'Part drawing: holes, bends, notches, route' }, { to: 'qc', what: 'QAP and approved sizes to check against' }] },
  { id: 'indent', title: 'Indent / purchase', what: what('indent'), pages: ['All Purchase pages', 'RM indent', 'Merged plan (all indents)', 'Rolling, delivery & unloading plan', 'Purchase plan', 'Indent lines to approve', 'Purchase orders'],
    gives: [{ to: 'rm', what: 'Bars ordered: section, length, nos, supplier' }] },
  { id: 'rm', title: 'RM receipt / stock', what: 'Bars received are entered by section, length and nos, mapped to the pieces needed and reserved for the order. Free stock, offcuts and old pieces are used before anything new is bought.',
    pages: ['RM inward', 'Stock', 'Stock assign / Start from stock', 'Deleted stock entries', 'Traceability', 'Stores (consumables)'],
    gives: [{ to: 'production', what: 'Bars and offcuts ready to cut' }, { to: 'indent', what: 'Stock used = less to buy' }, { to: 'billing', what: 'Received weight against the purchase bill' }] },
  { id: 'production', title: 'Production stages', what: what('production'),
    pages: ['All Factory pages', 'Stage entry', 'Scrap', 'Attendance (register + biometric)', 'Production plan & machines', 'Production plan & machines – cutting plan', 'Factory summary', 'Cut pieces register', 'Machines & maintenance', 'Fabrication job work', 'Machines'],
    gives: [{ to: 'galv', what: 'Finished black pieces, mark-wise' }, { to: 'rm', what: 'Offcuts back to stock' }, { to: 'qc', what: 'Pieces of each stage for checking' }] },
  { id: 'galv', title: 'Galvanising', what: what('galv'), pages: ['Galvanising job work'],
    gives: [{ to: 'qc', what: 'Galvanised pieces for coating tests' }, { to: 'dispatch', what: 'Galvanised kg and pieces ready' }, { to: 'billing', what: 'Kanta weight to check the job-work bill' }] },
  { id: 'qc', title: 'QC / inspection', what: what('qc'), pages: ['Lot sampling / stage inspection', 'Chemical / mechanical tests', 'NCR (faults)', 'Instruments & calibration (F-09)', 'Inspection report · signed copy', 'Internal TC', 'QAP', 'Inspection offer', 'Test parameter master'],
    gives: [{ to: 'dispatch', what: 'Release to dispatch (hold point 7.1, DCC)' }, { to: 'production', what: 'Faults to correct (NCR, rework)' }] },
  { id: 'dispatch', title: 'Packing / dispatch', what: what('dispatch'), pages: ['Dispatch & billing register', 'Dispatch by DI', 'Vehicles', 'Packing & weight lists', 'Unbilled dispatch'],
    gives: [{ to: 'billing', what: 'Dispatched qty, weight and challan to bill' }, { to: 'order', what: 'Balance qty of the order' }] },
  { id: 'billing', title: 'Billing / Tally', what: what('billing'), pages: ['Receivables / payables summary', 'Tally entries & gaps', 'Tally sales ↔ orders', 'Job-work bill check', 'Contractor bills → orders', 'Job-work bills → orders', 'Tally delivery notes → orders', 'Tally reconciliation', 'Order cost mapping', 'EBITDA, stock & order profit'],
    gives: [{ to: 'collections', what: 'Bills due, party-wise' }, { to: 'costing', what: 'Actual cost of the order against the quoted cost' }] },
  { id: 'collections', title: 'Collections', what: what('collections'), pages: ['Tally receipts → orders', 'LC / BG for banker', 'Statutory & insurance'],
    gives: [{ to: 'order', what: 'Payment received, order closed' }] },
  { id: 'masters', title: 'Masters', what: 'Rates, sections, machines, items and logins that every process reads. Dated, changed only by Admin, never typed inside a process.',
    pages: ['Costing Master (rates, VA, zinc)', 'Users & masters', 'GTP sections', 'Sale items master', 'Legacy data'],
    gives: [{ to: 'costing', what: 'Steel, zinc, freight, VA rates of the day' }, { to: 'drawings', what: 'Standard kg/m of each section' }, { to: 'indent', what: 'Supplier routing and bar lengths' }] },
  { id: 'control', title: 'Approvals / daily control', what: 'What holds on every page, what waits for approval and what the app does by itself every day.',
    pages: ['Every page', 'Home', 'My tasks', 'Approvals', 'Exceptions to clear', 'How the app works (workflow)', 'Scheduler (server jobs)', 'Open items · data pending', 'One-time jobs / one-order corrections (run by code, no page)'],
    gives: [{ to: 'costing', what: 'Approved offers and manual rates' }, { to: 'drawings', what: 'Approved drawings and QAP' }] },
];

const listed = new Set(RULES.map((r) => r[0]));
/** The rule that now holds a number (merged rules point to their main rule). */
export const ruleNow = (n: number): number => MERGED_INTO[n] ?? n;

/** Rules of a process, page by page (menu order). */
export function rulesOfProcess(p: RuleProcess): { page: string; href: string | null; rules: number[] }[] {
  return RULE_PAGES.filter((g) => p.pages.includes(g[1])).map((g) => ({ page: g[1], href: g[2], rules: g[3] }));
}

/** Process of a rule. */
export const PROCESS_OF = new Map<number, string>(PROCESSES.flatMap((p) => rulesOfProcess(p).flatMap((g) => g.rules.map((n): [number, string] => [n, p.id]))));

/** Rules named inside a rule's own text ("rule 299", "R211") or that it is a detail of – the links between rules. */
export function linkedRules(n: number): number[] {
  const r = RULES.find((x) => x[0] === n);
  if (!r) return [];
  const own = r[1].replace(/\[R\d+\]/g, ''); // [R12] only marks a merged text, it is no link
  const out = new Set([...own.matchAll(/\b(?:rules?\s+|R)(\d{1,3})\b/gi)].map((m) => ruleNow(+m[1])));
  const main = RULE_IN_CODE[n];
  if (typeof main === 'number') out.add(main);
  out.delete(n);
  return [...out].filter((x) => listed.has(x)).sort((a, b) => a - b);
}

/** Both directions: rules this one names, and rules that name this one. */
export const RULE_LINKS: Map<number, number[]> = (() => {
  const m = new Map<number, Set<number>>();
  const add = (a: number, b: number) => m.set(a, (m.get(a) ?? new Set()).add(b));
  for (const [n] of RULES) for (const k of linkedRules(n)) { add(n, k); add(k, n); }
  return new Map([...m].map(([k, s]) => [k, [...s].sort((a, b) => a - b)]));
})();

/** What a process receives: the "gives" of the others that point to it. */
export const receives = (id: string) => PROCESSES.flatMap((p) => p.gives.filter((g) => g.to === id).map((g) => ({ from: p.id, what: g.what })));
