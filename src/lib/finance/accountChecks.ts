/**
 * Accounts checks on Tally entries (Puja 06-12-2026). Pure; every limit comes from the caller (settings), never here.
 *  - wrongHeads(): "wrong entry highlights if posted on wrong heads like capital posted on expenses or such things".
 *  - cashTriggers(): "triggers for cash given expenses not recvd or cash entry pending"; "expenses above 5k in cash
 *    need a highlight".
 *  - parsePartyStatement() / partyReco(): "ledger reco for audit – upload of parties statement to check dif with ours".
 */
import { categoryOf } from '@/lib/stores/storesMaster';
import { isSteelItem } from '@/lib/stores/tallyIncoming';

// ---------------------------------------------------------------- wrong heads
export type Head = 'CAPITAL' | 'EXPENSE' | 'RM' | 'JOBWORK' | 'OTHER';

/** Head of a Tally ledger from its group (ledger master) and name. */
export function headOf(ledger: string | null, group: string | null): Head {
  const g = `${group ?? ''} ${ledger ?? ''}`.toUpperCase();
  if (/FIXED ASSET|CAPITAL WORK|\bCWIP\b|PLANT\s*(&|AND)?\s*MACHINER|\bFURNITURE|\bVEHICLE|\bCOMPUTERS?\b|OFFICE EQUIPMENT|\bBUILDING\b/.test(g)) return 'CAPITAL';
  if (/JOB\s*-?\s*WORK|GALVANI[SZ]/.test(g)) return 'JOBWORK';
  if (/RAW MATERIAL|STEEL|PURCHASE A\/?C|PURCHASE ACCOUNTS|PURCHASES?\b(?!.*EXP)/.test(g)) return 'RM';
  if (/EXPENSE|EXPENSES|\bEXP\b|REPAIR|MAINTENANCE|CONSUMABLE|STORES|SPARES|INDIRECT|DIRECT EXP|FREIGHT|CARTAGE/.test(g)) return 'EXPENSE';
  return 'OTHER';
}

const CAPITAL_ITEM = /\b(MACHINE|MACHINERY|COMPRESSOR|GENERATOR|DG SET|CRANE|HOIST|EOT|LATHE|PRESS|SHEARING|PUNCHING MACHINE|WELDING (SET|MACHINE)|DRILL(ING)? MACHINE|COMPUTER|LAPTOP|PRINTER|SERVER|AIR CONDITIONER|\bA\.?C\.? UNIT|VEHICLE|TRUCK|FORKLIFT|FURNITURE|ALMIRAH|CCTV|TRANSFORMER|INVERTER|UPS)\b/;
const REPAIR = /\b(REPAIR|SERVICE|SERVICING|AMC|MAINTENANCE|SPARE|SPARES|CONSUMABLE|OIL|GREASE|LABOUR CHARGE)\b/;
const JOBWORK = /\b(GALVANI[SZ]\w*|HDG|JOB\s*-?\s*WORK|THREADING|PICKLING) (CHARGE|CHARGES|WORK)|\bJOB\s*-?\s*WORK\b|\bGALVANI[SZ]ING CHARGES?\b/;

export type WrongHeadKind = 'CAPITAL_AS_EXPENSE' | 'EXPENSE_AS_CAPITAL' | 'STEEL_AS_EXPENSE' | 'CONSUMABLE_AS_RM' | 'JOBWORK_AS_PURCHASE';
export const WRONG_HEAD_LABEL: Record<WrongHeadKind, string> = {
  CAPITAL_AS_EXPENSE: 'Capital item posted to an expense / purchase head',
  EXPENSE_AS_CAPITAL: 'Repair / consumable posted to a fixed-asset head',
  STEEL_AS_EXPENSE: 'Steel (RM) posted to an expense head',
  CONSUMABLE_AS_RM: 'Consumable / spare posted to the RM purchase head',
  JOBWORK_AS_PURCHASE: 'Job-work charge posted as a purchase / expense',
};

export interface EntryLine {
  key: string;
  date: string;
  voucherNo: string | null;
  party: string | null;
  ledger: string | null;
  group: string | null;
  item: string | null;
  narration: string | null;
  amount: number;
}

export function wrongHeads(lines: EntryLine[], capitalMinRs: number): (EntryLine & { kind: WrongHeadKind; label: string; head: Head })[] {
  const out: (EntryLine & { kind: WrongHeadKind; label: string; head: Head })[] = [];
  for (const l of lines) {
    const head = headOf(l.ledger, l.group);
    const text = `${l.item ?? ''} ${l.narration ?? ''}`.toUpperCase();
    const item = (l.item ?? '').toUpperCase();
    let kind: WrongHeadKind | null = null;
    if ((head === 'EXPENSE' || head === 'RM') && CAPITAL_ITEM.test(item) && !REPAIR.test(text) && Math.abs(l.amount) >= capitalMinRs) kind = 'CAPITAL_AS_EXPENSE';
    else if (head === 'CAPITAL' && REPAIR.test(text) && !CAPITAL_ITEM.test(item)) kind = 'EXPENSE_AS_CAPITAL';
    else if (head === 'EXPENSE' && item && isSteelItem(item)) kind = 'STEEL_AS_EXPENSE';
    else if (head === 'RM' && item && !isSteelItem(item) && ['CONSUMABLE', 'SPARE', 'TOOL', 'SAFETY', 'PAINT', 'ELECTRICAL'].includes(categoryOf(item))) kind = 'CONSUMABLE_AS_RM';
    else if ((head === 'RM' || head === 'EXPENSE') && JOBWORK.test(text)) kind = 'JOBWORK_AS_PURCHASE';
    if (kind) out.push({ ...l, kind, label: WRONG_HEAD_LABEL[kind], head });
  }
  return out.sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
}

// ---------------------------------------------------------------- cash triggers
export type CashTriggerKind = 'BILL_NOT_RECEIVED' | 'TALLY_ENTRY_PENDING' | 'ADVANCE_NOT_ADJUSTED' | 'CASH_ABOVE_LIMIT';
export const CASH_TRIGGER_LABEL: Record<CashTriggerKind, string> = {
  BILL_NOT_RECEIVED: 'Cash given – bill not received',
  TALLY_ENTRY_PENDING: 'Cash spent – Tally entry pending',
  ADVANCE_NOT_ADJUSTED: 'Advance given – bill / adjustment not received',
  CASH_ABOVE_LIMIT: 'Cash expense above the limit',
};

export interface CashBuy {
  id: number;
  no: string;
  date: string;
  vendor: string | null;
  items: string;
  amount: number;
  hasBill: boolean;
  status: string;
}
export interface Advance {
  id: number;
  party: string;
  date: string;
  amount: number;
  adjusted: number;
  purpose: string | null;
}
export interface TallyCashLine {
  key: string;
  date: string;
  party: string | null;
  ledger: string | null;
  voucherNo: string | null;
  item: string | null;
  amount: number;
}
export interface CashTrigger {
  kind: CashTriggerKind;
  label: string;
  date: string;
  days: number;
  who: string | null;
  what: string;
  ref: string | null;
  amount: number;
  source: 'App cash buy' | 'Vendor advance' | 'Tally';
}

const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(1, Math.abs(a) * 0.005);
export const isCashLine = (party: string | null, ledger: string | null) => /\bCASH\b/i.test(`${party ?? ''} ${ledger ?? ''}`);

export function cashTriggers(buys: CashBuy[], advances: Advance[], tallyCash: TallyCashLine[], o: { today: string; waitDays: number; cashLimitRs: number }): CashTrigger[] {
  const out: CashTrigger[] = [];
  const usedTally = new Set<string>();
  for (const b of buys) {
    if (b.status === 'REJECTED') continue;
    const age = daysBetween(b.date, o.today);
    const base = { date: b.date, days: age, who: b.vendor, what: b.items, ref: b.no, amount: b.amount, source: 'App cash buy' as const };
    if (b.amount > o.cashLimitRs) out.push({ ...base, kind: 'CASH_ABOVE_LIMIT', label: CASH_TRIGGER_LABEL.CASH_ABOVE_LIMIT });
    if (!b.hasBill && age > o.waitDays) out.push({ ...base, kind: 'BILL_NOT_RECEIVED', label: CASH_TRIGGER_LABEL.BILL_NOT_RECEIVED });
    if (age > o.waitDays) {
      const hit = tallyCash.find((t) => !usedTally.has(t.key) && near(t.amount, b.amount) && Math.abs(daysBetween(b.date, t.date)) <= o.waitDays);
      if (hit) usedTally.add(hit.key);
      else out.push({ ...base, kind: 'TALLY_ENTRY_PENDING', label: CASH_TRIGGER_LABEL.TALLY_ENTRY_PENDING });
    }
  }
  for (const a of advances) {
    const open = a.amount - a.adjusted;
    const age = daysBetween(a.date, o.today);
    if (open > 1 && age > o.waitDays) out.push({ kind: 'ADVANCE_NOT_ADJUSTED', label: CASH_TRIGGER_LABEL.ADVANCE_NOT_ADJUSTED, date: a.date, days: age, who: a.party, what: a.purpose ?? 'Advance', ref: null, amount: Math.round(open), source: 'Vendor advance' });
  }
  // Cash entries in Tally above the limit (the app's own cash buys are already flagged above).
  for (const t of tallyCash) {
    if (usedTally.has(t.key) || !(Math.abs(t.amount) > o.cashLimitRs)) continue;
    out.push({ kind: 'CASH_ABOVE_LIMIT', label: CASH_TRIGGER_LABEL.CASH_ABOVE_LIMIT, date: t.date, days: daysBetween(t.date, o.today), who: t.party, what: t.item ?? t.ledger ?? 'Cash entry', ref: t.voucherNo, amount: Math.abs(t.amount), source: 'Tally' });
  }
  return out.sort((a, b) => b.amount - a.amount);
}

// ---------------------------------------------------------------- party statement reco
export interface StmtLine {
  date: string | null;
  docNo: string | null;
  narration: string | null;
  debit: number | null;
  credit: number | null;
}

const toNum = (v: unknown): number | null => {
  const s = String(v ?? '').replace(/[,₹\s]/g, '').replace(/^\((.*)\)$/, '-$1');
  if (!s || s === '-') return null;
  const n = Number(s.replace(/(dr|cr)$/i, ''));
  return Number.isFinite(n) ? n : null;
};
export function toYmd(v: unknown): string | null {
  const s = String(v ?? '').trim();
  if (!s) return null;
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})$/.exec(s);
  if (m) {
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  const mon: Record<string, string> = { JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06', JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12' };
  m = /^(\d{1,2})[\s-]([A-Za-z]{3})[a-z]*[\s-](\d{2,4})$/.exec(s);
  if (m && mon[m[2].toUpperCase()]) return `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${mon[m[2].toUpperCase()]}-${m[1].padStart(2, '0')}`;
  if (/^\d{5}$/.test(s)) return new Date(Date.UTC(1899, 11, 30) + Number(s) * 86_400_000).toISOString().slice(0, 10);
  return null;
}

/** Rows of the party's statement (Excel / CSV): header with date, doc / voucher / bill no., particulars, debit, credit. */
export function parsePartyStatement(rows: unknown[][]): { lines: StmtLine[]; errors: string[]; closing: number | null } {
  const hi = rows.findIndex((r) => r.some((c) => /^\s*date\s*$/i.test(String(c ?? ''))) && r.some((c) => /debit|\bdr\b/i.test(String(c ?? ''))));
  if (hi < 0) return { lines: [], errors: ['No header row with Date and Debit / Credit columns.'], closing: null };
  const head = rows[hi].map((c) => String(c ?? '').trim());
  const col = (re: RegExp) => head.findIndex((h) => re.test(h));
  const c = { date: col(/^date$/i), doc: col(/vch|voucher|bill|invoice|doc|ref|no\b/i), nar: col(/particular|narration|description|details/i), dr: col(/debit|\bdr\b/i), cr: col(/credit|\bcr\b/i), bal: col(/balance/i) };
  const lines: StmtLine[] = [];
  const errors: string[] = [];
  let closing: number | null = null;
  rows.slice(hi + 1).forEach((r, k) => {
    const nar = c.nar >= 0 ? String(r[c.nar] ?? '').trim() : '';
    const dr = c.dr >= 0 ? toNum(r[c.dr]) : null;
    const cr = c.cr >= 0 ? toNum(r[c.cr]) : null;
    if (/closing balance/i.test(nar)) {
      closing = (cr ?? 0) - (dr ?? 0) || (c.bal >= 0 ? toNum(r[c.bal]) : null);
      return;
    }
    if (/opening balance|^total|grand total/i.test(nar) || (!dr && !cr)) return;
    const date = toYmd(r[c.date]);
    if (!date) {
      errors.push(`Row ${hi + k + 2}: date not read`);
      return;
    }
    lines.push({ date, docNo: c.doc >= 0 ? String(r[c.doc] ?? '').trim() || null : null, narration: nar || null, debit: dr, credit: cr });
  });
  return { lines, errors: errors.slice(0, 20), closing };
}

/** One entry on either side, signed in OUR books for the party: + = the party owes us (our Dr), − = we owe them. */
export interface RecoEntry {
  key: string;
  date: string;
  docNo: string | null;
  text: string;
  amount: number;
}

const normDoc = (s: string | null) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^([A-Z]*)0+(\d)/, '$1$2');

/** Their statement line in our sign: their credit (they owe us … in their books we are a creditor) = our Dr = +. */
export const theirsSigned = (l: StmtLine) => (l.credit ?? 0) - (l.debit ?? 0);

export function partyReco(ours: RecoEntry[], theirs: RecoEntry[], o: { tolRs: number; dayWindow: number }) {
  const used = new Set<string>();
  const matched: { ours: RecoEntry; theirs: RecoEntry; diff: number; how: 'DOC' | 'AMOUNT_DATE' }[] = [];
  const theirsOnly: RecoEntry[] = [];
  const byDoc = new Map<string, RecoEntry[]>();
  for (const e of ours) {
    const d = normDoc(e.docNo);
    if (d.length >= 2) byDoc.set(d, [...(byDoc.get(d) ?? []), e]);
  }
  for (const t of theirs) {
    const d = normDoc(t.docNo);
    let hit = d.length >= 2 ? (byDoc.get(d) ?? []).find((e) => !used.has(e.key)) : undefined;
    let how: 'DOC' | 'AMOUNT_DATE' = 'DOC';
    if (!hit) {
      hit = ours.find((e) => !used.has(e.key) && Math.abs(e.amount - t.amount) <= o.tolRs && Math.abs(daysBetween(e.date, t.date)) <= o.dayWindow);
      how = 'AMOUNT_DATE';
    }
    if (!hit) {
      theirsOnly.push(t);
      continue;
    }
    used.add(hit.key);
    matched.push({ ours: hit, theirs: t, diff: Math.round((hit.amount - t.amount) * 100) / 100, how });
  }
  const oursOnly = ours.filter((e) => !used.has(e.key));
  const differ = matched.filter((m) => Math.abs(m.diff) > o.tolRs);
  const sum = (xs: RecoEntry[]) => Math.round(xs.reduce((t, x) => t + x.amount, 0) * 100) / 100;
  return { matched: matched.length, differ, theirsOnly, oursOnly, oursTotal: sum(ours), theirsTotal: sum(theirs) };
}
