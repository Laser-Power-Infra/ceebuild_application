// Cut pieces register (rule 283, Puja 20-12-2026): one list of every order · mark with its section type, size, cut
// length, order qty, pieces cut (cutting entries) and the order's booked figure, for the factory (Souren, Pandeyji) to
// validate. Pure helpers here; the data comes from src/modules/factory/server/cutRegister.ts.

export type SectionType = 'Channel' | 'Angle' | 'Flat / plate' | 'Round bar' | 'Square bar' | 'Pipe' | 'Other';

/** Section type from the stored section key / BOM section text (key first: "FT 75X40" is keyed ISMC75X40). */
export function sectionType(key: string | null | undefined, text?: string | null): SectionType {
  for (const raw of [key, text]) {
    const s = String(raw ?? '').toUpperCase().replace(/\s+/g, ' ').trim();
    if (!s) continue;
    if (/PIPE|\bNB\b|\d\s*NB/.test(s)) return 'Pipe';
    if (/^(ISMC|MC|CHANNEL|CHNL|C\d)/.test(s) || /\bISMC\b|CHANNEL/.test(s)) return 'Channel';
    if (/^(ISA|ANGLE|L\s?\d)/.test(s) || /\bISA\b|ANGLE/.test(s)) return 'Angle';
    if (/^(SQ|SQUARE)/.test(s) || /SQUARE/.test(s)) return 'Square bar';
    if (/^(RD|RB|ROUND|MS\s?RD|ROD)/.test(s) || /ROUND|\bDIA\b|\bROD\b/.test(s)) return 'Round bar';
    if (/^(FLAT|FL|FT|PLATE|PL)/.test(s) || /FLAT|PLATE/.test(s)) return 'Flat / plate';
  }
  return 'Other';
}

/** Size part of a section ("ISMC 100x50" → "100x50"), as written; the key is used when the text has none. */
export function sectionSize(key: string | null | undefined, text?: string | null): string {
  for (const raw of [text, key]) {
    const m = String(raw ?? '').toUpperCase().match(/(\d+(?:\.\d+)?(?:\s*[X×*]\s*\d+(?:\.\d+)?){0,2})/);
    if (m) return m[1].replace(/\s+/g, '').replace(/[×*]/g, 'X').toLowerCase();
  }
  return '–';
}

export interface CutRegisterRow {
  orderId: number;
  worksOrder: string;
  poNumber: string;
  client: string;
  mark: string;
  sectionType: SectionType;
  section: string;
  size: string;
  lengthMm: number | null;
  orderQty: number;
  /** Pieces from the cutting entries (cropping / shearing) of the order · mark – the shop-floor record. */
  cutEntries: number;
  /** Pieces booked as cut on the order (cutting entries + old stock / from-stock bookings). */
  booked: number;
  balance: number;
  /** Standard unit weight (BOM total kg ÷ BOM qty). */
  unitWtKg: number;
  orderKg: number;
  cutKg: number;
  dispatchedPcs: number;
  dispatchedKg: number;
  firstDispatch: string | null;
  cards: string[];
  lastDate: string | null;
  check: string;
}

/** Check text: what the factory should look at for the row (no judgement on the floor work itself). */
export function rowCheck(r: Pick<CutRegisterRow, 'orderQty' | 'cutEntries' | 'booked'>): string {
  const done = Math.max(r.cutEntries, r.booked);
  if (r.orderQty > 0 && done > r.orderQty) return `More than order qty (+${done - r.orderQty}) – count`;
  if (r.booked > r.cutEntries) return `${r.booked - r.cutEntries} booked without cutting entry (old stock?) – confirm`;
  if (r.cutEntries > r.booked) return `${r.cutEntries - r.booked} cut not booked on order – check`;
  return '';
}

export interface CutRegisterTotals {
  orderPcs: number;
  orderKg: number;
  cutPcs: number;
  cutKg: number;
  balancePcs: number;
  dispatchedPcs: number;
  dispatchedKg: number;
  firstDispatch: string | null;
  weeks: number;
  avgPcsPerWeek: number;
  avgKgPerWeek: number;
}

const r1 = (v: number) => Math.round(v * 10) / 10;

/** Footer totals + average dispatched (sold) per week since the first dispatch of the rows (min 1 week). */
export function totalsOf(rows: CutRegisterRow[], today = new Date()): CutRegisterTotals {
  const sum = (f: (r: CutRegisterRow) => number) => rows.reduce((s, r) => s + f(r), 0);
  const first = rows.map((r) => r.firstDispatch).filter((d): d is string => !!d).sort()[0] ?? null;
  const weeks = first ? Math.max(1, Math.ceil((today.getTime() - new Date(`${first}T00:00:00Z`).getTime()) / (7 * 86400_000))) : 0;
  const dPcs = sum((r) => r.dispatchedPcs);
  const dKg = sum((r) => r.dispatchedKg);
  return {
    orderPcs: sum((r) => r.orderQty),
    orderKg: r1(sum((r) => r.orderKg)),
    cutPcs: sum((r) => Math.max(r.cutEntries, r.booked)),
    cutKg: r1(sum((r) => r.cutKg)),
    balancePcs: sum((r) => r.balance),
    dispatchedPcs: dPcs,
    dispatchedKg: r1(dKg),
    firstDispatch: first,
    weeks,
    avgPcsPerWeek: weeks ? Math.round(dPcs / weeks) : 0,
    avgKgPerWeek: weeks ? r1(dKg / weeks) : 0,
  };
}

export const REGISTER_HEAD = ['Works order', 'PO no.', 'Client', 'Mark no.', 'Section type', 'Section', 'Size', 'Cut length (mm)', 'Order qty (pcs)', 'Order kg', 'Cut (entries)', 'Booked cut', 'Cut kg', 'Balance to cut', 'Dispatched pcs', 'Dispatched kg', 'Cards', 'Last entry', 'Check'];

export function registerRow(r: CutRegisterRow): (string | number)[] {
  return [r.worksOrder, r.poNumber, r.client, r.mark, r.sectionType, r.section, r.size, r.lengthMm ?? '', r.orderQty, r1(r.orderKg), r.cutEntries, r.booked, r1(r.cutKg), r.balance, r.dispatchedPcs, r1(r.dispatchedKg), r.cards.join(' '), r.lastDate ?? '', r.check];
}

export function totalsRows(t: CutRegisterTotals): (string | number)[][] {
  return [
    ['TOTAL', '', '', '', '', '', '', '', t.orderPcs, t.orderKg, '', '', t.cutKg, t.balancePcs, t.dispatchedPcs, t.dispatchedKg, '', '', ''],
    [`Average dispatched (sale) per week: ${t.avgPcsPerWeek} pcs / ${t.avgKgPerWeek} kg – over ${t.weeks} week(s) since first dispatch ${t.firstDispatch ?? '–'}`],
  ];
}

export function toCsv(rows: CutRegisterRow[], today = new Date()): string {
  const esc = (v: unknown) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [REGISTER_HEAD, ...rows.map(registerRow), ...totalsRows(totalsOf(rows, today))]
    .map((l) => l.map(esc).join(','))
    .join('\n');
}

/** The group message: first what has to be done (only the lines to check), then the totals. Dispatch only when recorded mark-wise. */
export function registerMessage(o: { day: string; names: string[]; lines: number; toCheck: number; totals: CutRegisterTotals }): string {
  const t = o.totals;
  const kg = (v: number) => Math.round(v).toLocaleString('en-IN');
  return [
    `Kate hue pieces ki ginti – ${o.day.split('-').reverse().join('-')}`,
    `${o.names.join(' & ')}: file ki pehli sheet "Lines to check" mein ${o.toCheck} lines hain. In pieces ko store mein gin kar har line ki asli ginti likhein aur yahin reply karein. Baaki lines theek hain.`,
    `App mein: ${o.lines} lines · order ${kg(t.orderPcs)} pcs · kate ${kg(t.cutPcs)} pcs / ${kg(t.cutKg)} kg · katna baaki ${kg(t.balancePcs)} pcs${t.dispatchedPcs ? ` · dispatch ${kg(t.dispatchedPcs)} pcs / ${kg(t.dispatchedKg)} kg` : ''}.`,
    'App: Factory › Stock › Cut pieces register.',
  ].join('\n');
}
