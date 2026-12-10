/**
 * Manufacturing clearance (MC) register (Puja 10-12-2026: "Add every manufacturing clearance against production plan").
 * An MC is the client's clearance to start manufacturing a PO / lot (UPCL NC26Y-00008: MC RC26Y-009 dt 16-05-2026);
 * one order can have several (lots – "PO and MC Second Lot"). Pure rules – no DB access (tests/mfgClearance.test.ts):
 *  - MC no. / date / lot / qty read from what the app already holds (rules only, never invented);
 *  - the candidates per source (planning register, past register, order mail check, MC documents, mail thread
 *    subjects, fresh PO / MC applied on a revision) and their merge with the saved register rows;
 *  - the text the planning screens, the production card and the factory job card show.
 */

export type McStatus = 'RECORDED' | 'TO_CONFIRM' | 'DISMISSED';
export type McSource = 'MANUAL' | 'REGISTER' | 'LEGACY_REGISTER' | 'MAIL_CHECK' | 'DOCUMENT' | 'MAIL_THREAD' | 'AWAITED_REVISION';
/** MC = date on the MC / register; MAIL = date of the mail that carried it (no MC date on file). */
export type McDateBasis = 'MC' | 'MAIL';

export const MC_SOURCES: McSource[] = ['MANUAL', 'REGISTER', 'LEGACY_REGISTER', 'MAIL_CHECK', 'DOCUMENT', 'MAIL_THREAD', 'AWAITED_REVISION'];
export const MC_SOURCE_LABEL: Record<McSource, string> = {
  MANUAL: 'Entered on the order',
  REGISTER: 'Planning register (MC no. / date)',
  LEGACY_REGISTER: 'Past register (S4 MC no. / date)',
  MAIL_CHECK: 'Order mail check (mails read by n8n)',
  DOCUMENT: 'MC document on the order',
  MAIL_THREAD: 'Order mail thread subject',
  AWAITED_REVISION: 'Fresh PO / MC applied on the order',
};
/** Who recorded an MC found in the app's records (the saved row keeps it). */
export const MC_RECORDED_BY: Record<McSource, string> = {
  MANUAL: '',
  REGISTER: 'Planning register',
  LEGACY_REGISTER: 'Past register (legacy)',
  MAIL_CHECK: 'Order mail check (n8n)',
  DOCUMENT: 'Document on the order',
  MAIL_THREAD: 'Mail thread on the order',
  AWAITED_REVISION: 'Fresh PO applied',
};

export interface McEntry {
  /** Row id in order_mfg_clearances; null = found in the app's records, not saved in the register yet. */
  id: number | null;
  orderId: number;
  mcNo: string | null;
  /** yyyy-mm-dd */
  mcDate: string | null;
  dateBasis: McDateBasis | null;
  lot: string | null;
  qty: number | null;
  qtyUnit: string | null;
  status: McStatus;
  source: McSource;
  /** One per order + source item: MC:<key> when the no. is known, else DOC:<id>, THREAD:<id>, MAILCHECK, REG:<planning no.>. */
  sourceKey: string;
  /** What the source is called: file name, mail subject, planning no. */
  sourceRef: string | null;
  /** Where to open it (document / Gmail thread / order tab). */
  link: string | null;
  recordedBy: string | null;
  note: string | null;
}

// ------------------------------------------------------------------ parsing

/** MC no. key: letters / digits only, upper case (RC26Y-009 = rc26y009). */
export const mcKey = (no: string | null | undefined) => String(no ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Laser / utility MC no. as issued: 2 letters or digits + 2-digit year + "Y-" + 3 digits (RC26Y-009, A126Y-033, Y725Y-023). */
const MC_FORMAT = /(?<![A-Z0-9])([A-Z0-9]{2}\d{2}Y-\d{3})(?![0-9])/g;
const MC_FORMAT_ONE = /(?<![A-Z0-9])[A-Z0-9]{2}\d{2}Y-\d{3}(?![0-9])/;
/** PO no. of the same family (5 digits: NC26Y-00008) – never an MC no. */
const PO_FORMAT = /^[A-Z0-9]{2}\d{2}Y-\d{4,}$/;
/** "MC no. X", "MC: X", "Manufacturing clearance no. X", "MFG clearance X". */
const MC_LABELLED = /(?:(?<![A-Z0-9])M\.?C\.?|MFG\.?[\s_-]*CLEARANCE|MANUFACTUR\w*\s+CLEARANCE)\s*(?:NO\.?|NUMBER|REF\.?|#)?\s*[:#.\-–]?\s*([A-Z0-9][A-Z0-9/-]*)/g;
const DATE_LIKE = /^\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}$|^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}$/;
const SECTION_LIKE = /^\d+(X\d+)+$/;
const PLACEHOLDER = /^(Y+|X+|NA|N\/A|NIL|TBC|TBA|-+|0+)$/;

/**
 * MC numbers in a text that is about an MC (mail subject, file name, the mail check's reference): the issued format
 * anywhere, or a token right after "MC no." / "Manufacturing clearance". A token needs a digit and 4+ characters; a PO
 * no., a date, a section size or a placeholder is never an MC no.
 */
export function parseMcNos(text: string | null | undefined): string[] {
  const t = String(text ?? '').toUpperCase().replace(/_/g, ' ');
  const out: string[] = [];
  const add = (v: string) => {
    const no = v.replace(/[-/.]+$/, '');
    if (!no || no.length < 4 || !/\d/.test(no) || PO_FORMAT.test(no) || DATE_LIKE.test(no) || SECTION_LIKE.test(no) || PLACEHOLDER.test(no)) return;
    if (!out.some((x) => mcKey(x) === mcKey(no))) out.push(no);
  };
  for (const m of t.matchAll(MC_FORMAT)) add(m[1]);
  // A labelled token holding issued-format nos. (RC26Y-009/RC26Y-010) was split above.
  for (const m of t.matchAll(MC_LABELLED)) if (!MC_FORMAT_ONE.test(m[1])) add(m[1]);
  return out;
}

/** The text names a manufacturing clearance (not a material / dispatch clearance, MICC / MDCC, or an ISMC section). */
export function isMcText(text: string | null | undefined): boolean {
  const t = String(text ?? '').toUpperCase().replace(/_/g, ' ');
  if (/MANUFACTUR\w*[\s.-]*CLEAR|MFG[\s.-]*CLEAR/.test(t)) return true;
  if (/(?<![A-Z])MC(?![A-Z])/.test(t)) {
    // "MC 100 x 50" / "MC100X50" is a channel section, not an MC.
    const words = [...t.matchAll(/(?<![A-Z])MC(?![A-Z])\s*(\d+\s*[X*]\s*\d+)?/g)];
    return words.some((w) => !w[1]);
  }
  return false;
}

/** The subject asks for an MC (request / reminder / awaited) – it is not an MC itself. */
export const asksForMc = (text: string | null | undefined) => /\b(REQUEST\w*|REQ\.?|AWAIT\w*|PENDING|REMINDER|SEEK\w*|KINDLY ISSUE|PLEASE ISSUE|FOR ISSUANCE)\b/i.test(String(text ?? ''));

const MONTHS: Record<string, number> = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, SEPT: 9, OCT: 10, NOV: 11, DEC: 12 };
const pad = (n: number) => String(n).padStart(2, '0');
function ymdOf(y: number, m: number, d: number): string | null {
  if (y < 100) y += 2000;
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? `${y}-${pad(m)}-${pad(d)}` : null;
}

/** A date as written (yyyy-mm-dd, dd-mm-yyyy, dd.mm.yy, dd/mm/yyyy, 16-May-2026, 16 May 2026) -> yyyy-mm-dd, else null. */
export function parseMcDate(v: string | Date | null | undefined): string | null {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
  const s = String(v ?? '').trim().toUpperCase();
  if (!s) return null;
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return ymdOf(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/);
  if (m) return ymdOf(+m[3], +m[2], +m[1]);
  m = s.match(/^(\d{1,2})(?:ST|ND|RD|TH)?[-\s/.]*([A-Z]{3,9})[-\s/.,]*(\d{2}|\d{4})$/);
  if (m) {
    const mon = MONTHS[m[2].slice(0, 4)] ?? MONTHS[m[2].slice(0, 3)];
    return mon ? ymdOf(+m[3], mon, +m[1]) : null;
  }
  return null;
}

const ORDINAL: Record<string, number> = { FIRST: 1, SECOND: 2, THIRD: 3, FOURTH: 4, FIFTH: 5, SIXTH: 6, SEVENTH: 7, EIGHTH: 8, NINTH: 9, TENTH: 10 };
const ROMAN: Record<string, number> = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7, VIII: 8, IX: 9, X: 10 };

/** Lot named in an MC subject / file name ("Second Lot", "2nd lot", "Lot-II", "Lot 3") -> "Lot 2", else null. */
export function parseMcLot(text: string | null | undefined): string | null {
  const t = String(text ?? '').toUpperCase().replace(/_/g, ' ');
  let m = t.match(/\b(FIRST|SECOND|THIRD|FOURTH|FIFTH|SIXTH|SEVENTH|EIGHTH|NINTH|TENTH|\d{1,2}(?:ST|ND|RD|TH))\s+LOT\b/);
  if (m) return `Lot ${ORDINAL[m[1]] ?? parseInt(m[1], 10)}`;
  m = t.match(/\bLOT[\s\-–:#]*(?:NO\.?\s*)?(\d{1,2}|[IVX]{1,4})\b/);
  if (m) {
    const n = /^\d+$/.test(m[1]) ? Number(m[1]) : ROMAN[m[1]];
    return n ? `Lot ${n}` : null;
  }
  return null;
}

/** Quantity named in an MC subject / file name ("17.37 MT", "33 sets") – as written, else null. */
export function parseMcQty(text: string | null | undefined): { qty: number; unit: string } | null {
  const t = String(text ?? '').toUpperCase().replace(/_/g, ' ');
  const m = t.match(/(?<![A-Z0-9.])(\d+(?:\.\d+)?)\s*(MT|KG|SETS?|NOS?\.?|PCS)(?![A-Z])/);
  if (!m) return null;
  const qty = Number(m[1]);
  if (!Number.isFinite(qty) || qty <= 0) return null;
  const unit = m[2].startsWith('SET') ? 'SETS' : m[2].startsWith('NO') ? 'NOS' : m[2];
  return { qty, unit };
}

// ------------------------------------------------------------------ candidates per source

export interface McRegisterFact {
  orderId: number;
  planningNo: string | null;
  mcNo: string | null;
  mcDate: string | null;
  mcQty: number | null;
  uom?: string | null;
}
export interface McMailCheckFact {
  orderId: number;
  /** orders.mail_status.topics.mc */
  status: string | null;
  date: string | null;
  ref: string | null;
  note: string | null;
}
export interface McDocumentFact {
  orderId: number;
  id: number;
  kind: string;
  fileName: string;
  /** Opens the file (app route or Drive link). */
  link: string | null;
}
export interface McThreadFact {
  orderId: number;
  threadId: string;
  subject: string | null;
  /** yyyy-mm-dd of the first mail. */
  firstDate: string | null;
  link: string | null;
}
export interface McRevisionFact {
  orderId: number;
  id: number;
  freshMcNo: string | null;
  freshPoNo: string | null;
}
export interface McSourceFacts {
  register: McRegisterFact[];
  legacy: McRegisterFact[];
  mailCheck: McMailCheckFact[];
  documents: McDocumentFact[];
  threads: McThreadFact[];
  revisions: McRevisionFact[];
}

const clean = (v: string | null | undefined, max = 200) => {
  const s = String(v ?? '').trim();
  return s ? s.slice(0, max) : null;
};

/** MC no(s). of a register cell: issued-format nos. found in it, else the cell as written (placeholder = none). */
function registerNos(cell: string | null): string[] {
  const s = clean(cell, 100);
  if (!s || PLACEHOLDER.test(s.toUpperCase())) return [];
  const found = [...s.toUpperCase().matchAll(MC_FORMAT)].map((m) => m[1]);
  return found.length ? [...new Set(found)] : [s];
}

function base(orderId: number, source: McSource): Omit<McEntry, 'mcNo' | 'status' | 'sourceKey'> {
  return { id: null, orderId, mcDate: null, dateBasis: null, lot: null, qty: null, qtyUnit: null, source, sourceRef: null, link: null, recordedBy: MC_RECORDED_BY[source] || null, note: null };
}

function fromRegister(rows: McRegisterFact[], source: 'REGISTER' | 'LEGACY_REGISTER', orderLink: (id: number) => string): McEntry[] {
  const out: McEntry[] = [];
  for (const r of rows) {
    const nos = registerNos(r.mcNo);
    const date = parseMcDate(r.mcDate);
    const lot = r.planningNo ? `Planning ${r.planningNo}` : null;
    const qty = r.mcQty && r.mcQty > 0 ? r.mcQty : null;
    const common = { ...base(r.orderId, source), mcDate: date, dateBasis: date ? ('MC' as const) : null, lot, qty, qtyUnit: qty ? (clean(r.uom, 20) ?? null) : null, sourceRef: lot, link: orderLink(r.orderId) };
    if (nos.length) for (const no of nos) out.push({ ...common, mcNo: no, status: 'RECORDED', sourceKey: `MC:${mcKey(no)}` });
    // A register MC date without a no.: recorded by a person on the register, shown "MC dt …".
    else if (date) out.push({ ...common, mcNo: null, status: 'RECORDED', sourceKey: `${source === 'REGISTER' ? 'REG' : 'LGREG'}:${r.planningNo ?? ''}:${date}` });
  }
  return out;
}

/** Every MC the app already holds for the orders (not the saved register rows): one entry per MC / unclear source item. */
export function mcCandidates(f: McSourceFacts, orderLink: (orderId: number, tab?: string) => string = (id, tab) => `/orders/${id}${tab ? `?tab=${tab}` : ''}`): McEntry[] {
  const out: McEntry[] = [...fromRegister(f.register, 'REGISTER', (id) => orderLink(id)), ...fromRegister(f.legacy, 'LEGACY_REGISTER', (id) => orderLink(id))];
  for (const r of f.revisions) {
    for (const no of registerNos(r.freshMcNo)) out.push({ ...base(r.orderId, 'AWAITED_REVISION'), mcNo: no, status: 'RECORDED', sourceKey: `MC:${mcKey(no)}`, sourceRef: r.freshPoNo ? `Fresh PO ${r.freshPoNo}` : 'Fresh PO', link: orderLink(r.orderId) });
  }
  for (const d of f.documents) {
    if (d.kind.toUpperCase() !== 'MC' && !isMcText(d.fileName)) continue;
    const nos = parseMcNos(d.fileName);
    const lot = parseMcLot(d.fileName);
    const q = parseMcQty(d.fileName);
    const common = { ...base(d.orderId, 'DOCUMENT'), lot, qty: q?.qty ?? null, qtyUnit: q?.unit ?? null, sourceRef: clean(d.fileName, 255), link: d.link };
    if (nos.length) for (const no of nos) out.push({ ...common, mcNo: no, status: 'RECORDED', sourceKey: `MC:${mcKey(no)}` });
    else out.push({ ...common, mcNo: null, status: 'TO_CONFIRM', sourceKey: `DOC:${d.id}`, note: 'MC document – no MC no. in the file name; open it and enter the MC no. / date' });
  }
  for (const t of f.threads) {
    if (!isMcText(t.subject)) continue;
    const nos = parseMcNos(t.subject);
    if (!nos.length && asksForMc(t.subject)) continue; // "Request for MC" is not an MC
    const lot = parseMcLot(t.subject);
    const q = parseMcQty(t.subject);
    const date = parseMcDate(t.firstDate);
    const common = { ...base(t.orderId, 'MAIL_THREAD'), mcDate: date, dateBasis: date ? ('MAIL' as const) : null, lot, qty: q?.qty ?? null, qtyUnit: q?.unit ?? null, sourceRef: clean(t.subject, 255), link: t.link };
    if (nos.length) for (const no of nos) out.push({ ...common, mcNo: no, status: 'RECORDED', sourceKey: `MC:${mcKey(no)}` });
    else out.push({ ...common, mcNo: null, status: 'TO_CONFIRM', sourceKey: `THREAD:${t.threadId}`, note: 'Mail subject names an MC – no MC no. in it; open the mail and enter the MC no. / date' });
  }
  for (const m of f.mailCheck) {
    if (String(m.status ?? '').toUpperCase() !== 'DONE') continue;
    // The reference the mail reading gave is read like an MC label ("MC RC26Y-009"); a free text is never taken as a no.
    const nos = parseMcNos(m.ref ? `MC ${m.ref}` : '');
    const date = parseMcDate(m.date);
    const common = { ...base(m.orderId, 'MAIL_CHECK'), mcDate: date, dateBasis: date ? ('MAIL' as const) : null, lot: parseMcLot(`${m.ref ?? ''} ${m.note ?? ''}`), sourceRef: clean([m.ref, m.note].filter(Boolean).join(' – '), 255), link: orderLink(m.orderId, 'mails') };
    if (nos.length) for (const no of nos) out.push({ ...common, mcNo: no, status: 'RECORDED', sourceKey: `MC:${mcKey(no)}` });
    else out.push({ ...common, mcNo: null, status: 'TO_CONFIRM', sourceKey: 'MAILCHECK', note: 'The order mails say the MC was issued – no MC no. read; open the mail threads and enter it' });
  }
  return out;
}

// ------------------------------------------------------------------ merge with the saved register

/** Which source wins for the same MC no. (and gives its date first). */
const RANK: Record<McSource, number> = { MANUAL: 0, REGISTER: 1, AWAITED_REVISION: 2, DOCUMENT: 3, LEGACY_REGISTER: 4, MAIL_THREAD: 5, MAIL_CHECK: 6 };

/** Same MC no. from several sources -> one entry (best source; missing date / lot / qty filled from the others, an MC date before a mail date). */
export function dedupeMcs(found: McEntry[]): McEntry[] {
  const byKey = new Map<string, McEntry[]>();
  for (const e of found) {
    const k = `${e.orderId}|${e.sourceKey}`;
    byKey.set(k, [...(byKey.get(k) ?? []), e]);
  }
  const out: McEntry[] = [];
  for (const group of byKey.values()) {
    const sorted = [...group].sort((a, b) => RANK[a.source] - RANK[b.source]);
    const first = { ...sorted[0] };
    const dated = [...sorted].filter((e) => e.mcDate).sort((a, b) => (a.dateBasis === 'MC' ? 0 : 1) - (b.dateBasis === 'MC' ? 0 : 1) || RANK[a.source] - RANK[b.source])[0];
    if (dated && (!first.mcDate || (first.dateBasis !== 'MC' && dated.dateBasis === 'MC'))) {
      first.mcDate = dated.mcDate;
      first.dateBasis = dated.dateBasis;
    }
    first.lot = first.lot ?? sorted.find((e) => e.lot)?.lot ?? null;
    const q = first.qty ? first : sorted.find((e) => e.qty);
    first.qty = q?.qty ?? null;
    first.qtyUnit = q?.qtyUnit ?? null;
    first.link = first.link ?? sorted.find((e) => e.link)?.link ?? null;
    if (sorted.length > 1) first.note = [first.note, `also in: ${[...new Set(sorted.slice(1).map((e) => MC_SOURCE_LABEL[e.source]))].join(', ')}`].filter(Boolean).join(' · ');
    out.push(first);
  }
  return out;
}

/**
 * The order's MC list: saved register rows (incl. dismissed, which block their source item) + what the app holds and the
 * register does not have yet (same source item or same MC no. = already in). A "mail says MC issued" without a no. is
 * left out once the order has a recorded MC (it is that MC).
 */
export function mergeMcs(saved: McEntry[], found: McEntry[]): McEntry[] {
  const out = [...saved];
  const has = (e: McEntry) => out.some((s) => s.orderId === e.orderId && (s.sourceKey === e.sourceKey || (!!e.mcNo && !!s.mcNo && mcKey(s.mcNo) === mcKey(e.mcNo))));
  for (const e of dedupeMcs(found)) if (!has(e)) out.push(e);
  const recorded = new Set(out.filter((e) => e.status === 'RECORDED').map((e) => e.orderId));
  return out.filter((e) => !(e.id === null && e.sourceKey === 'MAILCHECK' && recorded.has(e.orderId)));
}

// ------------------------------------------------------------------ what the screens show

export type McState = 'MC' | 'TO_CONFIRM' | 'PENDING';
export interface OrderMcView {
  state: McState;
  /** Recorded MCs, oldest first. */
  mcs: { no: string | null; date: string | null; basis: McDateBasis | null; lot: string | null }[];
  /** MCs named in the records but not clear yet (Puja confirms on the order page). */
  toConfirm: number;
  /** "RC26Y-009 dt 16-05-2026, RC26Y-018 dt 02-07-2026" | "MC pending" | "MC pending – 1 to confirm". */
  text: string;
}

export const dmy = (ymd: string | null | undefined) => (ymd && /^\d{4}-\d{2}-\d{2}/.test(ymd) ? ymd.slice(0, 10).split('-').reverse().join('-') : null);
const oneMc = (m: OrderMcView['mcs'][number]) => `${m.no ?? 'no. –'} dt ${dmy(m.date) ?? '–'}`;

export function mcView(entries: McEntry[]): OrderMcView {
  const rec = entries
    .filter((e) => e.status === 'RECORDED')
    .sort((a, b) => String(a.mcDate ?? '9999').localeCompare(String(b.mcDate ?? '9999')) || String(a.mcNo ?? '').localeCompare(String(b.mcNo ?? '')));
  const toConfirm = entries.filter((e) => e.status === 'TO_CONFIRM').length;
  const mcs = rec.map((e) => ({ no: e.mcNo, date: e.mcDate, basis: e.dateBasis, lot: e.lot }));
  const state: McState = mcs.length ? 'MC' : toConfirm ? 'TO_CONFIRM' : 'PENDING';
  const text = mcs.length ? mcs.map(oneMc).join(', ') : toConfirm ? `MC pending – ${toConfirm} to confirm` : 'MC pending';
  return { state, mcs, toConfirm, text };
}

export const NO_MC: OrderMcView = { state: 'PENDING', mcs: [], toConfirm: 0, text: 'MC pending' };

/**
 * The one header line of the production card / factory job card: "MC: RC26Y-009 dt 16-05-2026" or "MC pending"; a card
 * with several orders names each PO ("MC: NC26Y-00008 RC26Y-009 dt 16-05-2026 | BG26Y-00007 MC pending").
 */
export function mcHeaderLine(orders: { po: string; view: OrderMcView | null | undefined }[], max = 180): string {
  const seen = new Set<string>();
  const list = orders.filter((o) => !seen.has(o.po) && seen.add(o.po));
  if (!list.length) return 'MC pending';
  const part = (v: OrderMcView | null | undefined) => (v && v.state === 'MC' ? v.mcs.map(oneMc).join(', ') : v?.state === 'TO_CONFIRM' ? 'MC pending (to confirm)' : 'MC pending');
  let line: string;
  if (list.length === 1) {
    const v = list[0].view;
    line = v && v.state === 'MC' ? `MC: ${part(v)}` : part(v);
  } else line = `MC: ${list.map((o) => `${o.po} ${part(o.view)}`).join(' | ')}`;
  return line.length > max ? `${line.slice(0, max - 3)}...` : line;
}
