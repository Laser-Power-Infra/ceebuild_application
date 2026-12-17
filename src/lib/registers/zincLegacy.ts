// Zinc account per galvaniser with the old movements (Puja 17-12-2026: zinc sent, used and left with each galvaniser,
// backward mapped in the app). Pure, client-safe; tests in tests/zincLegacy.test.ts.
//   OPENING_DUE   zinc we still owed the galvaniser at the start
//   BLACK         steel sent for galvanising: zinc required = black kg × its zinc % (minus = returned without galvanising)
//                 zinc % counted = the lower of the contract % and the % used in the register; what the register has above
//                 the contract is shown as a question, never counted
//   ISSUE         zinc sent to the galvaniser (minus = zinc back to the factory)
//   STOCK_OPENING / STOCK_IN   zinc at the factory at the start / bought
// Old zinc issues go on the old challans oldest first (same rule as live lots, zincMap.ts). The balance is carried to the
// app entries: net due = old due + required on app lots − zinc issued in the app.
import { fileDate } from '@/lib/accounts/jwLegacyFile';
import { allocateZinc } from './zincMap';

export const ZINC_FLOWS = ['OPENING_DUE', 'BLACK', 'ISSUE', 'STOCK_OPENING', 'STOCK_IN'] as const;
export type ZincFlow = (typeof ZINC_FLOWS)[number];

export interface ZincLegacyLine {
  lineKey: string;
  flow: ZincFlow;
  party: string;
  docNo: string | null;
  date: string;
  description: string | null;
  blackKg: number | null;
  /** % counted: the lower of contract and register (registerPct alone when no contract line fits). */
  zincPct: number | null;
  registerPct: number | null;
  contractPct: number | null;
  zincKg: number | null;
  nos: number | null;
  rate: number | null;
  remarks: string | null;
}
export interface StoredZincLine extends ZincLegacyLine {
  id: number;
  partyId: number | null;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const EPS = 0.0005;
const head = (v: unknown) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9%]/g, '');
const txt = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim();
const num = (v: unknown): number | null => {
  const t = String(v ?? '').replace(/[,\s]/g, '');
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : null;
};
const COLS = { lineKey: 'KEY', flow: 'FLOW', party: 'PARTY', docNo: 'DOCNO', date: 'DATE', description: 'DESCRIPTION', blackKg: 'BLACKKG', registerPct: 'REGISTER%', contractPct: 'CONTRACT%', zincKg: 'ZINCKG', nos: 'NOS', rate: 'RATE', remarks: 'REMARKS' } as const;
const MUST = ['lineKey', 'flow', 'party', 'date', 'registerPct', 'contractPct'] as const;

/** Contract % or the % used, whichever is lower (Puja 17-12-2026); no % in the register = not known. */
export const countedPct = (registerPct: number | null, contractPct: number | null) => (registerPct === null ? null : contractPct === null ? registerPct : Math.min(registerPct, contractPct));

/** Rows of the file (first row = headers) → lines + skipped rows with the reason. */
export function readZincRows(rows: unknown[][]): { lines: ZincLegacyLine[]; skipped: { rowNo: number; why: string }[] } {
  const h = (rows[0] ?? []).map(head);
  const at = Object.fromEntries(Object.entries(COLS).map(([k, v]) => [k, h.indexOf(v)])) as Record<keyof typeof COLS, number>;
  const missing = MUST.filter((k) => at[k] < 0);
  if (missing.length) throw new Error(`Columns missing in the zinc file: ${missing.map((k) => COLS[k]).join(', ')}`);
  const lines: ZincLegacyLine[] = [];
  const skipped: { rowNo: number; why: string }[] = [];
  const seen = new Set<string>();
  rows.slice(1).forEach((r, i) => {
    const rowNo = i + 2;
    const get = (k: keyof typeof COLS) => (at[k] < 0 ? null : r[at[k]]);
    if (!r.some((x) => txt(x))) return;
    const lineKey = txt(get('lineKey'));
    const flow = txt(get('flow')).toUpperCase() as ZincFlow;
    const party = txt(get('party'));
    const date = fileDate(get('date'));
    const blackKg = num(get('blackKg'));
    const why = !lineKey || !party ? 'Key or party missing'
      : !ZINC_FLOWS.includes(flow) ? `Flow not known (${ZINC_FLOWS.join(' / ')})`
      : !date ? 'Date not readable'
      : flow === 'BLACK' ? (blackKg ? null : 'No black kg')
      : num(get('zincKg')) === null ? 'No zinc kg'
      : null;
    if (why || seen.has(lineKey)) return void skipped.push({ rowNo, why: why ?? 'Same key twice' });
    seen.add(lineKey);
    const [registerPct, contractPct] = flow === 'BLACK' ? [num(get('registerPct')), num(get('contractPct'))] : [null, null];
    lines.push({
      lineKey, flow, party, date: date!, docNo: txt(get('docNo')) || null, description: txt(get('description')) || null,
      blackKg: flow === 'BLACK' ? blackKg : null, zincPct: countedPct(registerPct, contractPct), registerPct, contractPct, zincKg: flow === 'BLACK' ? null : num(get('zincKg')),
      nos: num(get('nos')), rate: num(get('rate')), remarks: txt(get('remarks')) || null,
    });
  });
  return { lines, skipped };
}

/** Zinc required of a BLACK line; null = its zinc % is not known (counted and shown, never guessed). */
export const zincRequired = (l: Pick<ZincLegacyLine, 'blackKg' | 'zincPct'>) => (l.blackKg === null || l.zincPct === null ? null : r3((l.blackKg * l.zincPct) / 100));

/** Zinc the register has above the contract on a BLACK line (0 = within the contract). */
export const aboveContract = (l: Pick<ZincLegacyLine, 'blackKg' | 'registerPct' | 'zincPct'>) => (l.blackKg === null || l.registerPct === null || l.zincPct === null ? 0 : r3((l.blackKg * (l.registerPct - l.zincPct)) / 100));

export interface LegacyLot {
  id: number;
  docNo: string | null;
  date: string;
  description: string | null;
  blackKg: number | null;
  zincPct: number | null;
  registerPct: number | null;
  contractPct: number | null;
  aboveKg: number;
  requiredKg: number | null;
  mappedKg: number;
  shortKg: number;
  from: { issueId: number; docNo: string | null; kg: number }[];
}
export interface LegacyZincAccount {
  partyId: number | null;
  party: string;
  from: string;
  to: string;
  openingDueKg: number;
  blackKg: number;
  requiredKg: number;
  issuedKg: number;
  /** Zinc of the register above the contract: not counted, to be asked. */
  aboveContractKg: number;
  /** Opening due + required − issued: plus = we still have to send it, minus = it lies with the galvaniser. */
  dueKg: number;
  linesWithoutPct: number;
  kgWithoutPct: number;
  lots: LegacyLot[];
}

/** `skip` = black lines that are also a lot in the app with its own zinc requirement (counted there, not here). */
export function legacyZincAccounts(lines: StoredZincLine[], skip: (l: StoredZincLine) => boolean = () => false): LegacyZincAccount[] {
  const by = new Map<string, StoredZincLine[]>();
  for (const l of lines) {
    if (l.flow === 'STOCK_OPENING' || l.flow === 'STOCK_IN' || (l.flow === 'BLACK' && skip(l))) continue;
    const k = l.partyId !== null ? `#${l.partyId}` : l.party.toUpperCase();
    by.set(k, [...(by.get(k) ?? []), l]);
  }
  return [...by.values()].map((all) => {
    const black = all.filter((l) => l.flow === 'BLACK');
    const opening = all.filter((l) => l.flow === 'OPENING_DUE');
    const issues = all.filter((l) => l.flow === 'ISSUE');
    // Returned without galvanising: taken off the challan it went out on (same kg), else off the latest challans before it.
    const req = new Map<number, number | null>(black.filter((l) => l.blackKg! > 0).map((l) => [l.id, zincRequired(l)]));
    for (const ret of black.filter((l) => l.blackKg! < 0)) {
      let back = -(zincRequired(ret) ?? 0);
      const before = black.filter((l) => l.blackKg! > 0 && l.date <= ret.date).sort((a, b) => Number(b.blackKg === -ret.blackKg!) - Number(a.blackKg === -ret.blackKg!) || b.date.localeCompare(a.date) || b.id - a.id);
      for (const l of before) {
        const t = Math.min(back, req.get(l.id) ?? 0);
        if (t <= EPS) continue;
        req.set(l.id, r3(req.get(l.id)! - t));
        back -= t;
      }
    }
    const base = [...opening.map((l) => ({ l, required: l.zincKg })), ...black.filter((l) => l.blackKg! > 0).map((l) => ({ l, required: req.get(l.id) ?? null }))];
    const map = allocateZinc(issues.map((l) => ({ id: l.id, date: l.date, kg: l.zincKg!, lotId: null })), base.map(({ l, required }) => ({ id: l.id, date: l.date, requiredKg: required })));
    const docOf = new Map(issues.map((l) => [l.id, l.docNo]));
    const sum = (xs: (number | null)[]) => r3(xs.reduce<number>((s, x) => s + (x ?? 0), 0));
    const openingDueKg = sum(opening.map((l) => l.zincKg));
    const requiredKg = sum(black.map(zincRequired));
    const issuedKg = sum(issues.map((l) => l.zincKg));
    const noPct = black.filter((l) => l.zincPct === null);
    const dates = all.map((l) => l.date).sort();
    return {
      partyId: all[0].partyId, party: all[0].party, from: dates[0], to: dates[dates.length - 1],
      openingDueKg, blackKg: sum(black.map((l) => l.blackKg)), requiredKg, issuedKg, aboveContractKg: sum(black.map(aboveContract)), dueKg: r3(openingDueKg + requiredKg - issuedKg),
      linesWithoutPct: noPct.length, kgWithoutPct: sum(noPct.map((l) => l.blackKg)),
      lots: base.map(({ l, required }) => ({
        id: l.id, docNo: l.docNo ?? (l.flow === 'OPENING_DUE' ? 'Opening balance' : null), date: l.date, description: l.description, blackKg: l.blackKg, zincPct: l.zincPct, registerPct: l.registerPct, contractPct: l.contractPct, aboveKg: aboveContract(l), requiredKg: required,
        mappedKg: map.lots.get(l.id)?.mappedKg ?? 0, shortKg: map.lots.get(l.id)?.shortKg ?? 0,
        from: map.allocations.filter((a) => a.lotId === l.id).map((a) => ({ issueId: a.issueId, docNo: docOf.get(a.issueId) ?? null, kg: a.kg })),
      })).sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id),
    };
  }).sort((a, b) => b.dueKg - a.dueKg);
}

/** Zinc at the factory from the old register: opening + bought − sent (+ back). */
export function legacyFactoryStock(lines: ZincLegacyLine[]): { openingKg: number; boughtKg: number; issuedKg: number; kg: number; nos: number | null; to: string | null } {
  const sum = (f: ZincFlow, k: 'zincKg' | 'nos') => r3(lines.filter((l) => l.flow === f).reduce((s, l) => s + (l[k] ?? 0), 0));
  const [openingKg, boughtKg, issuedKg] = [sum('STOCK_OPENING', 'zincKg'), sum('STOCK_IN', 'zincKg'), sum('ISSUE', 'zincKg')];
  const moves = lines.filter((l) => l.flow === 'STOCK_OPENING' || l.flow === 'STOCK_IN' || l.flow === 'ISSUE');
  const nosKnown = moves.length > 0 && moves.every((l) => l.nos !== null);
  return { openingKg, boughtKg, issuedKg, kg: r3(openingKg + boughtKg - issuedKg), nos: nosKnown ? sum('STOCK_OPENING', 'nos') + sum('STOCK_IN', 'nos') - sum('ISSUE', 'nos') : null, to: moves.map((l) => l.date).sort().pop() ?? null };
}

/** Old balance carried into the app entries of the same galvaniser. */
export const netZincDue = (legacyDueKg: number, appRequiredKg: number, appIssuedKg: number) => r3(legacyDueKg + appRequiredKg - appIssuedKg);
